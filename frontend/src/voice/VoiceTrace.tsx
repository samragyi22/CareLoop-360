// The voice drawn the way a clinic already reads signals: a trace on ruled strip paper. The
// patient's voice is in ink, CareLoop's in green.
import { useEffect, useRef, type MutableRefObject } from 'react';

const INK = '#1d1c18';
const LEAF = '#0b5d3b';
const GRID = 'rgba(184, 174, 150, 0.45)';
const GRID_BOLD = 'rgba(184, 174, 150, 0.85)';
const STEP = 3;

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

    let width = 0;
    let height = 0;
    let points: Array<{ v: number; own: boolean }> = [];
    let phase = 0;
    let frame = 0;
    let last = 0;

    const resize = () => {
      const ratio = window.devicePixelRatio || 1;
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const count = Math.ceil(width / STEP) + 1;
      points = Array.from({ length: count }, (_, i) => points[points.length - count + i] ?? { v: 0, own: false });
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - last < 33) return;
      last = now;

      if (live) {
        const own = speakingRef.current;
        const level = own ? outLevelRef.current : micLevelRef.current;
        phase += 0.9 + level * 1.6;
        const wobble = Math.sin(phase) * 0.62 + Math.sin(phase * 2.31 + 1.1) * 0.38;
        points.push({ v: level * wobble, own });
        points.shift();
      }

      ctx.clearRect(0, 0, width, height);
      ctx.lineWidth = 1;
      for (let x = 0.5; x < width; x += 12) {
        ctx.strokeStyle = Math.round(x / 12) % 5 === 0 ? GRID_BOLD : GRID;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
      ctx.strokeStyle = GRID;
      for (let y = 0.5; y < height; y += 12) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }

      const mid = height / 2;
      const reach = height / 2 - 4;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        ctx.strokeStyle = b.own ? LEAF : INK;
        ctx.lineWidth = b.own ? 1.9 : 1.4;
        ctx.beginPath();
        ctx.moveTo((i - 1) * STEP, mid - a.v * reach);
        ctx.lineTo(i * STEP, mid - b.v * reach);
        ctx.stroke();
      }
    };
    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [live, micLevelRef, outLevelRef]);

  return <canvas ref={canvasRef} className="block h-16 w-full" aria-hidden="true" />;
}
