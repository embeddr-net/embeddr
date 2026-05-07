/**
 * Canonical TypeScript types for the Embeddr API.
 *
 * These types match the Python Pydantic models in embeddr-core.
 * All API methods in this client should use these types.
 */

// ---------------------------------------------------------------------------
// Standard response envelopes
// ---------------------------------------------------------------------------

/** Standard paginated list response. All list endpoints use this shape. */
export type PaginatedResponse<T> = {
  items: Array<T>;
  total: number;
  limit: number;
  offset: number;
};

/** Simple success response for mutations that don't return a domain object. */
export type OkResponse = {
  ok: boolean;
  message?: string | null;
};

/** Standard error envelope. All errors follow this shape. */
export type ErrorResponse = {
  ok: false;
  error_code: string;
  message: string;
  details?: Record<string, any> | null;
};

/** Machine-readable error codes returned in ErrorResponse.error_code. */
export type ErrorCode =
  | "not_found"
  | "invalid_input"
  | "conflict"
  | "internal_error"
  | "not_implemented"
  | "unauthenticated"
  | "permission_denied"
  | "session_expired"
  | "invalid_credentials"
  | "artifact_not_found"
  | "execution_not_found"
  | "plugin_not_found"
  | "relation_not_found"
  | "type_not_found"
  | "duplicate_relation"
  | "execution_failed"
  | "execution_cancelled"
  | "resource_busy";

// ---------------------------------------------------------------------------
// Artifacts
// ---------------------------------------------------------------------------

export type Artifact = {
  id: string;
  type_name: string;
  base_type_name: string;
  uri?: string | null;
  metadata_json: Record<string, any>;
  override_capabilities?: Array<string>;
  owner_user_id?: string | null;
  owner_operator_id?: string | null;
  created_at: string;
};

export type ArtifactCreateRequest = {
  type_name?: string;
  base_type_name?: string;
  metadata_json?: Record<string, any>;
  uri?: string | null;
  override_capabilities?: Array<string>;
};

export type ArtifactUpdateRequest = {
  metadata_json?: Record<string, any>;
  override_capabilities?: Array<string>;
  uri?: string | null;
  type_name?: string;
  base_type_name?: string;
};

export type ArtifactEmbedding = {
  id: string;
  artifact_id: string;
  model_name?: string;
  plugin_name?: string;
  space?: string;
  vector?: Array<number>;
  created_at?: string;
};

export type ArtifactAnnotation = {
  id: string;
  artifact_id: string;
  annotation_type?: string;
  text?: string;
  confidence?: number;
  plugin_name?: string;
  created_at?: string;
};

export type ArtifactFeatureRef = {
  id: string;
  artifact_id: string;
  feature_name: string;
  plugin_name?: string;
  value?: Record<string, any>;
  created_at?: string;
};

export type LineageResponse = {
  parents?: Array<Artifact>;
  children?: Array<Artifact>;
};

// ---------------------------------------------------------------------------
// Relations & Graph
// ---------------------------------------------------------------------------

export type ArtifactRelation = {
  id: string;
  source_id: string;
  target_id: string;
  relation_type: string;
  source_namespace: string;
  weight?: number | null;
  metadata_json?: Record<string, any>;
  created_at: string;
};

export type RelationCreateRequest = {
  target_id: string;
  relation_type: string;
  source_namespace?: string;
  weight?: number | null;
  metadata_json?: Record<string, any>;
};

export type RelationUpdateRequest = {
  weight?: number | null;
  metadata_json?: Record<string, any>;
};

export type RelationTypeInfo = {
  name: string;
  family: string;
  inverse?: string | null;
  transitive: boolean;
  structural: boolean;
  description?: string | null;
  registered_by?: string | null;
};

export type GraphNode = {
  id: string;
  type_name?: string | null;
  base_type_name?: string | null;
  label: string;
  uri?: string | null;
  is_seed: boolean;
  degree: { in: number; out: number; total: number };
  overlays: Record<string, number>;
  metadata: Record<string, any>;
};

export type GraphEdge = {
  id: string;
  source_id: string;
  target_id: string;
  relation_type_raw: string;
  relation_type_canonical?: string | null;
  relation_family?: string | null;
  source_namespace: string;
  is_lineage: boolean;
};

export type GraphQueryResponse = {
  nodes: Array<GraphNode>;
  edges: Array<GraphEdge>;
  meta: {
    nodes_returned: number;
    edges_returned: number;
    elapsed_ms?: number;
    truncated?: boolean;
  };
};

export type GraphQueryRequest = {
  seed_ids: Array<string>;
  max_depth?: number;
  direction?: "incoming" | "outgoing" | "both";
  include_lineage?: boolean;
  include_relations?: boolean;
  include_overlay_counts?: boolean;
  limit_nodes?: number;
  limit_edges?: number;
  filters?: GraphQueryFilters;
};

export type GraphQueryFilters = {
  relation_types_include?: Array<string>;
  relation_types_exclude?: Array<string>;
  source_namespaces_include?: Array<string>;
  artifact_types_include?: Array<string>;
  artifact_base_types_include?: Array<string>;
};

// ---------------------------------------------------------------------------
// Executions
// ---------------------------------------------------------------------------

export type ArtifactExecution = {
  id: string;
  type: string;
  plugin_name: string;
  status: "pending" | "running" | "completed" | "failed" | "canceled" | "waiting";
  resource_class: string;
  priority: number;
  progress: number;
  message: string;
  trigger: string;
  inputs: Record<string, any>;
  outputs?: Record<string, any> | null;
  primary_artifact_id?: string | null;
  parent_execution_id?: string | null;
  operator_id?: string | null;
  api_key_id?: string | null;
  trigger_event_type?: string | null;
  tags: Record<string, string>;
  created_at: string;
  started_at?: string | null;
  finished_at?: string | null;
  error?: string | null;
};

export type ExecutionCreateRequest = {
  plugin_name: string;
  job_type: string;
  inputs?: Record<string, any>;
  primary_artifact_id?: string | null;
};

export type ArtifactExecutionEvent = {
  id: string;
  execution_id: string;
  event_type: string;
  level: string;
  message?: string | null;
  data?: Record<string, any> | null;
  created_at: string;
};

export type ExecutionArtifactLink = {
  id: string;
  execution_id: string;
  artifact_id: string;
  action: string;
  detail?: string | null;
  created_at: string;
};

// ---------------------------------------------------------------------------
// Lotus capabilities
// ---------------------------------------------------------------------------

export type LotusCapability = {
  id: string;
  kind: string;
  title?: string | null;
  description?: string | null;
  plugin?: string | null;
  version?: string | null;
  slot?: string | null;
  tags?: Array<string>;
  requires?: Array<string>;
  data?: Record<string, any>;
};

export type LotusListParams = {
  kind?: string;
  plugin?: string;
  slot?: string;
  limit?: number;
  offset?: number;
};

export type LotusQueryResponse = {
  query: string;
  results: Array<LotusResult>;
};

export type LotusResult = {
  id: string;
  kind: string;
  title?: string | null;
  description?: string | null;
  score?: number;
  data?: Record<string, any>;
};

export type LotusDispatchResponse = {
  ok: boolean;
  kind: string;
  execution_id?: string | null;
  data?: Record<string, any>;
};

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

export type CollectionResponse = {
  id: string;
  uri: string;
  type_name: string;
  label: string;
  file_count: number;
  metadata?: Record<string, any>;
};

export type ScannerTypeInfo = {
  type_name: string;
  display_name: string;
  description: string;
  required_config: Record<string, any>;
};

// ---------------------------------------------------------------------------
// Plugins
// ---------------------------------------------------------------------------

export type PluginInfo = {
  name: string;
  version: string;
  intents?: Array<string>;
  actions?: Array<PluginAction>;
  panels?: Array<PluginPanel>;
  docks?: Array<PluginDock>;
  pages?: Array<PluginPage>;
  widgets?: Array<PluginWidget>;
  frontend_actions?: Array<PluginFrontendAction>;
  url?: string;
  css_url?: string;
};

export type PluginAction = {
  name: string;
  label: string;
  description?: string;
  job_type?: string;
  ui_component?: string;
};

export type PluginPanel = {
  name: string;
  component: string;
  label?: string;
  icon?: string;
};

export type PluginDock = {
  name: string;
  component: string;
  label?: string;
  icon?: string;
};

export type PluginPage = {
  name: string;
  component: string;
  route: string;
  label?: string;
  icon?: string;
};

export type PluginWidget = {
  name: string;
  component: string;
  label?: string;
  icon?: string;
  slot?: string;
};

export type PluginFrontendAction = {
  name: string;
  label: string;
  description?: string;
  component?: string;
  location?: string;
  icon?: string;
};

// ---------------------------------------------------------------------------
// System
// ---------------------------------------------------------------------------

export type SystemInfo = {
  version: string;
  dev_mode: boolean;
  instance: Record<string, any>;
  db_version?: string | null;
  db: {
    provider: string;
    url: Record<string, any>;
    supports_backup: boolean;
    latest_backup?: string | null;
    ok?: boolean;
    error?: string | null;
  };
  stats: {
    images: number;
    libraries: number;
    artifacts: number;
    collections: number;
  };
};

export type SystemBanner = {
  name: string;
  description?: string | null;
  motd?: string | null;
  logo_url?: string | null;
  favicon_url?: string | null;
  banner_text?: string | null;
  banner_type: string;
  banner_enabled: boolean;
  version?: string | null;
};

export type InstanceProfile = {
  name?: string | null;
  logo_url?: string | null;
  favicon_url?: string | null;
  description?: string | null;
  motd?: string | null;
  banner_text?: string | null;
  banner_type?: string;
  banner_enabled?: boolean;
};

// ---------------------------------------------------------------------------
// Workers
// ---------------------------------------------------------------------------

export type WorkerInfo = {
  worker_id: string;
  name?: string | null;
  capabilities: Array<string>;
  status: string;
  current_job_id?: string | null;
  connected_at?: string | null;
  last_heartbeat?: string | null;
};

export type WorkerJob = {
  job_id: string;
  capability: string;
  status: string;
  progress?: number | null;
  stage?: string | null;
  assigned_worker_id?: string | null;
  created_at?: string | null;
  output?: Record<string, any> | null;
  error?: string | null;
};

// ---------------------------------------------------------------------------
// Workflows
// ---------------------------------------------------------------------------

export type WorkflowRunRequest = {
  inputs?: Record<string, any>;
};

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export type AuthSessionInfo = {
  mode: string;
  authenticated: boolean;
  username?: string | null;
  display_name?: string | null;
  operator_name?: string | null;
  is_admin: boolean;
  permissions: Array<string>;
};

// ---------------------------------------------------------------------------
// Backward-compat aliases (deprecated — use canonical names above)
// ---------------------------------------------------------------------------

/** @deprecated Use RelationCreateRequest */
export type RelationCreateInput = RelationCreateRequest;
