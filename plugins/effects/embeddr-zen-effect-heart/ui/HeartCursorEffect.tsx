import React, { useEffect, useRef } from "react";

const MAX_PARTICLES = 180;
const HEART_COLORS = ["#ff7ab6", "#ff9dd7", "#ff4fa3", "#ffd1e8"];

const HeartCursorEffect: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<
    Array<{
      x: number;
      y: number;
      vx: number;
      vy: number;
      life: number;
      size: number;
      hue: string;
    }>
  >([]);
  const lastSpawnRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * ratio);
      canvas.height = Math.floor(window.innerHeight * ratio);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    };

    const spawn = (x: number, y: number, burst = false) => {
      const count = burst ? 10 : 2;
      for (let i = 0; i < count; i += 1) {
        if (particlesRef.current.length >= MAX_PARTICLES) {
          particlesRef.current.shift();
        }
        const angle = Math.random() * Math.PI * 2;
        const speed = burst ? 0.8 + Math.random() * 1.6 : 0.4 + Math.random() * 0.8;
        particlesRef.current.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - (burst ? 0.6 : 0.2),
          life: burst ? 1.1 : 0.8,
          size: burst ? 10 + Math.random() * 6 : 8 + Math.random() * 4,
          hue: HEART_COLORS[Math.floor(Math.random() * HEART_COLORS.length)],
        });
      }
    };

    const onMove = (event: MouseEvent) => {
      const now = performance.now();
      if (now - lastSpawnRef.current < 30) return;
      lastSpawnRef.current = now;
      spawn(event.clientX, event.clientY, false);
    };

    const onClick = (event: MouseEvent) => {
      spawn(event.clientX, event.clientY, true);
    };

    const drawHeart = (x: number, y: number, size: number, color: string, alpha: number) => {
      const topCurveHeight = size * 0.3;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x, y + topCurveHeight);
      ctx.bezierCurveTo(x, y, x - size / 2, y, x - size / 2, y + topCurveHeight);
      ctx.bezierCurveTo(
        x - size / 2,
        y + (size + topCurveHeight) / 2,
        x,
        y + (size + topCurveHeight) / 2,
        x,
        y + size
      );
      ctx.bezierCurveTo(
        x,
        y + (size + topCurveHeight) / 2,
        x + size / 2,
        y + (size + topCurveHeight) / 2,
        x + size / 2,
        y + topCurveHeight
      );
      ctx.bezierCurveTo(x + size / 2, y, x, y, x, y + topCurveHeight);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    const tick = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const next: typeof particlesRef.current = [];
      for (const particle of particlesRef.current) {
        particle.x += particle.vx;
        particle.y += particle.vy;
        particle.vy += 0.01;
        particle.life -= 0.012;
        if (particle.life > 0) {
          next.push(particle);
          drawHeart(particle.x, particle.y, particle.size, particle.hue, particle.life);
        }
      }
      particlesRef.current = next;
      rafRef.current = requestAnimationFrame(tick);
    };

    const styleId = "embeddr-heart-cursor-style";
    const existing = document.getElementById(styleId);
    if (!existing) {
      const cursorSvg = "<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 32 32'><g transform='rotate(135 16 16)'><path fill='#ff7ab6' d='M16 28s-8-5.5-8-12a5 5 0 0 1 8-3.3A5 5 0 0 1 24 16c0 6.5-8 12-8 12z'/><path fill='#ff4fa3' d='M16 28l-2.2-4.4 2.2 1.2 2.2-1.2z'/></g></svg>";
      const cursorUrl = `url("data:image/svg+xml;utf8,${encodeURIComponent(cursorSvg)}") 8 8, auto`;
      const style = document.createElement("style");
      style.id = styleId;
      style.textContent = `
        .embeddr, .embeddr * { cursor: ${cursorUrl}; }
        body, body * { cursor: ${cursorUrl}; }
      `;
      document.head.appendChild(style);
    }

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mousedown", onClick);
    rafRef.current = requestAnimationFrame(tick);

    return () => {
      window.removeEventListener("resize", resize);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mousedown", onClick);
      const style = document.getElementById(styleId);
      if (style) style.remove();
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none fixed inset-0 z-[70]"
    />
  );
};

export default HeartCursorEffect;
