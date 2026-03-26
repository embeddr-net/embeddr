import type {
  Artifact,
  ArtifactAnnotation,
  ArtifactEmbedding,
  ArtifactExecution,
  ArtifactExecutionEvent,
  ArtifactFeatureRef,
  ArtifactRelation,
  CollectionResponse,
  ExecutionArtifactLink,
  ExecutionCreateRequest,
  GraphQueryRequest,
  GraphQueryResponse,
  LineageResponse,
  LotusListParams,
  OkResponse,
  PaginatedResponse,
  RelationCreateRequest,
  RelationTypeInfo,
  RelationUpdateRequest,
  ScannerTypeInfo,
} from "./embeddr-api-types";
import { parseApiError } from "./fetch";

export type EmbeddrApiClientOptions = {
  baseUrl: string;
  lotusBase?: string;
  headers?: Record<string, string> | (() => Record<string, string>);
  fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
};

export class EmbeddrApiClient {
  private basePath: string;
  private baseQuery: URLSearchParams;
  private lotusPath: string;
  private lotusQuery: URLSearchParams;
  private headers?: EmbeddrApiClientOptions["headers"];
  private fetch: (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => Promise<Response>;

  constructor({ baseUrl, lotusBase, headers, fetch }: EmbeddrApiClientOptions) {
    const normalizedBase = baseUrl.replace(/\/+$/, "");
    const [basePath, baseQuery] = normalizedBase.split("?");
    this.basePath = basePath;
    this.baseQuery = new URLSearchParams(baseQuery || "");
    this.fetch = fetch || globalThis.fetch.bind(globalThis);

    const normalizedLotus = (
      lotusBase || `${this.basePath}/api/lotus`
    ).replace(/\/+$/, "");
    const [lotusPath, lotusQuery] = normalizedLotus.split("?");
    this.lotusPath = lotusPath;
    this.lotusQuery = new URLSearchParams(baseQuery || "");
    if (lotusQuery) {
      new URLSearchParams(lotusQuery).forEach((value, key) => {
        this.lotusQuery.set(key, value);
      });
    }
    this.headers = headers;
  }

  private resolveHeaders(): Record<string, string> {
    if (!this.headers) return {};
    return typeof this.headers === "function" ? this.headers() : this.headers;
  }

  private buildUrl(
    path: string,
    basePath: string,
    baseQuery: URLSearchParams,
  ): string {
    const [pathOnly, pathQuery] = path.split("?");
    const params = new URLSearchParams(baseQuery);
    if (pathQuery) {
      new URLSearchParams(pathQuery).forEach((value, key) => {
        params.append(key, value);
      });
    }
    const qs = params.toString();
    return `${basePath}${pathOnly}${qs ? `?${qs}` : ""}`;
  }

  private async request<T>(path: string, options?: RequestInit): Promise<T> {
    const url = this.buildUrl(path, this.basePath, this.baseQuery);
    const headers = new Headers(this.resolveHeaders());
    if (options?.headers) {
      new Headers(options.headers).forEach((value, key) => {
        headers.set(key, value);
      });
    }
    const response = await this.fetch(url, { ...options, headers });
    if (!response.ok) {
      throw await parseApiError(response);
    }
    return response.json();
  }

  public artifacts = {
    list: (params: {
      limit?: number;
      offset?: number;
      ids?: Array<string | number>;
      type_name?: string;
      media_type?: string;
      tags?: string[];
      collection_id?: string;
      library_id?: string;
      parent_id?: string;
      recursive?: boolean;
      sort?: "new" | "random";
      is_archived?: boolean;
    }) => {
      const q = new URLSearchParams();
      q.append("limit", String(params.limit ?? 50));
      q.append("offset", String(params.offset ?? 0));
      if (params.ids?.length) {
        params.ids.forEach((id) => q.append("ids", String(id)));
      }
      if (params.type_name) q.append("type_name", params.type_name);
      if (params.media_type) q.append("media_type", params.media_type);
      if (params.collection_id) q.append("collection_id", params.collection_id);
      if (params.library_id) q.append("library_id", params.library_id);
      if (params.parent_id) q.append("parent_id", params.parent_id);
      if (params.recursive !== undefined)
        q.append("recursive", String(params.recursive));
      if (params.sort) q.append("sort", params.sort);
      if (params.is_archived !== undefined)
        q.append("is_archived", String(params.is_archived));
      if (params.tags) params.tags.forEach((tag) => q.append("tags", tag));
      return this.request<PaginatedResponse<Artifact>>(
        `/artifacts/?${q.toString()}`,
      );
    },

    search: (query: string, limit = 20, offset = 0, type_name?: string) => {
      const q = new URLSearchParams();
      q.append("q", query);
      q.append("limit", String(limit));
      q.append("offset", String(offset));
      if (type_name) q.append("type_name", type_name);
      return this.request<PaginatedResponse<Artifact>>(
        `/artifacts/search?${q.toString()}`,
      );
    },

    get: (id: string | number) => {
      return this.request<Artifact>(`/artifacts/${id}`);
    },

    getEmbeddings: (id: string | number) => {
      return this.request<ArtifactEmbedding[]>(`/artifacts/${id}/embeddings`);
    },

    getAnnotations: (id: string | number) => {
      return this.request<ArtifactAnnotation[]>(`/artifacts/${id}/annotations`);
    },

    getFeatures: (id: string | number) => {
      return this.request<ArtifactFeatureRef[]>(`/artifacts/${id}/features`);
    },

    getLineage: (id: string | number) => {
      return this.request<LineageResponse>(`/artifacts/${id}/lineage`);
    },

    getRelations: (id: string | number) => {
      return this.request<ArtifactRelation[]>(`/artifacts/${id}/relations`);
    },

    addRelation: (sourceId: string | number, input: RelationCreateRequest) => {
      return this.request<{ status: string; id: string }>(
        `/artifacts/${sourceId}/relations`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            target_id: input.target_id,
            relation_type: input.relation_type || "contains",
            metadata_json: input.metadata_json || {},
          }),
        },
      );
    },

    getSubgraph: (
      id: string | number,
      params: {
        maxDepth?: number;
        includeLineage?: boolean;
        includeRelations?: boolean;
      },
    ) => {
      const q = new URLSearchParams();
      if (params.maxDepth !== undefined)
        q.append("max_depth", String(params.maxDepth));
      if (params.includeLineage !== undefined)
        q.append("include_lineage", String(params.includeLineage));
      if (params.includeRelations !== undefined)
        q.append("include_relations", String(params.includeRelations));
      return this.request<any>(`/artifacts/${id}/subgraph?${q.toString()}`);
    },

    getContentUrl: (id: string | number) => {
      return this.buildUrl(
        `/artifacts/${id}/content`,
        this.basePath,
        this.baseQuery,
      );
    },

    getPreviewUrl: (
      id: string | number,
      type: "thumbnail" | "preview" = "thumbnail",
    ) => {
      return this.buildUrl(
        `/artifacts/${id}/content?preview_type=${type}`,
        this.basePath,
        this.baseQuery,
      );
    },

    create: (input: {
      type_name: string;
      base_type_name?: string;
      metadata_json?: Record<string, any>;
      uri?: string | null;
      override_capabilities?: string[];
    }) => {
      return this.request<Artifact>(`/artifacts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type_name: input.type_name,
          base_type_name: input.base_type_name || "artifact",
          metadata_json: input.metadata_json || {},
          uri: input.uri ?? undefined,
          override_capabilities: input.override_capabilities || [],
        }),
      });
    },

    update: (
      id: string | number,
      input: {
        metadata_json?: Record<string, any>;
        override_capabilities?: string[];
        uri?: string | null;
        type_name?: string;
        base_type_name?: string;
      },
    ) => {
      return this.request<Artifact>(`/artifacts/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
    },

    delete: (id: string | number) => {
      return this.request<{ ok: boolean }>(`/artifacts/${id}`, {
        method: "DELETE",
      });
    },

    /** Preview what deleting this artifact would cascade to. */
    deleteImpact: (id: string | number) => {
      return this.request<any>(`/artifacts/${id}/delete-impact`);
    },

    /** Semantic search using embeddings. */
    semanticSearch: (params: {
      query: string;
      limit?: number;
      model?: string;
      space?: string;
      use_reranker?: boolean;
    }) => {
      const q = new URLSearchParams();
      q.append("query", params.query);
      if (params.limit !== undefined) q.append("limit", String(params.limit));
      if (params.model) q.append("model", params.model);
      if (params.space) q.append("space", params.space);
      if (params.use_reranker !== undefined)
        q.append("use_reranker", String(params.use_reranker));
      return this.request<PaginatedResponse<Artifact>>(
        `/artifacts/semantic?${q.toString()}`,
      );
    },

    /** Find similar artifacts by embedding similarity. */
    findSimilar: (
      id: string | number,
      params?: { limit?: number; model?: string; space?: string },
    ) => {
      const q = new URLSearchParams();
      if (params?.limit !== undefined) q.append("limit", String(params.limit));
      if (params?.model) q.append("model", params.model);
      if (params?.space) q.append("space", params.space);
      return this.request<PaginatedResponse<Artifact>>(
        `/artifacts/${id}/similar?${q.toString()}`,
      );
    },

    /** Bulk operations (delete/update multiple artifacts). */
    bulkOperations: (input: {
      operation: "delete" | "update";
      artifact_ids: string[];
      update?: Record<string, any>;
    }) => {
      return this.request<OkResponse>(`/artifacts/bulk_operations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
    },
  };

  public lotus = {
    invoke: async (capId: string, input?: Record<string, any>) => {
      const url = this.buildUrl(`/${capId}`, this.lotusPath, this.lotusQuery);
      const headers = new Headers(this.resolveHeaders());
      headers.set("Content-Type", "application/json");
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(input ?? {}),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        throw new Error(txt || "Lotus invoke failed");
      }
      return res.json();
    },

    query: async (q: string, limit = 20) => {
      const params = new URLSearchParams({ q, limit: String(limit) });
      const url = this.buildUrl(
        `/query?${params.toString()}`,
        this.lotusPath,
        this.lotusQuery,
      );
      const res = await fetch(url, { headers: this.resolveHeaders() });
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        throw new Error(txt || "Lotus query failed");
      }
      return res.json();
    },

    list: async (input?: LotusListParams) => {
      const params = new URLSearchParams();
      if (input?.kind) params.append("kind", input.kind);
      if (input?.plugin) params.append("plugin", input.plugin);
      if (input?.slot) params.append("slot", input.slot);
      if (input?.limit !== undefined)
        params.append("limit", String(input.limit));
      if (input?.offset !== undefined)
        params.append("offset", String(input.offset));
      const qs = params.toString();
      const url = this.buildUrl(
        `/list${qs ? `?${qs}` : ""}`,
        this.lotusPath,
        this.lotusQuery,
      );
      const res = await fetch(url, { headers: this.resolveHeaders() });
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        throw new Error(txt || "Lotus list failed");
      }
      return res.json();
    },

    dispatch: async (result_id: string, kind: "action" | "nav", data: any) => {
      const url = this.buildUrl("/dispatch", this.lotusPath, this.lotusQuery);
      const headers = new Headers(this.resolveHeaders());
      headers.set("Content-Type", "application/json");
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ result_id, kind, data }),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        throw new Error(txt || "Lotus dispatch failed");
      }
      return res.json();
    },
  };

  public collections = {
    list: (category?: "library" | "source") => {
      const q = category ? `?category=${category}` : "";
      return this.request<CollectionResponse[]>(`/collections${q}`);
    },

    listScanners: () => {
      // Return ScannerTypeInfo[]
      return this.request<ScannerTypeInfo[]>("/collections/scanners");
    },

    create: (name: string, description?: string) => {
      return this.request<CollectionResponse>("/collections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, description }),
      });
    },

    add: (input: {
      uri: string;
      label: string;
      type_name?: string;
      scanner_config?: Record<string, any>;
    }) => {
      return this.request<CollectionResponse>("/collections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uri: input.uri,
          label: input.label,
          type_name: input.type_name || "collection:directory",
          scanner_config: input.scanner_config || {},
          recursive: true,
        }),
      });
    },

    rescan: (id: string) => {
      return this.request<{ status: string }>(`/collections/${id}/scan`, {
        method: "POST",
      });
    },

    update: (
      id: string,
      input: { label?: string; scanner_config?: Record<string, any> },
    ) => {
      return this.request<CollectionResponse>(`/collections/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: input.label,
          scanner_config: input.scanner_config,
        }),
      });
    },

    remove: (id: string) => {
      return this.request<{ status: string }>(`/collections/${id}`, {
        method: "DELETE",
      });
    },
  };

  // Alias for compatibility
  public get library() {
    return this.collections;
  }

  // ── Graph API ──────────────────────────────────────────────────────

  public graph = {
    /** BFS traversal from seed artifacts. Preferred over artifacts.getSubgraph. */
    query: (req: GraphQueryRequest) => {
      return this.request<GraphQueryResponse>(`/graph/query`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      });
    },

    /** Relation types, families, and observed namespaces. */
    taxonomy: () => {
      return this.request<Record<string, any>>(`/graph/taxonomy`);
    },

    /** List relations with optional filters. */
    listRelations: (params?: {
      source_id?: string;
      target_id?: string;
      relation_type?: string;
      source_namespace?: string;
      limit?: number;
      offset?: number;
    }) => {
      const q = new URLSearchParams();
      if (params?.source_id) q.append("source_id", params.source_id);
      if (params?.target_id) q.append("target_id", params.target_id);
      if (params?.relation_type) q.append("relation_type", params.relation_type);
      if (params?.source_namespace)
        q.append("source_namespace", params.source_namespace);
      if (params?.limit !== undefined) q.append("limit", String(params.limit));
      if (params?.offset !== undefined)
        q.append("offset", String(params.offset));
      const qs = q.toString();
      return this.request<ArtifactRelation[]>(
        `/graph/relations${qs ? `?${qs}` : ""}`,
      );
    },

    /** Create a relation edge. */
    createRelation: (input: {
      source_id: string;
      target_id: string;
      relation_type: string;
      source_namespace?: string;
      weight?: number | null;
      metadata_json?: Record<string, any>;
    }) => {
      return this.request<ArtifactRelation>(`/graph/relations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
    },

    /** Update weight or metadata on a relation. */
    updateRelation: (relationId: string, input: RelationUpdateRequest) => {
      return this.request<ArtifactRelation>(`/graph/relations/${relationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
    },

    /** Delete a relation edge. */
    deleteRelation: (relationId: string) => {
      return this.request<void>(`/graph/relations/${relationId}`, {
        method: "DELETE",
      });
    },

    /** List all registered relation types. */
    listRelationTypes: (params?: {
      registered_by?: string;
      family?: string;
    }) => {
      const q = new URLSearchParams();
      if (params?.registered_by)
        q.append("registered_by", params.registered_by);
      if (params?.family) q.append("family", params.family);
      const qs = q.toString();
      return this.request<RelationTypeInfo[]>(
        `/graph/relation-types${qs ? `?${qs}` : ""}`,
      );
    },
  };

  // ── Executions API ─────────────────────────────────────────────────

  public executions = {
    /** Create a new execution (job). */
    create: (input: ExecutionCreateRequest) => {
      return this.request<ArtifactExecution>(`/executions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
    },

    /** List executions with optional filters. */
    list: (params?: {
      plugin_name?: string;
      status?: string;
      type?: string;
      q?: string;
      created_after?: string;
      created_before?: string;
      limit?: number;
      offset?: number;
    }) => {
      const q = new URLSearchParams();
      if (params?.plugin_name) q.append("plugin_name", params.plugin_name);
      if (params?.status) q.append("status", params.status);
      if (params?.type) q.append("type", params.type);
      if (params?.q) q.append("q", params.q);
      if (params?.created_after)
        q.append("created_after", params.created_after);
      if (params?.created_before)
        q.append("created_before", params.created_before);
      if (params?.limit !== undefined) q.append("limit", String(params.limit));
      if (params?.offset !== undefined)
        q.append("offset", String(params.offset));
      const qs = q.toString();
      return this.request<ArtifactExecution[]>(
        `/executions${qs ? `?${qs}` : ""}`,
      );
    },

    /** Get a single execution by ID. */
    get: (executionId: string) => {
      return this.request<ArtifactExecution>(`/executions/${executionId}`);
    },

    /** Get execution events (log entries). */
    events: (executionId: string, limit?: number) => {
      const q = limit !== undefined ? `?limit=${limit}` : "";
      return this.request<ArtifactExecutionEvent[]>(
        `/executions/${executionId}/events${q}`,
      );
    },

    /** Get artifacts linked to an execution. */
    artifacts: (executionId: string) => {
      return this.request<ExecutionArtifactLink[]>(
        `/executions/${executionId}/artifacts`,
      );
    },

    /** Get child executions. */
    children: (executionId: string) => {
      return this.request<ArtifactExecution[]>(
        `/executions/${executionId}/children`,
      );
    },

    /** Block until execution completes (with optional timeout). */
    wait: (executionId: string, timeoutMs?: number) => {
      const q = timeoutMs !== undefined ? `?timeout=${timeoutMs}` : "";
      return this.request<ArtifactExecution>(
        `/executions/${executionId}/wait${q}`,
      );
    },

    /** Cancel a running execution. */
    cancel: (executionId: string) => {
      return this.request<ArtifactExecution>(
        `/executions/${executionId}/cancel`,
        { method: "POST" },
      );
    },

    /** Resume a waiting execution. */
    resume: (executionId: string, message?: string) => {
      return this.request<ArtifactExecution>(
        `/executions/${executionId}/resume`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: message ?? "resumed" }),
        },
      );
    },

    /** Inject a steering nudge into a running execution. */
    nudge: (
      executionId: string,
      input: { message: string; mode?: "steer" | "goal_replace"; goal?: string },
    ) => {
      return this.request<OkResponse>(
        `/executions/${executionId}/nudge`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        },
      );
    },
  };

  // ── Plugins API ────────────────────────────────────────────────────

  public plugins = {
    /** List loaded plugins. */
    list: () => {
      return this.request<any[]>(`/plugins`);
    },

    /** Get plugin logo URLs. */
    logos: () => {
      return this.request<Record<string, string>>(`/plugins/logos`);
    },

    /** Get plugin dock definitions. */
    docks: () => {
      return this.request<{ items: any[] }>(`/plugins/docks`);
    },

    /** Get plugin config. */
    getConfig: (pluginId: string) => {
      return this.request<{ config: Record<string, any>; schema: Record<string, any> }>(
        `/plugins/${pluginId}/config`,
      );
    },

    /** Update plugin config. */
    setConfig: (pluginId: string, config: Record<string, any>) => {
      return this.request<OkResponse>(`/plugins/${pluginId}/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config),
      });
    },

    /** Execute a plugin action directly. */
    execute: (pluginId: string, actionName: string, inputs?: Record<string, any>) => {
      return this.request<any>(
        `/plugins/${pluginId}/execute/${actionName}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(inputs ?? {}),
        },
      );
    },

    /** Generic plugin endpoint call. */
    call: <T = any>(params: {
      pluginId: string;
      path: string;
      method?: string;
      body?: any;
    }) => {
      const init: RequestInit = { method: params.method ?? "GET" };
      if (params.body) {
        init.headers = { "Content-Type": "application/json" };
        init.body = JSON.stringify(params.body);
      }
      return this.request<T>(`/plugins/${params.pluginId}/${params.path}`, init);
    },
  };

  // ── Resources API ──────────────────────────────────────────────────

  public resources = {
    /** List available resource adapters. */
    listAdapters: () => {
      return this.request<any[]>(`/resources/adapters`);
    },

    /** Resolve a resource URI to a consumable URL. */
    resolve: (input: { uri: string; artifact_id?: string }) => {
      return this.request<{
        ok: boolean;
        url: string;
        headers?: Record<string, string>;
        expiresAt?: string;
      }>(`/resources/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
    },
  };

  // ── Lotus Config API ───────────────────────────────────────────────

  public lotusConfig = {
    /** Get plugin Lotus config. */
    get: (pluginName: string, configId?: string) => {
      const q = configId ? `?config_id=${configId}` : "";
      return this.request<any>(`/lotus/config/${pluginName}${q}`);
    },

    /** Update plugin Lotus config. */
    put: (pluginName: string, config: Record<string, any>) => {
      return this.request<any>(`/lotus/config/${pluginName}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config),
      });
    },
  };

  // ── Maintenance API ────────────────────────────────────────────────

  public maintenance = {
    /** List available maintenance scripts. */
    listScripts: () => {
      return this.request<any[]>(`/maintenance/scripts`);
    },

    /** Run a maintenance script. */
    runScript: (scriptName: string, dryRun = false) => {
      return this.request<any>(`/maintenance/scripts/${scriptName}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dry_run: dryRun }),
      });
    },

    /** Get orphaned artifacts/files. */
    getOrphans: (limit?: number) => {
      const q = limit !== undefined ? `?limit=${limit}` : "";
      return this.request<any>(`/maintenance/orphans${q}`);
    },

    /** Scan for missing files. */
    scanMissing: () => {
      return this.request<any>(`/maintenance/scan_missing`, { method: "POST" });
    },

    /** Fix artifact types. */
    fixTypes: () => {
      return this.request<any>(`/maintenance/fix_types`, { method: "POST" });
    },

    /** Prune orphaned artifacts. */
    prune: (ids?: string[]) => {
      return this.request<any>(`/maintenance/prune`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: ids ?? [] }),
      });
    },
  };

  // ── Projections API ────────────────────────────────────────────────

  public projections = {
    /** Get UMAP 3D projection of artifact embeddings. */
    getUmap: (params?: {
      model?: string;
      space?: string;
      limit?: number;
      type_name?: string;
    }) => {
      const q = new URLSearchParams();
      if (params?.model) q.append("model", params.model);
      if (params?.space) q.append("space", params.space);
      if (params?.limit !== undefined) q.append("limit", String(params.limit));
      if (params?.type_name) q.append("type_name", params.type_name);
      const qs = q.toString();
      return this.request<any[]>(`/projections/umap${qs ? `?${qs}` : ""}`);
    },
  };
}

export const createEmbeddrApi = (options: EmbeddrApiClientOptions) =>
  new EmbeddrApiClient(options);
