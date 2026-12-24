// How a call's audio and events reach the person: a browser tab or a phone line. The session
// speaks one language (24 kHz PCM out, control events) and each transport translates it.
import WebSocket from 'ws';
import { TTS_SAMPLE_RATE } from './deepgramTts';

export interface CallTransport {
  readonly channel: 'BROWSER_VOICE' | 'PHONE';
  // What the patient's audio arrives as, for speech recognition.
  readonly inputAudio: { encoding: 'linear16' | 'mulaw'; sampleRate: number };
  // How long the far end waits before it starts playing a reply.
  readonly playbackDelayMs: number;
  readonly open: boolean;
  control(payload: Record<string, unknown>): void;
  audio(turnId: number, pcm: Buffer): void;
  end(reason: string): void;
}

export class BrowserTransport implements CallTransport {
  readonly channel = 'BROWSER_VOICE' as const;
  readonly inputAudio = { encoding: 'linear16' as const, sampleRate: 16_000 };
  // The page buffers about 0.85s before playing, so short gaps in the stream are never heard.
  readonly playbackDelayMs = 900;

  constructor(private readonly ws: WebSocket) {}

  get open(): boolean {
    return this.ws.readyState === WebSocket.OPEN;
  }

  control(payload: Record<string, unknown>): void {
    if (this.open) this.ws.send(JSON.stringify(payload));
  }

  audio(turnId: number, pcm: Buffer): void {
    if (!this.open) return;
    const frame = Buffer.allocUnsafe(4 + pcm.length);
    frame.writeUInt32LE(turnId >>> 0, 0);
    pcm.copy(frame, 4);
    this.ws.send(frame, { binary: true });
  }

  end(reason: string): void {
    if (this.ws.readyState !== WebSocket.OPEN && this.ws.readyState !== WebSocket.CONNECTING) return;
    try {
      this.ws.send(JSON.stringify({ type: 'state', state: 'disconnected', reason }));
      this.ws.close(1000, 'Session ended');
    } catch {
      // already closing
    }
  }
}

// --- Phone line (Twilio Media Streams): 8 kHz G.711 mu-law, base64 in JSON messages ---

const MULAW_BIAS = 0x84;
const MULAW_CLIP = 32_635;

export function linearToMulaw(input: number): number {
  let sample = input;
  const sign = sample < 0 ? 0x80 : 0;
  if (sample < 0) sample = -sample;
  if (sample > MULAW_CLIP) sample = MULAW_CLIP;
  sample += MULAW_BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (sample & mask) === 0 && exponent > 0; mask >>= 1) exponent -= 1;
  const mantissa = (sample >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

// Turns the synthesizer's 24 kHz 16-bit PCM into 8 kHz mu-law. Chunks arrive cut at arbitrary
// bytes, so half a sample or part of a group of three is carried over to the next chunk.
export class PcmToPhoneAudio {
  private readonly ratio = TTS_SAMPLE_RATE / 8_000;
  private oddByte: number | null = null;
  private pending: number[] = [];

  reset(): void {
    this.oddByte = null;
    this.pending = [];
  }

  convert(chunk: Buffer): Buffer {
    let bytes = chunk;
    if (this.oddByte !== null) {
      bytes = Buffer.concat([Buffer.from([this.oddByte]), chunk]);
      this.oddByte = null;
    }
    if (bytes.length % 2 === 1) {
      this.oddByte = bytes[bytes.length - 1];
      bytes = bytes.subarray(0, bytes.length - 1);
    }
    const out: number[] = [];
    for (let i = 0; i < bytes.length; i += 2) {
      this.pending.push(bytes.readInt16LE(i));
      if (this.pending.length === this.ratio) {
        // Averaging each group is a simple low-pass: enough to keep speech clean at 8 kHz.
        const mean = this.pending.reduce((sum, s) => sum + s, 0) / this.ratio;
        out.push(linearToMulaw(Math.round(mean)));
        this.pending = [];
      }
    }
    return Buffer.from(out);
  }
}

// 100ms of phone audio per message keeps each one small.
const PHONE_FRAME_BYTES = 800;

export class PhoneTransport implements CallTransport {
  readonly channel = 'PHONE' as const;
  readonly inputAudio = { encoding: 'mulaw' as const, sampleRate: 8_000 };
  // The carrier plays audio as it arrives.
  readonly playbackDelayMs = 150;
  private readonly converter = new PcmToPhoneAudio();
  private turnId = -1;

  constructor(
    private readonly ws: WebSocket,
    private readonly streamSid: string
  ) {}

  get open(): boolean {
    return this.ws.readyState === WebSocket.OPEN;
  }

  private send(message: Record<string, unknown>): void {
    if (this.open) this.ws.send(JSON.stringify({ ...message, streamSid: this.streamSid }));
  }

  // A phone has no screen: captions and worksheet events are dropped. The one event that matters
  // is an interruption, which must stop audio the carrier has already queued.
  control(payload: Record<string, unknown>): void {
    if (payload.type === 'interrupt') {
      this.converter.reset();
      this.send({ event: 'clear' });
    }
  }

  audio(turnId: number, pcm: Buffer): void {
    if (turnId !== this.turnId) {
      this.turnId = turnId;
      this.converter.reset();
    }
    const phoneAudio = this.converter.convert(pcm);
    for (let i = 0; i < phoneAudio.length; i += PHONE_FRAME_BYTES) {
      this.send({
        event: 'media',
        media: { payload: phoneAudio.subarray(i, i + PHONE_FRAME_BYTES).toString('base64') },
      });
    }
  }

  // Closing the stream ends the <Connect>, and with nothing after it the call hangs up.
  end(): void {
    if (this.ws.readyState !== WebSocket.OPEN && this.ws.readyState !== WebSocket.CONNECTING) return;
    try {
      this.ws.close(1000, 'Call ended');
    } catch {
      // already closing
    }
  }
}
