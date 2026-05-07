import React, { useEffect, useMemo, useRef } from "react";
import { Button } from "@embeddr/react-ui/ui";
import { EmbeddrDnDTypes } from "@embeddr/react-ui/lib/dnd";
import { LightboxViewer } from "@embeddr/react-ui/components/embeddr";
import {
  resolveRenderable,
  syncRenderablesFromLotus,
} from "@embeddr/react-ui/lib/renderables";
import { usePluginStorage, usePanelLifecycle } from "@embeddr/react-ui/hooks";
import type { PanelItem } from "@embeddr/react-ui/hooks";
import type {
  Gallery,
  GalleryImage,
  ImageAction,
} from "@embeddr/react-ui/types";
import { LayoutPanelTop, Trash2 } from "lucide-react";
import {
  type MediaItem,
  type MediaItemType,
  hasCustomScheme,
  resolveRelative,
  artifactContentPath,
  resolveMediaUrls,
} from "../types";

function looksLikeUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    (value || "").trim(),
  );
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

function parseDropJson(raw?: string | null) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function normalizeDropType(raw: unknown): MediaItemType {
  const value = String(raw || "")
    .trim()
    .toLowerCase();

  if (value === "image") return "image";
  if (value === "video") return "video";
  if (value === "audio") return "audio";
  if (value === "document") return "document";
  return "web";
}

async function normalizeIncomingItemAsync(
  value: any,
  apiBackendUrl: string,
): Promise<MediaItem> {
  let item = value;
  const rawUrlMaybe = item?.url ? String(item.url).trim() : "";
  if (
    !item?.artifactId &&
    rawUrlMaybe &&
    /^[0-9a-f-]{36}$/i.test(rawUrlMaybe)
  ) {
    item = { ...item, artifactId: rawUrlMaybe, url: undefined };
  }

  if (item?.artifactId) {
    return {
      id: crypto.randomUUID(),
      artifactId: String(item.artifactId),
      backendUrl: item.backendUrl ? String(item.backendUrl) : undefined,
      thumbUrl: item.thumbUrl ? String(item.thumbUrl) : undefined,
      type: normalizeDropType(item.type),
      title: item.title ? String(item.title) : undefined,
      contentType: item.contentType ? String(item.contentType) : undefined,
      reactive: item.reactive,
    };
  }

  const backendHint = item?.backendUrl ? String(item.backendUrl) : undefined;
  const rawUrl = item?.url ? String(item.url) : "";
  const resolvedUrl = rawUrl
    ? resolveRelative(rawUrl, backendHint || apiBackendUrl)
    : "";

  return {
    id: crypto.randomUUID(),
    url: resolvedUrl,
    backendUrl: backendHint,
    thumbUrl: item?.thumbUrl ? String(item.thumbUrl) : undefined,
    type: normalizeDropType(item?.type),
    title: item?.title ? String(item.title) : undefined,
    contentType: item?.contentType ? String(item.contentType) : undefined,
    reactive: item?.reactive,
  };
}

const LightboxPanel: React.FC<{
  api: any;
  pluginId?: string;
  id?: string;
  defaultPosition?: { x: number; y: number };
  defaultSize?: { width: number; height: number };
  className?: string;
  onClose?: () => void;
  [key: string]: any;
}> = ({ api, id, className, onClose, ...rest }) => {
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
    rest.panelId || rest.panel?.id || `media-lightbox:${instanceId}`;

  const [items, setItems] = usePluginStorage<MediaItem[]>(panelId, "items", []);
  const [selectedIndex, setSelectedIndex] = usePluginStorage<number>(
    panelId,
    "selected-index",
    0,
  );
  const [didInit, setDidInit] = usePluginStorage<boolean>(
    panelId,
    "did-init",
    false,
  );
  const [lastHandledOpenRevision, setLastHandledOpenRevision] =
    usePluginStorage<number | null>(panelId, "last-open-revision", null);
  const [showThumbnails, setShowThumbnails] = usePluginStorage<boolean>(
    panelId,
    "show-thumbnails",
    Boolean(rest.showThumbnails ?? true),
  );
  const hasResolvedInitialPayloadRef = useRef(false);
  const [isDragging, setIsDragging] = React.useState(false);

  const { initialItems, initialSelectIndex, initialMode } = rest;
  const openRevision = rest.openRevision as number | undefined;
  const initialPayloadKey = useMemo(() => {
    if (!Array.isArray(initialItems) || initialItems.length === 0) return "";
    try {
      return JSON.stringify({
        items: initialItems,
        selectIndex: initialSelectIndex ?? 0,
        mode: initialMode ?? "replace",
        openRevision: openRevision ?? null,
      });
    } catch {
      return `${initialItems.length}:${initialSelectIndex ?? 0}:${initialMode ?? "replace"}:${openRevision ?? ""}`;
    }
  }, [initialItems, initialSelectIndex, initialMode, openRevision]);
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

      const mode: "replace" | "append" = initialMode ?? "replace";

      const normalized = await Promise.all(
        initialItems.map((item: any) =>
          normalizeIncomingItemAsync(item, api.utils.backendUrl),
        ),
      );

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
        if (selectedIndex == null) setSelectedIndex(0);
      }

      setDidInit(true);
    }

    void run();

    return () => {
      cancelled = true;
    };
  }, [
    api.utils.backendUrl,
    didInit,
    initialItems,
    initialMode,
    initialPayloadKey,
    initialSelectIndex,
    items.length,
    lastHandledOpenRevision,
    openRevision,
    selectedIndex,
    setDidInit,
    setItems,
    setLastHandledOpenRevision,
    setSelectedIndex,
  ]);

  const { updatePanel } = usePanelLifecycle(api.plugin.request, {
    panelId,
    panelType: "lightbox",
    title: rest.title || "Lightbox",
    windowId: rest.panel?.id || rest.windowId || id || null,
    meta: { type: "lightbox", items: items.length, selectedIndex },
  });

  useEffect(() => {
    const simpleItems: PanelItem[] = items.map((item) => ({
      id: item.id,
      artifactId: item.artifactId,
      url: item.url,
      type: item.type,
      title: item.title,
    }));
    updatePanel({
      items: simpleItems,
      meta: { items: items.length, selectedIndex },
    });
  }, [items, selectedIndex, updatePanel]);

  const touchPanel = React.useCallback(() => {
    updatePanel({
      lastActive: true,
      meta: { items: items.length, selectedIndex },
    });
  }, [items.length, selectedIndex, updatePanel]);

  const appendItem = React.useCallback((item: MediaItem) => {
    setItems((prev) => {
      const next = [...prev, item];
      setSelectedIndex(next.length - 1);
      return next;
    });
  }, [setItems, setSelectedIndex]);

  const removeCurrent = React.useCallback(() => {
    setItems((prev) => {
      if (!prev.length) return prev;

      const next = prev.filter((_, idx) => idx !== selectedIndex);
      if (!next.length) {
        setSelectedIndex(0);
        return next;
      }

      const nextIndex = Math.max(0, Math.min(selectedIndex, next.length - 1));
      setSelectedIndex(nextIndex);
      return next;
    });
  }, [selectedIndex, setItems, setSelectedIndex]);

  const clearAll = React.useCallback(() => {
    setItems([]);
    setSelectedIndex(0);
  }, [setItems, setSelectedIndex]);

  const handleDrop = React.useCallback(
    async (event: React.DragEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setIsDragging(false);

      let newItem: MediaItem | null = null;
      const artifactJson =
        event.dataTransfer.getData(EmbeddrDnDTypes.ARTIFACT) ||
        event.dataTransfer.getData("application/json");
      const data = parseDropJson(artifactJson) || {};

      const rawType =
        data.type ||
        data.media_type ||
        event.dataTransfer.getData(EmbeddrDnDTypes.ARTIFACT_TYPE) ||
        "image";
      const type = normalizeDropType(rawType);

      const droppedArtifactId = String(
        data.id ||
          data.artifactId ||
          event.dataTransfer.getData(EmbeddrDnDTypes.ARTIFACT_ID) ||
          event.dataTransfer.getData(EmbeddrDnDTypes.IMAGE_ID) ||
          "",
      ).trim();
      const artifactId = looksLikeUuid(droppedArtifactId)
        ? droppedArtifactId
        : undefined;

      const droppedUrl = normalizeArtifactApiPath(
        data.content_url ||
          data.url ||
          event.dataTransfer.getData(EmbeddrDnDTypes.IMAGE_URL) ||
          event.dataTransfer.getData(EmbeddrDnDTypes.VIDEO_URL) ||
          "",
      );

      if (artifactJson || droppedUrl || artifactId) {
        const contentUrl =
          promoteArtifactPreviewToContent(droppedUrl) ||
          (artifactId ? artifactContentPath(artifactId) : "");
        newItem = {
          id: crypto.randomUUID(),
          artifactId,
          url: contentUrl || undefined,
          thumbUrl:
            normalizeArtifactApiPath(
              data.preview_url ||
                data.previewUrl ||
                data.thumbUrl ||
                data.thumb_url ||
                event.dataTransfer.getData(EmbeddrDnDTypes.PREVIEW_URL) ||
                "",
            ) || undefined,
          type,
          title: data.title,
          backendUrl:
            data.backendUrl || data.backend_url || api.utils.backendUrl,
          reactive: data.reactive,
        };
      }

      if (!newItem) {
        const textUrl =
          event.dataTransfer.getData("text/uri-list") ||
          event.dataTransfer.getData("text/plain");
        const cleanUrl = String(textUrl || "")
          .split("\n")[0]
          .trim();

        if (
          cleanUrl &&
          (cleanUrl.startsWith("http") ||
            cleanUrl.startsWith("/") ||
            cleanUrl.startsWith("embeddr://"))
        ) {
          newItem = {
            id: crypto.randomUUID(),
            url: promoteArtifactPreviewToContent(cleanUrl),
            type: cleanUrl.startsWith("embeddr://") ? "web" : "image",
            backendUrl: api.utils.backendUrl,
          };
        }
      }

      if (!newItem && event.dataTransfer.files?.length) {
        const file = event.dataTransfer.files[0];
        if (file.type.startsWith("image/") || file.type.startsWith("video/")) {
          newItem = {
            id: crypto.randomUUID(),
            url: URL.createObjectURL(file),
            type: file.type.startsWith("video/") ? "video" : "image",
            title: file.name,
          };
        }
      }

      if (!newItem) return;
      appendItem(newItem);
    },
    [api.utils.backendUrl, appendItem],
  );

  const safeSelectedIndex =
    items.length === 0
      ? 0
      : Math.max(0, Math.min(selectedIndex, items.length - 1));
  const selectedItem = items[safeSelectedIndex];
  const selectedRenderable = useMemo(() => {
    if (!selectedItem) return undefined;
    return resolveRenderable(selectedItem, { api });
  }, [selectedItem, api]);

  const isRenderableMode = Boolean(
    selectedItem &&
      selectedRenderable &&
      (selectedItem.reactive || hasCustomScheme(selectedItem.url)),
  );

  const galleryEntries = useMemo(() => {
    return items
      .map((item, itemIndex) => {
        const descriptor = resolveRenderable(item, { api });
        const isSpecial = Boolean(
          descriptor && (item.reactive || hasCustomScheme(item.url)),
        );

        if (isSpecial) {
          return null;
        }

        const { contentUrl, previewUrl } = resolveMediaUrls(
          item,
          api.utils.backendUrl,
        );
        if (!contentUrl) return null;
        return {
          itemIndex,
          image: {
            src: contentUrl,
            thumbnail: previewUrl || contentUrl,
            title: item.title,
            media_type: item.type === "video" ? "video" : "image",
          } as GalleryImage,
        };
      })
      .filter(Boolean) as Array<{ itemIndex: number; image: GalleryImage }>;
  }, [api, api.utils.backendUrl, items]);

  const galleryIndex = useMemo(() => {
    if (!galleryEntries.length) return 0;
    const index = galleryEntries.findIndex(
      (entry) => entry.itemIndex === safeSelectedIndex,
    );
    return index >= 0 ? index : 0;
  }, [galleryEntries, safeSelectedIndex]);

  const gallery: Gallery | null = useMemo(() => {
    if (!galleryEntries.length) return null;
    const images: Array<GalleryImage> = galleryEntries.map(
      (entry) => entry.image,
    );

    return {
      id: panelId,
      name: rest.title || "Lightbox",
      thumbnail: images[0]?.thumbnail || images[0]?.src || "",
      images,
      totalImages: images.length,
    };
  }, [galleryEntries, panelId, rest.title]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea") return;
      if (!items.length) return;

      if (event.key === "ArrowRight") {
        setSelectedIndex((prev) => (prev + 1) % items.length);
      }
      if (event.key === "ArrowLeft") {
        setSelectedIndex((prev) => (prev - 1 + items.length) % items.length);
      }
    };

    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [items.length, setSelectedIndex]);

  const currentImage = gallery?.images[galleryIndex];

  const actions: ImageAction[] = useMemo(() => {
    const base = rest.actions || [];
    return [
      ...base,
      {
        id: "remove-current",
        label: "Remove Current",
        icon: <Trash2 className="w-4 h-4 text-muted-foreground" />,
        onClick: () => removeCurrent(),
      },
      {
        id: "clear-all",
        label: "Clear All",
        icon: <Trash2 className="w-4 h-4 text-muted-foreground" />,
        onClick: () => clearAll(),
      },
      {
        id: "toggle-thumbnails",
        label: showThumbnails ? "Hide Thumbnails" : "Show Thumbnails",
        icon: <LayoutPanelTop className="w-4 h-4 text-muted-foreground" />,
        onClick: () => setShowThumbnails((prev) => !prev),
      },
    ];
  }, [clearAll, removeCurrent, rest.actions, setShowThumbnails, showThumbnails]);

  const ReactiveRenderer = selectedRenderable?.render;

  return (
    <div
      className={[
        "flex flex-col h-full w-full overflow-hidden min-h-0",
        "bg-background/95 backdrop-blur",
        className ?? "",
      ].join(" ")}
      onMouseDown={touchPanel}
      onDragEnter={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setIsDragging(true);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDragLeave={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (
          event.relatedTarget === null ||
          (event.currentTarget &&
            !event.currentTarget.contains(event.relatedTarget as Node))
        ) {
          setIsDragging(false);
        }
      }}
      onDrop={(event) => void handleDrop(event)}
    >
      {isRenderableMode && ReactiveRenderer && selectedItem ? (
        <div className="relative w-full h-full">
          <div className="absolute top-2 left-2 z-50 flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={removeCurrent}>
              Remove Current
            </Button>
            <Button size="sm" variant="secondary" onClick={clearAll}>
              Clear All
            </Button>
          </div>
          <ReactiveRenderer api={api} item={selectedItem} context={{ api }} />
          {isDragging ? (
            <div className="absolute inset-0 z-60 flex items-center justify-center bg-background/50 backdrop-blur-[2px] text-primary font-medium text-lg pointer-events-none">
              Drop media to add
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <LightboxViewer
            imageSrc={currentImage?.src}
            gallery={gallery}
            imageIndex={galleryIndex}
            onGalleryChange={() => undefined}
            onImageChange={(idx: number) => {
              const entry = galleryEntries[idx];
              if (entry) setSelectedIndex(entry.itemIndex);
            }}
            isOpen={true}
            showGalleryPicker={false}
            showThumbnailStrip={showThumbnails}
            videoControls="hidden"
            onClose={onClose}
            actions={actions}
            apiKey={api.utils.getApiKey?.() ?? undefined}
          />
          {isDragging ? (
            <div className="absolute inset-0 z-60 flex items-center justify-center bg-background/50 backdrop-blur-[2px] text-primary font-medium text-lg pointer-events-none">
              Drop media to add
            </div>
          ) : null}
        </>
      )}
    </div>
  );
};

export default LightboxPanel;
