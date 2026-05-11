import React, { useRef, useEffect, useCallback, useState } from "react";

declare const __EMBEDDR_PLUGIN__: string | undefined;

interface GridNode {
  x: number;
  y: number;
  baseAlpha: number;
  alpha: number;
  pulsePhase: number;
  pulseSpeed: number;
}

type GridConfig = {
  dot_spacing: number;
  dot_radius: number;
  mouse_radius: number;
  base_brightness: number;
  saturation: number;
  lightness: number;
  show_connections: boolean;
  show_glow: boolean;
};

const DEFAULT_CONFIG: GridConfig = {
  dot_spacing: 32,
  dot_radius: 1.2,
  mouse_radius: 200,
  base_brightness: 0.25,
  saturation: 0.7,
  lightness: 0.55,
  show_connections: true,
  show_glow: true,
};

const clampNumber = (
  value: unknown,
  min: number,
  max: number,
  fallback: number,
) => {
  if (typeof value !== "number" || Number.isNaN(value)) return fallback;
  return Math.min(max, Math.max(min, value));
};

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0,
    g = 0,
    b = 0;
  if (h < 60) {
    r = c; g = x; b = 0;
  } else if (h < 120) {
    r = x; g = c; b = 0;
  } else if (h < 180) {
    r = 0; g = c; b = x;
  } else if (h < 240) {
    r = 0; g = x; b = c;
  } else if (h < 300) {
    r = x; g = 0; b = c;
  } else {
    r = c; g = 0; b = x;
  }
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

const GridEffect: React.FC<{ api?: any }> = ({ api }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mouseRef = useRef({ x: -1000, y: -1000 });
  const nodesRef = useRef<GridNode[]>([]);
  const animRef = useRef<number>(0);
  const sizeRef = useRef({ w: 0, h: 0 });
  const [config, setConfig] = useState<GridConfig>(DEFAULT_CONFIG);

  // --- Config from Lotus ---
  useEffect(() => {
    const pluginName =
      typeof __EMBEDDR_PLUGIN__ !== "undefined"
        ? __EMBEDDR_PLUGIN__
        : "embeddr-zen-effect-grid";

    const applyConfig = (value: any) => {
      if (!value || typeof value !== "object") return;
      setConfig((prev) => ({
        ...prev,
        dot_spacing: clampNumber(value.dot_spacing, 16, 80, prev.dot_spacing),
        dot_radius: clampNumber(value.dot_radius, 0.5, 3, prev.dot_radius),
        mouse_radius: clampNumber(
          value.mouse_radius,
          50,
          500,
          prev.mouse_radius,
        ),
        base_brightness: clampNumber(
          value.base_brightness,
          0.05,
          0.6,
          prev.base_brightness,
        ),
        saturation: clampNumber(value.saturation, 0, 1, prev.saturation),
        lightness: clampNumber(value.lightness, 0.2, 0.8, prev.lightness),
        show_connections:
          typeof value.show_connections === "boolean"
            ? value.show_connections
            : prev.show_connections,
        show_glow:
          typeof value.show_glow === "boolean"
            ? value.show_glow
            : prev.show_glow,
      }));
    };

    if (api?.lotus?.invoke) {
      api.lotus
        .invoke("embeddr-core.config.get", {
          plugin_name: pluginName,
          config_id: "config",
          scope: "global",
          include_capability: false,
        })
        .then((payload: any) => applyConfig(payload?.value))
        .catch(() => undefined);
    }

    const unsub = api?.events?.on?.(
      "lotus:config-updated",
      (payload: any) => {
        if (!payload) return;
        if (payload.pluginName !== pluginName) return;
        if (payload.configId !== "config") return;
        applyConfig(payload.value);
      },
    );

    return () => {
      if (typeof unsub === "function") unsub();
    };
  }, [api?.events, api?.lotus]);

  // --- Init grid nodes ---
  const initNodes = useCallback(
    (w: number, h: number) => {
      const nodes: GridNode[] = [];
      const cols = Math.ceil(w / config.dot_spacing) + 1;
      const rows = Math.ceil(h / config.dot_spacing) + 1;

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          nodes.push({
            x: c * config.dot_spacing,
            y: r * config.dot_spacing,
            baseAlpha: 0.12 + Math.random() * 0.08,
            alpha: 0,
            pulsePhase: Math.random() * Math.PI * 2,
            pulseSpeed: 0.2 + Math.random() * 0.4,
          });
        }
      }
      nodesRef.current = nodes;
    },
    [config.dot_spacing],
  );

  // --- Draw loop ---
  const draw = useCallback(
    (time: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const { w, h } = sizeRef.current;
      ctx.clearRect(0, 0, w, h);

      const mx = mouseRef.current.x;
      const my = mouseRef.current.y;
      const t = time * 0.001;

      for (const node of nodesRef.current) {
        const dx = node.x - mx;
        const dy = node.y - my;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const proximity = Math.max(0, 1 - dist / config.mouse_radius);

        const pulse =
          Math.sin(t * node.pulseSpeed + node.pulsePhase) * 0.5 + 0.5;
        const targetAlpha =
          node.baseAlpha + proximity * 0.75 + pulse * 0.06;
        node.alpha += (targetAlpha - node.alpha) * 0.1;

        const angle = Math.atan2(dy, dx);
        const hueFromMouse = ((angle * 180) / Math.PI + 360) % 360;
        const hueFromPos = ((node.x + node.y) * 0.3 + t * 15) % 360;
        const hue = hueFromPos * (1 - proximity) + hueFromMouse * proximity;

        const activeSat =
          config.base_brightness * 0.3 + proximity * config.saturation;
        const activeLit =
          config.base_brightness +
          proximity * (config.lightness - config.base_brightness);
        const [r, g, b] = hslToRgb(hue, activeSat, activeLit);

        // Glow
        if (config.show_glow && proximity > 0.1) {
          const glowSize = config.dot_radius + proximity * 8;
          const gradient = ctx.createRadialGradient(
            node.x,
            node.y,
            0,
            node.x,
            node.y,
            glowSize,
          );
          gradient.addColorStop(
            0,
            `rgba(${r}, ${g}, ${b}, ${node.alpha * 0.4})`,
          );
          gradient.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
          ctx.fillStyle = gradient;
          ctx.fillRect(
            node.x - glowSize,
            node.y - glowSize,
            glowSize * 2,
            glowSize * 2,
          );
        }

        // Dot
        ctx.beginPath();
        ctx.arc(
          node.x,
          node.y,
          config.dot_radius + proximity * 1.8,
          0,
          Math.PI * 2,
        );
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${node.alpha})`;
        ctx.fill();

        // Connection lines
        if (config.show_connections && proximity > 0.3) {
          for (const other of nodesRef.current) {
            if (other === node) continue;
            const odx = other.x - mx;
            const ody = other.y - my;
            const odist = Math.sqrt(odx * odx + ody * ody);
            const oprox = Math.max(0, 1 - odist / config.mouse_radius);
            if (oprox < 0.3) continue;

            const ndx = other.x - node.x;
            const ndy = other.y - node.y;
            const ndist = Math.sqrt(ndx * ndx + ndy * ndy);
            if (ndist > config.dot_spacing * 1.5) continue;

            const midAngle = Math.atan2(
              (node.y + other.y) / 2 - my,
              (node.x + other.x) / 2 - mx,
            );
            const lineHue = ((midAngle * 180) / Math.PI + 360) % 360;
            const [lr, lg, lb] = hslToRgb(
              lineHue,
              config.saturation * 0.8,
              config.lightness,
            );

            ctx.beginPath();
            ctx.moveTo(node.x, node.y);
            ctx.lineTo(other.x, other.y);
            ctx.strokeStyle = `rgba(${lr}, ${lg}, ${lb}, ${proximity * oprox * 0.15})`;
            ctx.lineWidth = 0.5;
            ctx.stroke();
          }
        }
      }

      animRef.current = requestAnimationFrame(draw);
    },
    [config],
  );

  // --- Setup canvas, events, animation ---
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.scale(dpr, dpr);
      sizeRef.current = { w, h };
      initNodes(w, h);
    };

    const handleMouse = (e: MouseEvent) => {
      mouseRef.current = { x: e.clientX, y: e.clientY };
    };

    const handleLeave = () => {
      mouseRef.current = { x: -1000, y: -1000 };
    };

    resize();
    window.addEventListener("resize", resize);
    document.addEventListener("mousemove", handleMouse);
    document.addEventListener("mouseleave", handleLeave);
    animRef.current = requestAnimationFrame(draw);

    return () => {
      window.removeEventListener("resize", resize);
      document.removeEventListener("mousemove", handleMouse);
      document.removeEventListener("mouseleave", handleLeave);
      cancelAnimationFrame(animRef.current);
    };
  }, [draw, initNodes]);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none fixed inset-0"
      style={{
        maskImage:
          "linear-gradient(to bottom, black 70%, transparent 100%)",
        WebkitMaskImage:
          "linear-gradient(to bottom, black 70%, transparent 100%)",
      }}
    />
  );
};

export default GridEffect;
