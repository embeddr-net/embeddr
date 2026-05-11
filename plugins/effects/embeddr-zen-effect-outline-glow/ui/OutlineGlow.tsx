import React, { useEffect, useRef, useState } from "react";

declare const __EMBEDDR_PLUGIN__: string | undefined;

/**
 * Inset-shadow halo on the viewport edges with selectable animation mode.
 * Pure CSS box-shadow plus a single rAF loop that mutates CSS variables —
 * no canvas, no per-frame allocations, near-zero cost when active.
 */

type GlowMode = "breathing" | "static" | "rainbow" | "pulse" | "off";
type BlendMode = "screen" | "overlay" | "multiply" | "normal";

type GlowConfig = {
  mode: GlowMode;
  color: string;
  thickness: number;
  intensity: number;
  period: number;
  blend_mode: BlendMode;
  always_on_top: boolean;
};

const DEFAULT_CONFIG: GlowConfig = {
  mode: "breathing",
  color: "#00FFC8",
  thickness: 96,
  intensity: 0.45,
  period: 8,
  blend_mode: "screen",
  always_on_top: false,
};

const MODES: ReadonlySet<GlowMode> = new Set([
  "breathing",
  "static",
  "rainbow",
  "pulse",
  "off",
]);
const BLENDS: ReadonlySet<BlendMode> = new Set([
  "screen",
  "overlay",
  "multiply",
  "normal",
]);

const clamp = (v: unknown, min: number, max: number, fallback: number) => {
  if (typeof v !== "number" || Number.isNaN(v)) return fallback;
  return Math.min(max, Math.max(min, v));
};

/**
 * Compute (color, alpha) for the current animation frame given config + time.
 */
function frameValues(cfg: GlowConfig, t: number): { color: string; alpha: number } {
  if (cfg.mode === "off") {
    return { color: cfg.color, alpha: 0 };
  }

  if (cfg.mode === "static") {
    return { color: cfg.color, alpha: cfg.intensity };
  }

  if (cfg.mode === "rainbow") {
    // Cycle hue over 3× the period — feels less frantic than 1× period.
    const hue = ((t * 360) / Math.max(cfg.period * 3, 1)) % 360;
    // Subtle breathing on top of the hue cycle so it's not flat.
    const breath = (Math.sin((2 * Math.PI * t) / cfg.period) + 1) / 2;
    const alpha = cfg.intensity * (0.55 + 0.45 * breath);
    return { color: `hsl(${hue.toFixed(1)}, 90%, 60%)`, alpha };
  }

  if (cfg.mode === "pulse") {
    // Sawtooth: quick rise (10% of period) then slow squared decay. Looks
    // like a heartbeat / radar ping rather than a sine breath.
    const phase = (t % cfg.period) / cfg.period; // 0..1
    const rise = 0.1;
    const env =
      phase < rise
        ? phase / rise
        : Math.pow(1 - (phase - rise) / (1 - rise), 2);
    return { color: cfg.color, alpha: cfg.intensity * env };
  }

  // breathing (default)
  const breath = (Math.sin((2 * Math.PI * t) / cfg.period) + 1) / 2;
  const alpha = cfg.intensity * (0.3 + 0.7 * breath);
  return { color: cfg.color, alpha };
}

const OutlineGlow: React.FC<{ api?: any }> = ({ api }) => {
  const [config, setConfig] = useState<GlowConfig>(DEFAULT_CONFIG);
  const rootRef = useRef<HTMLDivElement>(null);
  const startTime = useRef(performance.now());
  const animRef = useRef<number>(0);

  // ── Lotus config wiring (mirrors GridEffect / fusion) ──
  useEffect(() => {
    const pluginName =
      typeof __EMBEDDR_PLUGIN__ !== "undefined"
        ? __EMBEDDR_PLUGIN__
        : "embeddr-zen-effect-outline-glow";

    const apply = (value: any) => {
      if (!value || typeof value !== "object") return;
      setConfig((prev) => ({
        mode:
          typeof value.mode === "string" && MODES.has(value.mode as GlowMode)
            ? (value.mode as GlowMode)
            : prev.mode,
        color:
          typeof value.color === "string" && value.color ? value.color : prev.color,
        thickness: clamp(value.thickness, 12, 320, prev.thickness),
        intensity: clamp(value.intensity, 0.05, 1.0, prev.intensity),
        period: clamp(value.period, 1, 60, prev.period),
        blend_mode:
          typeof value.blend_mode === "string" &&
          BLENDS.has(value.blend_mode as BlendMode)
            ? (value.blend_mode as BlendMode)
            : prev.blend_mode,
        always_on_top:
          typeof value.always_on_top === "boolean"
            ? value.always_on_top
            : prev.always_on_top,
      }));
    };

    if (api?.lotus?.invoke) {
      api.lotus
        .invoke("embeddr-core.config.get", {
          plugin_name: pluginName,
          config_id: "glow",
          scope: "global",
          include_capability: false,
        })
        .then((payload: any) => apply(payload?.value))
        .catch(() => undefined);
    }

    const unsub = api?.events?.on?.(
      "lotus:config-updated",
      (payload: any) => {
        if (!payload) return;
        if (payload.pluginName !== pluginName) return;
        if (payload.configId !== "glow") return;
        apply(payload.value);
      },
    );

    return () => {
      if (typeof unsub === "function") unsub();
    };
  }, [api?.events, api?.lotus]);

  // ── Animation loop: skip rAF for static/off modes (zero CPU when idle).
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    if (config.mode === "static" || config.mode === "off") {
      const { color, alpha } = frameValues(config, 0);
      root.style.setProperty("--glow-color", color);
      root.style.setProperty("--glow-alpha", alpha.toFixed(3));
      return;
    }

    const tick = () => {
      const t = (performance.now() - startTime.current) / 1000;
      const { color, alpha } = frameValues(config, t);
      root.style.setProperty("--glow-color", color);
      root.style.setProperty("--glow-alpha", alpha.toFixed(3));
      animRef.current = requestAnimationFrame(tick);
    };
    animRef.current = requestAnimationFrame(tick);
    return () => {
      if (animRef.current) cancelAnimationFrame(animRef.current);
    };
  }, [config]);

  return (
    <div
      ref={rootRef}
      className="pointer-events-none fixed inset-0"
      style={{
        boxShadow: `inset 0 0 ${config.thickness}px ${config.thickness / 2}px var(--glow-color, transparent)`,
        opacity: "var(--glow-alpha, 0)",
        mixBlendMode: config.blend_mode,
        zIndex: config.always_on_top ? 9999 : -1,
        transition: "opacity 120ms linear",
      }}
    />
  );
};

export default OutlineGlow;
