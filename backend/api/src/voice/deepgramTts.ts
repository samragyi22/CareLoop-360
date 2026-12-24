import WebSocket from 'ws';
import { env } from '../config/env';
import { toDeepgramError } from './providerErrors';

export interface DeepgramTtsCallbacks {
  onAudio: (pcmChunk: Buffer) => void;
  onFlushed: () => void;
  onError: (message: string) => void;
  onClose: (code: number, reason: string) => void;
}

export const TTS_SAMPLE_RATE = 24_000;

// Flux closes a session after 60s without a client message (NET-0004). A ping resets that timer,
// so a patient who pauses or talks for a while does not lose the call.
const PING_INTERVAL_MS = 20_000;

interface SpeechTurn {
  speechId: string | null;
  cancelled: boolean;
}

export class DeepgramTtsStream {
  private ws: WebSocket | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private closed = false;
  private readonly isFlux: boolean;
  // Turns sent to Deepgram whose audio has not finished arriving, oldest first. Audio still in
  // flight for an interrupted turn must never be played as part of the next one.
  private turns: SpeechTurn[] = [];

  constructor(private readonly callbacks: DeepgramTtsCallbacks) {
    this.isFlux = env.DEEPGRAM_TTS_MODEL.toLowerCase().startsWith('flux-');
  }

  get protocolVersion(): 'v2-flux' | 'v1-aura' {
    return this.isFlux ? 'v2-flux' : 'v1-aura';
  }

  connect(): Promise<void> {
    if (!env.DEEPGRAM_API_KEY) {
      return Promise.reject(new Error('DEEPGRAM_API_KEY is not configured'));
    }

    const params = new URLSearchParams({
      model: env.DEEPGRAM_TTS_MODEL,
      encoding: 'linear16',
      sample_rate: String(TTS_SAMPLE_RATE),
    });

    // Verified endpoints:
    // - Flux TTS (Hindi + Indian English): wss://api.deepgram.com/v2/speak
    // - Aura-2 TTS (English/EU/JP):        wss://api.deepgram.com/v1/speak
    const path = this.isFlux ? '/v2/speak' : '/v1/speak';
    const url = `wss://api.deepgram.com${path}?${params.toString()}`;

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let opened = false;
      const socket = new WebSocket(url, {
        headers: {
          Authorization: `Token ${env.DEEPGRAM_API_KEY}`,
        },
        handshakeTimeout: 10_000,
      });
      this.ws = socket;

      socket.on('open', () => {
        if (this.closed) {
          socket.close();
          return;
        }
        settled = true;
        opened = true;
        this.pingTimer = setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) socket.ping();
        }, PING_INTERVAL_MS);
        resolve();
      });

      socket.on('message', (data, isBinary) => {
        if (isBinary) {
          const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
          const current = this.turns[0];
          if (buf.length > 0 && current && !current.cancelled) {
            this.callbacks.onAudio(buf);
          }
          return;
        }

        try {
          this.handleServerMessage(JSON.parse(data.toString()) as TtsServerMessage);
        } catch {
          // Ignore non-JSON text frame
        }
      });

      socket.on('error', (err) => {
        if (!settled) {
          settled = true;
          reject(toDeepgramError(err));
          return;
        }
        if (opened) this.callbacks.onError(err.message);
      });

      socket.on('close', (code, reasonBuf) => {
        this.stopPing();
        const reason = reasonBuf.toString() || '';
        if (!settled) {
          settled = true;
          reject(toDeepgramError(new Error(`TTS closed before opening (code ${code})`)));
          return;
        }
        // A rejected handshake emits 'error' then 'close'. Only a stream that really opened can
        // "end unexpectedly"; otherwise the real cause (e.g. a 401) would be hidden.
        if (opened) this.callbacks.onClose(code, reason);
      });
    });
  }

  private handleServerMessage(msg: TtsServerMessage): void {
    if (msg.type === 'Error') {
      const text = msg.description || msg.message || 'Deepgram TTS error';
      this.callbacks.onError(msg.code ? `${msg.code}: ${text}` : text);
      return;
    }

    if (!this.isFlux) {
      // Aura v1: Metadata -> binary audio -> Flushed (end of turn audio). Clear -> Cleared.
      if (msg.type === 'Flushed') {
        this.endTurn(this.turns[0]);
      } else if (msg.type === 'Cleared') {
        this.turns = this.turns.filter((t) => !t.cancelled);
      }
      return;
    }

    // Flux v2: SpeechStarted -> binary audio -> SpeechMetadata (end of turn audio).
    // An interrupted turn ends with SpeechInterrupted instead of SpeechMetadata.
    if (msg.type === 'SpeechStarted') {
      const turn = this.turns.find((t) => t.speechId === null);
      if (turn) turn.speechId = msg.speech_id ?? null;
    } else if (msg.type === 'SpeechMetadata') {
      this.endTurn(this.findTurn(msg.speech_id));
    } else if (msg.type === 'SpeechInterrupted') {
      const turn = this.findTurn(msg.metadata?.speech_id);
      if (turn?.cancelled) this.endTurn(turn);
    }
  }

  // A turn that never produced audio has no SpeechStarted, so fall back to the oldest unstarted one.
  private findTurn(speechId: string | undefined): SpeechTurn | undefined {
    return (
      this.turns.find((t) => speechId !== undefined && t.speechId === speechId) ??
      this.turns.find((t) => t.speechId === null)
    );
  }

  private endTurn(turn: SpeechTurn | undefined): void {
    if (!turn) return;
    this.turns = this.turns.filter((t) => t !== turn);
    if (!turn.cancelled) this.callbacks.onFlushed();
  }

  // Speaks one complete assistant turn.
  speak(text: string): void {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN || !text) return;
    this.turns.push({ speechId: null, cancelled: false });
    this.ws.send(JSON.stringify({ type: 'Speak', text }));
    this.ws.send(JSON.stringify({ type: 'Flush' }));
  }

  // Cancels the turn being synthesized, if any. playback_offset is left out on purpose: it is
  // measured from the start of the session, and Flux ignores the interrupt if it does not advance.
  interrupt(): void {
    const active = this.turns.filter((t) => !t.cancelled);
    if (active.length === 0) return;
    for (const turn of active) turn.cancelled = true;
    if (!this.closed && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: this.isFlux ? 'Interrupt' : 'Clear' }));
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.stopPing();
    if (this.ws) {
      if (this.ws.readyState === WebSocket.OPEN) {
        try {
          this.ws.send(JSON.stringify({ type: 'Close' }));
        } catch {
          // Ignore send failure during close
        }
      }
      try {
        this.ws.close(1000, 'Session closed');
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
  }

  private stopPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}

interface TtsServerMessage {
  type?: string;
  code?: string;
  description?: string;
  message?: string;
  speech_id?: string;
  metadata?: { speech_id?: string };
}
