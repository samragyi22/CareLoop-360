import crypto from 'crypto';
import WebSocket from 'ws';
import { CentralSupervisor } from '../agents/supervisor';
import { env } from '../config/env';
import { recordAuditLog } from '../services/audit.service';
import { logger } from '../utils/logger';
import { DeepgramSttStream } from './deepgramStt';
import { DeepgramTtsStream, TTS_SAMPLE_RATE } from './deepgramTts';
import type { VoiceTicketIdentity } from './tickets';

type SessionPhase = 'connecting' | 'listening' | 'processing' | 'speaking' | 'error' | 'disconnected';

const BARGE_IN_MIN_CHARS = 6;
const UTTERANCE_DEDUPE_MS = 450;
const UTTERANCE_FALLBACK_FLUSH_MS = 1_100;

export class VoiceSession {
  public readonly id = crypto.randomUUID();
  private readonly startedAt = Date.now();
  private lastActivityAt = Date.now();
  private turnCount = 0;
  private currentTurnId = 0;
  private audioFramesReceived = 0;
  private audioBytesReceived = 0;
  private transcriptEvents = 0;
  private finalTranscriptEvents = 0;
  private phase: SessionPhase = 'connecting';
  private closed = false;

  private stt: DeepgramSttStream | null = null;
  private tts: DeepgramTtsStream | null = null;
  private readonly supervisor: CentralSupervisor;
  private turnAbort: AbortController | null = null;
  private pendingUtterance = '';
  private lastSubmittedUtterance = '';
  private lastSubmittedAt = 0;
  private ttsStartedAtMs = 0;
  private currentTurnSentAudio = false;
  private currentTurnLlmDone = false;

  private maxDurationTimer: NodeJS.Timeout | null = null;
  private idleCheckTimer: NodeJS.Timeout | null = null;
  private fallbackFlushTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly clientWs: WebSocket,
    public readonly identity: VoiceTicketIdentity,
    private readonly meta: { ipAddress: string | null; userAgent: string | null },
    private readonly onClosed: (session: VoiceSession) => void
  ) {
    this.supervisor = new CentralSupervisor(this.id, identity, meta);
  }

  async start(): Promise<void> {
    this.sendControl({
      type: 'state',
      state: 'connecting',
      turnId: this.currentTurnId,
    });

    this.stt = new DeepgramSttStream(
      {
        onOpen: () => {
          logger.info('Voice STT connected', { sessionId: this.id });
        },
        onTranscript: (evt) => this.handleTranscript(evt.transcript, evt.isFinal, evt.speechFinal),
        onUtteranceEnd: () => this.flushPendingUtterance(),
        onError: (message) => {
          logger.warn('Voice STT error', { sessionId: this.id, message });
          this.sendError('Speech recognition connection encountered an error.');
        },
        onClose: (code) => {
          if (!this.closed) {
            logger.info('Voice STT closed unexpectedly', { sessionId: this.id, code });
            this.sendError('Speech recognition stream ended unexpectedly.');
            this.close('stt_closed');
          }
        },
      },
      this.identity.preferredLanguage
    );

    this.tts = new DeepgramTtsStream({
      onAudio: (pcmChunk) => {
        if (this.closed || !this.currentTurnId) return;
        if (this.phase === 'processing') {
          this.ttsStartedAtMs = Date.now();
          this.setPhase('speaking');
        }
        if (this.phase === 'speaking') {
          this.currentTurnSentAudio = true;
          this.sendAudioFrame(this.currentTurnId, pcmChunk);
        }
      },
      onFlushed: () => {
        if (
          !this.closed &&
          this.currentTurnLlmDone &&
          (this.phase === 'speaking' || this.phase === 'processing')
        ) {
          this.currentTurnLlmDone = false;
          this.ttsStartedAtMs = 0;
          this.sendControl({ type: 'turn_complete', turnId: this.currentTurnId });
          this.setPhase('listening');
        }
      },
      onError: (message) => {
        logger.warn('Voice TTS error', { sessionId: this.id, message });
        this.sendError('Speech synthesis encountered an error.');
        if (this.phase === 'processing' || this.phase === 'speaking') {
          this.setPhase('listening');
        }
      },
      onClose: (code) => {
        if (!this.closed) {
          logger.info('Voice TTS closed unexpectedly', { sessionId: this.id, code });
          this.sendError('Speech synthesis stream ended unexpectedly.');
          this.close('tts_closed');
        }
      },
    });

    try {
      await Promise.all([this.stt.connect(), this.tts.connect()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to connect to voice providers';
      logger.error('Voice session provider init failed', { sessionId: this.id, message: msg });
      this.sendError(`Unable to connect to live voice providers: ${msg}`);
      this.close('provider_init_failed');
      return;
    }

    if (this.closed) return;

    await recordAuditLog({
      actorUserId: this.identity.userId,
      actorRole: 'PATIENT',
      action: 'VOICE_SESSION_STARTED',
      resourceType: 'VOICE_SESSION',
      resourceId: this.id,
      ipAddress: this.meta.ipAddress,
      userAgent: this.meta.userAgent,
      metadata: {
        sttModel: env.DEEPGRAM_STT_MODEL,
        ttsModel: env.DEEPGRAM_TTS_MODEL,
        ttsProtocol: this.tts.protocolVersion,
        llmModel: env.GROQ_MODEL,
        agenticSupervisor: true,
      },
    });

    this.maxDurationTimer = setTimeout(() => {
      this.sendError('Maximum voice session duration reached.');
      this.close('max_duration');
    }, env.VOICE_SESSION_MAX_MS);

    this.idleCheckTimer = setInterval(() => {
      if (Date.now() - this.lastActivityAt > env.VOICE_IDLE_TIMEOUT_MS) {
        this.sendError('Voice session ended due to inactivity.');
        this.close('idle_timeout');
      }
    }, 15_000);

    this.sendControl({
      type: 'ready',
      sessionId: this.id,
      inputSampleRate: 16_000,
      outputSampleRate: TTS_SAMPLE_RATE,
      supportedLanguages: ['en', 'hi'],
      ttsProtocol: this.tts.protocolVersion,
    });
    this.setPhase('listening');
  }

  handleClientAudio(pcmChunk: Buffer): void {
    if (this.closed || !this.stt) return;
    if (pcmChunk.length === 0 || pcmChunk.length > 64 * 1024) return;
    this.audioFramesReceived += 1;
    this.audioBytesReceived += pcmChunk.length;
    this.stt.sendAudio(pcmChunk);
  }

  handleClientInterrupt(): void {
    if (this.closed) return;
    this.lastActivityAt = Date.now();
    this.interruptActiveTurn('client_interrupt');
  }

  private handleTranscript(text: string, isFinal: boolean, speechFinal: boolean): void {
    if (this.closed) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    this.lastActivityAt = Date.now();
    this.transcriptEvents += 1;

    if (
      (this.phase === 'processing' || this.phase === 'speaking') &&
      trimmed.length >= BARGE_IN_MIN_CHARS
    ) {
      this.interruptActiveTurn('user_barge_in');
    }

    if (isFinal) {
      this.finalTranscriptEvents += 1;
      this.pendingUtterance = this.pendingUtterance
        ? `${this.pendingUtterance} ${trimmed}`
        : trimmed;

      if (this.fallbackFlushTimer) {
        clearTimeout(this.fallbackFlushTimer);
        this.fallbackFlushTimer = null;
      }

      if (speechFinal) {
        this.flushPendingUtterance();
      } else {
        this.fallbackFlushTimer = setTimeout(() => {
          this.fallbackFlushTimer = null;
          this.flushPendingUtterance();
        }, UTTERANCE_FALLBACK_FLUSH_MS);
      }
    }
  }

  private flushPendingUtterance(): void {
    if (this.closed) return;
    if (this.fallbackFlushTimer) {
      clearTimeout(this.fallbackFlushTimer);
      this.fallbackFlushTimer = null;
    }
    const utterance = this.pendingUtterance.trim();
    this.pendingUtterance = '';
    if (!utterance) return;

    const now = Date.now();
    if (
      utterance === this.lastSubmittedUtterance &&
      now - this.lastSubmittedAt < UTTERANCE_DEDUPE_MS
    ) {
      return;
    }

    this.lastSubmittedUtterance = utterance;
    this.lastSubmittedAt = now;
    this.lastActivityAt = now;

    void this.runAssistantTurn(utterance);
  }

  private interruptActiveTurn(reason: 'user_barge_in' | 'client_interrupt'): void {
    const elapsedMs = this.ttsStartedAtMs > 0 ? Date.now() - this.ttsStartedAtMs : 0;
    this.ttsStartedAtMs = 0;

    if (this.turnAbort) {
      this.turnAbort.abort();
      this.turnAbort = null;
    }

    this.currentTurnId += 1;
    this.currentTurnLlmDone = false;
    this.currentTurnSentAudio = false;

    if (this.tts) {
      this.tts.interrupt(elapsedMs);
    }

    this.sendControl({
      type: 'interrupt',
      turnId: this.currentTurnId,
      reason,
    });

    if (this.phase === 'processing' || this.phase === 'speaking') {
      this.setPhase('listening');
    }
  }

  private async runAssistantTurn(userText: string): Promise<void> {
    if (this.turnAbort) {
      this.turnAbort.abort();
      this.turnAbort = null;
    }

    const turnId = ++this.currentTurnId;
    this.turnCount += 1;
    this.currentTurnSentAudio = false;
    this.currentTurnLlmDone = false;
    this.ttsStartedAtMs = 0;

    const controller = new AbortController();
    this.turnAbort = controller;

    this.setPhase('processing');

    try {
      const spokenResponse = await this.supervisor.handleTurn(userText, controller.signal);

      if (this.closed || controller.signal.aborted || turnId !== this.currentTurnId) {
        return;
      }

      // Notify UI of workflow state change (no transcript/PHI) so live appointment cards refresh.
      this.sendControl({
        type: 'workflow_update',
        workflowStep: this.supervisor.state.workflowStep,
        activeAgent: this.supervisor.state.activeAgent,
        hasPendingConfirmation: Boolean(this.supervisor.state.pendingConfirmation),
      });

      const textToSpeak = spokenResponse.trim();
      this.currentTurnLlmDone = true;

      if (textToSpeak.length > 0 && this.tts) {
        this.tts.sendText(textToSpeak);
        this.tts.flush();

        setTimeout(() => {
          if (
            !this.closed &&
            turnId === this.currentTurnId &&
            (this.phase === 'processing' || this.phase === 'speaking') &&
            !this.currentTurnSentAudio
          ) {
            this.currentTurnLlmDone = false;
            this.setPhase('listening');
          }
        }, 6_000).unref();
      } else {
        this.currentTurnLlmDone = false;
        this.setPhase('listening');
      }
    } catch (err) {
      if (
        controller.signal.aborted ||
        turnId !== this.currentTurnId ||
        (err instanceof Error && err.message === 'ABORTED')
      ) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Supervisor error';
      logger.warn('Supervisor turn failed', { sessionId: this.id, message: msg });
      this.sendError('Unable to complete that request right now. Please try speaking again.');
      this.setPhase('listening');
    } finally {
      if (this.turnAbort === controller) {
        this.turnAbort = null;
      }
    }
  }

  private setPhase(phase: SessionPhase): void {
    this.phase = phase;
    this.sendControl({ type: 'state', state: phase, turnId: this.currentTurnId });
  }

  private sendControl(payload: Record<string, unknown>): void {
    if (this.clientWs.readyState === WebSocket.OPEN) {
      this.clientWs.send(JSON.stringify(payload));
    }
  }

  private sendError(message: string): void {
    this.sendControl({ type: 'error', message });
  }

  private sendAudioFrame(turnId: number, pcmChunk: Buffer): void {
    if (this.clientWs.readyState !== WebSocket.OPEN) return;
    const frame = Buffer.allocUnsafe(4 + pcmChunk.length);
    frame.writeUInt32LE(turnId >>> 0, 0);
    pcmChunk.copy(frame, 4);
    this.clientWs.send(frame, { binary: true });
  }

  close(reason = 'client_closed'): void {
    if (this.closed) return;
    this.closed = true;
    this.phase = 'disconnected';

    if (this.maxDurationTimer) {
      clearTimeout(this.maxDurationTimer);
      this.maxDurationTimer = null;
    }
    if (this.idleCheckTimer) {
      clearInterval(this.idleCheckTimer);
      this.idleCheckTimer = null;
    }
    if (this.fallbackFlushTimer) {
      clearTimeout(this.fallbackFlushTimer);
      this.fallbackFlushTimer = null;
    }
    if (this.turnAbort) {
      this.turnAbort.abort();
      this.turnAbort = null;
    }

    this.stt?.close();
    this.stt = null;
    this.tts?.close();
    this.tts = null;

    if (
      this.clientWs.readyState === WebSocket.OPEN ||
      this.clientWs.readyState === WebSocket.CONNECTING
    ) {
      try {
        this.clientWs.send(JSON.stringify({ type: 'state', state: 'disconnected', reason }));
        this.clientWs.close(1000, 'Session ended');
      } catch {
        // Ignore close errors
      }
    }

    logger.info('Voice session ended', {
      sessionId: this.id,
      reason,
      turnCount: this.turnCount,
      audioFramesReceived: this.audioFramesReceived,
      audioBytesReceived: this.audioBytesReceived,
      transcriptEvents: this.transcriptEvents,
      finalTranscriptEvents: this.finalTranscriptEvents,
      durationMs: Date.now() - this.startedAt,
    });

    void recordAuditLog({
      actorUserId: this.identity.userId,
      actorRole: 'PATIENT',
      action: 'VOICE_SESSION_ENDED',
      resourceType: 'VOICE_SESSION',
      resourceId: this.id,
      ipAddress: this.meta.ipAddress,
      userAgent: this.meta.userAgent,
      metadata: {
        reason,
        turnCount: this.turnCount,
        audioFramesReceived: this.audioFramesReceived,
        audioBytesReceived: this.audioBytesReceived,
        transcriptEvents: this.transcriptEvents,
        finalTranscriptEvents: this.finalTranscriptEvents,
        durationMs: Date.now() - this.startedAt,
      },
    });

    this.onClosed(this);
  }
}
