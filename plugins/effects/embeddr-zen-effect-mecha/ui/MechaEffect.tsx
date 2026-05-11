import React, { useEffect, useMemo, useRef, useState } from "react";

declare const __EMBEDDR_PLUGIN__: string | undefined;

type PanelRect = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

type MechaConfig = {
  line_color: string;
  accent_color: string;
  line_opacity: number;
  accent_opacity: number;
  line_width: number;
  grid_spacing: number;
  show_grid: boolean;
  show_panel_links: boolean;
  show_frame: boolean;
};

const DEFAULT_CONFIG: MechaConfig = {
  line_color: "var(--mecha-line, #f4f4f4)",
  accent_color: "var(--mecha-accent, #ff8a00)",
  line_opacity: 0.45,
  accent_opacity: 0.7,
  line_width: 1.2,
  grid_spacing: 72,
  show_grid: true,
  show_panel_links: true,
  show_frame: true,
};

const clampNumber = (value: unknown, min: number, max: number, fallback: number) => {
  if (typeof value !== "number" || Number.isNaN(value)) return fallback;
  return Math.min(max, Math.max(min, value));
};

const normalizeHexColor = (value: string) => {
  const trimmed = value.trim();
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed)) return trimmed;
  if (/^0x[0-9a-f]{6}$/i.test(trimmed)) return `#${trimmed.slice(2)}`;
  return null;
};

const resolveColor = (value: unknown, fallback: string) => {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  if (
    trimmed.startsWith("var(") ||
    trimmed.startsWith("rgb") ||
    trimmed.startsWith("hsl") ||
    trimmed.startsWith("oklch") ||
    trimmed.startsWith("oklab")
  ) {
    return trimmed;
  }
  const normalized = normalizeHexColor(trimmed);
  return normalized ?? fallback;
};

const measureSafeAreaInsets = () => {
  if (typeof window === "undefined") {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
  const el = document.createElement("div");
  el.style.position = "fixed";
  el.style.top = "0";
  el.style.left = "0";
  el.style.width = "0";
  el.style.height = "0";
  el.style.paddingTop = "env(safe-area-inset-top)";
  el.style.paddingRight = "env(safe-area-inset-right)";
  el.style.paddingBottom = "env(safe-area-inset-bottom)";
  el.style.paddingLeft = "env(safe-area-inset-left)";
  document.body.appendChild(el);
  const style = window.getComputedStyle(el);
  const toNumber = (value: string) => {
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const inset = {
    top: toNumber(style.paddingTop),
    right: toNumber(style.paddingRight),
    bottom: toNumber(style.paddingBottom),
    left: toNumber(style.paddingLeft),
  };
  document.body.removeChild(el);
  return inset;
};

const applyCommandBarInset = (
  viewport: { width: number; height: number },
  base: { top: number; right: number; bottom: number; left: number },
) => {
  if (typeof document === "undefined") return base;
  const commandBar = document.getElementById("embeddr-command-bar");
  if (!commandBar) return base;
  const rect = commandBar.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return base;

  const padding = 6;
  let top = base.top;
  let bottom = base.bottom;

  if (rect.top <= base.top + 4 && rect.bottom > base.top) {
    top = Math.max(top, rect.bottom + padding);
  }

  if (rect.bottom >= viewport.height - base.bottom - 4 && rect.top < viewport.height - base.bottom) {
    bottom = Math.max(bottom, viewport.height - rect.top + padding);
  }

  return {
    ...base,
    top,
    bottom,
  };
};

const toRect = (panel: any): PanelRect | null => {
  const pos = panel?.position;
  const size = panel?.size;
  if (!pos || !size) return null;
  if (typeof pos.x !== "number" || typeof pos.y !== "number") return null;
  if (typeof size.width !== "number" || typeof size.height !== "number") return null;
  return {
    id: panel.id || panel.componentId || panel.title || Math.random().toString(36),
    x: pos.x,
    y: pos.y,
    width: size.width,
    height: size.height,
  };
};

const MechaEffect: React.FC<{ api?: any }> = ({ api }) => {
  const getPanelsRef = useRef<null | (() => any[])>(null);
  const gridIdRef = useRef(`mecha-grid-${Math.random().toString(36).slice(2, 8)}`);
  const [panels, setPanels] = useState<PanelRect[]>([]);
  const [config, setConfig] = useState<MechaConfig>(DEFAULT_CONFIG);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window === "undefined" ? 0 : window.innerWidth,
    height: typeof window === "undefined" ? 0 : window.innerHeight,
  }));
  const [safeArea, setSafeArea] = useState({ top: 0, right: 0, bottom: 0, left: 0 });

  useEffect(() => {
    getPanelsRef.current = api?.utils?.getPanels || null;
  }, [api?.utils?.getPanels]);

  useEffect(() => {
    const pluginName = __EMBEDDR_PLUGIN__ || "embeddr-zen-effect-mecha";

    const applyConfig = (value: any) => {
      if (!value || typeof value !== "object") return;
      setConfig((prev) => ({
        ...prev,
        line_color: resolveColor(value.line_color, prev.line_color),
        accent_color: resolveColor(value.accent_color, prev.accent_color),
        line_opacity: clampNumber(value.line_opacity, 0, 1, prev.line_opacity),
        accent_opacity: clampNumber(value.accent_opacity, 0, 1, prev.accent_opacity),
        line_width: clampNumber(value.line_width, 0.5, 4, prev.line_width),
        grid_spacing: clampNumber(value.grid_spacing, 24, 200, prev.grid_spacing),
        show_grid:
          typeof value.show_grid === "boolean" ? value.show_grid : prev.show_grid,
        show_panel_links:
          typeof value.show_panel_links === "boolean"
            ? value.show_panel_links
            : prev.show_panel_links,
        show_frame:
          typeof value.show_frame === "boolean" ? value.show_frame : prev.show_frame,
      }));
    };

    const readConfig = () => {
      if (api?.lotus?.invoke) {
        api.lotus
          .invoke("embeddr-core.config.get", {
            plugin_name: pluginName,
            config_id: "mecha",
            scope: "global",
            include_capability: false,
          })
          .then((payload: any) => applyConfig(payload?.value))
          .catch(() => undefined);
        return;
      }
    };

    readConfig();

    const unsub = api?.events?.on?.(
      "lotus:config-updated",
      (payload: any) => {
        if (!payload) return;
        if (payload.pluginName !== pluginName) return;
        if (payload.configId !== "mecha") return;
        applyConfig(payload.value);
      },
    );

    return () => {
      if (typeof unsub === "function") unsub();
    };
  }, [api?.events, api?.lotus, api?.utils?.backendUrl, api?.utils?.getApiKey]);

  useEffect(() => {
    const updateViewport = () => {
      const nextViewport = {
        width: window.innerWidth,
        height: window.innerHeight,
      };
      const baseSafe = measureSafeAreaInsets();
      setViewport(nextViewport);
      setSafeArea(applyCommandBarInset(nextViewport, baseSafe));
    };

    updateViewport();
    const interval = window.setInterval(updateViewport, 320);
    window.addEventListener("resize", updateViewport);
    window.addEventListener("orientationchange", updateViewport);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("resize", updateViewport);
      window.removeEventListener("orientationchange", updateViewport);
    };
  }, []);

  useEffect(() => {
    const updatePanels = () => {
      const getPanels = getPanelsRef.current;
      if (!getPanels) return;
      const nextPanels = (getPanels() || [])
        .filter((panel: any) => !panel.isMinimized && !panel.isBackdrop)
        .map(toRect)
        .filter(Boolean) as PanelRect[];
      setPanels(nextPanels);
    };

    updatePanels();
    const interval = window.setInterval(updatePanels, 240);
    return () => window.clearInterval(interval);
  }, []);

  const gridBounds = useMemo(() => {
    const width = Math.max(0, viewport.width - safeArea.left - safeArea.right);
    const height = Math.max(0, viewport.height - safeArea.top - safeArea.bottom);
    return {
      width,
      height,
      x: safeArea.left,
      y: safeArea.top,
    };
  }, [safeArea, viewport.height, viewport.width]);

  const framePaths = useMemo(() => {
    if (!config.show_frame) return [] as string[];
    const inset = 12;
    const notch = 26;
    const left = safeArea.left + inset;
    const right = viewport.width - safeArea.right - inset;
    const top = safeArea.top + inset;
    const bottom = viewport.height - safeArea.bottom - inset;
    if (right <= left || bottom <= top) return [] as string[];
    return [
      `M ${left} ${top + notch} L ${left} ${top} L ${left + notch} ${top}`,
      `M ${right - notch} ${top} L ${right} ${top} L ${right} ${top + notch}`,
      `M ${left} ${bottom - notch} L ${left} ${bottom} L ${left + notch} ${bottom}`,
      `M ${right - notch} ${bottom} L ${right} ${bottom} L ${right} ${bottom - notch}`,
      `M ${left + notch * 1.4} ${top} L ${right - notch * 1.4} ${top}`,
      `M ${left + notch * 1.4} ${bottom} L ${right - notch * 1.4} ${bottom}`,
    ];
  }, [config.show_frame, safeArea, viewport.height, viewport.width]);

  const panelLinks = useMemo(() => {
    if (!config.show_panel_links) return [] as Array<{
      id: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }>;
    const maxLinks = 48;
    const edgeInset = 8;
    const results: Array<{ id: string; x1: number; y1: number; x2: number; y2: number }> = [];

    for (const panel of panels) {
      if (results.length >= maxLinks) break;
      if (panel.width <= 0 || panel.height <= 0) continue;
      const centerX = panel.x + panel.width / 2;
      const centerY = panel.y + panel.height / 2;
      const edges = [
        {
          dist: panel.x - safeArea.left,
          x1: panel.x,
          y1: centerY,
          x2: safeArea.left + edgeInset,
          y2: centerY,
        },
        {
          dist: viewport.width - safeArea.right - (panel.x + panel.width),
          x1: panel.x + panel.width,
          y1: centerY,
          x2: viewport.width - safeArea.right - edgeInset,
          y2: centerY,
        },
        {
          dist: panel.y - safeArea.top,
          x1: centerX,
          y1: panel.y,
          x2: centerX,
          y2: safeArea.top + edgeInset,
        },
        {
          dist: viewport.height - safeArea.bottom - (panel.y + panel.height),
          x1: centerX,
          y1: panel.y + panel.height,
          x2: centerX,
          y2: viewport.height - safeArea.bottom - edgeInset,
        },
      ];

      const best = edges
        .filter((edge) => edge.dist >= 0)
        .sort((a, b) => a.dist - b.dist)[0];
      if (!best) continue;
      results.push({ id: panel.id, x1: best.x1, y1: best.y1, x2: best.x2, y2: best.y2 });
    }

    return results;
  }, [config.show_panel_links, panels, safeArea, viewport.height, viewport.width]);

  return (
    <div className="pointer-events-none fixed inset-0">
      <svg
        width={viewport.width}
        height={viewport.height}
        viewBox={`0 0 ${viewport.width} ${viewport.height}`}
        className="h-full w-full"
        preserveAspectRatio="none"
      >
        <defs>
          <pattern
            id={gridIdRef.current}
            width={config.grid_spacing}
            height={config.grid_spacing}
            patternUnits="userSpaceOnUse"
          >
            <path
              d={`M ${config.grid_spacing} 0 L 0 0 0 ${config.grid_spacing}`}
              fill="none"
              stroke={config.line_color}
              strokeWidth={config.line_width}
              strokeOpacity={config.line_opacity * 0.2}
            />
          </pattern>
        </defs>

        {config.show_grid && gridBounds.width > 0 && gridBounds.height > 0 && (
          <rect
            x={gridBounds.x}
            y={gridBounds.y}
            width={gridBounds.width}
            height={gridBounds.height}
            fill={`url(#${gridIdRef.current})`}
          />
        )}

        {framePaths.map((path, index) => (
          <path
            key={`frame-${index}`}
            d={path}
            fill="none"
            stroke={config.line_color}
            strokeWidth={config.line_width}
            strokeOpacity={config.line_opacity}
          />
        ))}

        {panelLinks.map((line) => (
          <g key={`link-${line.id}-${line.x1}-${line.y1}`}>
            <line
              x1={line.x1}
              y1={line.y1}
              x2={line.x2}
              y2={line.y2}
              stroke={config.accent_color}
              strokeWidth={config.line_width}
              strokeOpacity={config.accent_opacity}
            />
            <circle
              cx={line.x2}
              cy={line.y2}
              r={Math.max(1.5, config.line_width * 1.2)}
              fill={config.accent_color}
              fillOpacity={config.accent_opacity}
            />
          </g>
        ))}
      </svg>
    </div>
  );
};

export default MechaEffect;
