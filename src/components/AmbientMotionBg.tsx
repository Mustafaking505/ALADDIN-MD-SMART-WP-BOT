import React, { useEffect, useRef } from "react";

interface NodeParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
}

export const AmbientMotionBg: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;
    let lastDraw = 0;
    let gridOffset = 0;
    let particles: NodeParticle[] = [];

    const buildParticles = (w: number, h: number) => {
      const targetCount = Math.min(38, Math.max(18, Math.floor((w * h) / 45000)));
      const next: NodeParticle[] = [];
      for (let i = 0; i < targetCount; i++) {
        next.push({
          x: Math.random() * w,
          y: Math.random() * h,
          vx: (Math.random() - 0.5) * 0.48,
          vy: (Math.random() - 0.5) * 0.42 - 0.1,
          radius: 1.5 + Math.random() * 1.9,
          alpha: 0.44 + Math.random() * 0.46,
        });
      }
      particles = next;
    };

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildParticles(width, height);
    };

    resize();
    window.addEventListener("resize", resize, { passive: true });

    const drawFrame = (ts: number) => {
      rafId = window.requestAnimationFrame(drawFrame);
      if (document.hidden) return;
      if (ts - lastDraw < 33) return; // ~30fps cap for zero scroll jank
      lastDraw = ts;

      ctx.clearRect(0, 0, width, height);

      // Drifting cyber grid lines
      gridOffset = (gridOffset + 0.28) % 64;
      ctx.strokeStyle = "rgba(16, 185, 129, 0.095)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = gridOffset; x < width; x += 64) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      }
      for (let y = gridOffset; y < height; y += 64) {
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
      }
      ctx.stroke();

      // Constellation particles
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        if (p.x < -10) p.x = width + 10;
        if (p.x > width + 10) p.x = -10;
        if (p.y < -10) p.y = height + 10;
        if (p.y > height + 10) p.y = -10;

        ctx.fillStyle = `rgba(52, 211, 153, ${p.alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Connecting nodes
      ctx.lineWidth = 1;
      const maxDistSq = 165 * 165;
      for (let i = 0; i < particles.length; i++) {
        const a = particles[i];
        for (let j = i + 1; j < particles.length; j++) {
          const b = particles[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < maxDistSq) {
            const alpha = (1 - distSq / maxDistSq) * 0.28;
            ctx.strokeStyle = `rgba(32, 201, 151, ${alpha.toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }
    };

    rafId = window.requestAnimationFrame(drawFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-0 opacity-95"
    />
  );
};
