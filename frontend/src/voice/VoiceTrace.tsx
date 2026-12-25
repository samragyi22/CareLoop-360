// The conversation drawn as a row of bars that grow with the voice, newest at the right. The
// patient speaks in apricot and CareLoop in white, the same two colours as their speech bubbles.
import { useEffect, useRef, type MutableRefObject } from 'react';

const PATIENT = '#ffb48f';
const CARELOOP = '#ffffff';
const BAR = 5;
const STEP = 10;
const BAR_EVERY_MS = 85;
const QUIET = 0.04;

export function VoiceTrace({
  micLevelRef,
  outLevelRef,
  speaking,
  live,
}: {
  micLevelRef: MutableRefObject<number>;
  outLevelRef: MutableRefObject<number>;
  speaking: boolean;
  live: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const speakingRef = useRef(speaking);
  speakingRef.current = speaking;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = 0;
    let height = 0;
    let bars: Array<{ v: number; own: boolean }> = [];
    let loudest = 0;
    let lastBar = performance.now();
    let frame = 0;

    const resize = () => {
      const ratio = window.devicePixelRatio || 1;
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const count = Math.ceil(width / STEP) + 2;
      bars = Array.from({ length: count }, (_, i) => bars[bars.length - count + i] ?? { v: 0, own: false });
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);

      if (live) {
        const own = speakingRef.current;
        // Each bar keeps the loudest moment since the one before it, so no word is missed.
        loudest = Math.max(loudest, own ? outLevelRef.current : micLevelRef.current);
        if (now - lastBar >= BAR_EVERY_MS) {
          bars.push({ v: loudest, own });
          bars.shift();
          loudest = 0;
          lastBar = now;
        }
      }

      const slide = live && smooth ? Math.min(1, (now - lastBar) / BAR_EVERY_MS) * STEP : 0;
      const mid = height / 2;
      ctx.clearRect(0, 0, width, height);
      ctx.lineCap = 'round';
      ctx.lineWidth = BAR;
      bars.forEach((bar, i) => {
        const x = i * STEP - slide;
        const quiet = bar.v < QUIET;
        const reach = quiet ? 0 : (bar.v ** 0.75 * (height - BAR * 2)) / 2;
        // Older speech fades towards the left.
        ctx.globalAlpha = (0.3 + 0.7 * (i / bars.length)) * (quiet ? 0.5 : 1);
        ctx.strokeStyle = bar.own || quiet ? CARELOOP : PATIENT;
        ctx.beginPath();
        ctx.moveTo(x, mid - reach);
        ctx.lineTo(x, mid + reach + 0.01);
        ctx.stroke();
      });
      ctx.globalAlpha = 1;
    };
    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [live, micLevelRef, outLevelRef]);

  return <canvas ref={canvasRef} className="block h-24 w-full" aria-hidden="true" />;
}
