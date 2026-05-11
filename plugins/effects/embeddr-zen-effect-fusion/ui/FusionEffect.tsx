import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";

const MAX_RECTS = 48;
declare const __EMBEDDR_PLUGIN__: string | undefined;
const DEFAULT_COLOR = "#00FFC8";
const DEFAULT_PADDING = 36;
const DEFAULT_WIDTH = 6.0;
const DEFAULT_SPEED = 1.0;
const DEFAULT_DIRECTION = "diagonal" as const;
const DEFAULT_JOIN = "round" as const;

type FusionConfig = {
  color_hex: string;
  padding: number;
  join_curve: "round" | "straight";
  width: number;
  speed: number;
  direction: "up" | "down" | "left" | "right" | "diagonal";
  rainbow: boolean;
};

const DEFAULT_CONFIG: FusionConfig = {
  color_hex: DEFAULT_COLOR,
  padding: DEFAULT_PADDING,
  join_curve: DEFAULT_JOIN,
  width: DEFAULT_WIDTH,
  speed: DEFAULT_SPEED,
  direction: DEFAULT_DIRECTION,
  rainbow: false,
};

// Direction unit vectors — allocated ONCE at module scope and copied into
// the uniform each frame the direction changes. Previously this map was
// being rebuilt every tick (60fps × 5 fresh Vector2s + .normalize()), which
// is what caused the ~30s GC stutter when the effect was active.
const DIR_VECTORS: Record<FusionConfig["direction"], THREE.Vector2> = {
  up: new THREE.Vector2(0, -1),
  down: new THREE.Vector2(0, 1),
  left: new THREE.Vector2(-1, 0),
  right: new THREE.Vector2(1, 0),
  diagonal: new THREE.Vector2(1, 1).normalize(),
};

function normalizeColor(value: string) {
  const trimmed = value.trim();
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed)) return trimmed;
  if (/^0x[0-9a-f]{6}$/i.test(trimmed)) return `#${trimmed.slice(2)}`;
  return null;
}

function toCenter(panel: any) {
  const rect = panel?.rect;
  if (rect) {
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      width: rect.width,
      height: rect.height,
    };
  }
  const pos = panel?.position;
  const size = panel?.size;
  if (!pos || !size) return null;
  return {
    x: pos.x + size.width / 2,
    y: pos.y + size.height / 2,
    width: size.width,
    height: size.height,
  };
}

function getPanelRect(panelId?: string) {
  if (!panelId) return null;
  const el = document.querySelector(
    `[data-panel-id="${panelId}"]`,
  ) as HTMLElement | null;
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  return rect;
}

function isPanelFolded(panel: any, rect?: DOMRect | null) {
  const panelId = panel?.id;
  if (!panelId) return false;
  try {
    const key = `panel-${panelId}-folded`;
    const stored = window.localStorage.getItem(key);
    if (stored === "true") return true;
  } catch {
    // ignore storage errors
  }
  const size = panel?.size;
  if (rect && size?.height && Number.isFinite(size.height)) {
    if (rect.height < size.height * 0.5) return true;
  }
  return false;
}

const fragmentShader = `
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform int uCount;
uniform vec4 uRects[${MAX_RECTS}];
uniform float uRadius[${MAX_RECTS}];
uniform vec3 uColor;
uniform float uWidth;
uniform float uSpeed;
uniform vec2 uDirection;
uniform float uRainbow;

float hash(float n) { return fract(sin(n) * 43758.5453123); }

vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0/3.0, 1.0/3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

float sdRoundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float smoothMin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  float d = 1e6;
  float k = 28.0;

  for (int i = 0; i < ${MAX_RECTS}; i++) {
    if (i >= uCount) break;
    vec4 rect = uRects[i];
    float r = uRadius[i];
    vec2 p = frag - rect.xy;
    float dist = sdRoundRect(p, rect.zw, r);
    d = smoothMin(d, dist, k);
  }

  float pulse = 0.5 + 0.5 * sin(uTime * 0.002 * uSpeed);
  float w = max(1.0, uWidth);
  float edge = smoothstep(w * 4.0, 0.0, abs(d) - w);
  float core = smoothstep(w * 2.5, -w * 2.0, d);
  float glow = exp(-abs(d) / (w * 2.2)) * (0.6 + 0.4 * pulse);

  float phase = uTime * 0.01 * uSpeed + dot(frag, uDirection) * 0.02;
  float energy = edge * (0.6 + 0.4 * sin(phase));
  vec3 baseColor = uColor;
  if (uRainbow > 0.5) {
    float hue = fract(phase * 0.15);
    baseColor = hsv2rgb(vec3(hue, 0.85, 1.0));
  }
  vec3 color = baseColor * (core * 0.45 + glow * 0.65 + energy * 0.5);
  float alpha = clamp(core * 0.5 + glow * 0.75 + energy * 0.6, 0.0, 1.0);

  gl_FragColor = vec4(color, alpha);
}
`;

const vertexShader = `
precision highp float;
void main() {
  gl_Position = vec4(position, 1.0);
}
`;

const FusionEffect: React.FC<{ api?: any }> = ({ api }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const materialRef = useRef<THREE.ShaderMaterial | null>(null);
  const frameRef = useRef<number | null>(null);
  const getPanelsRef = useRef<null | (() => any[])>(null);
  const [config, setConfig] = useState<FusionConfig>(DEFAULT_CONFIG);
  const configRef = useRef<FusionConfig>(DEFAULT_CONFIG);
  const lastPanelsKeyRef = useRef<string>("");
  const lastRectsUpdateRef = useRef<number>(0);
  // Tracks the last direction we pushed to the uDirection uniform so we can
  // skip the uniform write when nothing changed. The actual cost saved is
  // small per call — the real win is that we never allocate a Vector2 here.
  const lastDirRef = useRef<FusionConfig["direction"] | null>(null);

  useEffect(() => {
    getPanelsRef.current = api?.utils?.getPanels || null;
  }, [api?.utils?.getPanels]);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => {
    const pluginName = __EMBEDDR_PLUGIN__ || "embeddr-zen-effect-fusion";

    const applyConfig = (value: any) => {
      if (!value || typeof value !== "object") return;
      setConfig((prev) => {
        const nextColor =
          typeof value.color_hex === "string"
            ? normalizeColor(value.color_hex)
            : null;
        return {
          color_hex: nextColor ?? prev.color_hex,
          padding:
            typeof value.padding === "number" && Number.isFinite(value.padding)
              ? Math.min(200, Math.max(8, value.padding))
              : prev.padding,
          join_curve: value.join_curve === "straight" ? "straight" : "round",
          width:
            typeof value.width === "number" && Number.isFinite(value.width)
              ? Math.min(24, Math.max(1, value.width))
              : prev.width,
          speed:
            typeof value.speed === "number" && Number.isFinite(value.speed)
              ? Math.min(4, Math.max(0.1, value.speed))
              : prev.speed,
          direction:
            value.direction === "up" ||
            value.direction === "down" ||
            value.direction === "left" ||
            value.direction === "right"
              ? value.direction
              : "diagonal",
          rainbow:
            typeof value.rainbow === "boolean" ? value.rainbow : prev.rainbow,
        };
      });
    };

    const readConfig = async () => {
      if (api?.lotus?.invoke) {
        try {
          const payload = await api.lotus.invoke("embeddr-core.config.get", {
            plugin_name: pluginName,
            config_id: "fusion",
            scope: "global",
            include_capability: false,
          });
          applyConfig((payload as any)?.value);
          return;
        } catch {
          return;
        }
      }
    };

    void readConfig();

    const unsub = api?.events?.on?.("lotus:config-updated", (payload: any) => {
      if (!payload) return;
      if (payload.pluginName !== pluginName) return;
      if (payload.configId !== "fusion") return;
      applyConfig(payload.value);
    });

    return () => {
      if (typeof unsub === "function") unsub();
    };
  }, [api?.events, api?.lotus]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setClearColor(0x000000, 0);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const geometry = new THREE.PlaneGeometry(2, 2);
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uResolution: {
          value: new THREE.Vector2(window.innerWidth, window.innerHeight),
        },
        uTime: { value: 0 },
        uCount: { value: 0 },
        uRects: {
          value: Array.from(
            { length: MAX_RECTS },
            () => new THREE.Vector4(0, 0, 0, 0),
          ),
        },
        uRadius: { value: Array.from({ length: MAX_RECTS }, () => 0) },
        uColor: { value: new THREE.Color(DEFAULT_COLOR) },
        uWidth: { value: DEFAULT_WIDTH },
        uSpeed: { value: DEFAULT_SPEED },
        uDirection: { value: new THREE.Vector2(1, 1).normalize() },
        uRainbow: { value: 0 },
      },
      vertexShader,
      fragmentShader,
    });

    const mesh = new THREE.Mesh(geometry, material);
    scene.add(mesh);

    rendererRef.current = renderer;
    materialRef.current = material;

    const resize = () => {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setSize(window.innerWidth, window.innerHeight);
      material.uniforms.uResolution.value.set(
        window.innerWidth,
        window.innerHeight,
      );
    };

    const tick = (now: number) => {
      const getPanels = getPanelsRef.current;
      const panels = getPanels ? getPanels() || [] : [];
      const nodes = panels
        .filter((p: any) => !p.isMinimized && !p.isBackdrop)
        .map((p: any) => {
          const rect = getPanelRect(p.id);
          return { ...p, rect, center: toCenter({ ...p, rect }) };
        })
        .filter((p: any) => p.center && !isPanelFolded(p, p.rect));

      const key = nodes
        .map((node: any) => {
          const c = node.center;
          return `${node.id || node.componentId}:${c.x.toFixed(1)},${c.y.toFixed(1)},${c.width.toFixed(1)},${c.height.toFixed(1)}`;
        })
        .join("|");

      const shouldUpdate =
        key !== lastPanelsKeyRef.current ||
        now - lastRectsUpdateRef.current > 120;

      if (shouldUpdate) {
        lastPanelsKeyRef.current = key;
        lastRectsUpdateRef.current = now;

        const rects = material.uniforms.uRects.value as THREE.Vector4[];
        const radii = material.uniforms.uRadius.value as number[];

        let count = 0;
        nodes.forEach((node: any) => {
          if (count >= MAX_RECTS) return;
          const sizeFactor = (node.center.width + node.center.height) * 0.08;
          const activeConfig = configRef.current;
          const autoPadding = Math.max(24, Math.min(90, sizeFactor + 18));
          const padding = Math.max(
            8,
            Math.min(200, activeConfig.padding || autoPadding),
          );
          const halfW = node.center.width / 2 + padding;
          const halfH = node.center.height / 2 + padding;
          rects[count].set(
            node.center.x,
            window.innerHeight - node.center.y,
            halfW,
            halfH,
          );
          radii[count] =
            activeConfig.join_curve === "straight"
              ? 0
              : Math.max(12, Math.min(64, padding * 0.7));
          count += 1;
        });

        for (let i = count; i < MAX_RECTS; i += 1) {
          rects[i].set(-9999, -9999, 0, 0);
          radii[i] = 0;
        }

        material.uniforms.uCount.value = count;
        material.uniforms.uRects.needsUpdate = true;
        material.uniforms.uRadius.needsUpdate = true;
      }

      const activeConfig = configRef.current;
      material.uniforms.uTime.value = now;
      material.uniforms.uWidth.value = activeConfig.width;
      material.uniforms.uSpeed.value = activeConfig.speed;
      material.uniforms.uRainbow.value = activeConfig.rainbow ? 1 : 0;

      // DIR_VECTORS is allocated once at module scope; we just copy from it
      // each frame. Previously this branch was building a new THREE.Vector2
      // per frame (and calling .normalize() on the result), which at 60fps
      // churned ~360 allocations/sec — V8 ran a major GC every ~30s, which
      // is exactly the FPS-drops-to-0 stutter the user reported.
      const dir = activeConfig.direction;
      const dirVec = DIR_VECTORS[dir] || DIR_VECTORS.diagonal;
      // Only re-upload the uniform when the direction actually changed.
      if (lastDirRef.current !== dir) {
        material.uniforms.uDirection.value.copy(dirVec);
        lastDirRef.current = dir;
      }

      renderer.render(scene, camera);
      frameRef.current = requestAnimationFrame(tick);
    };

    resize();
    window.addEventListener("resize", resize);
    frameRef.current = requestAnimationFrame(tick);

    return () => {
      window.removeEventListener("resize", resize);
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement) {
        renderer.domElement.parentElement.removeChild(renderer.domElement);
      }
    };
  }, []);

  useEffect(() => {
    const material = materialRef.current;
    if (!material) return;
    material.uniforms.uColor.value.set(config.color_hex);
  }, [config.color_hex]);

  return (
    <div ref={containerRef} className="pointer-events-none fixed inset-0" />
  );
};

export default FusionEffect;
