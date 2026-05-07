import { useState, useEffect, useCallback, useMemo } from "react";
import { EmbeddrDnDTypes } from "@embeddr/react-ui/lib/dnd";
import {
  Image,
  FileText,
  Film,
  Music,
  Box,
  GripHorizontal,
  ExternalLink,
} from "lucide-react";

interface ArtifactEmbedProps {
  artifactId: string;
  backendUrl: string;
  api?: any;
  /** Optional click handler (e.g., open lightbox). Falls back to spawning artifact window. */
  onClick?: (artifactId: string) => void;
}

/** Artifact type → icon mapping */
const TYPE_ICONS: Record<string, typeof Image> = {
  image: Image,
  video: Film,
  audio: Music,
  model: Box,
  text: FileText,
};

/**
 * Inline draggable artifact reference card.
 * Renders a thumbnail preview for images, a type icon for others,
 * and supports full Embeddr DnD protocol so it can be dropped onto
 * panels, lightbox, comparison view, etc.
 */
export function ArtifactEmbed({
  artifactId,
  backendUrl,
  api,
  onClick,
}: ArtifactEmbedProps) {
  const [meta, setMeta] = useState<any>(null);
  const [loadError, setLoadError] = useState(false);
  const [notFound, setNotFound] = useState(false);

  const apiBase = useMemo(() => {
    // backendUrl may be "http://host", ".../api", or ".../api/vN" — normalize to .../api
    const clean = backendUrl.replace(/\/$/, "");
    if (/\/api\/v\d+$/.test(clean)) return clean.replace(/\/api\/v\d+$/, "/api");
    if (/\/api$/.test(clean)) return clean;
    return `${clean}/api`;
  }, [backendUrl]);

  // Fetch basic artifact metadata
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (api?.lotus?.invoke) {
          const payload = await api.lotus.invoke("embeddr-core.artifact.get", {
            id: artifactId,
          });
          if (cancelled) return;
          if (payload && (payload as any).id) {
            setMeta(payload);
            return;
          }
        }

        if (api?.artifacts?.get) {
          try {
            const payload = await api.artifacts.get(artifactId);
            if (cancelled) return;
            if (payload && (payload as any).id) {
              setMeta(payload);
              return;
            }
          } catch {
            // fall through to legacy HTTP path
          }
        }

        if (!cancelled) setNotFound(true);
      } catch {
        if (!cancelled) setNotFound(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api?.lotus, api?.artifacts, artifactId]);

  const typeName = meta?.type_name || "unknown";
  const baseType = meta?.base_type_name || typeName;
  // Check both type_name and base_type_name for media detection
  // e.g. "stash:image" has base_type_name "image"
  const isImage = [typeName, baseType].some(
    (t) => t === "image" || t === "photo" || t.startsWith("image/"),
  );
  const isVideo = [typeName, baseType].some(
    (t) => t === "video" || t.startsWith("video/"),
  );

  const thumbnailUrl = `${apiBase}/artifacts/${artifactId}/preview?preview_type=thumbnail`;
  const contentUrl = `${apiBase}/artifacts/${artifactId}/content`;
  const displayType = isImage ? "image" : isVideo ? "video" : baseType;
  const TypeIcon = TYPE_ICONS[displayType] || FileText;
  const shortId = artifactId.slice(0, 8);

  // Build a human-readable label, avoiding raw URLs / query strings
  const label = useMemo(() => {
    if (meta?.metadata_json?.name) return meta.metadata_json.name;
    if (meta?.metadata_json?.filename) return meta.metadata_json.filename;
    // For external/stash artifacts, use external.kind + id if available
    const ext = meta?.metadata_json?.external;
    if (ext?.id) {
      const kind = ext.kind ? `${ext.kind.replace(/s$/, "")} ` : "";
      return `${kind}#${ext.id}`;
    }
    // Fall back to URI basename, but strip query params
    if (meta?.uri) {
      try {
        const url = new URL(meta.uri);
        const basename = url.pathname.split("/").filter(Boolean).pop();
        if (basename && basename !== "image" && basename !== "stream" && basename !== "content") {
          return basename;
        }
      } catch {
        // Not a URL — try simple path split
        const seg = meta.uri.split("/").pop()?.split("?")[0];
        if (seg) return seg;
      }
    }
    return shortId;
  }, [meta, shortId]);

  const handleDragStart = useCallback(
    (e: React.DragEvent) => {
      e.dataTransfer.setData(EmbeddrDnDTypes.ARTIFACT_ID, artifactId);
      e.dataTransfer.setData(EmbeddrDnDTypes.IMAGE_ID, artifactId);
      e.dataTransfer.setData(
        EmbeddrDnDTypes.ARTIFACT_TYPE,
        typeName,
      );
      e.dataTransfer.setData("text/plain", contentUrl);

      if (isImage) {
        e.dataTransfer.setData(EmbeddrDnDTypes.IMAGE_URL, contentUrl);
        e.dataTransfer.setData(EmbeddrDnDTypes.PREVIEW_URL, thumbnailUrl);
      } else if (isVideo) {
        e.dataTransfer.setData(EmbeddrDnDTypes.VIDEO_URL, contentUrl);
      }

      e.dataTransfer.setData(
        EmbeddrDnDTypes.ARTIFACT,
        JSON.stringify({
          id: artifactId,
          type: typeName,
          base_type: baseType,
          content_url: contentUrl,
          preview_url: thumbnailUrl,
        }),
      );
      e.dataTransfer.effectAllowed = "copy";
    },
    [artifactId, typeName, contentUrl, thumbnailUrl, isImage, isVideo],
  );

  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onClick?.(artifactId);
    },
    [artifactId, onClick],
  );

  // If artifact doesn't exist, render as plain inline code
  if (notFound) {
    return (
      <code className="px-1 py-0.5 rounded bg-muted/70 border border-border/40 text-[0.92em] font-mono">
        {artifactId}
      </code>
    );
  }

  return (
    <span
      draggable
      onDragStart={handleDragStart}
      onClick={handleClick}
      className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-md border border-border/60 bg-muted/40 hover:bg-muted/70 hover:border-primary/40 cursor-grab active:cursor-grabbing transition-colors align-middle group/embed select-none max-w-[280px]"
      title={`Artifact: ${artifactId}\nDrag to use in other panels`}
    >
      {/* Thumbnail or type icon */}
      {isImage && !loadError ? (
        <img
          src={thumbnailUrl}
          alt={label}
          className="w-8 h-8 rounded object-cover shrink-0"
          crossOrigin="use-credentials"
          onError={() => setLoadError(true)}
          draggable={false}
        />
      ) : (
        <TypeIcon className="w-4 h-4 shrink-0 text-muted-foreground" />
      )}

      {/* Label */}
      <span className="text-xs truncate max-w-40">{label}</span>

      {/* Grab indicator */}
      <GripHorizontal className="w-3 h-3 text-muted-foreground/50 shrink-0 opacity-0 group-hover/embed:opacity-100 transition-opacity" />

      {/* Open indicator */}
      <ExternalLink className="w-3 h-3 text-muted-foreground/50 shrink-0 opacity-0 group-hover/embed:opacity-100 transition-opacity" />
    </span>
  );
}
