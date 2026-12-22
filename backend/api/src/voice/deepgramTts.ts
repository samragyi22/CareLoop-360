import WebSocket from 'ws';
import { env } from '../config/env';

export interface DeepgramTtsCallbacks {
  onAudio: (pcmChunk: Buffer) => void;
  onFlushed: () => void;
  onError: (message: string) => void;
  onClose: (code: number, reason: string) => void;
}

export const TTS_SAMPLE_RATE = 24_000;

export class DeepgramTtsStream {
  private ws: WebSocket | null = null;
  private closed = false;
  private readonly isFlux: boolean;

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
        resolve();
      });

      socket.on('message', (data, isBinary) => {
        if (isBinary) {
          const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
          if (buf.length > 0) {
            this.callbacks.onAudio(buf);
          }
          return;
        }

        try {
          const msg = JSON.parse(data.toString()) as {
            type?: string;
            description?: string;
            message?: string;
          };

          if (this.isFlux) {
            // Flux v2 (/v2/speak) emits: SpeechStarted -> Flushed (command ack) -> binary audio -> SpeechMetadata (end of turn audio).
            if (msg.type === 'SpeechMetadata') {
              this.callbacks.onFlushed();
            } else if (msg.type === 'Error') {
              this.callbacks.onError(msg.description || msg.message || 'Deepgram TTS error');
            }
          } else {
            // Aura v1 (/v1/speak) emits: Metadata -> binary audio -> Flushed (end of turn audio).
            if (msg.type === 'Flushed') {
              this.callbacks.onFlushed();
            } else if (msg.type === 'Error') {
              this.callbacks.onError(msg.description || msg.message || 'Deepgram TTS error');
            }
          }
        } catch {
          // Ignore non-JSON text frame
        }
      });

      socket.on('error', (err) => {
        const msg = err instanceof Error ? err.message : 'Deepgram TTS connection error';
        if (!settled) {
          settled = true;
          reject(new Error(msg));
          return;
        }
        this.callbacks.onError(msg);
      });

      socket.on('close', (code, reasonBuf) => {
        const reason = reasonBuf.toString() || '';
        if (!settled) {
          settled = true;
          reject(new Error(`Deepgram TTS closed before opening (code ${code})`));
          return;
        }
        this.callbacks.onClose(code, reason);
      });
    });
  }

  sendText(text: string): void {
    if (!this.closed && this.ws && this.ws.readyState === WebSocket.OPEN && text.length > 0) {
      this.ws.send(JSON.stringify({ type: 'Speak', text }));
    }
  }

  flush(): void {
    if (!this.closed && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'Flush' }));
    }
  }

  interrupt(elapsedPlaybackMs = 0): void {
    if (!this.closed && this.ws && this.ws.readyState === WebSocket.OPEN) {
      if (this.isFlux) {
        this.ws.send(
          JSON.stringify({
            type: 'Interrupt',
            playback_offset: {
              type: 'time_ms',
              value: Math.max(0, Math.round(elapsedPlaybackMs)),
            },
          })
        );
      } else {
        this.ws.send(JSON.stringify({ type: 'Clear' }));
      }
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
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
}
