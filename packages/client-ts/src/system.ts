/**
 * System / Audit API types and client for @embeddr/client-typescript.
 *
 * Surfaces execution traces, execution events, and server logs
 * via the /api/system and /api/executions endpoints.
 */

// ---------------------------------------------------------------------------
// Instance / Banner types
// ---------------------------------------------------------------------------

export type InstanceProfile = {
  name: string | null;
  logo_url: string | null;
  favicon_url: string | null;
  description: string | null;
  motd: string | null;
  banner_text: string | null;
  banner_type: "info" | "warning" | "success";
  banner_enabled: boolean;
};

export type InstanceProfileUpdate = Partial<
  Omit<InstanceProfile, "banner_type"> & { banner_type: string }
> & {
  confirm: boolean;
};

export type SystemBanner = InstanceProfile & {
  version: string;
};

// ---------------------------------------------------------------------------
// Execution types
// ---------------------------------------------------------------------------

export type ExecutionStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "canceled"
  | "waiting";

export type ExecutionSummary = {
  id: string;
  type: string;
  plugin_name: string;
  status: ExecutionStatus;
  resource_class: string;
  priority: number;
  progress: number;
  message: string;
  trigger: string;
  error?: string | null;
  tags: Record<string, string>;
  operator_id?: string | null;
  api_key_id?: string | null;
  parent_execution_id?: string | null;
  primary_artifact_id?: string | null;
  created_at?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
};

export type ExecutionEvent = {
  id: string;
  event_type: string;
  level: "info" | "warning" | "error" | "debug";
  message: string;
  payload?: Record<string, unknown> | null;
  created_at?: string | null;
};

export type ExecutionDetail = ExecutionSummary & {
  inputs: Record<string, unknown>;
  outputs?: Record<string, unknown> | null;
  events: Array<ExecutionEvent>;
};

export type ExecutionArtifactLink = {
  id: string;
  execution_id: string;
  artifact_id: string;
  action: string;
  detail?: string | null;
  created_at?: string | null;
};

// ---------------------------------------------------------------------------
// Log types
// ---------------------------------------------------------------------------

export type ServerLogsResponse = {
  entries: Array<string>;
  count: number;
  limit: number;
};

// ---------------------------------------------------------------------------
// Debug status types
// ---------------------------------------------------------------------------

export type DebugStatusResponse = {
  executions: {
    total: number;
    by_status: Record<string, number>;
    events: number;
  };
  panels: {
    total: number;
    active: number;
    by_type: Record<string, number>;
  };
  auth: {
    mode: string;
    users: number;
    credentials: number;
    roles: number;
    permission_grants: number;
  };
  lotus: {
    actions: number;
    features: number;
    plugins: Array<string>;
  };
};

// ---------------------------------------------------------------------------
// Artifact explorer types
// ---------------------------------------------------------------------------

export type OperatorArtifactBreakdown = {
  operator_id: string | null;
  operator_name: string;
  count: number;
  type_counts: Record<string, number>;
};

export type ArtifactExplorerResponse = {
  total_artifacts: number;
  root_artifacts: number;
  operator_breakdown: Array<OperatorArtifactBreakdown>;
  recent_activity: {
    last_hour: number;
    last_24h: number;
    last_7d: number;
    last_30d: number;
  };
};

export type ArtifactTypeCountsResponse = {
  total_artifacts: number;
  type_counts: Record<string, number>;
  base_type_counts: Record<string, number>;
};

// ---------------------------------------------------------------------------
// Automation types
// ---------------------------------------------------------------------------

export type AutomationRule = {
  id: string;
  name: string;
  description: string | null;
  is_active: boolean;
  trigger_event: string;
  trigger_conditions: Record<string, unknown>;
  actions: Array<Record<string, unknown>>;
  metadata_json: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

export type AutomationStatusResponse = {
  total: number;
  active: number;
};

export type AutomationListResponse = {
  items: Array<AutomationRule>;
  total: number;
};

export type AutomationUpsertPayload = {
  id?: string;
  name?: string;
  description?: string | null;
  is_active?: boolean;
  trigger_event?: string;
  trigger_conditions?: Record<string, unknown>;
  actions?: Array<Record<string, unknown>>;
  metadata_json?: Record<string, unknown>;
};

export type AutomationUpsertResponse = {
  ok: boolean;
  item: AutomationRule;
};

// ---------------------------------------------------------------------------
// Worker types
// ---------------------------------------------------------------------------

export type WorkerSummary = {
  worker_id: string;
  name: string;
  tags: Array<string>;
  capabilities: Array<string>;
  plugins: Array<string>;
  max_concurrent_jobs: number;
  system_info: Record<string, unknown>;
  status: "online" | "draining" | "stale";
  active_jobs: number;
  draining: boolean;
  connected_at: number;
  last_heartbeat: number;
};

export type WorkerListResponse = {
  items: Array<WorkerSummary>;
  total: number;
};

export type WorkerJob = {
  job_id: string;
  capability: string;
  status: string;
  progress?: number;
  stage?: string;
  assigned_worker_id: string | null;
  created_at: number;
  error?: string | null;
};

export type WorkerJobDetail = WorkerJob & {
  output?: Record<string, unknown> | null;
};

export type WorkerJobListResponse = {
  items: Array<WorkerJob>;
  total: number;
};

// ---------------------------------------------------------------------------
// Resource types
// ---------------------------------------------------------------------------

export type ManagedResourceInfo = {
  id: string;
  name: string;
  plugin_name: string;
  type: string;
  status: "idle" | "loading" | "loaded" | "error" | "unloading";
  memory_usage_bytes: number;
  device: string;
  metadata: Record<string, unknown>;
  last_updated: string;
};

export type ResourcesResponse = {
  resources: Array<ManagedResourceInfo>;
  total_memory_bytes: number;
};

// ---------------------------------------------------------------------------
// Query params
// ---------------------------------------------------------------------------

export type ExecutionListParams = {
  plugin_name?: string;
  status?: string;
  type?: string;
  created_after?: string;
  created_before?: string;
  q?: string;
  limit?: number;
  offset?: number;
};

// ---------------------------------------------------------------------------
// Client factory
// ---------------------------------------------------------------------------

type SystemClientConfig = {
  apiBase: string;
  apiKey?: string;
};

async function systemFetch<T>(
  { apiBase, apiKey }: SystemClientConfig,
  /** Relative path after apiBase, e.g. "/system/logs" or "/executions" */
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set("Content-Type", "application/json");
  if (apiKey) {
    headers.set("X-API-Key", apiKey);
  }
  const res = await fetch(`${apiBase}${path}`, {
    ...options,
    headers,
    credentials: options.credentials ?? "include",
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `System request failed: ${res.status}`);
  }
  return res.json() as Promise<T>;
}

function buildQuery(params: Record<string, unknown>): string {
  const parts: Array<string> = [];
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") {
      parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
    }
  }
  return parts.length ? `?${parts.join("&")}` : "";
}

/**
 * Creates a system/audit client for executions, logs, and debug status.
 *
 * Usage:
 * ```ts
 * import { createSystemClient } from "@embeddr/client-typescript";
 * const system = createSystemClient({ apiBase: "http://localhost:8003/api", apiKey: "em_..." });
 * const execs = await system.listExecutions({ limit: 50 });
 * ```
 */
export function createSystemClient(config: SystemClientConfig) {
  const f = <T>(path: string, options?: RequestInit) => systemFetch<T>(config, path, options);

  return {
    // ── Executions ────────────────────────────────────────────────────

    /** List executions with optional filters. */
    listExecutions: (params: ExecutionListParams = {}) =>
      f<Array<ExecutionSummary>>(`/executions${buildQuery(params)}`),

    /** Get full execution detail including events. */
    getExecution: (executionId: string) =>
      f<ExecutionDetail>(`/system/debug/executions/${executionId}`),

    /** List events for a specific execution. */
    listExecutionEvents: (executionId: string, limit = 200) =>
      f<Array<ExecutionEvent>>(`/executions/${executionId}/events?limit=${limit}`),

    /** List artifacts linked to an execution. */
    listExecutionArtifacts: (executionId: string) =>
      f<Array<ExecutionArtifactLink>>(`/executions/${executionId}/artifacts`),

    /** List child executions. */
    listChildExecutions: (executionId: string) =>
      f<Array<ExecutionSummary>>(`/executions/${executionId}/children`),

    // ── Server Logs ───────────────────────────────────────────────────

    /** Fetch recent in-memory server logs. */
    getLogs: (params: { limit?: number; filter?: string } = {}) =>
      f<ServerLogsResponse>(`/system/logs${buildQuery(params)}`),

    // ── Debug Status ──────────────────────────────────────────────────

    /** System-wide debug status overview. */
    debugStatus: () => f<DebugStatusResponse>("/system/debug/status"),

    // ── Artifact Explorer ─────────────────────────────────────────────

    /** Per-operator artifact breakdown with recent activity. */
    artifactExplorer: () => f<ArtifactExplorerResponse>("/system/artifact-explorer"),

    /** Artifact type counts grouped by type_name and base_type_name. */
    artifactTypeCounts: () => f<ArtifactTypeCountsResponse>("/system/artifact-type-counts"),

    // ── Automations ─────────────────────────────────────────────────

    /** Get automation status counts. */
    automationStatus: () => f<AutomationStatusResponse>("/system/automation/status"),

    /** List all automation rules. */
    listAutomations: () => f<AutomationListResponse>("/system/automation/list"),

    /** Create or update an automation rule. */
    upsertAutomation: (payload: AutomationUpsertPayload) =>
      f<AutomationUpsertResponse>("/system/automation/upsert", {
        method: "POST",
        body: JSON.stringify(payload),
      }),

    /** Delete an automation rule. */
    deleteAutomation: (automationId: string) =>
      f<{ ok: boolean; id: string }>(`/system/automation/${automationId}`, {
        method: "DELETE",
      }),

    /** Toggle an automation rule active/inactive. */
    toggleAutomation: (automationId: string, isActive: boolean) =>
      f<AutomationUpsertResponse>("/system/automation/upsert", {
        method: "POST",
        body: JSON.stringify({ id: automationId, is_active: isActive }),
      }),

    /** Get current ingestion pipeline config. */
    getIngestionPipeline: () =>
      f<{ pipeline_id: string | null; raw: Record<string, unknown> }>("/system/ingestion/pipeline"),

    /** Apply default ingestion automation. */
    applyIngestionDefaults: (enabledPlugins?: Array<string>) =>
      f<{
        ok: boolean;
        automation_id: string;
        pipeline_id: string | null;
        actions: Array<Record<string, unknown>>;
      }>("/system/ingestion/defaults", {
        method: "POST",
        body: JSON.stringify({
          enabled_plugins: enabledPlugins ?? null,
        }),
      }),

    // ── Workers ─────────────────────────────────────────────────────

    /** List connected worker nodes. */
    listWorkers: () => f<WorkerListResponse>("/workers"),

    /** Get single worker details. */
    getWorker: (workerId: string) => f<WorkerSummary>(`/workers/${workerId}`),

    /** Put a worker in drain mode. */
    drainWorker: (workerId: string) =>
      f<{ ok: boolean; message: string }>(`/workers/${workerId}/drain`, {
        method: "POST",
      }),

    /** Force-disconnect a worker. */
    disconnectWorker: (workerId: string) =>
      f<{ ok: boolean; message: string }>(`/workers/${workerId}`, {
        method: "DELETE",
      }),

    /** List worker jobs with optional filters. */
    listWorkerJobs: (params: { status?: string; capability?: string } = {}) =>
      f<WorkerJobListResponse>(`/workers/jobs${buildQuery(params)}`),

    /** Get details of a specific worker job. */
    getWorkerJob: (jobId: string) => f<WorkerJobDetail>(`/workers/jobs/${jobId}`),

    /** Cancel a worker job. */
    cancelWorkerJob: (jobId: string) =>
      f<{ ok: boolean; message: string }>(`/workers/jobs/${jobId}/cancel`, {
        method: "POST",
      }),

    // ── Resources (system info) ─────────────────────────────────────

    /** Get loaded system resources (models, indexes, etc). */
    getResources: () => f<ResourcesResponse>("/system/resources"),

    // ── Instance / Banner ───────────────────────────────────────────

    /** Get the public system banner (no auth required). */
    getBanner: () => f<SystemBanner>("/system/banner"),

    /** Get the full instance profile (requires system:read). */
    getInstanceProfile: () => f<InstanceProfile>("/system/instance"),

    /** Update instance profile (requires system:write). */
    updateInstanceProfile: (payload: InstanceProfileUpdate) =>
      f<InstanceProfile>("/system/instance", {
        method: "PUT",
        body: JSON.stringify(payload),
      }),
  };
}

export type SystemClient = ReturnType<typeof createSystemClient>;
