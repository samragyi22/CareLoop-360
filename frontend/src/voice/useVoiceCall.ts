// One live call with CareLoop: microphone in, speech out, and everything the server reports about
// the call (captions, which agent is working, what it did, the booking waiting for a yes).
import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiErrorMessage } from '../services/api';
import {
  buildVoiceWsUrl,
  createVoiceSession,
  fetchVoiceStatus,
  type VoiceStatus,
} from '../services/voice.service';

export type CallState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'reconnecting'
  | 'error'
  | 'ended';

export interface CaptionLine {
  id: number;
  role: 'patient' | 'careloop';
  text: string;
  final: boolean;
}

export interface WorksheetLine {
  id: number;
  kind: 'agent' | 'step' | 'outcome';
  agent?: string;
  agentLabel?: string;
  tool?: string;
  ok?: boolean;
  label: string;
}

export interface PendingConfirmationCard {
  action: 'BOOK' | 'RESCHEDULE' | 'CANCEL';
  service: string;
  doctor: string;
  clinic: string;
  when: string;
  timezone: string;
}

// Phase-continuous linear resampler from the browser's capture rate (44.1/48kHz) to 16kHz Int16.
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
    for (let i = 0; i < channel.length; i++) sumSq += channel[i] * channel[i];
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

    // ~64ms chunks (1024 samples at 16kHz)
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
// Absorbs the synthesizer's initial burst stall so playback starts smooth and unbroken.
const INITIAL_PREBUFFER_SEC = 0.85;
// Smaller cushion if a mid-turn network stall ever drains playback completely.
const UNDERRUN_REBUFFER_SEC = 0.35;
// Never strand queued short-turn audio if turn_complete is delayed.
const BUFFER_IDLE_FLUSH_MS = 900;
const MAX_CAPTION_LINES = 60;

export function useVoiceCall(options: { onWorkflowUpdate?: () => void } = {}) {
  const [providerStatus, setProviderStatus] = useState<VoiceStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [state, setState] = useState<CallState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [noSignal, setNoSignal] = useState(false);
  const [captions, setCaptions] = useState<CaptionLine[]>([]);
  const [worksheet, setWorksheet] = useState<WorksheetLine[]>([]);
  const [confirmation, setConfirmation] = useState<PendingConfirmationCard | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [endedAt, setEndedAt] = useState<number | null>(null);
  const [direction, setDirection] = useState<'inbound' | 'outbound'>('inbound');

  // Read by the trace canvas every frame, so kept out of React state.
  const micLevelRef = useRef(0);
  const outLevelRef = useRef(0);

  const wsRef = useRef<WebSocket | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const captureCtxRef = useRef<AudioContext | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const zeroGainRef = useRef<GainNode | null>(null);
  const workletUrlRef = useRef<string | null>(null);
  const sessionReadyRef = useRef(false);
  const heardMicSignalRef = useRef(false);
  const outreachIdRef = useRef<string | undefined>(undefined);

  const playbackCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const playbackRateRef = useRef(24_000);
  const nextPlayTimeRef = useRef(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const activeTurnIdRef = useRef(0);
  const manualEndRef = useRef(false);
  const reconnectAttemptsRef = useRef(0);
  const noSignalTimerRef = useRef<number | null>(null);
  const lineIdRef = useRef(0);
  const onWorkflowUpdateRef = useRef(options.onWorkflowUpdate);
  onWorkflowUpdateRef.current = options.onWorkflowUpdate;

  // Jitter buffer for smooth, glitch-free PCM playback
  const pendingPcmChunksRef = useRef<Int16Array[]>([]);
  const pendingPcmSamplesRef = useRef(0);
  const turnPlaybackStartedRef = useRef(false);
  const pendingOddByteRef = useRef<number | null>(null);
  const bufferFlushTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    fetchVoiceStatus()
      .then((s) => active && setProviderStatus(s))
      .catch((err) => active && setStatusError(getApiErrorMessage(err, 'Unable to check whether calls are available.')));
    return () => {
      active = false;
    };
  }, []);

  // CareLoop's own voice level, sampled for the trace.
  useEffect(() => {
    if (state !== 'speaking' && state !== 'processing') {
      outLevelRef.current = 0;
      return;
    }
    let frame = 0;
    const data = new Uint8Array(256);
    const tick = () => {
      const analyser = analyserRef.current;
      if (analyser) {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        outLevelRef.current = Math.min(1, Math.sqrt(sum / data.length) * 4.5);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [state]);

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
        // already stopped
      }
    }
    activeSourcesRef.current.clear();
    nextPlayTimeRef.current = playbackCtxRef.current ? playbackCtxRef.current.currentTime : 0;
  }, []);

  const cleanupResources = useCallback(() => {
    sessionReadyRef.current = false;
    heardMicSignalRef.current = false;
    micLevelRef.current = 0;
    outLevelRef.current = 0;

    if (noSignalTimerRef.current !== null) {
      window.clearTimeout(noSignalTimerRef.current);
      noSignalTimerRef.current = null;
    }
    setNoSignal(false);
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
      for (const track of mediaStreamRef.current.getTracks()) track.stop();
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
    analyserRef.current = null;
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
      if (!turnPlaybackStartedRef.current && bufferedSec < INITIAL_PREBUFFER_SEC) return;
      if (turnPlaybackStartedRef.current && !hasActiveQueue && bufferedSec < UNDERRUN_REBUFFER_SEC) return;
    }

    if (bufferFlushTimerRef.current !== null) {
      window.clearTimeout(bufferFlushTimerRef.current);
      bufferFlushTimerRef.current = null;
    }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});

    // Coalesce all queued slices into ONE contiguous AudioBuffer to eliminate clicks and gaps.
    const audioBuffer = ctx.createBuffer(1, totalSamples, sampleRate);
    const channelData = audioBuffer.getChannelData(0);
    let offset = 0;
    for (const chunk of pendingPcmChunksRef.current) {
      for (let i = 0; i < chunk.length; i++) channelData[offset++] = chunk[i] / 0x8000;
    }
    pendingPcmChunksRef.current = [];
    pendingPcmSamplesRef.current = 0;

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(analyserRef.current ?? ctx.destination);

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

      // Drop stale audio from interrupted or previous turns.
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
      for (let i = 0; i < sampleCount; i++) int16[i] = dataView.getInt16(i * 2, true);

      pendingPcmChunksRef.current.push(int16);
      pendingPcmSamplesRef.current += sampleCount;
      flushPcmBuffer(false);

      if (bufferFlushTimerRef.current !== null) window.clearTimeout(bufferFlushTimerRef.current);
      bufferFlushTimerRef.current = window.setTimeout(() => {
        bufferFlushTimerRef.current = null;
        flushPcmBuffer(true);
      }, BUFFER_IDLE_FLUSH_MS);
    },
    [flushPcmBuffer]
  );

  const addCaption = useCallback((role: CaptionLine['role'], text: string, final: boolean) => {
    setCaptions((lines) => {
      const last = lines[lines.length - 1];
      // The patient's words arrive as they are recognised: keep rewriting the same line.
      if (last && last.role === role && !last.final) {
        return [...lines.slice(0, -1), { ...last, text, final }];
      }
      if (!text.trim()) return lines;
      return [...lines, { id: ++lineIdRef.current, role, text, final }].slice(-MAX_CAPTION_LINES);
    });
  }, []);

  const connect = useCallback(async () => {
    manualEndRef.current = false;
    setError(null);
    setNoSignal(false);
    setState(reconnectAttemptsRef.current > 0 ? 'reconnecting' : 'connecting');
    cleanupResources();

    if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') {
      setError('This browser cannot capture live audio. Please use a recent Chrome, Edge or Safari.');
      setState('error');
      return;
    }

    // Create and resume both AudioContexts inside the click, or browsers leave them suspended.
    const playbackCtx = new AudioContext();
    const captureCtx = new AudioContext();
    playbackCtxRef.current = playbackCtx;
    captureCtxRef.current = captureCtx;
    const analyser = playbackCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.connect(playbackCtx.destination);
    analyserRef.current = analyser;
    nextPlayTimeRef.current = playbackCtx.currentTime;
    void playbackCtx.resume().catch(() => {});
    void captureCtx.resume().catch(() => {});

    let sessionTicket;
    try {
      sessionTicket = await createVoiceSession(outreachIdRef.current);
    } catch (err) {
      cleanupResources();
      setError(getApiErrorMessage(err, 'Unable to start the call.'));
      setState('error');
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch {
      cleanupResources();
      setError('CareLoop needs your microphone. Allow microphone access for this site and try again.');
      setState('error');
      return;
    }
    mediaStreamRef.current = stream;

    // The worklet is wired to a muted gain node so the browser keeps pulling audio through it.
    try {
      if (captureCtx.state === 'suspended') await captureCtx.resume().catch(() => {});
      const blobUrl = URL.createObjectURL(new Blob([PCM_WORKLET_CODE], { type: 'application/javascript' }));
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
          micLevelRef.current = Math.min(1, event.data.rms * 6);
          if (event.data.rms > 0.008 && !heardMicSignalRef.current) {
            heardMicSignalRef.current = true;
            setNoSignal(false);
          }
        }
        if (event.data.pcm && sessionReadyRef.current && wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(event.data.pcm);
        }
      };
      source.connect(worklet);
      worklet.connect(zeroGain);
      zeroGain.connect(captureCtx.destination);
    } catch (err) {
      cleanupResources();
      setError(err instanceof Error ? `Could not start the microphone: ${err.message}` : 'Could not start the microphone.');
      setState('error');
      return;
    }

    const ws = new WebSocket(buildVoiceWsUrl(sessionTicket.wsPath));
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    // The single-use ticket is sent as the first message, never in the URL.
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', ticket: sessionTicket.ticket }));

    ws.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) {
        schedulePcmPlayback(event.data);
        return;
      }
      let msg: Record<string, any>;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }

      switch (msg.type) {
        case 'ready': {
          reconnectAttemptsRef.current = 0;
          sessionReadyRef.current = true;
          if (typeof msg.outputSampleRate === 'number') playbackRateRef.current = msg.outputSampleRate;
          if (captureCtxRef.current?.state === 'suspended') void captureCtxRef.current.resume().catch(() => {});
          if (playbackCtxRef.current?.state === 'suspended') void playbackCtxRef.current.resume().catch(() => {});
          setDirection(msg.direction === 'outbound' ? 'outbound' : 'inbound');
          setStartedAt((t) => t ?? Date.now());
          setState('listening');
          if (noSignalTimerRef.current !== null) window.clearTimeout(noSignalTimerRef.current);
          noSignalTimerRef.current = window.setTimeout(() => {
            if (sessionReadyRef.current && !heardMicSignalRef.current) setNoSignal(true);
          }, 6000);
          break;
        }
        case 'state': {
          if (typeof msg.turnId === 'number' && msg.turnId > activeTurnIdRef.current) {
            activeTurnIdRef.current = msg.turnId;
          }
          if (msg.state === 'disconnected') break; // the close handler decides what this means
          setState(msg.state as CallState);
          // A reply got through, so an error from an earlier turn no longer applies.
          if (msg.state === 'speaking') setError(null);
          break;
        }
        case 'interrupt':
          if (typeof msg.turnId === 'number') {
            activeTurnIdRef.current = Math.max(activeTurnIdRef.current, msg.turnId);
          }
          stopPlayback();
          setState('listening');
          break;
        case 'turn_complete':
          flushPcmBuffer(true);
          turnPlaybackStartedRef.current = false;
          break;
        case 'caption':
          if (typeof msg.text === 'string' && (msg.role === 'patient' || msg.role === 'careloop')) {
            addCaption(msg.role, msg.text, Boolean(msg.final));
          }
          break;
        case 'trace':
          setWorksheet((lines) =>
            [
              ...lines,
              {
                id: ++lineIdRef.current,
                kind: msg.kind,
                agent: msg.agent,
                agentLabel: msg.agentLabel ?? (msg.kind === 'agent' ? msg.label : undefined),
                tool: msg.tool,
                ok: msg.ok,
                label: msg.label ?? '',
              } as WorksheetLine,
            ].slice(-40)
          );
          break;
        case 'workflow_update':
          setConfirmation(msg.confirmation ?? null);
          onWorkflowUpdateRef.current?.();
          break;
        case 'error':
          if (msg.message) setError(msg.message);
          break;
        default:
          break;
      }
    };

    ws.onerror = () => setError('The connection to CareLoop dropped.');

    ws.onclose = (event) => {
      if (manualEndRef.current) return;
      const retryable = event.code !== 1000 && event.code !== 4001;
      if (retryable && reconnectAttemptsRef.current < MAX_RECONNECT_ATTEMPTS) {
        reconnectAttemptsRef.current += 1;
        setState('reconnecting');
        cleanupResources();
        window.setTimeout(() => {
          if (!manualEndRef.current) void connect();
        }, 1200);
        return;
      }
      // Let the goodbye finish playing before the microphone and speakers are released.
      const remainingMs = playbackCtxRef.current
        ? Math.max(0, (nextPlayTimeRef.current - playbackCtxRef.current.currentTime) * 1000)
        : 0;
      window.setTimeout(() => {
        cleanupResources();
        setConfirmation(null);
        setEndedAt(Date.now());
        setState('ended');
        onWorkflowUpdateRef.current?.();
      }, Math.min(remainingMs + 150, 8000));
    };
  }, [addCaption, cleanupResources, flushPcmBuffer, schedulePcmPlayback, stopPlayback]);

  // Starts a call. Pass the id of a ringing clinic call to answer that one.
  const start = useCallback(
    (outreachId?: string) => {
      outreachIdRef.current = outreachId;
      reconnectAttemptsRef.current = 0;
      setCaptions([]);
      setWorksheet([]);
      setConfirmation(null);
      setStartedAt(null);
      setEndedAt(null);
      void connect();
    },
    [connect]
  );

  const end = useCallback(() => {
    manualEndRef.current = true;
    reconnectAttemptsRef.current = 0;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify({ type: 'end' }));
      } catch {
        // ignore
      }
    }
    cleanupResources();
    setConfirmation(null);
    setEndedAt(Date.now());
    setState('ended');
    onWorkflowUpdateRef.current?.();
  }, [cleanupResources]);

  const interrupt = useCallback(() => {
    stopPlayback();
    activeTurnIdRef.current += 1;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'interrupt' }));
    }
    setState('listening');
  }, [stopPlayback]);

  const reset = useCallback(() => {
    setCaptions([]);
    setWorksheet([]);
    setError(null);
    setStartedAt(null);
    setEndedAt(null);
    setState('idle');
  }, []);

  const isActive =
    state === 'connecting' ||
    state === 'listening' ||
    state === 'processing' ||
    state === 'speaking' ||
    state === 'reconnecting';

  return {
    providerStatus,
    statusError,
    state,
    isActive,
    error,
    noSignal,
    captions,
    worksheet,
    confirmation,
    startedAt,
    endedAt,
    direction,
    micLevelRef,
    outLevelRef,
    start,
    end,
    interrupt,
    reset,
  };
}

export type VoiceCall = ReturnType<typeof useVoiceCall>;
