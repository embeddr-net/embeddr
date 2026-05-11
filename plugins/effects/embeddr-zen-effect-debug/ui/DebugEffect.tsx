import React, { useEffect, useMemo, useRef, useState } from "react";

declare const __EMBEDDR_PLUGIN__: string | undefined;

type DebugConfig = {
  position: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  show_fps: boolean;
  show_active: boolean;
  show_hover: boolean;
};

const DEFAULT_CONFIG: DebugConfig = {
  position: "top-left",
  show_fps: true,
  show_active: true,
  show_hover: true,
};

const DebugEffect: React.FC<{ api?: any }> = ({ api }) => {
  const [panels, setPanels] = useState<any[]>([]);
  const [config, setConfig] = useState<DebugConfig>(DEFAULT_CONFIG);
  const [fps, setFps] = useState(0);
  const getPanelsRef = useRef<null | (() => any[])>(null);
  const frameCountRef = useRef(0);
  const lastFpsRef = useRef<number>(performance.now());
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    getPanelsRef.current = api?.utils?.getPanels || null;
  }, [api?.utils?.getPanels]);

  useEffect(() => {
    const pluginName = __EMBEDDR_PLUGIN__ || "embeddr-zen-effect-debug";

    const applyConfig = (value: any) => {
      if (value && typeof value === "object") {
        setConfig({
          position: value.position || DEFAULT_CONFIG.position,
          show_fps:
            typeof value.show_fps === "boolean"
              ? value.show_fps
              : DEFAULT_CONFIG.show_fps,
          show_active:
            typeof value.show_active === "boolean"
              ? value.show_active
              : DEFAULT_CONFIG.show_active,
          show_hover:
            typeof value.show_hover === "boolean"
              ? value.show_hover
              : DEFAULT_CONFIG.show_hover,
        });
      }
    };

    const readConfig = () => {
      if (api?.lotus?.invoke) {
        api.lotus
          .invoke("embeddr-core.config.get", {
            plugin_name: pluginName,
            config_id: "debug",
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
        if (payload.configId !== "debug") return;
        applyConfig(payload.value);
      },
    );

    return () => {
      if (typeof unsub === "function") unsub();
    };
  }, [api?.events, api?.lotus]);

  useEffect(() => {
    const updatePanels = () => {
      if (!getPanelsRef.current) return;
      const next = getPanelsRef.current() || [];
      setPanels(next);
    };

    updatePanels();
    const interval = window.setInterval(updatePanels, 400);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const tick = (now: number) => {
      frameCountRef.current += 1;
      const elapsed = now - lastFpsRef.current;
      if (elapsed >= 500) {
        setFps(Math.round((frameCountRef.current * 1000) / elapsed));
        frameCountRef.current = 0;
        lastFpsRef.current = now;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const activePanels = useMemo(
    () => panels.filter((p) => !p.isMinimized && !p.isBackdrop),
    [panels],
  );

  const hoveredPanel = useMemo(
    () => panels.find((p) => p.isHovered),
    [panels],
  );
  const activePanel = useMemo(
    () => panels.find((p) => p.isActive),
    [panels],
  );

  const positionStyle = useMemo<React.CSSProperties>(() => {
    const offset = 12;
    switch (config.position) {
      case "top-right":
        return { top: offset, right: offset };
      case "bottom-left":
        return { bottom: offset, left: offset };
      case "bottom-right":
        return { bottom: offset, right: offset };
      case "top-left":
      default:
        return { top: offset, left: offset };
    }
  }, [config.position]);

  return (
    <div className="pointer-events-none fixed z-[80]" style={positionStyle}>
      <div className="rounded-md border border-white/20 bg-black/70 px-3 py-2 text-[10px] text-white shadow-lg">
        <div className="font-semibold">Zen Effects Debug</div>
        {config.show_fps && <div>FPS: {fps}</div>}
        <div>Total panels: {panels.length}</div>
        <div>Active panels: {activePanels.length}</div>
        {config.show_active && activePanel && (
          <div className="truncate max-w-[240px]">
            Active: {activePanel.title || activePanel.componentId}
          </div>
        )}
        {config.show_hover && hoveredPanel && (
          <div className="truncate max-w-[240px]">
            Hover: {hoveredPanel.title || hoveredPanel.componentId}
          </div>
        )}
        <div className="mt-1 space-y-0.5">
          {activePanels.slice(0, 6).map((panel) => (
            <div key={panel.id} className="truncate max-w-[240px]">
              {panel.title || panel.componentId}
            </div>
          ))}
          {activePanels.length > 6 && (
            <div>… +{activePanels.length - 6} more</div>
          )}
        </div>
      </div>
    </div>
  );
};

export default DebugEffect;
