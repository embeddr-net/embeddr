/**
 * Direct REST API helpers for artifact sub-resources.
 *
 * The plugin EmbeddrAPI type doesn't expose getAnnotations, getEmbeddings,
 * getLineage, getRelations — but the REST endpoints exist. We use
 * api.utils.backendUrl to build URLs and fetch directly.
 */

/* ───────── types ───────── */
export interface ArtifactAnnotation {
  id: string;
  artifact_id: string;
  text: string;
  annotation_type: string; // "caption", "transcription", "summary", "ocr"
  plugin_name?: string;
  confidence?: number;
  created_at: string;
}

export interface ArtifactEmbedding {
  id: string;
  artifact_id: string;
  model_name: string;
  plugin_name?: string;
  created_at: string;
  vector_dim: number;
  space: string; // "visual", "semantic", "default"
}

export interface ArtifactFeatureRef {
  id: string;
  artifact_id: string;
  feature_type: string; // "embedding", "caption", "ocr", "hash"
  name: string;
  producer_plugin?: string;
  producer_version?: string;
  created_at: string;
  model_name?: string;
  space?: string;
  vector_dim?: number;
  metadata_json?: Record<string, any>;
}

export interface ArtifactRelation {
  id?: string;
  source_id: string;
  target_id: string;
  relation_type: string;
  source_namespace?: string;
  created_at?: string;
  weight?: number | null;
  metadata_json?: Record<string, any>;
}

export interface ArtifactGraphFilters {
  relation_types_include?: string[];
  relation_types_exclude?: string[];
  relation_families_include?: string[];
  source_namespaces_include?: string[];
  source_namespaces_exclude?: string[];
  artifact_types_include?: string[];
  artifact_base_types_include?: string[];
  include_legacy_stash_contains?: boolean;
}

export interface ArtifactGraphQueryInput {
  seed_ids: string[];
  max_depth?: number;
  direction?: "incoming" | "outgoing" | "both";
  include_lineage?: boolean;
  include_relations?: boolean;
  limit_nodes?: number;
  limit_edges?: number;
  include_overlay_counts?: boolean;
  filters?: ArtifactGraphFilters;
}

export interface ArtifactGraphNode {
  id: string;
  type_name: string;
  base_type_name: string;
  label: string;
  uri?: string | null;
  overlay_counts?: {
    features?: number;
    embeddings?: number;
    annotations?: number;
  };
  degree?: {
    in?: number;
    out?: number;
    total?: number;
  };
  is_seed?: boolean;
}

export interface ArtifactGraphEdge {
  id: string;
  source_id: string;
  target_id: string;
  relation_type_raw: string;
  relation_type_canonical: string;
  relation_family: string;
  source_namespace?: string;
  is_lineage?: boolean;
}

export interface ArtifactGraphQueryOutput {
  nodes: ArtifactGraphNode[];
  edges: ArtifactGraphEdge[];
  meta: {
    truncated?: boolean;
    truncation_reason?: string | null;
    nodes_returned?: number;
    edges_returned?: number;
  };
}

export interface ArtifactGraphTaxonomy {
  relation_families: Array<{ id: string; label: string }>;
  relation_types: Array<{
    relation_type_raw: string;
    relation_type_canonical: string;
    relation_family: string;
    description?: string;
  }>;
  source_namespaces: string[];
  namespace_groups: Array<{ group: string; namespaces: string[] }>;
}

export interface ArtifactLineage {
  parents: Array<{
    parent_id: string;
    child_id: string;
    created_at: string;
    relationship_metadata?: Record<string, any>;
    execution_id?: string;
  }>;
  children: Array<{
    parent_id: string;
    child_id: string;
    created_at: string;
    relationship_metadata?: Record<string, any>;
    execution_id?: string;
  }>;
}

/* ───────── helpers ───────── */
function buildApiBase(backendUrl: string): string {
  const origin = (backendUrl || "")
    .replace(/\/api(?:\/v\d+)?\/?$/, "")
    .replace(/\/$/, "");
  return origin ? `${origin}/api` : "/api";
}

async function apiFetch<T>(
  backendUrl: string,
  path: string,
  apiKey?: string | null,
): Promise<T> {
  const apiBase = buildApiBase(backendUrl);
  const headers: Record<string, string> = {};
  if (apiKey) headers["X-API-Key"] = apiKey;
  const resp = await fetch(`${apiBase}${path}`, {
    headers,
    credentials: "include",
  });
  if (!resp.ok) throw new Error(`API ${resp.status}: ${path}`);
  return resp.json();
}

export async function fetchArtifactTextContent(
  backendUrl: string,
  artifactId: string,
  apiKey?: string | null,
): Promise<string | null> {
  const apiBase = buildApiBase(backendUrl);
  const headers: Record<string, string> = {};
  if (apiKey) headers["X-API-Key"] = apiKey;

  const resp = await fetch(`${apiBase}/artifacts/${artifactId}/content`, {
    headers,
    credentials: "include",
  });
  if (!resp.ok) return null;

  const ct = resp.headers.get("content-type") || "";
  if (
    ct.startsWith("image/") ||
    ct.startsWith("audio/") ||
    ct.startsWith("video/")
  ) {
    return null;
  }

  return resp.text();
}

/* ───────── exported fetchers ───────── */
export function fetchAnnotations(
  backendUrl: string,
  artifactId: string,
  apiKey?: string | null,
): Promise<ArtifactAnnotation[]> {
  return apiFetch(backendUrl, `/artifacts/${artifactId}/annotations`, apiKey);
}

export function fetchEmbeddings(
  backendUrl: string,
  artifactId: string,
  apiKey?: string | null,
): Promise<ArtifactEmbedding[]> {
  return apiFetch(backendUrl, `/artifacts/${artifactId}/embeddings`, apiKey);
}

export function fetchFeatures(
  backendUrl: string,
  artifactId: string,
  apiKey?: string | null,
): Promise<ArtifactFeatureRef[]> {
  return apiFetch(backendUrl, `/artifacts/${artifactId}/features`, apiKey);
}

export async function fetchRelations(
  backendUrl: string,
  artifactId: string,
  apiKey?: string | null,
): Promise<ArtifactRelation[]> {
  const [asSource, asTarget] = await Promise.all([
    apiFetch<ArtifactRelation[]>(
      backendUrl,
      `/graph/relations?source_id=${artifactId}&limit=500`,
      apiKey,
    ),
    apiFetch<ArtifactRelation[]>(
      backendUrl,
      `/graph/relations?target_id=${artifactId}&limit=500`,
      apiKey,
    ),
  ]);
  const seen = new Set<string>();
  const merged: ArtifactRelation[] = [];
  for (const item of [...(asSource ?? []), ...(asTarget ?? [])]) {
    const key =
      item.id ??
      `${item.source_id}:${item.target_id}:${item.relation_type}:${item.source_namespace ?? ""}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(item);
    }
  }
  return merged;
}

export async function queryArtifactGraph(
  backendUrl: string,
  input: ArtifactGraphQueryInput,
  apiKey?: string | null,
): Promise<ArtifactGraphQueryOutput> {
  const apiBase = buildApiBase(backendUrl);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers["X-API-Key"] = apiKey;
  const resp = await fetch(`${apiBase}/graph/query`, {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(input),
  });
  if (!resp.ok) throw new Error(`API ${resp.status}: /graph/query`);
  return resp.json();
}

export function fetchGraphTaxonomy(
  backendUrl: string,
  apiKey?: string | null,
): Promise<ArtifactGraphTaxonomy> {
  return apiFetch(backendUrl, `/graph/taxonomy`, apiKey);
}

export function fetchLineage(
  backendUrl: string,
  artifactId: string,
  apiKey?: string | null,
): Promise<ArtifactLineage> {
  return apiFetch(backendUrl, `/artifacts/${artifactId}/lineage`, apiKey);
}

/* ───────── delete impact ───────── */
export interface DeleteImpact {
  artifact_id: string;
  counts: {
    embeddings: number;
    features: number;
    annotations: number;
    previews: number;
    relations: number;
    lineage: number;
    blobs: number;
    tags: number;
    collections: number;
  };
}

export function fetchDeleteImpact(
  backendUrl: string,
  artifactId: string,
  apiKey?: string | null,
): Promise<DeleteImpact> {
  return apiFetch(backendUrl, `/artifacts/${artifactId}/delete-impact`, apiKey);
}
