import crypto from 'crypto';
import { AGENT_LABELS } from '../agents/agents';
import { getActivePendingConfirmation } from '../agents/conversationState';
import { detectEmergency, detectUrgentAmbiguous } from '../agents/safety';
import { CentralSupervisor, type TurnReply } from '../agents/supervisor';
import type { TraceEvent } from '../agents/types';
import { env } from '../config/env';
import { Appointment } from '../models/Appointment';
import { Consent } from '../models/Consent';
import { Interaction } from '../models/Interaction';
import { recordAuditLog } from '../services/audit.service';
import { logger } from '../utils/logger';
import { DeepgramSttStream } from './deepgramStt';
import { DeepgramTtsStream, TTS_SAMPLE_RATE } from './deepgramTts';
import { VoiceProviderError } from './providerErrors';
import { toSpeakable } from './speakable';
import type { VoiceTicketIdentity } from './tickets';
import type { CallTransport } from './transport';

type SessionPhase = 'connecting' | 'listening' | 'processing' | 'speaking' | 'error' | 'disconnected';

const BARGE_IN_MIN_CHARS = 6;
const UTTERANCE_DEDUPE_MS = 450;
const UTTERANCE_FALLBACK_FLUSH_MS = 1_100;
const PCM_BYTES_PER_MS = (TTS_SAMPLE_RATE * 2) / 1000;
// A reply that produced no audio in this long is abandoned so the call does not hang.
const TTS_WATCHDOG_MS = 6_000;

const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

// A loudspeaker can feed CareLoop's own voice back into the microphone. Words that are simply what
// it is saying right now are not the patient interrupting.
function looksLikeEcho(heard: string, speaking: string): boolean {
  const heardWords = wordsOf(heard);
  if (heardWords.length < 3 || !speaking) return false;
  const spoken = new Set(wordsOf(speaking));
  const overlap = heardWords.filter((w) => spoken.has(w)).length;
  return overlap / heardWords.length >= 0.75;
}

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
  private currentTurnAudioBytes = 0;
  private currentTurnLlmDone = false;
  private currentSpokenText = '';
  private endAfterPlayback = false;

  private maxDurationTimer: NodeJS.Timeout | null = null;
  private idleCheckTimer: NodeJS.Timeout | null = null;
  private fallbackFlushTimer: NodeJS.Timeout | null = null;
  private playbackEndTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly transport: CallTransport,
    public readonly identity: VoiceTicketIdentity,
    private readonly meta: { ipAddress: string | null; userAgent: string | null },
    private readonly onClosed: (session: VoiceSession) => void
  ) {
    this.supervisor = new CentralSupervisor(this.id, identity, meta, (event) =>
      this.sendTrace(event)
    );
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
        onClose: (code, reason) => {
          if (!this.closed) {
            logger.warn('Voice STT closed unexpectedly', { sessionId: this.id, code, reason });
            this.sendError('Speech recognition stream ended unexpectedly.');
            this.close('stt_closed');
          }
        },
      },
      this.identity.preferredLanguage,
      this.transport.inputAudio
    );

    this.tts = new DeepgramTtsStream({
      onAudio: (pcmChunk) => {
        if (this.closed || !this.currentTurnId) return;
        if (this.phase === 'processing') {
          this.ttsStartedAtMs = Date.now();
          this.setPhase('speaking');
        }
        if (this.phase === 'speaking') {
          this.currentTurnAudioBytes += pcmChunk.length;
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
          this.sendControl({ type: 'turn_complete', turnId: this.currentTurnId });
          this.finishSpeakingAfterPlayback();
        }
      },
      onError: (message) => {
        logger.warn('Voice TTS error', { sessionId: this.id, message });
        this.sendError('Speech synthesis encountered an error.');
        if (this.phase === 'processing' || this.phase === 'speaking') {
          this.clearPlaybackEndTimer();
          this.setPhase('listening');
        }
      },
      onClose: (code, reason) => {
        if (!this.closed) {
          logger.warn('Voice TTS closed unexpectedly', { sessionId: this.id, code, reason });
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
      this.sendError(
        err instanceof VoiceProviderError
          ? err.userMessage
          : 'Unable to connect to the live voice providers right now.'
      );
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
      direction: this.identity.channel === 'PHONE' ? 'outbound' : 'inbound',
    });
    this.setPhase('listening');
    void this.speakOpening();
  }

  // CareLoop speaks first, as a person answering or placing a call would.
  private async speakOpening(): Promise<void> {
    const turnId = ++this.currentTurnId;
    this.resetTurn();
    this.setPhase('processing');
    try {
      const reply = await this.supervisor.opening();
      if (this.closed || turnId !== this.currentTurnId) return;
      this.deliverReply(turnId, reply);
    } catch (err) {
      logger.warn('Opening line failed', {
        sessionId: this.id,
        message: err instanceof Error ? err.message : 'unknown',
      });
      if (!this.closed && turnId === this.currentTurnId) this.setPhase('listening');
    }
  }

  private resetTurn(): void {
    this.currentTurnAudioBytes = 0;
    this.currentTurnLlmDone = false;
    this.ttsStartedAtMs = 0;
    this.currentSpokenText = '';
  }

  private deliverReply(turnId: number, reply: TurnReply): void {
    const pending = getActivePendingConfirmation(this.supervisor.state);
    this.sendControl({
      type: 'workflow_update',
      workflowStep: this.supervisor.state.workflowStep,
      activeAgent: this.supervisor.state.activeAgent,
      hasPendingConfirmation: Boolean(pending),
      confirmation: pending
        ? {
            action: pending.action,
            service: pending.payload.serviceName,
            doctor: pending.payload.doctorName,
            clinic: pending.payload.clinicName,
            when: pending.payload.appointmentDate,
            timezone: pending.payload.timezone,
          }
        : null,
    });

    const textToSpeak = reply.text.trim();
    if (!textToSpeak || !this.tts) {
      this.setPhase('listening');
      if (reply.endCall) this.close('assistant_ended');
      return;
    }

    this.sendControl({ type: 'caption', role: 'careloop', text: textToSpeak, final: true, turnId });
    this.currentSpokenText = textToSpeak;
    this.currentTurnLlmDone = true;
    this.endAfterPlayback = Boolean(reply.endCall);
    this.tts.speak(toSpeakable(textToSpeak));

    setTimeout(() => {
      if (
        !this.closed &&
        turnId === this.currentTurnId &&
        (this.phase === 'processing' || this.phase === 'speaking') &&
        this.currentTurnAudioBytes === 0
      ) {
        // Give up on this turn, and make sure its late audio is not played over the next one.
        this.currentTurnLlmDone = false;
        this.tts?.interrupt();
        this.setPhase('listening');
        if (this.endAfterPlayback) this.close('assistant_ended');
      }
    }, TTS_WATCHDOG_MS).unref();
  }

  private sendTrace(event: TraceEvent): void {
    if (event.type === 'agent') {
      this.sendControl({ type: 'trace', kind: 'agent', agent: event.agent, label: AGENT_LABELS[event.agent] });
    } else if (event.type === 'step') {
      this.sendControl({
        type: 'trace',
        kind: 'step',
        agent: event.agent,
        agentLabel: AGENT_LABELS[event.agent],
        tool: event.tool,
        ok: event.ok,
        label: event.label,
      });
    } else {
      this.sendControl({ type: 'trace', kind: 'outcome', outcome: event.outcome, label: event.label });
    }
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
    if (this.phase === 'speaking' && looksLikeEcho(trimmed, this.currentSpokenText)) return;
    // A phone call is over once CareLoop is saying goodbye. A stray "okay, bye" must not hold the line
    // open, but someone who suddenly needs help is still heard.
    if (
      this.endAfterPlayback &&
      this.identity.channel === 'PHONE' &&
      !detectEmergency(trimmed) &&
      !detectUrgentAmbiguous(trimmed)
    ) {
      return;
    }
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
    }
    // Live captions of the patient's own words, sent only to their own screen.
    this.sendControl({
      type: 'caption',
      role: 'patient',
      text: isFinal ? this.pendingUtterance : `${this.pendingUtterance} ${trimmed}`.trim(),
      final: false,
    });

    if (isFinal && speechFinal) {
      this.flushPendingUtterance();
    } else if (this.pendingUtterance) {
      // Deepgram finalizes long sentences in pieces. Interim words mean the patient is still
      // talking, so every transcript restarts the wait instead of cutting the sentence in two.
      this.restartFallbackFlush();
    }
  }

  private restartFallbackFlush(): void {
    if (this.fallbackFlushTimer) clearTimeout(this.fallbackFlushTimer);
    this.fallbackFlushTimer = setTimeout(() => {
      this.fallbackFlushTimer = null;
      this.flushPendingUtterance();
    }, UTTERANCE_FALLBACK_FLUSH_MS);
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

    this.sendControl({ type: 'caption', role: 'patient', text: utterance, final: true });
    void this.runAssistantTurn(utterance);
  }

  private interruptActiveTurn(reason: 'user_barge_in' | 'client_interrupt'): void {
    this.ttsStartedAtMs = 0;
    this.clearPlaybackEndTimer();

    if (this.turnAbort) {
      this.turnAbort.abort();
      this.turnAbort = null;
    }

    this.currentTurnId += 1;
    this.currentTurnLlmDone = false;
    this.currentTurnAudioBytes = 0;
    this.currentSpokenText = '';
    this.endAfterPlayback = false;

    this.tts?.interrupt();

    this.sendControl({
      type: 'interrupt',
      turnId: this.currentTurnId,
      reason,
    });

    if (this.phase === 'processing' || this.phase === 'speaking') {
      this.setPhase('listening');
    }
  }

  // Deepgram sends audio faster than it plays. Stay in 'speaking' until the browser has finished
  // playing it, so the patient can still interrupt during the last part of a reply.
  private finishSpeakingAfterPlayback(): void {
    this.clearPlaybackEndTimer();
    const playbackEndsAt =
      this.ttsStartedAtMs +
      this.transport.playbackDelayMs +
      this.currentTurnAudioBytes / PCM_BYTES_PER_MS;
    const remainingMs = this.currentTurnAudioBytes > 0 ? playbackEndsAt - Date.now() : 0;
    this.playbackEndTimer = setTimeout(
      () => {
        this.playbackEndTimer = null;
        if (this.closed) return;
        this.ttsStartedAtMs = 0;
        this.currentSpokenText = '';
        this.lastActivityAt = Date.now();
        if (this.endAfterPlayback) {
          this.close('assistant_ended');
          return;
        }
        this.setPhase('listening');
      },
      Math.max(0, remainingMs)
    );
  }

  private clearPlaybackEndTimer(): void {
    if (this.playbackEndTimer) {
      clearTimeout(this.playbackEndTimer);
      this.playbackEndTimer = null;
    }
  }

  private async runAssistantTurn(userText: string): Promise<void> {
    // Short replies such as "No" are below the barge-in threshold, so stop the old turn here.
    if (this.phase === 'processing' || this.phase === 'speaking') {
      this.interruptActiveTurn('user_barge_in');
    }

    const turnId = ++this.currentTurnId;
    this.turnCount += 1;
    this.resetTurn();

    const controller = new AbortController();
    this.turnAbort = controller;

    this.setPhase('processing');

    try {
      const reply = await this.supervisor.handleTurn(userText, controller.signal);

      if (this.closed || controller.signal.aborted || turnId !== this.currentTurnId) {
        return;
      }
      this.deliverReply(turnId, reply);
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
      this.sendError(
        err instanceof VoiceProviderError
          ? err.userMessage
          : 'Unable to complete that request right now. Please try speaking again.'
      );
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
    this.transport.control(payload);
  }

  private sendError(message: string): void {
    this.sendControl({ type: 'error', message });
  }

  private sendAudioFrame(turnId: number, pcmChunk: Buffer): void {
    this.transport.audio(turnId, pcmChunk);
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
    this.clearPlaybackEndTimer();
    if (this.turnAbort) {
      this.turnAbort.abort();
      this.turnAbort = null;
    }

    this.stt?.close();
    this.stt = null;
    this.tts?.close();
    this.tts = null;

    this.transport.end(reason);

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

    void this.saveCallRecord(reason);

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

  // The structured record of the call for the clinic: what was asked, what was done, what came of
  // it. The word-for-word transcript is kept only if the patient has agreed to that.
  private async saveCallRecord(reason: string): Promise<void> {
    try {
      await this.supervisor.finish();
      const record = this.supervisor.getCallRecord();
      if (this.turnCount === 0 && record.outcomes.length === 0 && record.steps.length === 0) return;

      const keepsTranscript = await Consent.exists({
        patientId: this.identity.patientId,
        consentPurpose: 'VOICE_RECORDING',
        status: 'GRANTED',
      });
      // A call that touched no particular clinic still belongs on the chart of the clinic the
      // patient is seeing.
      let clinicId: string | null = record.clinicId;
      if (!clinicId) {
        const latest = await Appointment.findOne({ patientId: this.identity.patientId })
          .sort({ appointmentDate: -1 })
          .select('clinicId')
          .lean();
        clinicId = latest ? latest.clinicId.toString() : null;
      }
      const endedAt = new Date();
      await Interaction.create({
        patientId: this.identity.patientId,
        clinicId,
        voiceSessionId: this.id,
        direction: record.direction,
        channel: this.transport.channel,
        outreachId: record.outreachId,
        startedAt: new Date(this.startedAt),
        endedAt,
        durationMs: endedAt.getTime() - this.startedAt,
        turnCount: this.turnCount,
        language: record.language,
        agents: record.agents,
        steps: record.steps.slice(0, 60),
        outcomes: record.outcomes.slice(0, 20),
        summary:
          record.outcomes.length > 0
            ? record.outcomes.map((o) => o.label).join(' · ').slice(0, 600)
            : 'Conversation only. Nothing was changed.',
        transcript: keepsTranscript ? record.transcript.slice(0, 120) : [],
        endReason: reason,
      });
    } catch (err) {
      logger.warn('Could not save the call record', {
        sessionId: this.id,
        message: err instanceof Error ? err.message : 'unknown',
      });
    }
  }
}
