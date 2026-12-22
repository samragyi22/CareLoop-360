import { Hand, Mic, MicOff, PhoneOff, Radio, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StatusPill, type BadgeTone } from '../components/StatusPill';
import { getApiErrorMessage } from '../services/api';
import {
  buildVoiceWsUrl,
  createVoiceSession,
  fetchVoiceStatus,
  type VoiceStatus,
} from '../services/voice.service';

type VoiceState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'reconnecting'
  | 'error'
  | 'disconnected';

const STATE_META: Record<VoiceState, { label: string; tone: BadgeTone; hint: string }> = {
  idle: {
    label: 'Idle',
    tone: 'neutral',
    hint: 'Click "Talk to CareLoop" to start a live voice conversation.',
  },
  connecting: {
    label: 'Connecting',
    tone: 'info',
    hint: 'Requesting microphone access and opening live voice session...',
  },
  listening: {
    label: 'Listening',
    tone: 'ok',
    hint: 'Speak naturally in English or Hindi. Pause briefly when you finish.',
  },
  processing: {
    label: 'Processing',
    tone: 'warn',
    hint: 'CareLoop is preparing a spoken response...',
  },
  speaking: {
    label: 'Speaking',
    tone: 'info',
    hint: 'CareLoop is speaking. Speak or press Interrupt to stop playback.',
  },
  reconnecting: {
    label: 'Reconnecting',
    tone: 'warn',
    hint: 'Connection interrupted. Attempting to reconnect...',
  },
  error: {
    label: 'Error',
    tone: 'error',
    hint: 'Voice session encountered an error.',
  },
  disconnected: {
    label: 'Disconnected',
    tone: 'neutral',
    hint: 'Voice session ended. Start a new session whenever you are ready.',
  },
};

// Phase-continuous linear resampler from browser AudioContext rate (44.1/48kHz) -> 16kHz Int16 PCM.
const PCM_WORKLET_CODE = `
class Pcm16Downsampler extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.buffer = [];
    this.phase = 0;
    this.prevSample = 0;
    this.rmsTick = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) return true;
    const channel = input[0];
    const ratio = sampleRate / this.targetRate;

    let sumSq = 0;
    for (let i = 0; i < channel.length; i++) {
      sumSq += channel[i] * channel[i];
    }
    const rms = Math.sqrt(sumSq / channel.length);

    let pos = this.phase;
    while (pos < channel.length) {
      let sample;
      if (pos < 0) {
        sample = this.prevSample;
      } else {
        const i0 = Math.floor(pos);
        const i1 = i0 + 1 < channel.length ? i0 + 1 : i0;
        const frac = pos - i0;
        sample = channel[i0] * (1 - frac) + channel[i1] * frac;
      }
      const clamped = Math.max(-1, Math.min(1, sample));
      this.buffer.push(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
      pos += ratio;
    }
    this.phase = pos - channel.length;
    this.prevSample = channel[channel.length - 1];

    // Emit ~64ms chunks (1024 samples @ 16kHz = 2048 bytes)
    while (this.buffer.length >= 1024) {
      const chunk = new Int16Array(this.buffer.splice(0, 1024));
      this.port.postMessage({ pcm: chunk.buffer, rms }, [chunk.buffer]);
    }

    this.rmsTick++;
    if (this.rmsTick >= 6) {
      this.rmsTick = 0;
      this.port.postMessage({ rms });
    }
    return true;
  }
}
registerProcessor('pcm16-downsampler', Pcm16Downsampler);
`;

const MAX_RECONNECT_ATTEMPTS = 2;
// Absorbs Deepgram Flux v2's measured burst stall (~764ms) so playback starts smooth and unbroken.
const INITIAL_PREBUFFER_SEC = 0.85;
// Smaller catch-up cushion if a mid-turn network stall ever drains playback completely.
const UNDERRUN_REBUFFER_SEC = 0.35;
// Never strand queued short-turn audio if turn_complete is delayed.
const BUFFER_IDLE_FLUSH_MS = 900;

export function VoiceAssistantCard({
  onWorkflowUpdate,
}: {
  onWorkflowUpdate?: () => void;
} = {}) {
  const [providerStatus, setProviderStatus] = useState<VoiceStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [micActive, setMicActive] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [noSignalWarning, setNoSignalWarning] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const captureCtxRef = useRef<AudioContext | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const zeroGainRef = useRef<GainNode | null>(null);
  const workletUrlRef = useRef<string | null>(null);
  const sessionReadyRef = useRef<boolean>(false);
  const heardMicSignalRef = useRef<boolean>(false);

  const playbackCtxRef = useRef<AudioContext | null>(null);
  const playbackRateRef = useRef<number>(24_000);
  const nextPlayTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const activeTurnIdRef = useRef<number>(0);
  const manualEndRef = useRef<boolean>(false);
  const reconnectAttemptsRef = useRef<number>(0);
  const onWorkflowUpdateRef = useRef(onWorkflowUpdate);
  onWorkflowUpdateRef.current = onWorkflowUpdate;
  const noSignalTimerRef = useRef<number | null>(null);

  // Jitter buffer state for smooth, glitch-free PCM playback
  const pendingPcmChunksRef = useRef<Int16Array[]>([]);
  const pendingPcmSamplesRef = useRef<number>(0);
  const turnPlaybackStartedRef = useRef<boolean>(false);
  const pendingOddByteRef = useRef<number | null>(null);
  const bufferFlushTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    fetchVoiceStatus()
      .then((s) => {
        if (active) setProviderStatus(s);
      })
      .catch((err) => {
        if (active) setStatusError(getApiErrorMessage(err, 'Unable to check voice readiness.'));
      });
    return () => {
      active = false;
    };
  }, []);

  const stopPlayback = useCallback(() => {
    if (bufferFlushTimerRef.current !== null) {
      window.clearTimeout(bufferFlushTimerRef.current);
      bufferFlushTimerRef.current = null;
    }
    pendingPcmChunksRef.current = [];
    pendingPcmSamplesRef.current = 0;
    pendingOddByteRef.current = null;
    turnPlaybackStartedRef.current = false;

    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Already stopped
      }
    }
    activeSourcesRef.current.clear();
    if (playbackCtxRef.current) {
      nextPlayTimeRef.current = playbackCtxRef.current.currentTime;
    } else {
      nextPlayTimeRef.current = 0;
    }
  }, []);

  const cleanupResources = useCallback(() => {
    sessionReadyRef.current = false;
    heardMicSignalRef.current = false;

    if (noSignalTimerRef.current !== null) {
      window.clearTimeout(noSignalTimerRef.current);
      noSignalTimerRef.current = null;
    }
    setNoSignalWarning(false);

    stopPlayback();

    if (workletNodeRef.current) {
      try {
        workletNodeRef.current.port.onmessage = null;
        workletNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      workletNodeRef.current = null;
    }

    if (zeroGainRef.current) {
      try {
        zeroGainRef.current.disconnect();
      } catch {
        // ignore
      }
      zeroGainRef.current = null;
    }

    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }

    if (captureCtxRef.current) {
      void captureCtxRef.current.close().catch(() => {});
      captureCtxRef.current = null;
    }

    if (workletUrlRef.current) {
      URL.revokeObjectURL(workletUrlRef.current);
      workletUrlRef.current = null;
    }

    if (playbackCtxRef.current) {
      void playbackCtxRef.current.close().catch(() => {});
      playbackCtxRef.current = null;
    }

    if (wsRef.current) {
      try {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onerror = null;
        wsRef.current.onclose = null;
        wsRef.current.close(1000, 'Client cleanup');
      } catch {
        // ignore
      }
      wsRef.current = null;
    }

    setMicActive(false);
    setMicLevel(0);
  }, [stopPlayback]);

  useEffect(() => {
    return () => {
      manualEndRef.current = true;
      cleanupResources();
    };
  }, [cleanupResources]);

  const flushPcmBuffer = useCallback((force = false) => {
    const ctx = playbackCtxRef.current;
    if (!ctx) return;
    const totalSamples = pendingPcmSamplesRef.current;
    if (totalSamples <= 0) return;

    const sampleRate = playbackRateRef.current;
    const bufferedSec = totalSamples / sampleRate;
    const now = ctx.currentTime;
    const hasActiveQueue = nextPlayTimeRef.current > now + 0.02;

    if (!force) {
      if (!turnPlaybackStartedRef.current && bufferedSec < INITIAL_PREBUFFER_SEC) {
        return;
      }
      if (turnPlaybackStartedRef.current && !hasActiveQueue && bufferedSec < UNDERRUN_REBUFFER_SEC) {
        return;
      }
    }

    if (bufferFlushTimerRef.current !== null) {
      window.clearTimeout(bufferFlushTimerRef.current);
      bufferFlushTimerRef.current = null;
    }

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    // Coalesce all queued Int16 slices into ONE contiguous AudioBuffer to eliminate clicks/gaps.
    const audioBuffer = ctx.createBuffer(1, totalSamples, sampleRate);
    const channelData = audioBuffer.getChannelData(0);
    let offset = 0;
    for (const chunk of pendingPcmChunksRef.current) {
      for (let i = 0; i < chunk.length; i++) {
        channelData[offset++] = chunk[i] / 0x8000;
      }
    }
    pendingPcmChunksRef.current = [];
    pendingPcmSamplesRef.current = 0;

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const startAt = hasActiveQueue ? nextPlayTimeRef.current : now + 0.06;
    nextPlayTimeRef.current = startAt + audioBuffer.duration;
    turnPlaybackStartedRef.current = true;

    activeSourcesRef.current.add(source);
    source.onended = () => {
      activeSourcesRef.current.delete(source);
      source.disconnect();
    };
    source.start(startAt);
  }, []);

  const schedulePcmPlayback = useCallback(
    (frameBuffer: ArrayBuffer) => {
      if (frameBuffer.byteLength <= 4) return;
      const view = new DataView(frameBuffer);
      const frameTurnId = view.getUint32(0, true);

      // Drop stale audio packets from interrupted/previous turns.
      if (frameTurnId < activeTurnIdRef.current) return;
      if (frameTurnId > activeTurnIdRef.current) {
        activeTurnIdRef.current = frameTurnId;
        pendingPcmChunksRef.current = [];
        pendingPcmSamplesRef.current = 0;
        pendingOddByteRef.current = null;
        turnPlaybackStartedRef.current = false;
      }

      const rawBytes = new Uint8Array(frameBuffer, 4);
      let combined: Uint8Array;
      if (pendingOddByteRef.current !== null) {
        combined = new Uint8Array(1 + rawBytes.length);
        combined[0] = pendingOddByteRef.current;
        combined.set(rawBytes, 1);
        pendingOddByteRef.current = null;
      } else {
        combined = rawBytes;
      }

      let usableLength = combined.length;
      if (usableLength % 2 === 1) {
        pendingOddByteRef.current = combined[usableLength - 1];
        usableLength -= 1;
      }
      if (usableLength <= 0) return;

      const sampleCount = usableLength / 2;
      const int16 = new Int16Array(sampleCount);
      const dataView = new DataView(combined.buffer, combined.byteOffset, usableLength);
      for (let i = 0; i < sampleCount; i++) {
        int16[i] = dataView.getInt16(i * 2, true);
      }

      pendingPcmChunksRef.current.push(int16);
      pendingPcmSamplesRef.current += sampleCount;

      flushPcmBuffer(false);

      if (bufferFlushTimerRef.current !== null) {
        window.clearTimeout(bufferFlushTimerRef.current);
      }
      bufferFlushTimerRef.current = window.setTimeout(() => {
        bufferFlushTimerRef.current = null;
        flushPcmBuffer(true);
      }, BUFFER_IDLE_FLUSH_MS);
    },
    [flushPcmBuffer]
  );

  const startSession = useCallback(async () => {
    manualEndRef.current = false;
    setErrorMsg(null);
    setNoSignalWarning(false);
    setVoiceState(reconnectAttemptsRef.current > 0 ? 'reconnecting' : 'connecting');

    cleanupResources();

    if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') {
      setErrorMsg('Your browser does not support real-time AudioWorklet microphone capture.');
      setVoiceState('error');
      return;
    }

    // Create & resume BOTH AudioContexts immediately in the user-gesture call stack
    // so Chromium/Edge/Safari never leave captureCtx silently suspended.
    const playbackCtx = new AudioContext();
    const captureCtx = new AudioContext();
    playbackCtxRef.current = playbackCtx;
    captureCtxRef.current = captureCtx;
    nextPlayTimeRef.current = playbackCtx.currentTime;
    void playbackCtx.resume().catch(() => {});
    void captureCtx.resume().catch(() => {});

    let sessionTicket;
    try {
      sessionTicket = await createVoiceSession();
    } catch (err) {
      cleanupResources();
      setErrorMsg(getApiErrorMessage(err, 'Unable to start voice session.'));
      setVoiceState('error');
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch {
      cleanupResources();
      setErrorMsg('Microphone permission is required to talk to CareLoop.');
      setVoiceState('error');
      return;
    }

    mediaStreamRef.current = stream;
    setMicActive(true);

    // Ensure AudioWorklet graph is initialized BEFORE streaming, connected to a muted
    // GainNode -> destination so Chromium/Edge ALWAYS pulls process() every quantum.
    try {
      if (captureCtx.state === 'suspended') {
        await captureCtx.resume().catch(() => {});
      }

      const blob = new Blob([PCM_WORKLET_CODE], { type: 'application/javascript' });
      const blobUrl = URL.createObjectURL(blob);
      workletUrlRef.current = blobUrl;

      await captureCtx.audioWorklet.addModule(blobUrl);
      const source = captureCtx.createMediaStreamSource(stream);
      const worklet = new AudioWorkletNode(captureCtx, 'pcm16-downsampler');
      const zeroGain = captureCtx.createGain();
      zeroGain.gain.value = 0;

      workletNodeRef.current = worklet;
      zeroGainRef.current = zeroGain;

      worklet.port.onmessage = (event: MessageEvent<{ pcm?: ArrayBuffer; rms?: number }>) => {
        if (typeof event.data.rms === 'number') {
          const scaled = Math.min(1, event.data.rms * 6);
          setMicLevel(scaled);
          if (event.data.rms > 0.008) {
            heardMicSignalRef.current = true;
            setNoSignalWarning(false);
          }
        }
        if (
          event.data.pcm &&
          sessionReadyRef.current &&
          wsRef.current &&
          wsRef.current.readyState === WebSocket.OPEN
        ) {
          wsRef.current.send(event.data.pcm);
        }
      };

      source.connect(worklet);
      worklet.connect(zeroGain);
      zeroGain.connect(captureCtx.destination);
    } catch (err) {
      cleanupResources();
      setErrorMsg(
        err instanceof Error
          ? `Audio capture initialization failed: ${err.message}`
          : 'Audio capture initialization failed.'
      );
      setVoiceState('error');
      return;
    }

    const wsUrl = buildVoiceWsUrl(sessionTicket.wsPath);
    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    ws.onopen = () => {
      // Authenticate immediately via single-use ticket (never placed in URL).
      ws.send(JSON.stringify({ type: 'auth', ticket: sessionTicket.ticket }));
    };

    ws.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) {
        schedulePcmPlayback(event.data);
        return;
      }

      try {
        const msg = JSON.parse(String(event.data)) as {
          type?: string;
          state?: VoiceState;
          turnId?: number;
          outputSampleRate?: number;
          message?: string;
        };

        if (msg.type === 'ready') {
          reconnectAttemptsRef.current = 0;
          sessionReadyRef.current = true;
          if (typeof msg.outputSampleRate === 'number') {
            playbackRateRef.current = msg.outputSampleRate;
          }
          if (captureCtxRef.current?.state === 'suspended') {
            void captureCtxRef.current.resume().catch(() => {});
          }
          if (playbackCtxRef.current?.state === 'suspended') {
            void playbackCtxRef.current.resume().catch(() => {});
          }
          setVoiceState('listening');

          if (noSignalTimerRef.current !== null) {
            window.clearTimeout(noSignalTimerRef.current);
          }
          noSignalTimerRef.current = window.setTimeout(() => {
            if (sessionReadyRef.current && !heardMicSignalRef.current) {
              setNoSignalWarning(true);
            }
          }, 4500);
        } else if (msg.type === 'state' && msg.state) {
          if (typeof msg.turnId === 'number' && msg.turnId > activeTurnIdRef.current) {
            activeTurnIdRef.current = msg.turnId;
          }
          setVoiceState(msg.state);
        } else if (msg.type === 'interrupt') {
          if (typeof msg.turnId === 'number') {
            activeTurnIdRef.current = Math.max(activeTurnIdRef.current, msg.turnId);
          }
          stopPlayback();
          setVoiceState('listening');
        } else if (msg.type === 'turn_complete') {
          flushPcmBuffer(true);
          turnPlaybackStartedRef.current = false;
        } else if (msg.type === 'workflow_update') {
          onWorkflowUpdateRef.current?.();
        } else if (msg.type === 'error' && msg.message) {
          setErrorMsg(msg.message);
          setVoiceState('error');
        }
      } catch {
        // Ignore malformed control payload
      }
    };

    ws.onerror = () => {
      setErrorMsg('WebSocket connection error.');
      setVoiceState('error');
    };

    ws.onclose = (event) => {
      if (manualEndRef.current) {
        cleanupResources();
        setVoiceState('disconnected');
        return;
      }

      const retryable = event.code !== 1000 && event.code !== 4001;
      if (retryable && reconnectAttemptsRef.current < MAX_RECONNECT_ATTEMPTS) {
        reconnectAttemptsRef.current += 1;
        setVoiceState('reconnecting');
        cleanupResources();
        window.setTimeout(() => {
          if (!manualEndRef.current) {
            void startSession();
          }
        }, 1200);
        return;
      }

      cleanupResources();
      setVoiceState((prev) => (prev === 'error' ? 'error' : 'disconnected'));
    };
  }, [cleanupResources, flushPcmBuffer, schedulePcmPlayback, stopPlayback]);

  const endSession = useCallback(() => {
    manualEndRef.current = true;
    reconnectAttemptsRef.current = 0;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify({ type: 'end' }));
      } catch {
        // ignore
      }
    }
    cleanupResources();
    setVoiceState('disconnected');
  }, [cleanupResources]);

  const handleInterrupt = useCallback(() => {
    stopPlayback();
    activeTurnIdRef.current += 1;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'interrupt' }));
    }
    setVoiceState('listening');
  }, [stopPlayback]);

  const meta = STATE_META[voiceState];
  const isActive =
    voiceState === 'connecting' ||
    voiceState === 'listening' ||
    voiceState === 'processing' ||
    voiceState === 'speaking' ||
    voiceState === 'reconnecting';
  const configured = providerStatus?.configured ?? false;

  const ringScale = voiceState === 'listening' ? 1 + micLevel * 0.35 : 1;

  return (
    <section
      aria-label="CareLoop live voice coordination"
      className="rounded-2xl border border-teal-200 bg-white p-6 shadow-sm"
    >
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div className="flex items-start gap-4">
          <div className="relative flex h-14 w-14 shrink-0 items-center justify-center">
            {voiceState === 'listening' && (
              <span
                aria-hidden="true"
                className="absolute inset-0 rounded-full bg-teal-400/25 transition-transform duration-75"
                style={{ transform: `scale(${ringScale})` }}
              />
            )}
            <div
              className={`relative flex h-12 w-12 items-center justify-center rounded-full text-white ${
                voiceState === 'speaking'
                  ? 'bg-sky-700'
                  : voiceState === 'processing'
                    ? 'bg-amber-600'
                    : voiceState === 'error'
                      ? 'bg-red-600'
                      : isActive
                        ? 'bg-teal-700'
                        : 'bg-slate-700'
              }`}
            >
              {voiceState === 'speaking' ? (
                <Radio className="h-5 w-5" />
              ) : isActive && !micActive ? (
                <WifiOff className="h-5 w-5" />
              ) : micActive ? (
                <Mic className="h-5 w-5" />
              ) : (
                <MicOff className="h-5 w-5" />
              )}
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900">Talk to CareLoop</h2>
              <StatusPill label={meta.label} tone={meta.tone} />
              {micActive && <StatusPill label="Mic Active" tone="ok" />}
            </div>
            <p className="text-sm text-slate-600">{meta.hint}</p>
            {micActive && (
              <div className="flex items-center gap-2 pt-1">
                <span className="text-[11px] font-medium text-slate-500">Mic level</span>
                <div className="h-1.5 w-32 overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full rounded-full bg-teal-600 transition-all duration-75"
                    style={{ width: `${Math.round(micLevel * 100)}%` }}
                  />
                </div>
              </div>
            )}
            {providerStatus && (
              <p className="text-xs text-slate-500">
                Languages:{' '}
                {providerStatus.supportedLanguages.includes('hi')
                  ? 'English & Hindi (code-switching)'
                  : 'English only (current TTS model)'}
                . Administrative coordination only — not medical advice.
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {!isActive ? (
            <button
              type="button"
              disabled={!configured}
              onClick={() => void startSession()}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              <Mic className="h-4 w-4" />
              Talk to CareLoop
            </button>
          ) : (
            <>
              {(voiceState === 'speaking' || voiceState === 'processing') && (
                <button
                  type="button"
                  onClick={handleInterrupt}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-sm font-medium text-amber-900 hover:bg-amber-100"
                >
                  <Hand className="h-4 w-4" />
                  Interrupt
                </button>
              )}
              <button
                type="button"
                onClick={endSession}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-red-700"
              >
                <PhoneOff className="h-4 w-4" />
                End Call
              </button>
            </>
          )}
        </div>
      </div>

      {noSignalWarning && voiceState === 'listening' && (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          No microphone audio level detected yet. Please check that the correct microphone is
          selected and not muted in your browser or OS settings.
        </p>
      )}

      {statusError && (
        <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
          {statusError}
        </p>
      )}

      {providerStatus && !providerStatus.configured && (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          Live voice is currently unavailable because the backend server is missing required
          provider credentials: <strong>{providerStatus.missingProviders.join(', ')}</strong>.
        </p>
      )}

      {errorMsg && (
        <p
          role="alert"
          className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
        >
          {errorMsg}
        </p>
      )}
    </section>
  );
}
