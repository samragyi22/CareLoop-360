import WebSocket from 'ws';
import { env } from '../config/env';
import { toDeepgramError } from './providerErrors';

export interface SttTranscriptEvent {
  transcript: string;
  isFinal: boolean;
  speechFinal: boolean;
}

export interface DeepgramSttCallbacks {
  onOpen: () => void;
  onTranscript: (event: SttTranscriptEvent) => void;
  onUtteranceEnd: () => void;
  onError: (message: string) => void;
  onClose: (code: number, reason: string) => void;
}

// Deepgram closes an idle stream after ~12s and recommends a KeepAlive every 3-5s.
const KEEP_ALIVE_INTERVAL_MS = 4_000;

export class DeepgramSttStream {
  private ws: WebSocket | null = null;
  private keepAliveTimer: NodeJS.Timeout | null = null;
  private closed = false;

  // A browser sends 16 kHz PCM; a phone line carries 8 kHz mu-law, which Deepgram reads directly.
  constructor(
    private readonly callbacks: DeepgramSttCallbacks,
    private readonly preferredLanguage = 'en',
    private readonly audio: { encoding: 'linear16' | 'mulaw'; sampleRate: number } = {
      encoding: 'linear16',
      sampleRate: 16_000,
    }
  ) {}

  connect(): Promise<void> {
    if (!env.DEEPGRAM_API_KEY) {
      return Promise.reject(new Error('DEEPGRAM_API_KEY is not configured'));
    }

    const params = new URLSearchParams({
      model: env.DEEPGRAM_STT_MODEL,
      language: 'multi',
      encoding: this.audio.encoding,
      sample_rate: String(this.audio.sampleRate),
      channels: '1',
      interim_results: 'true',
      punctuate: 'true',
      smart_format: 'true',
      // 300ms split dates such as "December twenty / sixth" into two separate requests.
      endpointing: '500',
      utterance_end_ms: '1000',
    });

    // Bias multilingual Nova-3 detection toward Hindi and English without forcing translation.
    const hints = this.preferredLanguage.toLowerCase().startsWith('hi')
      ? ['hi', 'en']
      : ['en', 'hi'];
    for (const hint of hints) {
      params.append('language_hint', hint);
    }
    // Boost brand recognition in English/Hindi code-switched speech.
    params.append('keyterm', 'CareLoop');

    const url = `wss://api.deepgram.com/v1/listen?${params.toString()}`;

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
        this.keepAliveTimer = setInterval(() => {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({ type: 'KeepAlive' }));
          }
        }, KEEP_ALIVE_INTERVAL_MS);
        this.callbacks.onOpen();
        resolve();
      });

      socket.on('message', (data) => {
        try {
          const payload = JSON.parse(data.toString()) as {
            type?: string;
            is_final?: boolean;
            speech_final?: boolean;
            channel?: {
              alternatives?: Array<{ transcript?: string }>;
            };
          };

          if (payload.type === 'UtteranceEnd') {
            this.callbacks.onUtteranceEnd();
            return;
          }

          if (payload.type === 'Results') {
            const transcript = payload.channel?.alternatives?.[0]?.transcript ?? '';
            if (transcript.trim().length > 0) {
              this.callbacks.onTranscript({
                transcript,
                isFinal: Boolean(payload.is_final),
                speechFinal: Boolean(payload.speech_final),
              });
            }
          }
        } catch {
          // Ignore malformed non-JSON control messages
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
        this.stopKeepAlive();
        const reason = reasonBuf.toString() || '';
        if (!settled) {
          settled = true;
          reject(toDeepgramError(new Error(`STT closed before opening (code ${code})`)));
          return;
        }
        // A rejected handshake emits 'error' then 'close'. Only a stream that really opened can
        // "end unexpectedly"; otherwise the real cause (e.g. a 401) would be hidden.
        if (opened) this.callbacks.onClose(code, reason);
      });
    });
  }

  sendAudio(chunk: Buffer): void {
    if (!this.closed && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(chunk);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.stopKeepAlive();
    if (this.ws) {
      if (this.ws.readyState === WebSocket.OPEN) {
        try {
          this.ws.send(JSON.stringify({ type: 'CloseStream' }));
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

  private stopKeepAlive(): void {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }
}
