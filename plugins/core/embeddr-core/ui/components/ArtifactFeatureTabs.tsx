/**
 * ArtifactFeatureTabs — Annotations, Embeddings, Features, Relations, Lineage
 *
 * Displayed inside ArtifactDetail when expanded. Each section fetches its
 * data independently via the REST API helpers.
 */
import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import { Spinner, Badge, Button } from "@embeddr/react-ui/ui";
import { Separator } from "@embeddr/react-ui/ui";
import { EmbeddrArtifact } from "@embeddr/react-ui/components/embeddr";
import { resolveRenderable } from "@embeddr/react-ui/lib/renderables";
import {
  MessageSquare,
  Braces,
  Layers,
  Link2,
  GitBranch,
  ChevronDown,
  ChevronRight,
  Puzzle,
  User,
  Shield,
  FileText,
} from "lucide-react";
import {
  fetchAnnotations,
  fetchEmbeddings,
  fetchFeatures,
  fetchRelations,
  fetchLineage,
  type ArtifactAnnotation,
  type ArtifactEmbedding,
  type ArtifactFeatureRef,
  type ArtifactRelation,
  type ArtifactLineage,
} from "../artifact-api";

/* ───────── shared types ───────── */
interface Artifact {
  id: string;
  created_at: string;
  uri?: string;
  type_name: string;
  base_type_name: string;
  metadata_json: Record<string, any>;
  override_capabilities?: string[];
  owner_user_id?: string;
  owner_operator_id?: string;
}

interface ArtifactLite {
  id: string;
  type_name: string;
  base_type_name?: string;
  uri?: string;
  metadata_json?: Record<string, any>;
}

const MEDIA_TYPES = new Set(["image", "video", "audio"]);

function normalizeTypeFamily(value?: string): string {
  return String(value || "").toLowerCase().split(":")[0] || "";
}

function resolveMediaType(artifact?: ArtifactLite | null): string {
  const typeFamily = normalizeTypeFamily(artifact?.type_name);
  const baseFamily = normalizeTypeFamily(artifact?.base_type_name);
  if (MEDIA_TYPES.has(typeFamily)) return typeFamily;
  if (MEDIA_TYPES.has(baseFamily)) return baseFamily;
  return typeFamily || baseFamily;
}

const ArtifactMiniPreview: React.FC<{
  api: EmbeddrAPI;
  artifact?: ArtifactLite | null;
}> = ({ api, artifact }) => {
  if (!artifact?.id) {
    return (
      <div className="flex h-12 w-12 items-center justify-center rounded border border-dashed border-border bg-muted/10 text-muted-foreground">
        <FileText className="h-3.5 w-3.5" />
      </div>
    );
  }

  const item = {
    id: artifact.id,
    artifactId: artifact.id,
    type: artifact.type_name,
    url: artifact.uri || "",
    base_type_name: artifact.base_type_name || "",
    metadata_json: artifact.metadata_json || {},
  };

  const renderable = resolveRenderable(item, { api });
  const mediaType = resolveMediaType(artifact);

  if (renderable?.renderThumbnail) {
    const RenderThumb = renderable.renderThumbnail;
    return (
      <div className="h-12 w-12 overflow-hidden rounded border border-border bg-muted/20">
        <RenderThumb api={api} item={item} />
      </div>
    );
  }

  if (renderable?.render) {
    const RenderComp = renderable.render;
    return (
      <div className="h-12 w-12 overflow-hidden rounded border border-border bg-muted/20">
        <RenderComp api={api} item={item} />
      </div>
    );
  }

  if (MEDIA_TYPES.has(mediaType)) {
    return (
      <div className="h-12 w-12 overflow-hidden rounded border border-border bg-muted/20">
        <EmbeddrArtifact
          id={artifact.id}
          url={artifact.uri}
          backendUrl={api.utils.backendUrl}
          artifactType={mediaType}
          variant="preview"
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  return (
    <div className="flex h-12 w-12 items-center justify-center rounded border border-dashed border-border bg-muted/10 text-muted-foreground">
      <FileText className="h-3.5 w-3.5" />
    </div>
  );
};

interface FeatureTabsProps {
  api: EmbeddrAPI;
  artifact: Artifact;
  onNavigateArtifact?: (artifactId: string) => void;
}

/* ───────── collapsible section ───────── */
const CollapsibleSection: React.FC<{
  icon: React.ReactNode;
  title: string;
  count?: number;
  defaultOpen?: boolean;
  children: React.ReactNode;
}> = ({ icon, title, count, defaultOpen = false, children }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <button
        className="flex items-center gap-2 w-full py-1.5 px-1 text-xs font-semibold uppercase text-muted-foreground hover:bg-accent/30 rounded-sm transition-colors"
        onClick={() => setOpen(!open)}
      >
        {open ? (
          <ChevronDown className="w-3 h-3" />
        ) : (
          <ChevronRight className="w-3 h-3" />
        )}
        {icon}
        <span>{title}</span>
        {count !== undefined && (
          <Badge variant="secondary" className="text-[10px] ml-auto">
            {count}
          </Badge>
        )}
      </button>
      {open && <div className="pl-1 pt-1">{children}</div>}
    </div>
  );
};

const RelationTypeGroup: React.FC<{
  relationType: string;
  count: number;
  children: React.ReactNode;
}> = ({ relationType, count, children }) => {
  const [open, setOpen] = useState(count <= 1);

  return (
    <div className="space-y-1">
      <button
        className="flex w-full items-center gap-2 rounded-sm px-1 py-1 text-left hover:bg-accent/30"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? (
          <ChevronDown className="h-3 w-3 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-3 w-3 text-muted-foreground" />
        )}
        <Badge variant="outline" className="text-[10px] shrink-0">
          {relationType}
        </Badge>
        <span className="text-[10px] text-muted-foreground">
          {count} relation{count !== 1 ? "s" : ""}
        </span>
      </button>

      {open ? <div className="space-y-1">{children}</div> : null}
    </div>
  );
};

/* ───────── ownership section ───────── */
export const OwnershipSection: React.FC<{ artifact: Artifact }> = ({
  artifact,
}) => {
  const hasOwner = artifact.owner_user_id || artifact.owner_operator_id;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <User className="w-3 h-3 text-muted-foreground" />
        <span className="text-xs text-muted-foreground w-20 shrink-0">
          Owner
        </span>
        <span className="text-xs font-mono truncate">
          {artifact.owner_user_id || (
            <span className="text-muted-foreground italic">none</span>
          )}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <Shield className="w-3 h-3 text-muted-foreground" />
        <span className="text-xs text-muted-foreground w-20 shrink-0">
          Operator
        </span>
        <span className="text-xs font-mono truncate">
          {artifact.owner_operator_id || (
            <span className="text-muted-foreground italic">none</span>
          )}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground w-20 shrink-0 pl-5">
          Visibility
        </span>
        <Badge
          variant={hasOwner ? "outline" : "secondary"}
          className="text-[10px]"
        >
          {hasOwner ? "Private" : "Shared"}
        </Badge>
      </div>
    </div>
  );
};

/* ───────── annotations tab ───────── */
const AnnotationsSection: React.FC<{ api: EmbeddrAPI; artifactId: string }> = ({
  api,
  artifactId,
}) => {
  const q = useQuery({
    queryKey: ["artifact-annotations", artifactId],
    queryFn: () =>
      fetchAnnotations(
        api.utils.backendUrl,
        artifactId,
        api.utils.getApiKey?.(),
      ),
    staleTime: 30_000,
  });

  if (q.isLoading) return <Spinner className="w-4 h-4 mx-auto" />;
  if (q.error)
    return (
      <p className="text-xs text-destructive">Failed to load annotations</p>
    );
  const items = q.data || [];

  return (
    <CollapsibleSection
      icon={<MessageSquare className="w-3 h-3" />}
      title="Annotations"
      count={items.length}
      defaultOpen={items.length > 0 && items.length <= 5}
    >
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground pl-5 py-1">
          No annotations
        </p>
      ) : (
        <div className="space-y-2 pl-1">
          {items.map((a) => (
            <div
              key={a.id}
              className="rounded-md border border-border p-2 bg-muted/20"
            >
              <div className="flex items-center gap-1.5 mb-1">
                <Badge variant="outline" className="text-[10px]">
                  {a.annotation_type}
                </Badge>
                {a.plugin_name && (
                  <Badge variant="secondary" className="text-[10px]">
                    {a.plugin_name}
                  </Badge>
                )}
                {a.confidence != null && (
                  <span className="text-[10px] text-muted-foreground ml-auto">
                    {(a.confidence * 100).toFixed(0)}%
                  </span>
                )}
              </div>
              <p className="text-xs whitespace-pre-wrap wrap-break-word">
                {a.text.length > 500 ? a.text.slice(0, 500) + "…" : a.text}
              </p>
            </div>
          ))}
        </div>
      )}
    </CollapsibleSection>
  );
};

/* ───────── embeddings tab ───────── */
const EmbeddingsSection: React.FC<{ api: EmbeddrAPI; artifactId: string }> = ({
  api,
  artifactId,
}) => {
  const q = useQuery({
    queryKey: ["artifact-embeddings", artifactId],
    queryFn: () =>
      fetchEmbeddings(
        api.utils.backendUrl,
        artifactId,
        api.utils.getApiKey?.(),
      ),
    staleTime: 30_000,
  });

  if (q.isLoading) return <Spinner className="w-4 h-4 mx-auto" />;
  if (q.error)
    return (
      <p className="text-xs text-destructive">Failed to load embeddings</p>
    );
  const items = q.data || [];

  return (
    <CollapsibleSection
      icon={<Braces className="w-3 h-3" />}
      title="Embeddings"
      count={items.length}
    >
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground pl-5 py-1">No embeddings</p>
      ) : (
        <div className="space-y-1 pl-1">
          {items.map((e) => (
            <div key={e.id} className="flex items-center gap-2 py-1 text-xs">
              <Badge variant="outline" className="text-[10px] shrink-0">
                {e.space}
              </Badge>
              <span className="font-mono truncate flex-1">{e.model_name}</span>
              <span className="text-muted-foreground shrink-0">
                {e.vector_dim}d
              </span>
            </div>
          ))}
        </div>
      )}
    </CollapsibleSection>
  );
};

/* ───────── feature item (expandable) ───────── */
const FeatureItem: React.FC<{ feature: any }> = ({ feature: f }) => {
  const [expanded, setExpanded] = React.useState(false);

  // Parse the feature data from storage_ref or metadata_json
  let data: Record<string, any> | null = null;
  try {
    const raw = f.storage_ref || f.metadata_json;
    data = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    data = null;
  }

  const renderValue = (val: any, depth = 0): React.ReactNode => {
    if (val === null || val === undefined) return <span className="text-muted-foreground">null</span>;
    if (typeof val === "boolean") return <span className="text-yellow-400">{String(val)}</span>;
    if (typeof val === "number") return <span className="text-blue-400">{val}</span>;
    if (typeof val === "string") {
      if (val.length > 80) return <span className="text-green-400 break-all">{val.slice(0, 80)}…</span>;
      return <span className="text-green-400">{val}</span>;
    }
    if (Array.isArray(val)) {
      if (val.length === 0) return <span className="text-muted-foreground">[]</span>;
      return <span className="text-muted-foreground">[{val.length} items]</span>;
    }
    if (typeof val === "object") {
      const keys = Object.keys(val);
      if (keys.length === 0) return <span className="text-muted-foreground">{"{}"}</span>;
      if (depth > 0) return <span className="text-muted-foreground">{"{" + keys.join(", ") + "}"}</span>;
      return (
        <div className="pl-3 border-l border-border/40 mt-0.5 space-y-0.5">
          {keys.map((k) => (
            <div key={k} className="flex items-start gap-1.5">
              <span className="text-zinc-500 shrink-0">{k}:</span>
              <span className="min-w-0">{renderValue(val[k], depth + 1)}</span>
            </div>
          ))}
        </div>
      );
    }
    return <span>{String(val)}</span>;
  };

  return (
    <div className="border border-border/40 rounded px-2 py-1.5">
      <button
        className="flex items-center gap-2 w-full text-left text-xs"
        onClick={() => setExpanded(!expanded)}
      >
        <span className="text-[10px] text-muted-foreground">{expanded ? "▾" : "▸"}</span>
        <Badge variant="outline" className="text-[10px] shrink-0">{f.feature_type}</Badge>
        <span className="truncate flex-1 font-mono">{f.name}</span>
        {f.producer_plugin && (
          <span className="text-muted-foreground text-[10px] shrink-0">{f.producer_plugin}</span>
        )}
      </button>
      {expanded && data && (
        <div className="mt-1.5 pt-1.5 border-t border-border/30 text-[11px] font-mono">
          {renderValue(data)}
        </div>
      )}
    </div>
  );
};

/* ───────── features tab ───────── */
const FeaturesSection: React.FC<{ api: EmbeddrAPI; artifactId: string }> = ({
  api,
  artifactId,
}) => {
  const q = useQuery({
    queryKey: ["artifact-features", artifactId],
    queryFn: () =>
      fetchFeatures(api.utils.backendUrl, artifactId, api.utils.getApiKey?.()),
    staleTime: 30_000,
  });

  if (q.isLoading) return <Spinner className="w-4 h-4 mx-auto" />;
  if (q.error)
    return <p className="text-xs text-destructive">Failed to load features</p>;
  const items = q.data || [];

  return (
    <CollapsibleSection
      icon={<Puzzle className="w-3 h-3" />}
      title="Features"
      count={items.length}
    >
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground pl-5 py-1">No features</p>
      ) : (
        <div className="space-y-1 pl-1">
          {items.map((f) => (
            <FeatureItem key={f.id} feature={f} />
          ))}
        </div>
      )}
    </CollapsibleSection>
  );
};

/* ───────── relations tab ───────── */
const RelationsSection: React.FC<{
  api: EmbeddrAPI;
  artifactId: string;
  onNavigate?: (id: string) => void;
}> = ({ api, artifactId, onNavigate }) => {
  const q = useQuery({
    queryKey: ["artifact-relations", artifactId],
    queryFn: () =>
      fetchRelations(api.utils.backendUrl, artifactId, api.utils.getApiKey?.()),
    staleTime: 30_000,
  });

  const items = q.data || [];

  const relatedIds = Array.from(
    new Set(
      items
        .map((r) => (r.source_id === artifactId ? r.target_id : r.source_id))
        .filter(Boolean),
    ),
  );

  const relatedArtifactsQ = useQuery({
    queryKey: ["artifact-relations-related-items", artifactId, relatedIds],
    queryFn: async () => {
      const rows = await Promise.all(
        relatedIds.map(async (id) => {
          try {
            return (await api.artifacts.get(id)) as ArtifactLite;
          } catch {
            return null;
          }
        }),
      );
      const map = new Map<string, ArtifactLite>();
      rows.forEach((row) => {
        if (row?.id) map.set(row.id, row);
      });
      return map;
    },
    enabled: relatedIds.length > 0,
    staleTime: 30_000,
  });

  const relatedMap = relatedArtifactsQ.data;
  const groupedRelations = Object.entries(
    items.reduce(
      (acc, relation) => {
        const relationType = String(relation.relation_type || "unknown");
        if (!acc[relationType]) acc[relationType] = [];
        acc[relationType].push(relation);
        return acc;
      },
      {} as Record<string, ArtifactRelation[]>,
    ),
  ).sort((a, b) => {
    if (b[1].length !== a[1].length) return b[1].length - a[1].length;
    return a[0].localeCompare(b[0]);
  });

  const relationLabel = (artifact?: ArtifactLite | null) => {
    if (!artifact) return "Unknown artifact";
    const metadata = artifact.metadata_json || {};
    const external = metadata.external || {};
    const candidate =
      external.display_name ||
      metadata.name ||
      metadata.title ||
      metadata.label ||
      "";
    return String(candidate || artifact.id).trim();
  };

  if (q.isLoading) return <Spinner className="w-4 h-4 mx-auto" />;
  if (q.error)
    return <p className="text-xs text-destructive">Failed to load relations</p>;

  return (
    <CollapsibleSection
      icon={<Link2 className="w-3 h-3" />}
      title="Relations"
      count={items.length}
    >
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground pl-5 py-1">No relations</p>
      ) : (
        <div className="space-y-2 pl-1">
          {groupedRelations.map(([relationType, relations]) => (
            <RelationTypeGroup
              key={relationType}
              relationType={relationType}
              count={relations.length}
            >
              {relations.map((r, i) => {
                const isSource = r.source_id === artifactId;
                const otherId = isSource ? r.target_id : r.source_id;
                const related = relatedMap?.get(otherId) || null;
                const label = relationLabel(related);

                return (
                  <div
                    key={`${relationType}-${r.source_id}-${r.target_id}-${i}`}
                    className="flex items-start gap-2 rounded border border-border/60 bg-muted/10 px-2 py-1.5 text-xs"
                  >
                    <ArtifactMiniPreview api={api} artifact={related} />
                    <span className="text-muted-foreground text-[10px] shrink-0">
                      {isSource ? "→" : "←"}
                    </span>
                    <div className="min-w-0 flex-1">
                      <button
                        className="block w-full truncate text-left text-[11px] font-medium text-accent-foreground hover:underline"
                        onClick={() => onNavigate?.(otherId)}
                        title={label}
                      >
                        {label}
                      </button>
                      <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                        <code className="truncate">{otherId}</code>
                        {related?.type_name ? (
                          <Badge variant="secondary" className="text-[9px]">
                            {related.type_name}
                          </Badge>
                        ) : null}
                      </div>
                    </div>
                    {r.source_namespace && (
                      <span className="text-muted-foreground text-[10px] shrink-0">
                        {r.source_namespace}
                      </span>
                    )}
                  </div>
                );
              })}
            </RelationTypeGroup>
          ))}
        </div>
      )}
    </CollapsibleSection>
  );
};

/* ───────── lineage tab ───────── */
const LineageSection: React.FC<{
  api: EmbeddrAPI;
  artifactId: string;
  onNavigate?: (id: string) => void;
}> = ({ api, artifactId, onNavigate }) => {
  const q = useQuery({
    queryKey: ["artifact-lineage", artifactId],
    queryFn: () =>
      fetchLineage(api.utils.backendUrl, artifactId, api.utils.getApiKey?.()),
    staleTime: 30_000,
  });

  const data = q.data;
  const parents = data?.parents || [];
  const children = data?.children || [];
  const total = parents.length + children.length;

  const relatedIds = Array.from(
    new Set(
      [
        ...parents.map((item) => item.parent_id),
        ...children.map((item) => item.child_id),
      ].filter(Boolean),
    ),
  );

  const relatedArtifactsQ = useQuery({
    queryKey: ["artifact-lineage-related-items", artifactId, relatedIds],
    queryFn: async () => {
      const rows = await Promise.all(
        relatedIds.map(async (id) => {
          try {
            return (await api.artifacts.get(id)) as ArtifactLite;
          } catch {
            return null;
          }
        }),
      );
      const map = new Map<string, ArtifactLite>();
      rows.forEach((row) => {
        if (row?.id) map.set(row.id, row);
      });
      return map;
    },
    enabled: relatedIds.length > 0,
    staleTime: 30_000,
  });

  const relatedMap = relatedArtifactsQ.data;

  const lineageLabel = (artifact?: ArtifactLite | null) => {
    if (!artifact) return "Unknown artifact";
    const metadata = artifact.metadata_json || {};
    const external = metadata.external || {};
    const candidate =
      external.display_name ||
      metadata.name ||
      metadata.title ||
      metadata.label ||
      "";
    return String(candidate || artifact.id).trim();
  };

  if (q.isLoading) return <Spinner className="w-4 h-4 mx-auto" />;
  if (q.error)
    return <p className="text-xs text-destructive">Failed to load lineage</p>;

  return (
    <CollapsibleSection
      icon={<GitBranch className="w-3 h-3" />}
      title="Lineage"
      count={total}
      defaultOpen={total > 0 && total <= 10}
    >
      {total === 0 ? (
        <p className="text-xs text-muted-foreground pl-5 py-1">No lineage</p>
      ) : (
        <div className="space-y-2 pl-1">
          {parents.length > 0 && (
            <div>
              <span className="text-[10px] font-semibold text-muted-foreground uppercase">
                Parents ({parents.length})
              </span>
              <div className="space-y-0.5 mt-0.5">
                {parents.map((l) => {
                  const related = relatedMap?.get(l.parent_id) || null;
                  const label = lineageLabel(related);
                  return (
                    <div
                      key={l.parent_id}
                      className="flex items-start gap-2 rounded border border-border/60 bg-muted/10 px-2 py-1 text-xs"
                    >
                      <ArtifactMiniPreview api={api} artifact={related} />
                      <span className="text-muted-foreground">↑</span>
                      <div className="min-w-0 flex-1">
                        <button
                          className="block w-full truncate text-left text-[11px] font-medium text-accent-foreground hover:underline"
                          onClick={() => onNavigate?.(l.parent_id)}
                          title={label}
                        >
                          {label}
                        </button>
                        <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                          <code className="truncate">{l.parent_id}</code>
                          {related?.type_name ? (
                            <Badge variant="secondary" className="text-[9px]">
                              {related.type_name}
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                      {l.execution_id && (
                        <span
                          className="text-muted-foreground text-[10px]"
                          title={l.execution_id}
                        >
                          exec
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {children.length > 0 && (
            <div>
              <span className="text-[10px] font-semibold text-muted-foreground uppercase">
                Children ({children.length})
              </span>
              <div className="space-y-0.5 mt-0.5">
                {children.map((l) => {
                  const related = relatedMap?.get(l.child_id) || null;
                  const label = lineageLabel(related);
                  return (
                    <div
                      key={l.child_id}
                      className="flex items-start gap-2 rounded border border-border/60 bg-muted/10 px-2 py-1 text-xs"
                    >
                      <ArtifactMiniPreview api={api} artifact={related} />
                      <span className="text-muted-foreground">↓</span>
                      <div className="min-w-0 flex-1">
                        <button
                          className="block w-full truncate text-left text-[11px] font-medium text-accent-foreground hover:underline"
                          onClick={() => onNavigate?.(l.child_id)}
                          title={label}
                        >
                          {label}
                        </button>
                        <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                          <code className="truncate">{l.child_id}</code>
                          {related?.type_name ? (
                            <Badge variant="secondary" className="text-[9px]">
                              {related.type_name}
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                      {l.execution_id && (
                        <span
                          className="text-muted-foreground text-[10px]"
                          title={l.execution_id}
                        >
                          exec
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </CollapsibleSection>
  );
};

/* ───────── main export ───────── */
export const ArtifactFeatureTabs: React.FC<FeatureTabsProps> = ({
  api,
  artifact,
  onNavigateArtifact,
}) => {
  return (
    <div className="space-y-1">
      <AnnotationsSection api={api} artifactId={artifact.id} />
      <EmbeddingsSection api={api} artifactId={artifact.id} />
      <FeaturesSection api={api} artifactId={artifact.id} />
      <Separator className="my-1" />
      <RelationsSection
        api={api}
        artifactId={artifact.id}
        onNavigate={onNavigateArtifact}
      />
      <LineageSection
        api={api}
        artifactId={artifact.id}
        onNavigate={onNavigateArtifact}
      />
    </div>
  );
};
