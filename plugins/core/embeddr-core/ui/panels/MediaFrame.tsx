// MediaFramePanel.tsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Input,
  ScrollArea,
} from "@embeddr/react-ui/ui";
import {
  EmbeddrImage,
  VideoPlayer,
  usePanel,
} from "@embeddr/react-ui/components/embeddr";
import {
  readReactiveArtifactState,
  resolveReactiveConfig,
  resolveReactivePresentation,
} from "@embeddr/react-ui/lib/reactive";
import {
  resolveRenderable,
  syncRenderablesFromLotus,
} from "@embeddr/react-ui/lib/renderables";
import { usePluginDrop, usePluginStorage, usePanelLifecycle } from "@embeddr/react-ui/hooks";
import type { PanelItem } from "@embeddr/react-ui/hooks";
import {
  ExternalLink,
  FileText,
  Film,
  Globe,
  LayoutGrid,
  List,
  Maximize2,
  Maximize,
  Music,
  Plus,
  Trash2,
  X,
} from "lucide-react";

import {
  type MediaItem,
  type MediaItemType,
  stripApiVersion,
  isAbsolute,
  hasCustomScheme,
  resolveRelative,
  resolveMediaUrls,
} from "../types";

/** ---------------- EXTRA HELPERS ---------------- */

function looksLikeUrl(value: string) {
  return /^https?:\/\//i.test((value || "").trim());
}

function appendAuthToUrl(
  url: string,
  apiKey?: string | null,
  allowQueryAuthFallback = false,
) {
  if (!url || !apiKey || !allowQueryAuthFallback) return url;
  try {
    const urlObj = new URL(
      url,
      typeof window !== "undefined"
        ? window.location.origin
        : "http://localhost",
    );
    if (
      typeof window !== "undefined" &&
      urlObj.origin !== window.location.origin
    ) {
      return url;
    }
    urlObj.searchParams.set("api_key", apiKey);
    return urlObj.toString();
  } catch {
    return url;
  }
}

async function resolveResourceUrl(
  api: any,
  url: string,
  backendUrl: string,
  hintType?: MediaItemType,
) {
  console.debug("[MediaFrame] resolveResourceUrl", {
    url,
    hintType,
    backendUrl: stripApiVersion(backendUrl),
  });
  if (api?.resources?.resolve) {
    try {
      const resolved = await api.resources.resolve({
        url,
        hintType: hintType || undefined,
      });
      const normalizedInput = String(url || "").trim();
      const normalizedResolvedUrl = String(
        (resolved as any)?.content_url || (resolved as any)?.url || "",
      ).trim();
      const hasItems =
        Array.isArray((resolved as any)?.items) &&
        (resolved as any).items.length > 0;
      const hasArtifact = Boolean(
        (resolved as any)?.artifact?.id ||
          (resolved as any)?.artifact_id ||
          (resolved as any)?.artifactId,
      );
      const hasMeaningfulContent =
        !!normalizedResolvedUrl && normalizedResolvedUrl !== normalizedInput;

      if (
        resolved &&
        (resolved as any).ok !== false &&
        (hasItems || hasArtifact || hasMeaningfulContent)
      ) {
        return resolved as any;
      }
      console.debug("[MediaFrame] api.resources.resolve returned no-op", {
        url,
        resolved,
      });
    } catch (error) {
      console.debug("[MediaFrame] api.resources.resolve failed", error);
    }
  }

  let out: any = null;
  if (api?.lotus?.invoke) {
    try {
      out = await api.lotus.invoke("embeddr-core.resource.resolve", {
        url,
        hint_type: hintType || undefined,
      });
    } catch (error) {
      console.debug("[MediaFrame] lotus resource.resolve failed", error);
    }
  }

  if (!out) {
    console.debug("[MediaFrame] resolveResourceUrl failed", {
      url,
      status: "unavailable",
    });
    return null;
  }

  if (!out?.ok) {
    console.debug("[MediaFrame] resolveResourceUrl no-ok", {
      url,
      out,
    });
    return null;
  }
  console.debug("[MediaFrame] resolveResourceUrl ok", {
    url,
    out,
  });
  return out as {
    ok: boolean;
    type?: string;
    content_url?: string;
    preview_url?: string;
    url?: string;
  };
}

function buildArtifactPayload(
  item: MediaItem,
  contentUrl?: string,
  previewUrl?: string,
) {
  if (!contentUrl && !previewUrl) return undefined;
  return {
    id: item.artifactId ?? undefined,
    type: item.type,
    content_url: contentUrl,
    preview_url: previewUrl || contentUrl,
    url: contentUrl,
    title: item.title,
  };
}

function looksLikeUuid(s: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    (s || "").trim(),
  );
}

/** ---------------- URL TYPE DETECTION ---------------- */

function detectTypeFromUrl(url: string): MediaItemType | null {
  try {
    const urlObj = new URL(url, window.location.origin);
    const ext = urlObj.pathname.split(".").pop()?.toLowerCase();

    if (["mp4", "webm", "ogg", "mov"].includes(ext || "")) return "video";
    if (["mp3", "wav", "aac", "m4a"].includes(ext || "")) return "audio";
    if (["pdf"].includes(ext || "")) return "document";
    if (["jpg", "jpeg", "png", "gif", "webp", "svg"].includes(ext || ""))
      return "image";
  } catch {
    // ignore
  }
  return null;
}

type ReactivePanelPresentation = {
  label: string;
  shortLabel: string;
  logoUrl?: string;
  tone: "default" | "brand" | "accent" | "warning";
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

const toneClass = (tone: ReactivePanelPresentation["tone"]) => {
  if (tone === "warning") return "bg-amber-500/10 text-amber-500/80";
  if (tone === "brand") return "bg-primary/15 text-primary";
  if (tone === "accent") return "bg-blue-500/10 text-blue-500/80";
  return "bg-muted/40 text-muted-foreground";
};

function resolvePanelReactivePresentation(
  item: MediaItem,
  apiBackendUrl: string,
): ReactivePanelPresentation | null {
  const fromContext =
    resolveReactivePresentation({
      type: item.type,
      url: item.url,
      artifactType: item.type,
    }) || null;

  if (!item.reactive && !fromContext) return null;

  const label =
    String(fromContext?.label || item.title || "Reactive").trim() || "Reactive";
  const shortLabel =
    String(fromContext?.shortLabel || label).trim() || "Reactive";
  const rawLogo = String(fromContext?.logoUrl || "").trim();
  const logoUrl = rawLogo ? resolveRelative(rawLogo, apiBackendUrl) : undefined;
  const tone = fromContext?.tone || "default";

  return { label, shortLabel, logoUrl, tone };
}

function resolveReactiveArtifactIdForItem(
  item: MediaItem,
  apiBackendUrl: string,
): string | null {
  if (item.artifactId && looksLikeUuid(String(item.artifactId))) {
    return String(item.artifactId);
  }

  const uri = String(item.url || "").trim();
  if (!uri.startsWith("embeddr://")) return null;

  const scopes = reactiveScopeCandidates(item.backendUrl, apiBackendUrl);
  for (const scope of scopes) {
    const state = readReactiveArtifactState({ uri, scope });
    const candidate = String(state?.artifactId || "").trim();
    if (looksLikeUuid(candidate)) return candidate;
  }

  return null;
}

function looksLikeStreamUrl(url: string): boolean {
  try {
    const urlObj = new URL(url, window.location.origin);
    const path = urlObj.pathname.toLowerCase();
    if (path.includes("/stream")) return true;
    if (path.includes("/video")) return true;
  } catch {
    const lower = (url || "").toLowerCase();
    if (lower.includes("/stream")) return true;
    if (lower.includes("/video")) return true;
  }

  return false;
}

async function probeContentType(
  url: string,
  timeoutMs = 2000,
): Promise<string | null> {
  if (!url) return null;

  // If someone passed a UUID into "url", do NOT probe it as a URL.
  if (looksLikeUuid(url)) return null;

  // resolve with origin for relative URLs
  const resolved = (() => {
    try {
      return new URL(url, window.location.origin).toString();
    } catch {
      return url;
    }
  })();

  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), timeoutMs);

    let res: Response;
    try {
      res = await fetch(resolved, {
        method: "HEAD",
        signal: controller.signal,
      });
    } catch {
      res = { ok: false, status: 405 } as Response;
    }
    clearTimeout(t);

    if (res.status === 405 || res.status === 403 || res.status === 400) {
      const controller2 = new AbortController();
      setTimeout(() => controller2.abort(), timeoutMs);
      try {
        res = await fetch(resolved, {
          method: "GET",
          signal: controller2.signal,
          headers: { Range: "bytes=0-10" },
        });
      } catch {
        return null;
      }
    }

    if (!res.ok) return null;
    return res.headers.get("content-type");
  } catch {
    return null;
  }
}

function typeFromContentType(ct: string | null): MediaItemType | null {
  if (!ct) return null;
  if (ct.startsWith("image/")) return "image";
  if (ct.startsWith("video/")) return "video";
  if (ct.startsWith("audio/")) return "audio";
  if (ct.includes("pdf")) return "document";
  // Some backends return application/octet-stream for downloads; leave null then.
  return null;
}

/** ---------------- ARTIFACT TYPE FETCH ---------------- */

/**
 * We fetch artifact metadata to determine type (esp for PDFs)
 * Expected response shape (adjust if yours differs):
 * { id, type, content_type, mime_type, artifact_type, ... }
 */
async function fetchArtifactMeta(
  api: any,
  artifactId: string,
  _backendUrl: string,
): Promise<any | null> {
  try {
    if (api?.artifacts?.get) {
      try {
        const payload = await api.artifacts.get(artifactId);
        if (payload && typeof payload === "object") return payload;
      } catch {}
    }

    if (api?.lotus?.invoke) {
      try {
        const payload = await api.lotus.invoke("embeddr-core.artifact.get", {
          id: artifactId,
        });
        if (payload && typeof payload === "object") return payload;
      } catch {}
    }

    return null;
  } catch {
    return null;
  }
}

function inferTypeFromArtifactMeta(meta: any): MediaItemType | null {
  if (!meta) return null;

  // Your Artifact model fields
  const base =
    typeof meta.base_type_name === "string"
      ? meta.base_type_name.toLowerCase()
      : "";
  const type =
    typeof meta.type_name === "string" ? meta.type_name.toLowerCase() : "";

  // Try extension from metadata_json
  const ext =
    typeof meta?.metadata_json?.extension === "string"
      ? meta.metadata_json.extension.toLowerCase()
      : "";
  const extNormalized = ext.startsWith(".") ? ext : ext ? `.${ext}` : "";
  const mime = String(
    meta?.metadata_json?.mime_type ||
      meta?.mime_type ||
      meta?.content_type ||
      "",
  ).toLowerCase();

  // Try URI extension as fallback
  const uri = typeof meta.uri === "string" ? meta.uri.toLowerCase() : "";
  const uriExt = uri.split("?")[0].split("#")[0].split(".").pop() || "";

  const looksPdf =
    extNormalized === ".pdf" || uri.endsWith(".pdf") || uriExt === "pdf";
  const looksAudio =
    mime.startsWith("audio/") ||
    ["mp3", "wav", "aac", "m4a", "flac", "ogg", "opus"].includes(uriExt) ||
    [".mp3", ".wav", ".aac", ".m4a", ".flac", ".ogg", ".opus"].includes(
      extNormalized,
    );

  // ✅ strongest: explicit pdf
  if (looksPdf) return "document";
  if (looksAudio) return "audio";

  // ✅ strong: base_type_name tells you the canonical category
  if (base === "document" || base === "pdf" || base.startsWith("document:"))
    return "document";
  if (base === "video" || base.startsWith("video:")) return "video";
  if (base === "audio" || base.startsWith("audio:")) return "audio";
  if (base === "image" || base.startsWith("image:")) return "image";

  // ✅ fallback: type_name sometimes carries the category
  if (type === "document" || type === "pdf" || type.startsWith("document:"))
    return "document";
  if (type === "video" || type.startsWith("video:")) return "video";
  if (type === "audio" || type.startsWith("audio:")) return "audio";
  if (type === "image" || type.startsWith("image:")) return "image";

  // If nothing conclusive
  return null;
}

/** ---------------- NORMALIZATION (THE IMPORTANT PART) ---------------- */

/**
 * ✅ Normalizes BOTH MCP + UI spawn payloads.
 * Fixes:
 * - url == UUID -> treat as artifactId
 * - artifactId with unknown type -> fetch meta to infer pdf/video/audio/etc
 * - url with unknown type -> same probing logic as "+"
 */
async function normalizeIncomingItemAsync(
  api: any,
  x: any,
  apiBackendUrl: string,
): Promise<MediaItem | MediaItem[]> {
  console.debug("[MediaFrame] normalizeIncomingItemAsync input", {
    item: x,
    apiBackendUrl,
  });

  // Normalize alternate field names produced by AI callers or artifact dicts.
  // artifact_id (snake_case) → artifactId
  if (!x?.artifactId && (x as any)?.artifact_id) {
    x = { ...x, artifactId: (x as any).artifact_id };
  }
  // uri → url when url is missing (artifact model stores uri not url)
  if (!x?.url && (x as any)?.uri) {
    x = { ...x, url: (x as any).uri };
  }
  // id → artifactId when item looks like a raw artifact dict with no url
  if (!x?.artifactId && !x?.url) {
    const rawId = String((x as any)?.id ?? "").trim();
    if (rawId && looksLikeUuid(rawId)) {
      x = { ...x, artifactId: rawId };
    }
  }

  // Handle implicit array resolution for certain types (e.g. initial gallery request via openGalleryInMediaFrame)
  if (x?.type === "web" && x?.images && Array.isArray(x.images)) {
    // This is a pre-resolved gallery
    return (await Promise.all(
      x.images.map((img: any) =>
        normalizeIncomingItemAsync(api, img, apiBackendUrl),
      ),
    )) as MediaItem[];
  }

  // If we have a 'web' type item with a URL, we should probably attempt to resolve it
  // But usually normalizeIncomingItemAsync is for explicit single items.
  // Ideally, valid items passed in are just normalized.
  // BUT if we pass type='web' and a stash gallery URL, we might want to resolve it here
  if (x?.type === "web" && x?.url && !x?.artifactId) {
    const resolved = await resolveResourceUrl(api, x.url, apiBackendUrl, "web");
    if (resolved?.ok && resolved?.items && Array.isArray(resolved.items)) {
      return (await Promise.all(
        resolved.items.map((item: any) =>
          normalizeIncomingItemAsync(
            api,
            { ...item, type: "image", url: item.url || item.content_url },
            apiBackendUrl,
          ),
        ),
      )) as MediaItem[];
    }
  }

  // 0) if someone passed { url: "<uuid>" } treat it as artifactId
  const rawUrlMaybe = x?.url ? String(x.url).trim() : "";
  if (!x?.artifactId && rawUrlMaybe && looksLikeUuid(rawUrlMaybe)) {
    x = { ...x, artifactId: rawUrlMaybe, url: undefined };
  }

  // 1) artifact branch
  if (x?.artifactId) {
    const artifactId = String(x.artifactId);
    if (looksLikeUrl(artifactId)) {
      x = { ...x, artifactId: undefined, url: artifactId };
    }
  }

  if (x?.artifactId) {
    const artifactId = String(x.artifactId);
    const backend = x.backendUrl ? String(x.backendUrl) : apiBackendUrl;

    // if caller explicitly provided a type, keep it
    let finalType: MediaItemType | undefined = x.type as
      | MediaItemType
      | undefined;

    if (finalType && finalType.includes(":")) {
      const baseType = finalType.split(":")[0] as MediaItemType;
      if (["image", "video", "audio", "document", "web"].includes(baseType)) {
        finalType = baseType;
      } else {
        finalType = "web";
      }
    } else if (
      finalType &&
      !["image", "video", "audio", "document", "web"].includes(finalType)
    ) {
      finalType = "web";
    }

    // if not provided, infer from metadata (this fixes PDFs)
    if (!finalType || finalType === "image") {
      const meta = await fetchArtifactMeta(api, artifactId, backend);
      const inferred = inferTypeFromArtifactMeta(meta);
      if (inferred) finalType = inferred;
    }

    const out: MediaItem = {
      id: crypto.randomUUID(),
      artifactId,
      backendUrl: x.backendUrl ? String(x.backendUrl) : undefined,
      thumbUrl: x.thumbUrl ? String(x.thumbUrl) : undefined,
      type: finalType || "image",
      title: x.title ? String(x.title) : undefined,
      contentType: x.contentType ? String(x.contentType) : undefined,
      reactive:
        x?.reactive ||
        resolveReactiveConfig({
          type: x?.type,
          url: x?.url,
          artifactType: x?.type,
        }),
    };
    console.debug("[MediaFrame] normalizeIncomingItemAsync artifact", out);
    return out;
  }

  // 2) url branch (same as "+")
  const backendHint = x?.backendUrl ? String(x.backendUrl) : undefined;

  const rawUrl = x?.url ? String(x.url) : "";
  let resolvedUrl = rawUrl
    ? resolveRelative(rawUrl, backendHint || apiBackendUrl)
    : "";

  let finalType: MediaItemType = (x?.type as MediaItemType) || "web";
  let contentType: string | undefined = x?.contentType
    ? String(x.contentType)
    : undefined;

  if (
    finalType &&
    !["image", "video", "audio", "document", "web"].includes(finalType)
  ) {
    finalType = "web";
  }

  if (!x?.type) {
    const guessed = detectTypeFromUrl(resolvedUrl);
    if (guessed) finalType = guessed;
  }

  if (finalType === "web" && looksLikeStreamUrl(resolvedUrl)) {
    finalType = "video";
  }

  if (finalType === "web") {
    const ct = await probeContentType(resolvedUrl);
    const inferred = typeFromContentType(ct);
    if (ct) contentType = ct;
    if (inferred) finalType = inferred;
  }

  let resolvedThumbUrl = x?.thumbUrl ? String(x.thumbUrl) : undefined;
  if (resolvedUrl && (finalType === "web" || hasCustomScheme(resolvedUrl))) {
    try {
      const resolved = await resolveResourceUrl(
        api,
        resolvedUrl,
        backendHint || apiBackendUrl,
        finalType === "web" ? finalType : undefined,
      );
      if (resolved?.items && Array.isArray(resolved.items)) {
        return (await Promise.all(
          resolved.items.map((item: any) =>
            normalizeIncomingItemAsync(
              api,
              { ...item, type: "image", url: item.url || item.content_url },
              apiBackendUrl,
            ),
          ),
        )) as MediaItem[];
      }
      if (resolved?.preview_url) resolvedThumbUrl = resolved.preview_url;
      if (resolved?.content_url) resolvedUrl = resolved.content_url;
      if (!resolved?.content_url && resolved?.url) resolvedUrl = resolved.url;
      if (resolved?.type) {
        finalType = (resolved?.type as MediaItemType) || finalType;
      }
    } catch {
      // ignore resolution failures
    }
  }

  const out: MediaItem = {
    id: crypto.randomUUID(),
    url: resolvedUrl,
    backendUrl: backendHint,
    thumbUrl: resolvedThumbUrl,
    type: finalType,
    title: x?.title
      ? String(x.title)
      : resolvedUrl
        ? resolvedUrl.split("/").pop()
        : "Untitled",
    contentType,
    reactive:
      x?.reactive ||
      resolveReactiveConfig({
        type: x?.type,
        url: resolvedUrl || x?.url,
        artifactType: x?.type,
      }),
  };
  console.debug("[MediaFrame] normalizeIncomingItemAsync url", out);
  return out;
}

/** ---------------- COMPONENT ---------------- */

const MediaFramePanel: React.FC<{
  api: any;
  pluginId?: string;
  id?: string;
  defaultPosition?: { x: number; y: number };
  defaultSize?: { width: number; height: number };
  className?: string;
  onClose?: () => void;
  [key: string]: any;
}> = ({
  api,
  pluginId,
  id,
  defaultPosition,
  defaultSize,
  className,
  onClose,
  ...rest
}) => {
  const fallbackHeaderHidden =
    rest.isHeaderHidden === true ||
    rest.panel?.isHeaderHidden === true ||
    rest.panel?.showTitle === false ||
    rest.showTitle === false;
  let isHeaderHidden = fallbackHeaderHidden;
  try {
    const panel = usePanel();
    isHeaderHidden = panel?.isHeaderHidden ?? fallbackHeaderHidden;
  } catch {
    isHeaderHidden = fallbackHeaderHidden;
  }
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
  const panelId = rest.panelId || rest.panel?.id || `media-frame:${instanceId}`;

  const [items, setItems] = usePluginStorage<MediaItem[]>(panelId, "items", []);
  const [selectedIndex, setSelectedIndex] = usePluginStorage<number | null>(
    panelId,
    "selected-index",
    null,
  );
  const [viewMode, setViewMode] = usePluginStorage<string>(
    panelId,
    "view-mode",
    "single",
  );
  const [showPlaylist, setShowPlaylist] = usePluginStorage<boolean>(
    panelId,
    "show-playlist",
    true,
  );

  // Persisted init marker (legacy state; retained for compatibility).
  const [didInit, setDidInit] = usePluginStorage<boolean>(
    panelId,
    "did-init",
    false,
  );
  const [lastHandledOpenRevision, setLastHandledOpenRevision] =
    usePluginStorage<number | null>(panelId, "last-open-revision", null);
  const hasResolvedInitialPayloadRef = useRef(false);

  const [isAddingUrl, setIsAddingUrl] = useState(false);
  const [urlInput, setUrlInput] = useState("");

  const { initialItems, initialMode, initialSelectIndex } = rest;
  const intentMode = rest.intent?.mode as "replace" | "append" | undefined;
  const openRevision = rest.openRevision as number | undefined;
  const backendUrl = api?.utils?.backendUrl;
  const initialPayloadKey = useMemo(() => {
    if (!Array.isArray(initialItems) || initialItems.length === 0) return "";
    try {
      return JSON.stringify({
        items: initialItems,
        selectIndex: initialSelectIndex ?? 0,
        mode: initialMode ?? intentMode ?? "replace",
        openRevision: openRevision ?? null,
      });
    } catch {
      return `${initialItems.length}:${initialSelectIndex ?? 0}:${initialMode ?? intentMode ?? "replace"}:${openRevision ?? ""}`;
    }
  }, [initialItems, initialMode, initialSelectIndex, intentMode, openRevision]);
  const lastAppliedPayloadKeyRef = useRef<string>("");

  useEffect(() => {
    syncRenderablesFromLotus(api).catch(() => undefined);
  }, []);

  const { updatePanel } = usePanelLifecycle(api.plugin.request, {
    panelId,
    panelType: "media",
    title: rest.title || "Media Frame",
    windowId: rest.panel?.id || rest.windowId || id || null,
    meta: { items: items.length, selectedIndex, viewMode },
  });

  useEffect(() => {
    const simpleItems: PanelItem[] = items.map((it) => ({
      id: it.id,
      artifactId: it.artifactId,
      url: it.url,
      type: it.type,
      title: it.title,
    }));
    updatePanel({ items: simpleItems, meta: { items: items.length, selectedIndex, viewMode } });
  }, [items, selectedIndex, viewMode]);

  const touchPanel = () => {
    updatePanel({ lastActive: true, meta: { items: items.length, selectedIndex, viewMode } });
  };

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

    async function run() {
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
        if (
          resolvedOpenRevision !== null &&
          lastHandledOpenRevision === null
        ) {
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

      const mode: "replace" | "append" = initialMode ?? intentMode ?? "replace";

      // Keep behavior aligned with manual add path: normalize asynchronously.
      const normalizedArrays = await Promise.all(
        initialItems.map((it: any) =>
          normalizeIncomingItemAsync(api, it, api.utils.backendUrl),
        ),
      );

      const normalized: MediaItem[] = [];
      for (const res of normalizedArrays) {
        if (!res) continue;
        if (Array.isArray(res)) {
          normalized.push(...res);
        } else {
          normalized.push(res);
        }
      }

      if (cancelled) return;

      if (initialPayloadKey) {
        lastAppliedPayloadKeyRef.current = initialPayloadKey;
      }
      if (resolvedOpenRevision !== null) {
        setLastHandledOpenRevision(resolvedOpenRevision);
      }

      if (mode === "replace") {
        setItems(() => normalized);
        setSelectedIndex(initialSelectIndex ?? 0);
      } else {
        setItems((prev) => [...prev, ...normalized]);
        setSelectedIndex((prev) => (prev === null ? 0 : prev));
      }

      setDidInit(true);
    }

    run();

    return () => {
      cancelled = true;
    };
  }, [
    backendUrl,
    initialItems,
    initialMode,
    initialPayloadKey,
    initialSelectIndex,
    intentMode,
    items.length,
    didInit,
    lastHandledOpenRevision,
    setLastHandledOpenRevision,
    setDidInit,
    setItems,
    setSelectedIndex,
  ]);

  // optional global drops (legacy)
  useEffect(() => {
    const handleGlobalDrop = (e: any) => {
      const d = e?.detail;
      if (!d) return;

      if (d.artifactId) {
        addArtifact(
          String(d.artifactId),
          d.type,
          d.thumbUrl,
          d.backendUrl,
          d.title,
        );
        return;
      }
      if (d.url) {
        addUrl(String(d.url), d.type, d.thumbUrl, d.backendUrl, d.title);
      }
    };

    window.addEventListener("embeddr:media-dropped", handleGlobalDrop as any);
    return () =>
      window.removeEventListener(
        "embeddr:media-dropped",
        handleGlobalDrop as any,
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentItem =
    selectedIndex !== null && items[selectedIndex]
      ? items[selectedIndex]
      : null;

  const currentVideoPersistenceKey = useMemo(() => {
    if (!currentItem || currentItem.type !== "video") return false;
    // Disable resume-position persistence for streamed scenes (stash, comfyui
    // streams, anything that's transcoded on the fly). VideoPlayer's resume
    // logic rewrites the URL with `?start=NN`, which forces stash to re-transcode
    // from a seek point — for AVI sources that means continuous re-buffering
    // every time the user re-opens the artifact. Persistence still applies to
    // local/static videos where range requests are cheap.
    const url = String(currentItem.url || "").toLowerCase();
    const isStreamed =
      url.includes("/stream") ||
      url.startsWith("stash://") ||
      url.includes("/scene/");
    if (isStreamed) return false;
    return `media-frame:${panelId}:video:${currentItem.id}`;
  }, [currentItem, panelId]);

  const activeRenderable = useMemo(
    () => resolveRenderable(currentItem, { api }),
    [currentItem, api],
  );

  /** ---------------- MUTATORS ---------------- */

  const addArtifact = (
    artifactId: string,
    type?: MediaItemType,
    thumbUrl?: string,
    backendUrl?: string,
    title?: string,
  ) => {
    // If type missing, set provisional "image" and let normalize logic handle on MCP path.
    // For DnD you usually DO have type, so this is fine.
    const newItem: MediaItem = {
      id: crypto.randomUUID(),
      artifactId,
      type: type || "image",
      thumbUrl,
      backendUrl,
      title,
    };

    setItems((prev) => {
      const next = [...prev, newItem];
      if (prev.length === 0) setSelectedIndex(0);
      else if (selectedIndex === null) setSelectedIndex(0);
      return next;
    });
  };

  const addUrl = async (
    url: string,
    type?: MediaItemType,
    thumbUrl?: string,
    backendUrl?: string,
    title?: string,
  ) => {
    // If user pasted a UUID into the URL box, treat it as an artifact
    if (looksLikeUuid(url)) {
      // This will render using /api/artifacts/:id/content (NOT base/:id)
      addArtifact(url, undefined, undefined, backendUrl, title);
      return;
    }

    let finalUrl = url;

    if (!isAbsolute(finalUrl)) {
      finalUrl = resolveRelative(finalUrl, backendUrl || api.utils.backendUrl);
    }

    // Try backend resolution first (handles galleries, special URLs)
    try {
      const resolved: any = await resolveResourceUrl(
        api,
        finalUrl,
        backendUrl || api.utils.backendUrl,
        type,
      );
      if (resolved) {
        // If it returns a list of items (e.g. gallery)
        if (resolved.items && Array.isArray(resolved.items)) {
          console.debug("[MediaFrame] Resolved collection:", resolved.items);
          const newItems = await Promise.all(
            resolved.items.map((it: any) =>
              normalizeIncomingItemAsync(api, it, api.utils.backendUrl),
            ),
          );
          setItems((prev) => {
            const next = [...prev, ...newItems];
            if (prev.length === 0 && newItems.length > 0) setSelectedIndex(0);
            else if (selectedIndex === null && next.length > 0)
              setSelectedIndex(0);
            return next;
          });
          return;
        }

        // Single item updates
        if (resolved.url) finalUrl = resolved.url;
        if (resolved.preview_url && !thumbUrl) thumbUrl = resolved.preview_url;
        if (resolved.type) type = resolved.type as MediaItemType;
        if (resolved.title && !title) title = resolved.title;
      }
    } catch (e) {
      console.warn("[MediaFrame] Resolution failed", e);
    }

    let finalType: MediaItemType = type || "web";
    let contentType: string | undefined;

    if (!type) {
      const guessed = detectTypeFromUrl(finalUrl);
      if (guessed) finalType = guessed;
    }

    if (finalType === "web" && looksLikeStreamUrl(finalUrl)) {
      finalType = "video";
    }

    if (finalType === "web") {
      const ct = await probeContentType(finalUrl);
      const inferred = typeFromContentType(ct);
      if (ct) contentType = ct;
      if (inferred) finalType = inferred;
    }

    const newItem: MediaItem = {
      id: crypto.randomUUID(),
      url: finalUrl,
      type: finalType,
      thumbUrl,
      backendUrl,
      title: title || finalUrl.split("/").pop() || "Untitled",
      contentType,
    };

    setItems((prev) => {
      const next = [...prev, newItem];
      if (prev.length === 0) setSelectedIndex(0);
      else if (selectedIndex === null) setSelectedIndex(0);
      return next;
    });
  };

  const handleDelete = (itemId: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.id === itemId);
      const next = prev.filter((i) => i.id !== itemId);

      setSelectedIndex((cur) => {
        if (cur === null) return next.length ? 0 : null;
        if (idx === -1) return cur;
        if (cur === idx)
          return next.length
            ? Math.max(0, Math.min(cur, next.length - 1))
            : null;
        if (cur > idx) return cur - 1;
        return cur;
      });

      return next;
    });
  };

  const handleClearAll = () => {
    setItems(() => []);
    setSelectedIndex(() => null);
  };

  const handleManualAdd = () => {
    const u = urlInput.trim();
    if (!u) return;
    addUrl(u);
    setUrlInput("");
    setIsAddingUrl(false);
  };

  /** ---------------- DND ---------------- */

  const { isDragOver, handleDragOver, handleDrop, handleDragLeave } =
    usePluginDrop({
      onArtifact: (artifact: any) => {
        let type: MediaItemType = "image";

        const directTypeRaw = String(
          artifact.type || artifact.media_type || "",
        ).toLowerCase();
        const directType = directTypeRaw.split(":")[0];
        const base = String(artifact.base_type_name || "").toLowerCase();
        const tn = String(artifact.type_name || "").toLowerCase();
        const ext = String(
          artifact.metadata_json?.extension || "",
        ).toLowerCase();
        const uri = String(artifact.uri || artifact.url || "").toLowerCase();

        if (directType === "video") type = "video";
        else if (directType === "audio") type = "audio";
        else if (directType === "document" || directType === "pdf")
          type = "document";
        else {
          const extNormalized = ext.startsWith(".")
            ? ext
            : ext
              ? `.${ext}`
              : "";
          const isPdf =
            extNormalized === ".pdf" ||
            uri.endsWith(".pdf") ||
            base === "document" ||
            base.startsWith("document:") ||
            tn === "document" ||
            tn.startsWith("document:") ||
            tn === "pdf";
          const isAudio =
            base === "audio" ||
            base.startsWith("audio:") ||
            tn === "audio" ||
            tn.startsWith("audio:") ||
            [".mp3", ".wav", ".aac", ".m4a", ".flac", ".ogg", ".opus"].includes(
              extNormalized,
            ) ||
            uri.endsWith(".mp3") ||
            uri.endsWith(".wav") ||
            uri.endsWith(".aac") ||
            uri.endsWith(".m4a") ||
            uri.endsWith(".flac") ||
            uri.endsWith(".ogg") ||
            uri.endsWith(".opus");

          if (isPdf) type = "document";
          else if (
            base === "video" ||
            base.startsWith("video:") ||
            tn === "video" ||
            tn.startsWith("video:")
          )
            type = "video";
          else if (isAudio) type = "audio";
          else type = "image";
        }

        const preview =
          artifact.previewUrl || artifact.preview_url || artifact.thumbUrl;
        const backendUrl = artifact.backendUrl || artifact.backend_url;
        const content = artifact.content_url || artifact.url;
        const artifactId = String(artifact.id || artifact.artifactId || "");

        if (content && (!artifactId || !looksLikeUuid(artifactId))) {
          addUrl(content, type, preview, backendUrl, artifact.title);
          return;
        }

        addArtifact(artifactId, type, preview, backendUrl, artifact.title);
      },
      onFile: (file: File) => {
        const url = URL.createObjectURL(file);
        let type: MediaItemType = "web";
        if (file.type.startsWith("video/")) type = "video";
        else if (file.type.startsWith("audio/")) type = "audio";
        else if (file.type.startsWith("image/")) type = "image";
        else if (file.type.includes("pdf")) type = "document";

        addUrl(url, type, undefined, undefined, file.name);
      },
      onUrl: (url: string) => addUrl(url),
    });

  /** ---------------- DERIVED ---------------- */

  const currentUrls = useMemo(() => {
    if (!currentItem || activeRenderable) return null;
    return resolveMediaUrls(currentItem, api.utils.backendUrl);
  }, [currentItem, activeRenderable, api.utils.backendUrl]);

  const signedCurrentUrls = useMemo(() => {
    if (!currentUrls) return null;
    const apiKey = api?.utils?.getApiKey?.();
    const allowQueryAuthFallback =
      api?.utils?.allowMediaQueryAuthFallback === true ||
      (typeof window !== "undefined" &&
        window.localStorage?.getItem("embeddr:allow-media-query-auth") === "1");
    return {
      ...currentUrls,
      contentUrl: appendAuthToUrl(
        currentUrls.contentUrl,
        apiKey,
        allowQueryAuthFallback,
      ),
      previewUrl: currentUrls.previewUrl
        ? appendAuthToUrl(
            currentUrls.previewUrl,
            apiKey,
            allowQueryAuthFallback,
          )
        : currentUrls.previewUrl,
    };
  }, [currentUrls, api]);

  /** ---------------- UI ---------------- */

  return (
    <div
      className={[
        "flex flex-col h-full w-full overflow-hidden min-h-0",
        "bg-background/95 backdrop-blur",
        className ?? "",
      ].join(" ")}
      onMouseDown={touchPanel}
    >
      {!isHeaderHidden && (
        <div className="flex items-center justify-between p-2 border-b bg-muted/20 shrink-0 z-20">
          <div className="flex items-center gap-1">
            <Button
              variant={isAddingUrl ? "secondary" : "ghost"}
              size="icon"
              className="h-7 w-7"
              onClick={() => setIsAddingUrl(!isAddingUrl)}
              title="Add URL"
            >
              <Plus className="w-4 h-4" />
            </Button>

            <div className="h-4 w-px bg-border mx-1" />

            {items.length > 1 && (
              <Button
                variant={showPlaylist ? "secondary" : "ghost"}
                size="icon"
                className="h-7 w-7"
                onClick={() => setShowPlaylist(!showPlaylist)}
                title={showPlaylist ? "Hide Playlist" : "Show Playlist"}
                disabled={items.length === 0 || viewMode === "grid"}
              >
                <List className="w-4 h-4" />
              </Button>
            )}
            {items.length > 1 && (
              <>
                {viewMode !== "single" ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => setViewMode("single")}
                    title="Single View"
                    disabled={items.length === 0}
                  >
                    <Maximize2 className="w-4 h-4" />
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => setViewMode("grid")}
                    title="Grid View"
                    disabled={items.length === 0}
                  >
                    <LayoutGrid className="w-4 h-4" />
                  </Button>
                )}
              </>
            )}
            {items.length > 0 && (
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => {
                  api.events?.emit?.("ui:display_lightbox", {
                    title: rest.title || "Lightbox",
                    items,
                    selectIndex: selectedIndex ?? 0,
                    windowStrategy: "spawn",
                    focus: true,
                  });
                }}
                title="Open Lightbox"
                disabled={items.length === 0}
              >
                <Maximize className="w-4 h-4" />
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground font-mono">
              {items.length > 0
                ? `${(selectedIndex ?? 0) + 1} / ${items.length}`
                : "Empty"}
            </span>
            {items.length > 0 && (
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 hover:text-destructive"
                onClick={handleClearAll}
                title="Clear All"
              >
                <Trash2 className="w-4 h-4" />
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Content */}
      <div
        className={`flex-1 flex flex-col relative overflow-hidden transition-colors min-h-0 w-full ${
          isDragOver ? "bg-primary/20 ring-2 ring-primary inset-0" : ""
        }`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {/* Add URL bar */}
        {isAddingUrl && (
          <div className="absolute top-0 left-0 right-0 z-50 p-2 bg-background/95 backdrop-blur border-b flex gap-2 animate-in slide-in-from-top-2 fade-in duration-200">
            <Input
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="Paste URL (image, video, web)... (UUID = artifact)"
              className="h-8 text-sm"
              onKeyDown={(e) => e.key === "Enter" && handleManualAdd()}
              autoFocus
            />
            <Button size="sm" onClick={handleManualAdd} className="h-8">
              Add
            </Button>
          </div>
        )}

        {isDragOver && (
          <div className="absolute inset-0 flex items-center justify-center bg-background/80 z-50 pointer-events-none fade-in zoom-in duration-200">
            <div className="flex flex-col items-center gap-4 text-primary animate-pulse">
              <Plus className="w-16 h-16" />
              <h3 className="text-2xl font-bold">Drop Media to Add</h3>
            </div>
          </div>
        )}

        {items.length === 0 ? (
          <div className="flex-1 w-full h-full flex flex-col items-center justify-center text-muted-foreground/50 gap-4 p-8 text-center select-none bg-muted/5">
            <Film className="w-20 h-20 opacity-20" />
            <div className="max-w-xs">
              <p className="font-medium text-foreground/80 mb-1">
                No Media Selected
              </p>
              <p className="text-sm">
                Drag and drop images, videos, audio, PDFs, or URLs here to
                create a playlist.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsAddingUrl(true)}
            >
              <Plus className="w-4 h-4 mr-2" />
              Add URL Manually
            </Button>
          </div>
        ) : viewMode === "grid" ? (
          <ScrollArea className="flex-1 w-full h-full bg-muted/10">
            <div className="p-4 grid grid-cols-2 md:grid-cols-3 gap-3">
              {items.map((item, idx) => {
                const renderable = resolveRenderable(item, { api });
                const reactivePresentation = resolvePanelReactivePresentation(
                  item,
                  api.utils.backendUrl,
                );
                if (renderable?.renderThumbnail) {
                  const Thumbnail = renderable.renderThumbnail;
                  return (
                    <div
                      key={item.id}
                      className={
                        `relative aspect-square group overflow-hidden border bg-card cursor-pointer transition-all rounded ` +
                        (idx === selectedIndex
                          ? "ring-2 ring-primary border-transparent shadow-md"
                          : "border-border hover:border-primary/50")
                      }
                      onClick={() => {
                        setSelectedIndex(idx);
                        setViewMode("single");
                      }}
                    >
                      <Thumbnail api={api} item={item} context={{ api }} />
                      <div className="absolute inset-x-0 bottom-0 p-2 transform translate-y-full group-hover:translate-y-0 transition-transform">
                        <p className="text-[10px] text-white truncate">
                          {item.title}
                        </p>
                      </div>
                    </div>
                  );
                }

                const { contentUrl, previewUrl, backend } = resolveMediaUrls(
                  {
                    ...item,
                    artifactId:
                      resolveReactiveArtifactIdForItem(
                        item,
                        api.utils.backendUrl,
                      ) || item.artifactId,
                  },
                  api.utils.backendUrl,
                );
                const thumb = previewUrl || contentUrl;
                const hasReactiveCustomSource =
                  hasCustomScheme(String(item.url || "")) &&
                  !resolveReactiveArtifactIdForItem(item, api.utils.backendUrl);

                return (
                  <div
                    key={item.id}
                    className={`
                      relative aspect-square group overflow-hidden border bg-card cursor-pointer transition-all rounded
                      ${
                        idx === selectedIndex
                          ? "ring-2 ring-primary border-transparent shadow-md"
                          : "border-border hover:border-primary/50"
                      }
                    `}
                    onClick={() => {
                      setSelectedIndex(idx);
                      setViewMode("single");
                    }}
                  >
                    {item.type === "video" && thumb ? (
                      <EmbeddrImage
                        id={item.artifactId}
                        src={thumb}
                        className="w-full h-full object-cover"
                        alt={item.title || ""}
                        backendUrl={backend}
                        artifactType={item.type}
                        contentUrl={contentUrl}
                        previewUrl={previewUrl}
                        artifactPayload={buildArtifactPayload(
                          item,
                          contentUrl,
                          previewUrl,
                        )}
                      />
                    ) : item.type === "video" ? (
                      <video
                        src={contentUrl}
                        className="w-full h-full object-cover"
                        muted
                        playsInline
                        preload="metadata"
                      />
                    ) : item.type === "audio" ? (
                      <div className="w-full h-full bg-indigo-950 flex items-center justify-center">
                        <Music className="w-8 h-8 text-white/50" />
                      </div>
                    ) : item.type === "document" ? (
                      <div className="w-full h-full bg-orange-950/20 flex items-center justify-center">
                        <FileText className="w-8 h-8 text-orange-500/50" />
                      </div>
                    ) : item.type === "web" || hasReactiveCustomSource ? (
                      <div
                        className={`w-full h-full flex flex-col items-center justify-center gap-2 ${toneClass(
                          reactivePresentation?.tone || "default",
                        )}`}
                      >
                        {reactivePresentation?.logoUrl ? (
                          <img
                            src={reactivePresentation.logoUrl}
                            alt={reactivePresentation.label}
                            className="h-8 w-8 rounded"
                          />
                        ) : (
                          <Globe className="w-8 h-8" />
                        )}
                        <span className="text-xs font-medium">
                          {reactivePresentation?.shortLabel || "Web"}
                        </span>
                      </div>
                    ) : thumb ? (
                      <EmbeddrImage
                        id={item.artifactId}
                        src={thumb}
                        className="w-full h-full object-cover"
                        alt={item.title || ""}
                        backendUrl={backend}
                        artifactType={item.type}
                        contentUrl={contentUrl}
                        previewUrl={previewUrl}
                        artifactPayload={buildArtifactPayload(
                          item,
                          contentUrl,
                          previewUrl,
                        )}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-muted-foreground">
                        <FileText className="w-6 h-6 opacity-50" />
                      </div>
                    )}

                    <div className="absolute inset-x-0 bottom-0 p-2 transform translate-y-full group-hover:translate-y-0 transition-transform">
                      <p className="text-[10px] text-white truncate">
                        {item.title}
                      </p>
                    </div>

                    <button
                      className="absolute top-1 right-1 hover:bg-destructive text-white p-1 opacity-0 group-hover:opacity-100 transition-opacity"
                      onClick={(e) => handleDelete(item.id, e)}
                      title="Remove"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        ) : (
          <div className="flex-1 w-full relative bg-transparent overflow-hidden">
            <div className="absolute inset-0 flex items-center justify-center">
              {activeRenderable && currentItem ? (
                (() => {
                  const ActiveRenderable = activeRenderable.render;
                  return (
                    <ActiveRenderable
                      api={api}
                      item={currentItem}
                      context={{ api }}
                    />
                  );
                })()
              ) : (
                currentItem &&
                signedCurrentUrls && (
                  <>
                    {currentItem.type === "video" ? (
                      <div className="h-full w-full bg-black">
                        <VideoPlayer
                          src={signedCurrentUrls.contentUrl}
                          poster={signedCurrentUrls.previewUrl}
                          autoPlay
                          loop
                          className="h-full w-full"
                          preload={items.length > 1 ? "metadata" : "auto"}
                          persistenceKey={currentVideoPersistenceKey}
                        />
                      </div>
                    ) : currentItem.type === "audio" ? (
                      <audio
                        src={signedCurrentUrls.contentUrl}
                        controls
                        className="w-80"
                        autoPlay
                      />
                    ) : currentItem.type === "image" ? (
                      <EmbeddrImage
                        id={currentItem.artifactId}
                        backendUrl={signedCurrentUrls.backend}
                        artifactType="image"
                        src={signedCurrentUrls.contentUrl}
                        contentUrl={signedCurrentUrls.contentUrl}
                        previewUrl={signedCurrentUrls.previewUrl}
                        artifactPayload={buildArtifactPayload(
                          currentItem,
                          signedCurrentUrls.contentUrl,
                          signedCurrentUrls.previewUrl,
                        )}
                        className="max-w-full max-h-full object-contain"
                      />
                    ) : currentItem.type === "document" ? (
                      <div className="w-full h-full bg-white relative">
                        <iframe
                          src={signedCurrentUrls.contentUrl}
                          className="w-full h-full border-none"
                          title="Document Content"
                        />
                        <div className="absolute bottom-4 right-4 z-10">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              window.open(
                                signedCurrentUrls.contentUrl,
                                "_blank",
                              )
                            }
                          >
                            <ExternalLink className="w-3 h-3 mr-2" />
                            Open External
                          </Button>
                        </div>
                      </div>
                    ) : currentItem.type === "web" ? (
                      <div className="w-full h-full bg-white relative">
                        <iframe
                          src={signedCurrentUrls.contentUrl}
                          className="w-full h-full border-none"
                          title="Web Content"
                          sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                        />
                        <div className="absolute bottom-4 right-4 z-10">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              window.open(
                                signedCurrentUrls.contentUrl,
                                "_blank",
                              )
                            }
                          >
                            <ExternalLink className="w-3 h-3 mr-2" />
                            Open External
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="w-full h-full flex items-center justify-center relative">
                        {currentItem.artifactId ? (
                          <EmbeddrImage
                            id={currentItem.artifactId}
                            backendUrl={signedCurrentUrls.backend}
                            artifactType="image"
                            src={signedCurrentUrls.contentUrl}
                            className="max-w-full max-h-full object-contain"
                          />
                        ) : (
                          <img
                            src={signedCurrentUrls.contentUrl}
                            alt="Media"
                            className="max-w-full max-h-full object-contain"
                          />
                        )}
                      </div>
                    )}
                  </>
                )
              )}
            </div>
          </div>
        )}
      </div>

      {/* Playlist strip */}
      {items.length > 1 && viewMode === "single" && showPlaylist && (
        <div className="h-28 border-t bg-background/20 flex flex-col shrink-0 z-10 transition-all">
          <ScrollArea
            className="flex-1 w-full whitespace-nowrap bg-muted/30 pb-2"
            variant="left-border"
            type="always"
            orientation="horizontal"
          >
            <div className="flex p-2 gap-1 min-w-max">
              {items.map((item, idx) => {
                const renderable = resolveRenderable(item, { api });
                if (renderable?.renderThumbnail) {
                  const Thumbnail = renderable.renderThumbnail;
                  return (
                    <div
                      key={item.id}
                      className={
                        `relative group w-20 h-20 overflow-hidden border bg-card cursor-pointer shrink-0 transition-all rounded ` +
                        (idx === selectedIndex
                          ? "border border-primary shadow-lg"
                          : "border-border hover:border-primary/50 opacity-70 hover:opacity-100")
                      }
                      onClick={() => setSelectedIndex(idx)}
                    >
                      <Thumbnail api={api} item={item} context={{ api }} />
                    </div>
                  );
                }

                const reactivePresentation = resolvePanelReactivePresentation(
                  item,
                  api.utils.backendUrl,
                );
                const { contentUrl, previewUrl, backend } = resolveMediaUrls(
                  {
                    ...item,
                    artifactId:
                      resolveReactiveArtifactIdForItem(
                        item,
                        api.utils.backendUrl,
                      ) || item.artifactId,
                  },
                  api.utils.backendUrl,
                );
                const thumb = previewUrl || contentUrl;
                const hasReactiveCustomSource =
                  hasCustomScheme(String(item.url || "")) &&
                  !resolveReactiveArtifactIdForItem(item, api.utils.backendUrl);

                return (
                  <div
                    key={item.id}
                    className={`
                      relative group w-20 h-20 overflow-hidden border bg-card cursor-pointer shrink-0 transition-all rounded
                      ${
                        idx === selectedIndex
                          ? "border border-primary shadow-lg"
                          : "border-border hover:border-primary/50 opacity-70 hover:opacity-100"
                      }
                    `}
                    onClick={() => setSelectedIndex(idx)}
                  >
                    {item.type === "video" && thumb ? (
                      <EmbeddrImage
                        id={item.artifactId}
                        src={thumb}
                        className="w-full h-full object-cover"
                        alt={item.title || ""}
                        backendUrl={backend}
                        artifactType={item.type}
                        contentUrl={contentUrl}
                        previewUrl={previewUrl}
                        artifactPayload={buildArtifactPayload(
                          item,
                          contentUrl,
                          previewUrl,
                        )}
                      />
                    ) : item.type === "video" ? (
                      <video
                        src={contentUrl}
                        className="w-full h-full object-cover"
                        muted
                        playsInline
                        preload="metadata"
                      />
                    ) : item.type === "audio" ? (
                      <div className="w-full h-full bg-indigo-950 flex items-center justify-center">
                        <Music className="w-8 h-8 text-white/50" />
                      </div>
                    ) : item.type === "document" ? (
                      <div className="w-full h-full bg-orange-950 flex items-center justify-center">
                        <FileText className="w-8 h-8 text-white/50" />
                      </div>
                    ) : item.type === "web" || hasReactiveCustomSource ? (
                      <div
                        className={`w-full h-full flex flex-col items-center justify-center gap-2 ${toneClass(
                          reactivePresentation?.tone || "default",
                        )}`}
                      >
                        {reactivePresentation?.logoUrl ? (
                          <img
                            src={reactivePresentation.logoUrl}
                            alt={reactivePresentation.label}
                            className="h-8 w-8 rounded"
                          />
                        ) : (
                          <Globe className="w-8 h-8 text-white/50" />
                        )}
                        <span className="text-[10px] font-medium">
                          {reactivePresentation?.shortLabel || "Web"}
                        </span>
                      </div>
                    ) : thumb ? (
                      <EmbeddrImage
                        id={item.artifactId}
                        src={thumb}
                        className="w-full h-full object-cover"
                        alt={item.title || ""}
                        backendUrl={backend}
                        artifactType={item.type}
                        contentUrl={contentUrl}
                        previewUrl={previewUrl}
                        artifactPayload={buildArtifactPayload(
                          item,
                          contentUrl,
                          previewUrl,
                        )}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-muted-foreground">
                        <FileText className="w-4 h-4 opacity-50" />
                      </div>
                    )}

                    <div className="absolute bottom-0 right-0 p-0.5">
                      {item.type === "video" && (
                        <Film className="w-3 h-3 text-white" />
                      )}
                      {item.type === "audio" && (
                        <Music className="w-3 h-3 text-white" />
                      )}
                      {item.type === "document" && (
                        <FileText className="w-3 h-3 text-white" />
                      )}
                      {item.type === "web" && (
                        <Globe className="w-3 h-3 text-white" />
                      )}
                    </div>

                    <button
                      className="absolute top-0.5 right-0.5 hover:bg-destructive text-white p-0.5 opacity-0 group-hover:opacity-100 transition-opacity rounded"
                      onClick={(e) => handleDelete(item.id, e)}
                      title="Remove"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        </div>
      )}
    </div>
  );
};

export default MediaFramePanel;
