import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  extractReactiveArtifactId,
  extractReactivePreview,
  matchReactiveMessage,
  readReactiveArtifactState,
  resolveReactiveConfig,
  subscribeReactiveArtifactState,
} from "@embeddr/react-ui/lib/reactive";
import { EmbeddrDnDTypes } from "@embeddr/react-ui/lib/dnd";
// NOTE: not using @embeddr/react-ui's ComparisonSlider — it only takes URL
// strings, which excludes reactive renderables (comfy latest, etc.). The
// local LayeredSlider below takes React nodes so any renderable works.
import {
  resolveRenderable,
  syncRenderablesFromLotus,
} from "@embeddr/react-ui/lib/renderables";
import {
  usePluginStorage,
  usePanelLifecycle,
} from "@embeddr/react-ui/hooks";
import type { PanelItem } from "@embeddr/react-ui/hooks";
import { Button } from "@embeddr/react-ui/ui";
import { ArrowLeftRight } from "lucide-react";
import {
  type MediaItem,
  type MediaItemType,
  stripApiVersion,
  isAbsolute,
  hasCustomScheme,
  resolveRelative,
  artifactContentPath,
  resolveMediaUrls,
} from "../types";

const reactiveImageStateCache = new Map<
  string,
  { artifactId: string | null; preview: string | null }
>();

function looksLikeUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    (value || "").trim(),
  );
}

function isRenderableImageSource(url?: string) {
  const value = String(url || "").trim();
  if (!value) return false;
  if (value.startsWith("data:") || value.startsWith("blob:")) return true;
  if (hasCustomScheme(value)) return false;
  if (isAbsolute(value)) return true;
  if (value.startsWith("/")) return true;
  return false;
}

function normalizeArtifactApiPath(url?: string) {
  const value = String(url || "");
  if (!value) return value;
  return value
    .replace(/\/api\/v2\/artifacts\//g, "/api/artifacts/")
    .replace(/\/api\/v1\/artifacts\//g, "/api/artifacts/");
}

function promoteArtifactPreviewToContent(url?: string) {
  const value = normalizeArtifactApiPath(url);
  if (!value) return value;
  return value.replace(
    /(\/api\/artifacts\/[0-9a-f-]{36})\/preview(\b|\?|$)/i,
    "$1/content$2",
  );
}

async function resolveImageDropUrl(api: any, url?: string) {
  if (!url) return url;
  const normalizedInput = promoteArtifactPreviewToContent(url);
  try {
    const resolved = await api?.resources?.resolve?.({
      url: normalizedInput,
      hintType: "image",
    });
    return promoteArtifactPreviewToContent(
      resolved?.content_url || resolved?.url || normalizedInput,
    );
  } catch {
    return promoteArtifactPreviewToContent(normalizedInput);
  }
}

function parseDropJson(raw?: string | null) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

const normalizeLineageParents = (value: any): any[] => {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.parents)) return value.parents;
  if (Array.isArray(value?.data)) return value.data;
  return [];
};

const lineageParentArtifactId = (entry: any): string | null => {
  const candidates = [
    entry?.parent_id,
    entry?.artifact_id,
    entry?.id,
    entry?.artifact?.id,
  ];
  for (const candidate of candidates) {
    const value = String(candidate || "").trim();
    if (looksLikeUuid(value)) return value;
  }
  return null;
};

const isImageLikeParent = (entry: any): boolean => {
  const candidates = [
    entry?.artifact?.base_type_name,
    entry?.artifact?.type_name,
    entry?.base_type_name,
    entry?.type_name,
    entry?.metadata?.base_type_name,
    entry?.metadata?.type_name,
    entry?.content_type,
    entry?.artifact?.content_type,
    entry?.metadata?.content_type,
    entry?.mime_type,
    entry?.artifact?.mime_type,
    entry?.metadata?.mime_type,
  ]
    .map((value) => String(value || "").toLowerCase())
    .filter(Boolean);

  if (candidates.some((value) => value === "image")) return true;
  if (candidates.some((value) => value.startsWith("image/"))) return true;
  if (candidates.some((value) => value.includes("image"))) return true;

  const extension = String(
    entry?.metadata?.extension ||
      entry?.artifact?.metadata_json?.extension ||
      "",
  )
    .toLowerCase()
    .trim();

  return [
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".gif",
    ".bmp",
    ".tif",
    ".tiff",
    ".avif",
  ].includes(extension);
};

const parseReactiveUri = (url?: string) => {
  const value = String(url || "").trim();
  if (!value.startsWith("embeddr://reactive/")) return null;

  try {
    const parsed = new URL(value);
    const mode = parsed.hostname || parsed.pathname.replace(/^\//, "");
    const source = parsed.searchParams.get("source") || "";
    return {
      uri: value,
      mode,
      sourceUri: source ? decodeURIComponent(source) : "",
    };
  } catch {
    const [base, query] = value.split("?");
    const mode = base.replace("embeddr://reactive/", "").replace(/^\//, "");
    const params = new URLSearchParams(query || "");
    const source = params.get("source") || "";
    return {
      uri: value,
      mode,
      sourceUri: source ? decodeURIComponent(source) : "",
    };
  }
};

const reactiveScopeCandidates = (itemBackend?: string, apiBackend?: string) => {
  const raw = [
    String(itemBackend || "").trim(),
    String(apiBackend || "").trim(),
    stripApiVersion(String(itemBackend || "").trim()),
    stripApiVersion(String(apiBackend || "").trim()),
    "",
  ].filter((value) => value !== undefined && value !== null);

  const deduped: string[] = [];
  for (const scope of raw) {
    if (!deduped.includes(scope)) deduped.push(scope);
  }
  return deduped;
};

// Resolves a live image URL for a slot, transparently following reactive
// sources (embeddr://reactive/latest, lineage-parent) and websocket-driven
// preview updates so the slider/split view reflects the newest frame.
const useReactiveImageSource = (api: any, item?: MediaItem) => {
  const cacheKey = item?.id || "";
  const cached = cacheKey ? reactiveImageStateCache.get(cacheKey) : undefined;

  const parsedReactiveUri = React.useMemo(
    () => parseReactiveUri(item?.url),
    [item?.url],
  );
  const isReactiveLatest = parsedReactiveUri?.mode === "latest";
  const isReactiveLineageParent = parsedReactiveUri?.mode === "lineage-parent";

  const reactive =
    item?.reactive ||
    resolveReactiveConfig({
      type: item?.type,
      url: item?.url,
      artifactType: item?.type,
    });

  const explicitFinalOnlyPreference =
    (item as any)?.reactive?.preferFinalArtifactOnly ??
    (item as any)?.preferFinalArtifactOnly;
  const preferFinalArtifactOnly =
    explicitFinalOnlyPreference !== undefined &&
    explicitFinalOnlyPreference !== null
      ? Boolean(explicitFinalOnlyPreference)
      : true;

  const [artifactId, setArtifactId] = React.useState<string | null>(
    item?.artifactId || cached?.artifactId || null,
  );
  const [preview, setPreview] = React.useState<string | null>(
    preferFinalArtifactOnly ? null : item?.thumbUrl || cached?.preview || null,
  );
  const [resolvedCustomUrl, setResolvedCustomUrl] = React.useState<
    string | null
  >(null);
  const [reactiveSourceArtifactId, setReactiveSourceArtifactId] =
    React.useState<string | null>(null);

  useEffect(() => {
    const nextCached = cacheKey
      ? reactiveImageStateCache.get(cacheKey)
      : undefined;
    setArtifactId(item?.artifactId || nextCached?.artifactId || null);
    setPreview(
      preferFinalArtifactOnly
        ? null
        : item?.thumbUrl || nextCached?.preview || null,
    );
  }, [
    item?.artifactId,
    item?.thumbUrl,
    item?.id,
    preferFinalArtifactOnly,
    cacheKey,
  ]);

  useEffect(() => {
    if (!cacheKey) return;
    reactiveImageStateCache.set(cacheKey, {
      artifactId: artifactId || null,
      preview: preview || null,
    });
  }, [cacheKey, artifactId, preview]);

  useEffect(() => {
    if (!isReactiveLatest && !isReactiveLineageParent) return;

    const sourceUri = isReactiveLineageParent
      ? parsedReactiveUri?.sourceUri || ""
      : parsedReactiveUri?.uri || "";
    if (!sourceUri) return;

    const scopes = reactiveScopeCandidates(
      item?.backendUrl,
      api?.utils?.backendUrl,
    );
    const refresh = () => {
      for (const scope of scopes) {
        const current = readReactiveArtifactState({ uri: sourceUri, scope });
        const nextId = String(current?.artifactId || "").trim();
        if (looksLikeUuid(nextId)) {
          setReactiveSourceArtifactId(nextId);
          return;
        }
      }
      setReactiveSourceArtifactId(null);
    };

    refresh();
    const unsubs = scopes.map((scope) =>
      subscribeReactiveArtifactState({ uri: sourceUri, scope }, () => refresh()),
    );

    return () => {
      for (const unsub of unsubs) {
        if (typeof unsub === "function") unsub();
      }
    };
  }, [
    isReactiveLatest,
    isReactiveLineageParent,
    parsedReactiveUri?.uri,
    parsedReactiveUri?.sourceUri,
    item?.backendUrl,
    api?.utils?.backendUrl,
  ]);

  useEffect(() => {
    if (!isReactiveLatest && !isReactiveLineageParent) return;

    if (!reactiveSourceArtifactId) {
      setArtifactId(null);
      setPreview(null);
      return;
    }

    if (isReactiveLatest) {
      setArtifactId(reactiveSourceArtifactId);
      setPreview(null);
      return;
    }

    let alive = true;

    const resolveParent = async () => {
      try {
        const candidates = ["embeddr-core.artifact.lineage", "artifact.lineage"];

        let result: any = null;
        for (const capId of candidates) {
          try {
            result = await api.lotus.invoke(capId, {
              artifact_id: reactiveSourceArtifactId,
              direction: "parents",
              depth: 1,
            });
            break;
          } catch {
            // try next cap id
          }
        }

        const parents = normalizeLineageParents(result?.parents || result);
        const imageLikeParent = parents.find((entry) =>
          isImageLikeParent(entry),
        );
        const parentId =
          lineageParentArtifactId(imageLikeParent) ||
          parents
            .map((entry) => lineageParentArtifactId(entry))
            .find((value): value is string => Boolean(value));

        if (!alive) return;
        setArtifactId(parentId || null);
        setPreview(null);
      } catch {
        if (!alive) return;
        setArtifactId(null);
        setPreview(null);
      }
    };

    void resolveParent();

    return () => {
      alive = false;
    };
  }, [api, isReactiveLatest, isReactiveLineageParent, reactiveSourceArtifactId]);

  useEffect(() => {
    if (!item || !reactive) return;
    if (isReactiveLatest || isReactiveLineageParent) return;
    const events = api?.events;
    if (!events?.on) return;

    const normalizePreview = (data: string) => {
      if (!data) return null;
      if (data.startsWith("data:")) return data;
      return `data:image/png;base64,${data}`;
    };

    const handleMessage = (msg: any) => {
      if (!matchReactiveMessage(msg, reactive)) return;

      const nextId = extractReactiveArtifactId(msg, reactive);
      if (nextId && looksLikeUuid(String(nextId))) {
        if (String(nextId) !== artifactId) setPreview(null);
        setArtifactId(String(nextId));
      }

      const nextPreview = extractReactivePreview(msg, reactive);
      if (!preferFinalArtifactOnly && typeof nextPreview === "string") {
        setPreview(normalizePreview(nextPreview));
      }
    };

    const unsub = events.on("websocket:message", handleMessage);
    return () => {
      if (typeof unsub === "function") return unsub();
      events.off?.("websocket:message", handleMessage);
    };
  }, [
    api,
    reactive,
    item?.id,
    artifactId,
    preferFinalArtifactOnly,
    isReactiveLatest,
    isReactiveLineageParent,
  ]);

  useEffect(() => {
    if (preview || artifactId) {
      setResolvedCustomUrl(null);
      return;
    }

    const sourceUrl = String(item?.url || "").trim();
    if (!sourceUrl) {
      setResolvedCustomUrl(null);
      return;
    }

    if (!hasCustomScheme(sourceUrl)) {
      setResolvedCustomUrl(
        isRenderableImageSource(sourceUrl)
          ? promoteArtifactPreviewToContent(sourceUrl) || null
          : null,
      );
      return;
    }

    let alive = true;
    void resolveImageDropUrl(api, sourceUrl)
      .then((resolved) => {
        if (!alive) return;
        setResolvedCustomUrl(
          isRenderableImageSource(resolved)
            ? promoteArtifactPreviewToContent(resolved) || null
            : null,
        );
      })
      .catch(() => {
        if (!alive) return;
        setResolvedCustomUrl(null);
      });

    return () => {
      alive = false;
    };
  }, [api, item?.url, artifactId, preview]);

  const backend = item?.backendUrl || api?.utils?.backendUrl || "";
  const resolvedUrl = useMemo(() => {
    if (preview) return preview;
    if (artifactId) {
      return resolveRelative(artifactContentPath(artifactId), backend);
    }
    if (resolvedCustomUrl) return resolvedCustomUrl;
    return "";
  }, [preview, artifactId, backend, resolvedCustomUrl]);

  return { reactive: Boolean(reactive), url: resolvedUrl };
};

// Slider that takes React nodes for before/after instead of URL strings, so
// reactive renderables (comfy latest, etc.) can be sliced under the clip-path
// the same way raw <img> elements are. The before/after layers are made
// pointer-transparent so all drag gestures land on the container.
const LayeredSlider: React.FC<{
  before: React.ReactNode;
  after: React.ReactNode;
  className?: string;
}> = ({ before, after, className }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const beforeLayerRef = useRef<HTMLDivElement>(null);
  const positionRef = useRef(50);
  const [isDragging, setIsDragging] = useState(false);

  const updatePosition = (clientX: number) => {
    if (!containerRef.current || !handleRef.current || !beforeLayerRef.current)
      return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(clientX - rect.left, rect.width));
    const percent = Math.max(0, Math.min((x / rect.width) * 100, 100));
    positionRef.current = percent;
    handleRef.current.style.left = `${percent}%`;
    beforeLayerRef.current.style.clipPath = `inset(0 ${100 - percent}% 0 0)`;
  };

  const onMouseDown = (e: React.MouseEvent) => {
    setIsDragging(true);
    updatePosition(e.clientX);
  };
  const onTouchStart = (e: React.TouchEvent) => {
    setIsDragging(true);
    const touch = e.touches.item(0);
    if (touch) updatePosition(touch.clientX);
  };

  useEffect(() => {
    if (!isDragging) return;
    const onMouseUp = () => setIsDragging(false);
    const onTouchEnd = () => setIsDragging(false);
    const onMouseMove = (e: MouseEvent) => {
      e.preventDefault();
      requestAnimationFrame(() => updatePosition(e.clientX));
    };
    const onTouchMove = (e: TouchEvent) => {
      e.preventDefault();
      const x = e.touches.item(0)?.clientX ?? 0;
      requestAnimationFrame(() => updatePosition(x));
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
    };
  }, [isDragging]);

  return (
    <div
      ref={containerRef}
      className={[
        "relative w-full h-full select-none overflow-hidden bg-muted/30",
        "touch-none cursor-ew-resize",
        className ?? "",
      ].join(" ")}
      onMouseDown={onMouseDown}
      onTouchStart={onTouchStart}
    >
      {/* "after" — full bleed beneath, pointer-events disabled so the
          container's mousedown wins. */}
      <div className="absolute inset-0 pointer-events-none">{after}</div>
      {/* "before" — clipped layer on top. Same pointer rules. */}
      <div
        ref={beforeLayerRef}
        className="absolute inset-0 overflow-hidden pointer-events-none"
        style={{ clipPath: `inset(0 50% 0 0)` }}
      >
        {before}
      </div>
      <div
        ref={handleRef}
        className="absolute top-0 bottom-0 w-0.5 bg-background/60 z-10 hover:bg-primary transition-colors pointer-events-none"
        style={{ left: `50%` }}
      />
    </div>
  );
};

const ComparePanel: React.FC<{
  api: any;
  pluginId?: string;
  id?: string;
  defaultPosition?: { x: number; y: number };
  defaultSize?: { width: number; height: number };
  className?: string;
  onClose?: () => void;
  [key: string]: any;
}> = ({ api, id, className, ...rest }) => {
  const instanceIdRef = React.useRef<string | null>(null);

  if (!instanceIdRef.current) {
    instanceIdRef.current =
      rest.panelId ||
      rest.panel?.id ||
      rest.windowId ||
      id ||
      crypto.randomUUID();
  }

  const instanceId = instanceIdRef.current;
  const panelId =
    rest.panelId || rest.panel?.id || `media-compare:${instanceId}`;

  const [items, setItems] = usePluginStorage<MediaItem[]>(panelId, "items", []);
  const [compareMode, setCompareMode] = usePluginStorage<"slider" | "split">(
    panelId,
    "compare-mode",
    "slider",
  );
  const [didInit, setDidInit] = usePluginStorage<boolean>(
    panelId,
    "did-init",
    false,
  );
  const [lastHandledOpenRevision, setLastHandledOpenRevision] =
    usePluginStorage<number | null>(panelId, "last-open-revision", null);
  const hasResolvedInitialPayloadRef = useRef(false);

  const { initialItems } = rest;
  const openRevision = rest.openRevision as number | undefined;
  const initialPayloadKey = useMemo(() => {
    if (!Array.isArray(initialItems) || initialItems.length === 0) return "";
    try {
      return JSON.stringify({
        items: initialItems,
        openRevision: openRevision ?? null,
      });
    } catch {
      return `${initialItems.length}:${openRevision ?? ""}`;
    }
  }, [initialItems, openRevision]);
  const lastAppliedPayloadKeyRef = useRef<string>("");

  useEffect(() => {
    syncRenderablesFromLotus(api).catch(() => undefined);
  }, [api]);

  useEffect(() => {
    let cancelled = false;
    const resolvedOpenRevision =
      typeof openRevision === "number" ? openRevision : null;
    const hasExplicitReopen =
      resolvedOpenRevision !== null &&
      resolvedOpenRevision !== lastHandledOpenRevision;
    const isFirstPayloadResolution = !hasResolvedInitialPayloadRef.current;

    if (isFirstPayloadResolution) {
      hasResolvedInitialPayloadRef.current = true;
    }

    if (!Array.isArray(initialItems) || initialItems.length === 0) {
      setDidInit(true);
      return;
    }

    const shouldPreserveHydratedState =
      isFirstPayloadResolution &&
      didInit &&
      items.length > 0 &&
      (lastHandledOpenRevision === null || !hasExplicitReopen);

    if (shouldPreserveHydratedState) {
      if (initialPayloadKey) {
        lastAppliedPayloadKeyRef.current = initialPayloadKey;
      }
      if (resolvedOpenRevision !== null && lastHandledOpenRevision === null) {
        setLastHandledOpenRevision(resolvedOpenRevision);
      }
      return;
    }

    if (
      initialPayloadKey &&
      lastAppliedPayloadKeyRef.current === initialPayloadKey &&
      !hasExplicitReopen
    ) {
      setDidInit(true);
      return;
    }

    const normalize = async () => {
      const normalized: MediaItem[] = initialItems.map((it: any) => ({
        id: crypto.randomUUID(),
        artifactId: it.artifactId || it.artifact_id,
        url: it.content_url || it.url,
        backendUrl: it.backendUrl || it.backend_url,
        thumbUrl: it.thumbUrl || it.thumb_url,
        type: (it.type as MediaItemType) || "image",
        title: it.title,
        reactive: it.reactive,
      }));
      if (cancelled) return;
      if (initialPayloadKey) {
        lastAppliedPayloadKeyRef.current = initialPayloadKey;
      }
      if (resolvedOpenRevision !== null) {
        setLastHandledOpenRevision(resolvedOpenRevision);
      }
      setItems(() => normalized.slice(0, 2));
      setDidInit(true);
    };

    void normalize();
    return () => {
      cancelled = true;
    };
  }, [
    didInit,
    initialItems,
    initialPayloadKey,
    items.length,
    lastHandledOpenRevision,
    openRevision,
    setDidInit,
    setItems,
    setLastHandledOpenRevision,
  ]);

  const { updatePanel } = usePanelLifecycle(api.plugin.request, {
    panelId,
    panelType: "compare",
    title: rest.title || "Compare",
    windowId: rest.panel?.id || rest.windowId || id || null,
    meta: { items: items.length, compareMode },
  });

  useEffect(() => {
    const simpleItems: PanelItem[] = items.map((it) => ({
      id: it.id,
      artifactId: it.artifactId,
      url: it.url,
      type: it.type,
      title: it.title,
    }));
    updatePanel({
      items: simpleItems,
      meta: { items: items.length, compareMode },
    });
  }, [items, compareMode, updatePanel]);

  const touchPanel = React.useCallback(() => {
    updatePanel({ lastActive: true, meta: { items: items.length, compareMode } });
  }, [items.length, compareMode, updatePanel]);

  const primary = items[0];
  const secondary = items[1];

  const primaryUrl = useMemo(() => {
    if (!primary) return "";
    return (
      promoteArtifactPreviewToContent(
        resolveMediaUrls(primary, api.utils.backendUrl).contentUrl,
      ) || ""
    );
  }, [primary, api.utils.backendUrl]);

  const secondaryUrl = useMemo(() => {
    if (!secondary) return "";
    return (
      promoteArtifactPreviewToContent(
        resolveMediaUrls(secondary, api.utils.backendUrl).contentUrl,
      ) || ""
    );
  }, [secondary, api.utils.backendUrl]);

  const [isDragging, setIsDragging] = React.useState(false);

  const primaryReactiveState = useReactiveImageSource(api, primary);
  const secondaryReactiveState = useReactiveImageSource(api, secondary);

  const primaryRenderable = useMemo(
    () => (primary ? resolveRenderable(primary, { api }) : undefined),
    [primary, api],
  );
  const secondaryRenderable = useMemo(
    () => (secondary ? resolveRenderable(secondary, { api }) : undefined),
    [secondary, api],
  );

  const primaryImageRaw = primaryReactiveState.url || primaryUrl;
  const secondaryImageRaw = secondaryReactiveState.url || secondaryUrl;
  const primaryImage = isRenderableImageSource(primaryImageRaw)
    ? primaryImageRaw
    : "";
  const secondaryImage = isRenderableImageSource(secondaryImageRaw)
    ? secondaryImageRaw
    : "";
  const hasPrimaryImage = Boolean(primaryImage);
  const hasSecondaryImage = Boolean(secondaryImage);
  const hasPrimaryRenderable = Boolean(
    primary && primaryRenderable && (primary.reactive || hasCustomScheme(primary.url)),
  );
  const hasSecondaryRenderable = Boolean(
    secondary &&
      secondaryRenderable &&
      (secondary.reactive || hasCustomScheme(secondary.url)),
  );
  const hasPrimary = hasPrimaryImage || hasPrimaryRenderable;
  const hasSecondary = hasSecondaryImage || hasSecondaryRenderable;
  const hasAny = hasPrimary || hasSecondary;
  const isSplitMode = compareMode === "split";

  // Both image and renderable sides are valid slider content — the layered
  // slider clips React nodes, not just URLs.
  const sliderEligible = hasPrimary && hasSecondary;

  const handleSwapSides = () => {
    setItems((prev) => {
      if (!Array.isArray(prev) || prev.length < 2) return prev;
      const next = [...prev];
      const left = next[0];
      next[0] = next[1];
      next[1] = left;
      return next;
    });
  };

  const handleDrop = async (
    e: React.DragEvent,
    target: "primary" | "secondary",
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    try {
      let newItem: MediaItem | null = null;
      const artifactJson =
        e.dataTransfer.getData(EmbeddrDnDTypes.ARTIFACT) ||
        e.dataTransfer.getData("application/json");
      const data = parseDropJson(artifactJson) || {};

      const rawType = String(
        data.type ||
          data.media_type ||
          e.dataTransfer.getData(EmbeddrDnDTypes.ARTIFACT_TYPE) ||
          "image",
      )
        .toLowerCase()
        .trim();
      const typeBase = rawType.split(":")[0];
      const type: MediaItemType =
        typeBase === "image" ||
        typeBase === "video" ||
        typeBase === "audio" ||
        typeBase === "document"
          ? (typeBase as MediaItemType)
          : "web";

      const droppedArtifactId = String(
        data.id ||
          data.artifactId ||
          e.dataTransfer.getData(EmbeddrDnDTypes.ARTIFACT_ID) ||
          e.dataTransfer.getData(EmbeddrDnDTypes.IMAGE_ID) ||
          "",
      ).trim();
      const artifactId = looksLikeUuid(droppedArtifactId)
        ? droppedArtifactId
        : undefined;

      const droppedUrl = normalizeArtifactApiPath(
        data.content_url ||
          data.url ||
          e.dataTransfer.getData(EmbeddrDnDTypes.IMAGE_URL) ||
          e.dataTransfer.getData(EmbeddrDnDTypes.VIDEO_URL) ||
          "",
      );

      // Internal artifact / typed drop
      if (artifactJson || droppedUrl || artifactId) {
        const normalizedDroppedUrl = promoteArtifactPreviewToContent(droppedUrl);
        const droppedUrlIsRenderableImage = isRenderableImageSource(
          normalizedDroppedUrl,
        );
        const contentUrl =
          (droppedUrlIsRenderableImage ? normalizedDroppedUrl : "") ||
          (artifactId
            ? artifactContentPath(artifactId)
            : normalizedDroppedUrl || "");
        const resolvedCandidate = await resolveImageDropUrl(api, contentUrl);
        const resolvedUrl = isRenderableImageSource(resolvedCandidate)
          ? resolvedCandidate
          : type === "image"
            ? await resolveImageDropUrl(api, contentUrl)
            : promoteArtifactPreviewToContent(contentUrl);

        newItem = {
          id: crypto.randomUUID(),
          artifactId,
          url: resolvedUrl,
          thumbUrl:
            normalizeArtifactApiPath(
              data.preview_url ||
                data.previewUrl ||
                data.thumbUrl ||
                data.thumb_url ||
                e.dataTransfer.getData(EmbeddrDnDTypes.PREVIEW_URL) ||
                "",
            ) || undefined,
          type,
          title: data.title,
          backendUrl:
            data.backendUrl || data.backend_url || api.utils.backendUrl,
          reactive: data.reactive,
        };
      }

      // Plain URL / URI drop
      if (!newItem) {
        const url =
          e.dataTransfer.getData("text/uri-list") ||
          e.dataTransfer.getData("text/plain");

        if (
          url &&
          (url.startsWith("http") ||
            url.startsWith("/") ||
            url.startsWith("embeddr://"))
        ) {
          const cleanUrl = url.split("\n")[0].trim();
          const resolvedCandidate = await resolveImageDropUrl(api, cleanUrl);
          const resolvedUrl = isRenderableImageSource(resolvedCandidate)
            ? resolvedCandidate
            : cleanUrl;
          newItem = {
            id: crypto.randomUUID(),
            url: resolvedUrl,
            type: cleanUrl.startsWith("embeddr://") ? "web" : "image",
            backendUrl: api.utils.backendUrl,
          };
        }
      }

      // Local file fallback (object URL)
      if (!newItem && e.dataTransfer.files?.length > 0) {
        const file = e.dataTransfer.files[0];
        if (file.type.startsWith("image/")) {
          newItem = {
            id: crypto.randomUUID(),
            url: URL.createObjectURL(file),
            type: "image",
            title: file.name,
          };
        }
      }

      if (!newItem) return;

      setItems((prev) => {
        const next = [...prev];
        while (next.length < 2) next.push({} as any);
        if (target === "primary") {
          next[0] = newItem!;
        } else {
          next[1] = newItem!;
        }
        return next;
      });
    } catch (err) {
      console.error("[ComparePanel] drop failed", err);
    }
  };

  const PrimaryRenderer = primaryRenderable?.render;
  const SecondaryRenderer = secondaryRenderable?.render;

  // Inner content for one side (renderable component or <img>), without any
  // borders/positioning chrome. Used for both the split slot and the
  // layered slider so reactive renderables work in either mode.
  const slotContent = (
    side: "left" | "right",
    item: MediaItem | undefined,
    Renderer: React.ComponentType<any> | undefined,
    useRenderer: boolean,
    image: string,
    placeholder: string,
  ): React.ReactNode => {
    if (useRenderer && Renderer && item) {
      return <Renderer api={api} item={item} context={{ api }} />;
    }
    if (image) {
      const apiKey = api?.utils?.getApiKey?.();
      const signed =
        apiKey && image.startsWith("http")
          ? (() => {
              try {
                const u = new URL(image);
                if (!u.searchParams.has("api_key"))
                  u.searchParams.set("api_key", apiKey);
                return u.toString();
              } catch {
                return image;
              }
            })()
          : image;
      return (
        <img
          src={signed}
          alt={side === "left" ? "Left" : "Right"}
          className="h-full w-full object-contain"
          draggable={false}
        />
      );
    }
    return (
      <div className="h-full w-full flex items-center justify-center text-muted-foreground text-sm">
        {placeholder}
      </div>
    );
  };

  const renderSlot = (
    side: "left" | "right",
    item: MediaItem | undefined,
    Renderer: React.ComponentType<any> | undefined,
    useRenderer: boolean,
    image: string,
    placeholder: string,
  ) => (
    // `relative` is critical: nested renderables (e.g. comfy latest-input)
    // use `absolute` for badges/overlays and would otherwise position
    // against the panel root instead of their slot.
    // `min-w-0 min-h-0` lets the flex child actually shrink so the
    // renderer's `h-full / w-full` resolve to the slot's bounds.
    <div className="relative flex-1 min-w-0 min-h-0 h-full rounded-lg border border-border/50 bg-background/50 overflow-hidden">
      {slotContent(side, item, Renderer, useRenderer, image, placeholder)}
    </div>
  );

  return (
    <div
      className={[
        "flex flex-col h-full w-full overflow-hidden min-h-0",
        "bg-background/95 backdrop-blur shadow-2xl border border-border/50",
        className ?? "",
      ].join(" ")}
      onMouseDown={touchPanel}
      onDragEnter={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (
          e.relatedTarget === null ||
          (e.currentTarget &&
            !e.currentTarget.contains(e.relatedTarget as Node))
        ) {
          setIsDragging(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
      }}
    >
      <div className="flex-1 min-h-0 relative group">
        {items.length >= 2 && (
          <div className="absolute top-3 right-3 z-40 flex items-center gap-2">
            <Button
              size="sm"
              variant={isSplitMode ? "ghost" : "secondary"}
              className="h-8 px-2"
              onClick={() => setCompareMode("slider")}
              title={
                sliderEligible
                  ? "Slider comparison"
                  : "Slider needs two image URLs (still resolving…)"
              }
            >
              Slider
            </Button>
            <Button
              size="sm"
              variant={isSplitMode ? "secondary" : "ghost"}
              className="h-8 px-2"
              onClick={() => setCompareMode("split")}
              title="Side-by-side comparison"
            >
              Left/Right
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="h-8 px-2"
              onClick={handleSwapSides}
              title="Swap compare sides"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 mr-1" />
              Swap
            </Button>
          </div>
        )}

        {isDragging && (
          <div className="absolute inset-0 z-50 flex bg-background/50 backdrop-blur-[2px]">
            <div
              className="flex-1 h-full border-2 border-dashed border-primary/50 m-2 rounded-xl flex items-center justify-center bg-primary/5 transition-colors hover:bg-primary/20 hover:border-primary"
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = "copy";
              }}
              onDrop={(e) => handleDrop(e, "secondary")}
            >
              <div className="text-primary font-medium text-lg pointer-events-none">
                Drop Left
              </div>
            </div>
            <div
              className="flex-1 h-full border-2 border-dashed border-primary/50 m-2 rounded-xl flex items-center justify-center bg-primary/5 transition-colors hover:bg-primary/20 hover:border-primary"
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = "copy";
              }}
              onDrop={(e) => handleDrop(e, "primary")}
            >
              <div className="text-primary font-medium text-lg pointer-events-none">
                Drop Right
              </div>
            </div>
          </div>
        )}

        {hasAny ? (
          isSplitMode ? (
            // Flex (not grid-cols-2 with auto rows) so each slot gets a
            // real height — `h-full` inside the renderable was collapsing
            // when the implicit grid row sized to content.
            <div className="absolute inset-0 flex flex-row gap-2 p-2">
              {renderSlot(
                "left",
                secondary,
                SecondaryRenderer,
                hasSecondaryRenderable,
                secondaryImage,
                "Drop Left",
              )}
              {renderSlot(
                "right",
                primary,
                PrimaryRenderer,
                hasPrimaryRenderable,
                primaryImage,
                "Drop Right",
              )}
            </div>
          ) : sliderEligible ? (
            <div className="absolute inset-0">
              <LayeredSlider
                before={slotContent(
                  "left",
                  secondary,
                  SecondaryRenderer,
                  hasSecondaryRenderable,
                  secondaryImage,
                  "Drop Left",
                )}
                after={slotContent(
                  "right",
                  primary,
                  PrimaryRenderer,
                  hasPrimaryRenderable,
                  primaryImage,
                  "Drop Right",
                )}
                className="w-full h-full"
              />
            </div>
          ) : (
            <div className="absolute inset-0 flex items-center justify-center text-muted-foreground text-sm">
              Drop two items into Left and Right to compare.
            </div>
          )
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-muted-foreground z-10 pointer-events-none">
            Drop a before/after image to start comparing
          </div>
        )}
      </div>
    </div>
  );
};

export default ComparePanel;
