import React from "react";
import { EmbeddrImage } from "@embeddr/react-ui/components/embeddr";
import { Spinner } from "@embeddr/react-ui/ui";
import { cn } from "@embeddr/react-ui/lib/utils";
import { joinApiPath, resolvePluginApiBase } from "../lib/utils";

export type ArtifactMediaType = "image" | "video" | "audio";

interface ArtifactMediaPreviewProps {
  api?: any;
  artifactId: string;
  backendUrl?: string;
  className?: string;
  fallbackType?: ArtifactMediaType;
}

const MEDIA_TYPES = new Set<ArtifactMediaType>(["image", "video", "audio"]);

function appendApiKey(url: string, apiKey?: string | null) {
  if (!url || !apiKey) return url;
  try {
    const parsed = new URL(
      url,
      typeof window !== "undefined"
        ? window.location.origin
        : "http://localhost",
    );
    parsed.searchParams.set("api_key", apiKey);
    return parsed.toString();
  } catch {
    return url;
  }
}

function normalizeMediaTypeCandidate(
  value?: unknown,
): ArtifactMediaType | null {
  const normalized = String(value || "")
    .trim()
    .toLowerCase();
  if (!normalized) return null;

  if (normalized.startsWith("image/")) return "image";
  if (normalized.startsWith("video/")) return "video";
  if (normalized.startsWith("audio/")) return "audio";

  const family = normalized.split(":")[0] as ArtifactMediaType;
  if (MEDIA_TYPES.has(family)) return family;

  if (normalized.includes("image")) return "image";
  if (normalized.includes("video")) return "video";
  if (normalized.includes("audio")) return "audio";

  return null;
}

function resolveArtifactMediaType(
  artifact: any,
  fallback: ArtifactMediaType = "image",
): ArtifactMediaType {
  const candidates = [
    artifact?.type,
    artifact?.artifact_type,
    artifact?.type_name,
    artifact?.base_type_name,
    artifact?.media_type,
    artifact?.mime_type,
    artifact?.content_type,
    artifact?.metadata?.mime_type,
    artifact?.metadata?.content_type,
    artifact?.metadata_json?.mime_type,
    artifact?.metadata_json?.content_type,
  ];

  for (const candidate of candidates) {
    const resolved = normalizeMediaTypeCandidate(candidate);
    if (resolved) return resolved;
  }

  return fallback;
}

export const ArtifactMediaPreview: React.FC<ArtifactMediaPreviewProps> = ({
  api,
  artifactId,
  backendUrl = "",
  className,
  fallbackType = "image",
}) => {
  const [mediaType, setMediaType] = React.useState<ArtifactMediaType | null>(
    null,
  );

  React.useEffect(() => {
    let alive = true;

    const load = async () => {
      if (!artifactId) {
        if (alive) setMediaType(fallbackType);
        return;
      }

      if (alive) setMediaType(null);

      const getArtifact = api?.artifacts?.get;
      if (typeof getArtifact !== "function") {
        if (alive) setMediaType(fallbackType);
        return;
      }

      try {
        const artifact = await getArtifact(artifactId);
        if (!alive) return;
        setMediaType(resolveArtifactMediaType(artifact, fallbackType));
      } catch {
        if (alive) setMediaType(fallbackType);
      }
    };

    void load();

    return () => {
      alive = false;
    };
  }, [api, artifactId, fallbackType]);

  const base = resolvePluginApiBase(backendUrl);
  const rawContentUrl = joinApiPath(base, `/artifacts/${artifactId}/content`);
  const rawPreviewUrl = joinApiPath(base, `/artifacts/${artifactId}/preview`);
  const apiKey = api?.utils?.getApiKey?.();
  const contentUrl = appendApiKey(rawContentUrl, apiKey);
  const previewUrl = appendApiKey(rawPreviewUrl, apiKey);

  if (!mediaType) {
    return (
      <div className="flex h-full w-full items-center justify-center text-muted-foreground">
        <Spinner className="h-4 w-4" />
      </div>
    );
  }

  if (mediaType === "video") {
    return (
      <video
        src={contentUrl}
        poster={previewUrl}
        controls
        playsInline
        preload="metadata"
        className={cn("max-h-full max-w-full object-contain", className)}
      />
    );
  }

  if (mediaType === "audio") {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <audio
          controls
          preload="metadata"
          src={contentUrl}
          className="w-full max-w-xs"
        />
      </div>
    );
  }

  return (
    <EmbeddrImage
      id={artifactId}
      backendUrl={backendUrl}
      artifactType={mediaType}
      src={contentUrl}
      contentUrl={contentUrl}
      previewUrl={previewUrl}
      artifactPayload={{ id: artifactId, type: mediaType }}
      className={cn("max-h-full max-w-full object-contain", className)}
    />
  );
};
