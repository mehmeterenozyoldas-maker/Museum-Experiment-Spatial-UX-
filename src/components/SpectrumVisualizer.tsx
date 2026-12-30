import { useEffect, useRef } from 'react';

interface SpectrumVisualizerProps {
  active: boolean;
  getSpectrum: () => Uint8Array | null;
}

export function SpectrumVisualizer({ active, getSpectrum }: SpectrumVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const drawEmpty = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      const bars = 48;
      const gap = 2;
      const bw = (canvas.width - gap * (bars - 1)) / bars;
      for (let i = 0; i < bars; i++) {
        ctx.fillRect(i * (bw + gap), canvas.height - 3, bw, 3);
      }
    };

    if (!active) {
      drawEmpty();
      return;
    }

    const timer = window.setInterval(() => {
      const data = getSpectrum();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const bars = 48;
      const gap = 2;
      const bw = (canvas.width - gap * (bars - 1)) / bars;
      for (let i = 0; i < bars; i++) {
        const bin = data ? data[Math.min(data.length - 1, i * 2)] ?? 0 : 0;
        const norm = bin / 255;
        const h = Math.max(3, norm * (canvas.height - 4));
        ctx.fillStyle = norm > 0.55 ? '#e08a47' : 'rgba(237, 240, 245, 0.55)';
        ctx.fillRect(i * (bw + gap), canvas.height - h, bw, h);
      }
    }, 85);

    return () => window.clearInterval(timer);
  }, [active, getSpectrum]);

  return (
    <canvas
      ref={canvasRef}
      width={360}
      height={44}
      aria-label="Live audio frequency spectrum"
      className="w-full h-11 rounded bg-[#0c0e12]/70 border border-white/10"
    />
  );
}
