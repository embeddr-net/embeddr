import type { EmbeddrAPI } from "@embeddr/react-ui/types";

const ENDPOINT_CACHE_TTL_MS = 30_000;
let cachedEndpointUrl: string | null = null;
let cachedEndpointAt = 0;
let endpointPromise: Promise<string | null> | null = null;

const normalizeUrl = (value?: string | null) =>
  (value || "").trim().replace(/\/+$/, "");

export const toBrowserReachableUrl = (value?: string | null) => {
  const normalized = normalizeUrl(value);
  if (!normalized) return "";

  if (typeof window === "undefined") {
    return normalized;
  }

  try {
    const parsed = new URL(normalized);
    const host = parsed.hostname.toLowerCase();
    const needsRewrite =
      host === "host.docker.internal" ||
      host === "gateway.docker.internal" ||
      host === "docker.for.mac.localhost" ||
      host === "docker.for.win.localhost";

    if (!needsRewrite) {
      return normalized;
    }

    const browserHost = window.location.hostname || "localhost";
    parsed.hostname = browserHost;
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return normalized;
  }
};

export const resolvePluginApiBase = (backendUrl?: string | null) => {
  const raw = (backendUrl || "").trim();
  if (!raw) return "/api";
  const clean = raw.replace(/\/+$/, "");
  if (/\/api$/i.test(clean)) return clean;
  if (/\/api\/v\d+$/i.test(clean)) {
    return clean.replace(/\/api\/v\d+$/i, "/api");
  }
  return `${clean}/api`;
};

export const resolvePluginAssetBase = (backendUrl?: string | null) => {
  const raw = (backendUrl || "").trim();
  if (!raw) return "";
  const clean = raw.replace(/\/+$/, "");
  if (/\/api$/i.test(clean)) return clean.replace(/\/api$/i, "");
  if (/\/api\/v\d+$/i.test(clean)) {
    return clean.replace(/\/api\/v\d+$/i, "");
  }
  return clean;
};

export const resolvePluginApiV1Base = (backendUrl?: string | null) =>
  resolvePluginApiBase(backendUrl);

export const joinApiPath = (base: string, path: string) => {
  const cleanBase = (base || "").replace(/\/+$/, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `${cleanBase}${cleanPath}`;
};

export const resolveComfyEndpoint = async (api: EmbeddrAPI) => {
  const now = Date.now();
  if (cachedEndpointUrl && now - cachedEndpointAt < ENDPOINT_CACHE_TTL_MS) {
    return cachedEndpointUrl;
  }
  if (endpointPromise) return endpointPromise;
  endpointPromise = api.lotus
    .invoke("embeddr-comfyui.list_endpoints", {})
    .then((response) => {
      const items = response?.data || response?.items || [];
      const list = Array.isArray(items) ? items : [];
      const activeItem = list.find((item: any) => item?.active);
      const url = normalizeUrl(activeItem?.url || list[0]?.url);
      cachedEndpointUrl = toBrowserReachableUrl(url) || null;
      cachedEndpointAt = Date.now();
      return cachedEndpointUrl;
    })
    .catch(() => null)
    .finally(() => {
      endpointPromise = null;
    });
  return endpointPromise;
};
