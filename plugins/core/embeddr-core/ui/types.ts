/**
 * Shared media types and URL helpers used across MediaFrame panels.
 *
 * Import from "../types" (panels) or "./types" (components)
 * instead of re-declaring these per file.
 */

import type { ReactiveConfig } from "@embeddr/react-ui/lib/reactive";

/* ------------------------------------------------------------------ */
/*  Domain types                                                       */
/* ------------------------------------------------------------------ */

export type MediaItemType = "image" | "video" | "document" | "audio" | "web";

/**
 * Canonical item model:
 * - Prefer artifactId for Embeddr artifacts.
 * - Use url for external content (absolute or relative).
 * - Optional backendUrl per item for multi-backend / dev-core split.
 * - thumbUrl optional override.
 */
export interface MediaItem {
  id: string;

  artifactId?: string;
  url?: string;

  backendUrl?: string;
  thumbUrl?: string;

  type: MediaItemType;
  title?: string;
  contentType?: string;
  reactive?: ReactiveConfig;
}

/* ------------------------------------------------------------------ */
/*  URL helpers                                                        */
/* ------------------------------------------------------------------ */

/** Strip `/api` or `/api/vN` suffix from a backend URL to get the root origin. */
export function stripApiVersion(backendUrl: string): string {
  return (backendUrl || "")
    .replace(/\/api(?:\/v\d+)?\/?$/, "")
    .replace(/\/$/, "");
}

/** True when a string looks like an absolute URL (http, https, etc.). */
export function isAbsolute(url: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url);
}

/** True when a URL has a scheme but is NOT http/https. */
export function hasCustomScheme(url?: string): boolean {
  const value = String(url || "").trim();
  if (!value) return false;
  return (
    /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value) && !/^https?:\/\//i.test(value)
  );
}

/** Resolve a potentially relative URL against a backend base. */
export function resolveRelative(url: string, backendUrl: string): string {
  if (!url) return url;
  if (isAbsolute(url)) return url;
  const base = stripApiVersion(backendUrl);
  const path = url.startsWith("/") ? url : `/${url}`;
  return `${base}${path}`;
}

/** Content endpoint path for an artifact. */
export function artifactContentPath(artifactId: string): string {
  return `/api/artifacts/${artifactId}/content`;
}

/** Preview/thumbnail endpoint path for an artifact. */
export function artifactPreviewPath(artifactId: string): string {
  return `/api/artifacts/${artifactId}/preview`;
}

/** Resolve URLs for a MediaItem, returning backend + resolved contentUrl + previewUrl. */
export function resolveMediaUrls(
  item: MediaItem,
  apiBackendUrl: string,
): { backend: string; contentUrl: string; previewUrl?: string } {
  const backend = item.backendUrl || apiBackendUrl;

  if (item.artifactId) {
    const contentUrl = resolveRelative(
      artifactContentPath(item.artifactId),
      backend,
    );
    const previewUrl = resolveRelative(
      item.thumbUrl || artifactPreviewPath(item.artifactId),
      backend,
    );
    return { backend, contentUrl, previewUrl };
  }

  const contentUrl = resolveRelative(item.url || "", backend);
  const previewUrl = item.thumbUrl
    ? resolveRelative(item.thumbUrl, backend)
    : undefined;

  return { backend, contentUrl, previewUrl };
}
