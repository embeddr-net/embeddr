import { normalizeThemePacks, type ThemePack } from "./theme-packs";
import type { ThemePackIndex } from "./theme-packs";
import type { ApiBasePath } from "./url";
import { resolveApiBase, resolveAssetBase } from "./url";
import { createSecurityClient } from "./security";

type EmbeddrClientConfig = {
  backendUrl: string;
  apiKey?: string;
  apiBasePath?: ApiBasePath;
};

type LotusListParams = {
  kind?: string;
  plugin?: string;
  slot?: string;
  limit?: number;
  offset?: number;
};

type ArtifactListParams = {
  limit?: number;
  offset?: number;
  type_name?: string;
  media_type?: string;
  sort?: "new" | "random";
  ids?: Array<string>;
};

type PluginCallParams = {
  pluginId: string;
  path: string;
  method?: string;
  body?: unknown;
};

const requestJson = async <T>(
  url: string,
  apiKey?: string,
  init: RequestInit = {},
): Promise<T> => {
  const headers = new Headers(init.headers || {});
  if (apiKey) {
    headers.set("X-API-Key", apiKey);
  }
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(url, {
    ...init,
    headers,
    credentials: init.credentials ?? "include",
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || `Request failed: ${response.status}`);
  }
  return (await response.json()) as T;
};

export const createEmbeddrClient = ({
  backendUrl,
  apiKey,
  apiBasePath = "/api",
}: EmbeddrClientConfig) => {
  const apiBase = resolveApiBase(backendUrl, apiBasePath);
  const assetBase = resolveAssetBase(backendUrl);

  const get = async <T>(path: string) =>
    requestJson<T>(`${apiBase}${path}`, apiKey);

  return {
    /** Raw base URLs for advanced usage */
    apiBase,
    assetBase,

    /** Artifact CRUD and queries */
    artifacts: {
      list: async (params: ArtifactListParams = {}) => {
        if (!apiBase) return { items: [] };
        const search = new URLSearchParams();
        if (params.limit !== undefined)
          search.set("limit", String(params.limit));
        if (params.offset !== undefined)
          search.set("offset", String(params.offset));
        if (params.type_name) search.set("type_name", params.type_name);
        if (params.media_type) search.set("media_type", params.media_type);
        if (params.sort) search.set("sort", params.sort);
        if (params.ids?.length)
          params.ids.forEach((id) => search.append("ids", id));
        const qs = search.toString();
        return requestJson<{ items: Array<any>; count?: number }>(
          `${apiBase}/artifacts/${qs ? `?${qs}` : ""}`,
          apiKey,
        );
      },
      get: async (id: string) => {
        if (!apiBase) return null;
        return get<any>(`/artifacts/${encodeURIComponent(id)}`);
      },
      resolve: async (id: string, variant?: "preview" | "original") => {
        if (!apiBase) return null;
        const search = new URLSearchParams();
        if (variant) search.set("variant", variant);
        const qs = search.toString();
        return get<any>(
          `/artifacts/${encodeURIComponent(id)}/resolve${qs ? `?${qs}` : ""}`,
        );
      },
      contentUrl: (id: string) => {
        if (!apiBase) return "";
        return `${apiBase}/artifacts/${encodeURIComponent(id)}/content`;
      },
      relations: async (id: string) => {
        if (!apiBase) return { items: [] };
        return get<any>(`/artifacts/${encodeURIComponent(id)}/relations`);
      },
    },

    /** Lotus capability engine */
    lotus: {
      list: async (params: LotusListParams = {}) => {
        if (!apiBase) return { items: [] };
        const search = new URLSearchParams();
        if (params.kind) search.set("kind", params.kind);
        if (params.plugin) search.set("plugin", params.plugin);
        if (params.slot) search.set("slot", params.slot);
        if (params.limit !== undefined)
          search.set("limit", String(params.limit));
        if (params.offset !== undefined)
          search.set("offset", String(params.offset));
        const qs = search.toString();
        return requestJson<{ items: Array<any>; total?: number }>(
          `${apiBase}/lotus/list${qs ? `?${qs}` : ""}`,
          apiKey,
        );
      },
      invoke: async (capId: string, input?: Record<string, any>) => {
        if (!apiBase) return null;
        return requestJson<any>(
          `${apiBase}/lotus/${encodeURIComponent(capId)}`,
          apiKey,
          input
            ? { method: "POST", body: JSON.stringify(input) }
            : { method: "POST" },
        );
      },
    },

    /** Theme packs */
    themes: {
      list: async (): Promise<ThemePack[]> => {
        if (!apiBase) return [];
        const data = await requestJson<ThemePackIndex>(
          `${apiBase}/themes`,
          apiKey,
        );
        return normalizeThemePacks(data, assetBase);
      },
    },

    /** Plugin inter-communication */
    plugins: {
      list: async () => {
        if (!apiBase) return { items: [] };
        return get<any>("/plugins");
      },
      call: async <T = any>({
        pluginId,
        path,
        method = "GET",
        body,
      }: PluginCallParams) => {
        if (!apiBase) return null;
        const url = `${apiBase}/plugins/${encodeURIComponent(pluginId)}${path.startsWith("/") ? path : `/${path}`}`;
        return requestJson<T>(url, apiKey, {
          method,
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      },
    },

    /** Security & RBAC */
    security: createSecurityClient({ apiBase, apiKey }),

    // --- Backward-compatible flat aliases (deprecated, will be removed) ---
    /** @deprecated Use `client.lotus.list()` */
    listLotusCapabilities: async (params: LotusListParams = {}) => {
      if (!apiBase) return { items: [] };
      const search = new URLSearchParams();
      if (params.kind) search.set("kind", params.kind);
      if (params.plugin) search.set("plugin", params.plugin);
      if (params.slot) search.set("slot", params.slot);
      if (params.limit !== undefined) search.set("limit", String(params.limit));
      if (params.offset !== undefined)
        search.set("offset", String(params.offset));
      const qs = search.toString();
      return requestJson<{ items: Array<any>; total?: number }>(
        `${apiBase}/lotus/list${qs ? `?${qs}` : ""}`,
        apiKey,
      );
    },
    /** @deprecated Use `client.lotus.invoke()` */
    invokeLotus: async (capId: string, input?: Record<string, any>) => {
      if (!apiBase) return null;
      return requestJson<any>(
        `${apiBase}/lotus/${encodeURIComponent(capId)}`,
        apiKey,
        input
          ? { method: "POST", body: JSON.stringify(input) }
          : { method: "POST" },
      );
    },
    /** @deprecated Use `client.themes.list()` */
    listThemePacks: async (): Promise<ThemePack[]> => {
      if (!apiBase) return [];
      const data = await requestJson<ThemePackIndex>(
        `${apiBase}/themes`,
        apiKey,
      );
      return normalizeThemePacks(data, assetBase);
    },
    /** @deprecated Use `client.artifacts.list()` */
    listArtifacts: async (params: ArtifactListParams = {}) => {
      if (!apiBase) return { items: [] };
      const search = new URLSearchParams();
      if (params.limit !== undefined) search.set("limit", String(params.limit));
      if (params.offset !== undefined)
        search.set("offset", String(params.offset));
      if (params.type_name) search.set("type_name", params.type_name);
      if (params.media_type) search.set("media_type", params.media_type);
      if (params.sort) search.set("sort", params.sort);
      if (params.ids?.length)
        params.ids.forEach((id) => search.append("ids", id));
      const qs = search.toString();
      return requestJson<{ items: Array<any>; count?: number }>(
        `${apiBase}/artifacts/${qs ? `?${qs}` : ""}`,
        apiKey,
      );
    },
    /** @deprecated Use `client.artifacts.get()` */
    getArtifact: async (id: string) => {
      if (!apiBase) return null;
      return get<any>(`/artifacts/${encodeURIComponent(id)}`);
    },
    /** @deprecated Use `client.artifacts.resolve()` */
    resolveArtifact: async (id: string, variant?: "preview" | "original") => {
      if (!apiBase) return null;
      const search = new URLSearchParams();
      if (variant) search.set("variant", variant);
      const qs = search.toString();
      return get<any>(
        `/artifacts/${encodeURIComponent(id)}/resolve${qs ? `?${qs}` : ""}`,
      );
    },
    /** @deprecated Use `client.artifacts.contentUrl()` */
    getArtifactContentUrl: (id: string) => {
      if (!apiBase) return "";
      return `${apiBase}/artifacts/${encodeURIComponent(id)}/content`;
    },
  };
};

export type {
  EmbeddrClientConfig,
  LotusListParams,
  ArtifactListParams,
  PluginCallParams,
};
