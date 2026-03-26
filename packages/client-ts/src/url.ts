export type ApiBasePath = "/api" | "/api/v1" | "/api/v2";

export const normalizeBackendUrl = (url: string) =>
  url.trim().replace(/\/+$/, "");

export const resolveApiBase = (
  backendUrl: string,
  apiBasePath: ApiBasePath = "/api",
) => {
  const base = normalizeBackendUrl(backendUrl);
  if (!base) return "";
  if (
    base.endsWith("/api") ||
    base.endsWith("/api/v1") ||
    base.endsWith("/api/v2")
  ) {
    return base;
  }
  return `${base}${apiBasePath}`;
};

export const resolveAssetBase = (backendUrl: string) => {
  const base = normalizeBackendUrl(backendUrl);
  if (!base) return "";
  if (base.endsWith("/api/v1")) return base.slice(0, -7);
  if (base.endsWith("/api/v2")) return base.slice(0, -7);
  if (base.endsWith("/api")) return base.slice(0, -4);
  return base;
};
