/**
 * ArtifactInspector — Full-width artifact inspection view.
 *
 * Replaces the table + detail side-panel when the user clicks the "inspect"
 * (eye) icon on a table row. Shows the artifact's complete story in a
 * two-column layout with accordion sections.
 *
 * Left column:  Preview + Identity + Ownership
 * Right column: Metadata + Features + Relations + Lineage
 */
import React, { useState, useEffect, useMemo, useCallback } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import { EmbeddrArtifact } from "@embeddr/react-ui/components/embeddr";
import {
  Spinner,
  Button,
  Input,
  Badge,
  ScrollArea,
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@embeddr/react-ui/ui";
import { resolveRenderable } from "@embeddr/react-ui/lib/renderables";
import { Separator } from "@embeddr/react-ui/ui";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  FileText,
  Pencil,
  Save,
  Trash2,
  RefreshCw,
  Plus,
  X,
  User,
  Shield,
  ChevronDown,
} from "lucide-react";
import { ArtifactFeatureTabs } from "./ArtifactFeatureTabs";
import { fetchArtifactTextContent } from "../artifact-api";

/* ───────── types ───────── */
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

interface ArtifactInspectorProps {
  api: EmbeddrAPI;
  artifactId: string;
  onBack: () => void;
  onNavigateArtifact?: (artifactId: string) => void;
}

/* ───────── preview helpers ───────── */
const MEDIA_TYPES = new Set(["image", "video", "audio"]);
const TEXT_TYPES = new Set(["text", "document"]);

function normalizeTypeFamily(value?: string): string {
  return String(value || "").toLowerCase().split(":")[0] || "";
}

function resolveMediaType(artifact: Artifact): string {
  const typeFamily = normalizeTypeFamily(artifact.type_name);
  const baseFamily = normalizeTypeFamily(artifact.base_type_name);
  if (MEDIA_TYPES.has(typeFamily)) return typeFamily;
  if (MEDIA_TYPES.has(baseFamily)) return baseFamily;
  return typeFamily || baseFamily || "image";
}

function resolvePreviewKind(artifact: Artifact): "media" | "text" | null {
  const typeFamily = normalizeTypeFamily(artifact.type_name);
  const baseFamily = normalizeTypeFamily(artifact.base_type_name);
  if (MEDIA_TYPES.has(typeFamily) || MEDIA_TYPES.has(baseFamily))
    return "media";
  if (TEXT_TYPES.has(typeFamily) || TEXT_TYPES.has(baseFamily))
    return "text";
  const mime = artifact.metadata_json?.mime_type as string | undefined;
  if (mime) {
    if (
      mime.startsWith("image/") ||
      mime.startsWith("video/") ||
      mime.startsWith("audio/")
    )
      return "media";
    if (mime.startsWith("text/") || mime === "application/json") return "text";
  }
  return null;
}

/** Inline text preview */
const TextPreview: React.FC<{ api: EmbeddrAPI; artifact: Artifact }> = ({
  api,
  artifact,
}) => {
  const [text, setText] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetchArtifactTextContent(
      api.utils.backendUrl || "",
      artifact.id,
      api.utils.getApiKey?.(),
    )
      .then((t) => {
        if (alive) setText(t);
      })
      .catch(() => {
        if (alive) setText(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [artifact.id, api.utils.backendUrl, api.utils.getApiKey]);

  if (loading) return <Spinner className="w-4 h-4" />;
  if (text === null)
    return (
      <span className="text-xs text-muted-foreground">
        Could not load text content
      </span>
    );
  return (
    <pre className="text-xs font-mono whitespace-pre-wrap wrap-break-word p-3 w-full text-left">
      {text.length > 4000 ? text.slice(0, 4000) + "\n…(truncated)" : text}
    </pre>
  );
};

/** Preview component for the inspector */
const InspectorPreview: React.FC<{ api: EmbeddrAPI; artifact: Artifact }> = ({
  api,
  artifact,
}) => {
  const renderItem = useMemo(
    () => ({
      type: artifact.type_name,
      id: artifact.id,
      artifactId: artifact.id,
      url: artifact.uri || "",
      base_type_name: artifact.base_type_name,
      metadata_json: artifact.metadata_json,
    }),
    [artifact],
  );

  const customRenderable = useMemo(
    () => resolveRenderable(renderItem, { api }),
    [renderItem, api],
  );

  const previewKind = resolvePreviewKind(artifact);

  if (customRenderable?.render) {
    const RenderComp = customRenderable.render;
    return (
      <div className="aspect-square w-full max-w-[360px] overflow-auto rounded-md border border-border bg-muted/30 flex items-center justify-center mx-auto">
        <RenderComp api={api} item={renderItem} />
      </div>
    );
  }

  if (previewKind === "media") {
    const mediaType = resolveMediaType(artifact);
    const mediaVariant = mediaType === "image" ? "content" : "preview";
    return (
      <div className="aspect-square w-full max-w-[360px] overflow-hidden rounded-md border border-border bg-muted/30 flex items-center justify-center mx-auto">
        <EmbeddrArtifact
          id={artifact.id}
          url={artifact.uri}
          backendUrl={api.utils.backendUrl}
          artifactType={mediaType}
          variant={mediaVariant}
          className="h-full w-full object-contain"
        />
      </div>
    );
  }

  if (previewKind === "text") {
    return (
      <div className="aspect-square w-full max-w-[360px] overflow-auto rounded-md border border-border bg-muted/30 mx-auto">
        <TextPreview api={api} artifact={artifact} />
      </div>
    );
  }

  return (
    <div className="aspect-square w-full max-w-[360px] rounded-md border border-dashed border-border bg-muted/20 flex items-center justify-center mx-auto">
      <span className="text-xs text-muted-foreground">
        No preview for "{artifact.type_name}"
      </span>
    </div>
  );
};

/* ───────── metadata view (read-only) ───────── */
const MetadataView: React.FC<{ data: Record<string, any>; depth?: number }> = ({
  data,
  depth = 0,
}) => {
  const keys = Object.keys(data);
  if (keys.length === 0)
    return <p className="text-xs text-muted-foreground">No metadata</p>;

  return (
    <div className="space-y-0.5">
      {keys.map((key) => {
        const val = data[key];
        if (val === null || val === undefined) {
          return (
            <div
              key={key}
              className="flex items-center gap-2 py-0.5"
              style={{ paddingLeft: depth * 12 }}
            >
              <span className="text-xs text-muted-foreground w-28 shrink-0 truncate font-medium">
                {key}
              </span>
              <Badge variant="outline" className="text-[10px]">
                null
              </Badge>
            </div>
          );
        }
        if (typeof val === "object" && !Array.isArray(val)) {
          return (
            <div key={key} style={{ paddingLeft: depth * 12 }}>
              <span className="text-xs font-medium">{key}</span>
              <Badge variant="outline" className="text-[10px] ml-1">
                {Object.keys(val).length} fields
              </Badge>
              <MetadataView data={val} depth={depth + 1} />
            </div>
          );
        }
        if (Array.isArray(val)) {
          return (
            <div key={key} style={{ paddingLeft: depth * 12 }}>
              <span className="text-xs font-medium">{key}</span>
              <Badge variant="outline" className="text-[10px] ml-1">
                [{val.length}]
              </Badge>
              {val.length > 0 && val.length <= 20 && (
                <div className="pl-3 space-y-0.5">
                  {val.map((item, i) =>
                    typeof item === "object" && item !== null ? (
                      <MetadataView key={i} data={item} depth={depth + 1} />
                    ) : (
                      <div
                        key={i}
                        className="text-xs text-foreground/80 py-0.5"
                      >
                        [{i}] {String(item)}
                      </div>
                    ),
                  )}
                </div>
              )}
            </div>
          );
        }
        return (
          <div
            key={key}
            className="flex items-start gap-2 py-0.5"
            style={{ paddingLeft: depth * 12 }}
          >
            <span className="text-xs text-muted-foreground w-28 shrink-0 truncate font-medium">
              {key}
            </span>
            <span className="text-xs text-foreground/90 break-all">
              {String(val)}
            </span>
          </div>
        );
      })}
    </div>
  );
};

/* ───────── metadata edit (reuse from ArtifactDetail inline) ───────── */
const MetadataFieldEdit: React.FC<{
  name: string;
  value: any;
  onChangeValue: (newVal: any) => void;
  onDelete: () => void;
}> = ({ name, value, onChangeValue, onDelete }) => {
  if (value === null || value === undefined) {
    return (
      <div className="flex items-center gap-2 py-0.5">
        <span className="text-xs text-muted-foreground w-28 shrink-0 truncate font-medium">
          {name}
        </span>
        <Badge variant="outline" className="text-[10px]">
          null
        </Badge>
        <button
          className="ml-auto text-destructive/60 hover:text-destructive"
          onClick={onDelete}
        >
          <X className="w-3 h-3" />
        </button>
      </div>
    );
  }
  if (typeof value === "object") {
    return (
      <div className="py-0.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium">{name}</span>
          <Badge variant="outline" className="text-[10px]">
            {Array.isArray(value)
              ? `[${value.length}]`
              : `${Object.keys(value).length} fields`}
          </Badge>
          <button
            className="ml-auto text-destructive/60 hover:text-destructive"
            onClick={onDelete}
          >
            <X className="w-3 h-3" />
          </button>
        </div>
        <pre className="text-[11px] font-mono bg-muted/30 rounded p-1 mt-1 max-h-24 overflow-auto">
          {JSON.stringify(value, null, 2)}
        </pre>
      </div>
    );
  }
  const isBoolean = typeof value === "boolean";
  const isNumber = typeof value === "number";
  return (
    <div className="flex items-center gap-2 py-0.5">
      <span className="text-xs text-muted-foreground w-28 shrink-0 truncate font-medium">
        {name}
      </span>
      {isBoolean ? (
        <button
          className={`text-xs px-2 py-0.5 rounded border ${
            value
              ? "bg-green-500/20 border-green-500/50 text-green-500"
              : "bg-red-500/20 border-red-500/50 text-red-500"
          }`}
          onClick={() => onChangeValue(!value)}
        >
          {value ? "true" : "false"}
        </button>
      ) : (
        <Input
          className="h-6 text-xs flex-1"
          type={isNumber ? "number" : "text"}
          value={String(value)}
          onChange={(e) => {
            const raw = e.target.value;
            onChangeValue(
              isNumber ? (isNaN(Number(raw)) ? raw : Number(raw)) : raw,
            );
          }}
        />
      )}
      <button
        className="text-destructive/60 hover:text-destructive shrink-0"
        onClick={onDelete}
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  );
};

/* ───────── main component ───────── */
export const ArtifactInspector: React.FC<ArtifactInspectorProps> = ({
  api,
  artifactId: propArtifactId,
  onBack,
  onNavigateArtifact,
}) => {
  const [artifactId, setArtifactId] = useState(propArtifactId);
  const [artifactTrail, setArtifactTrail] = useState<string[]>([
    propArtifactId,
  ]);
  const [trailIndex, setTrailIndex] = useState(0);
  const [mode, setMode] = useState<"view" | "edit">("view");

  // Edit state
  const [editedMeta, setEditedMeta] = useState<Record<string, any> | null>(
    null,
  );
  const [editedUri, setEditedUri] = useState("");
  const [editedTypeName, setEditedTypeName] = useState("");
  const [dirty, setDirty] = useState(false);
  const [newFieldKey, setNewFieldKey] = useState("");
  const [newFieldValue, setNewFieldValue] = useState("");

  // Sync prop
  useEffect(() => {
    if (propArtifactId !== artifactId) {
      setArtifactId(propArtifactId);
      setArtifactTrail([propArtifactId]);
      setTrailIndex(0);
      setMode("view");
      setDirty(false);
      setEditedMeta(null);
    }
  }, [propArtifactId]);

  const artifactQ = useQuery({
    queryKey: ["artifact-inspector", artifactId],
    queryFn: () => api.artifacts.get(artifactId),
    enabled: !!artifactId,
  });

  const artifact = (artifactQ.data ?? null) as Artifact | null;

  // Sync edit state when artifact loads
  useEffect(() => {
    if (artifact && !dirty) {
      setEditedMeta(artifact.metadata_json || {});
      setEditedUri(artifact.uri || "");
      setEditedTypeName(artifact.type_name || "");
    }
  }, [artifact, dirty]);

  /* ── mutations ── */
  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!artifact) return;
      return api.artifacts.update(artifact.id, {
        metadata_json: editedMeta ?? undefined,
        uri: editedUri || undefined,
        type_name: editedTypeName || undefined,
      });
    },
    onSuccess: () => {
      api.toast.success("Artifact saved");
      setDirty(false);
      setMode("view");
      artifactQ.refetch();
    },
    onError: (err: any) => {
      api.toast.error(err?.message || "Failed to save");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      if (!artifact) return;
      return api.artifacts.delete(artifact.id);
    },
    onSuccess: () => {
      api.toast.success("Artifact deleted");
      onBack();
    },
    onError: (err: any) => {
      api.toast.error(err?.message || "Failed to delete");
    },
  });

  const handleCopyId = useCallback(() => {
    if (artifact?.id) {
      navigator.clipboard.writeText(artifact.id);
      api.toast.info("Copied artifact ID");
    }
  }, [artifact, api]);

  const handleNavArtifact = useCallback(
    (id: string) => {
      setArtifactTrail((prev) => {
        const head = prev.slice(0, trailIndex + 1);
        const existing = head.indexOf(id);
        if (existing >= 0) {
          setTrailIndex(existing);
          return head.slice(0, existing + 1);
        }
        const next = [...head, id];
        setTrailIndex(next.length - 1);
        return next;
      });
      setArtifactId(id);
      setMode("view");
      setDirty(false);
      setEditedMeta(null);
      onNavigateArtifact?.(id);
    },
    [onNavigateArtifact, trailIndex],
  );

  const canGoBackTrail = trailIndex > 0;
  const canGoForwardTrail = trailIndex < artifactTrail.length - 1;

  const goTrail = useCallback(
    (nextIndex: number) => {
      const target = artifactTrail[nextIndex];
      if (!target) return;
      setTrailIndex(nextIndex);
      setArtifactId(target);
      setMode("view");
      setDirty(false);
      setEditedMeta(null);
      onNavigateArtifact?.(target);
    },
    [artifactTrail, onNavigateArtifact],
  );

  const handleMetaFieldChange = useCallback((key: string, value: any) => {
    setEditedMeta((prev) => ({ ...(prev || {}), [key]: value }));
    setDirty(true);
  }, []);

  const handleMetaFieldDelete = useCallback((key: string) => {
    setEditedMeta((prev) => {
      const next = { ...(prev || {}) };
      delete next[key];
      return next;
    });
    setDirty(true);
  }, []);

  const handleAddField = useCallback(() => {
    if (!newFieldKey.trim()) return;
    let parsed: any = newFieldValue;
    try {
      parsed = JSON.parse(newFieldValue);
    } catch {
      /* keep as string */
    }
    setEditedMeta((prev) => ({
      ...(prev || {}),
      [newFieldKey.trim()]: parsed,
    }));
    setDirty(true);
    setNewFieldKey("");
    setNewFieldValue("");
  }, [newFieldKey, newFieldValue]);

  /* ── loading / error states ── */
  if (!artifactId) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground">
        <p className="text-sm">No artifact selected</p>
      </div>
    );
  }

  if (artifactQ.isLoading && !artifactQ.data) {
    return (
      <div className="flex items-center justify-center h-full">
        <Spinner className="w-6 h-6" />
      </div>
    );
  }

  if (!artifact) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-2">
        <FileText className="w-8 h-8 opacity-30" />
        <p className="text-sm">Artifact not found</p>
        <p className="text-xs font-mono">{artifactId}</p>
        <Button variant="outline" size="sm" onClick={onBack}>
          Back
        </Button>
      </div>
    );
  }

  const meta = editedMeta ?? artifact.metadata_json ?? {};
  const metaKeys = Object.keys(meta);
  const hasOwner = artifact.owner_user_id || artifact.owner_operator_id;

  return (
    <div className="flex flex-col h-full bg-background text-foreground overflow-hidden">
      {/* ── header bar ── */}
      <div className="flex items-center gap-2 px-4 py-2 border-b border-border shrink-0">
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 gap-1"
          onClick={onBack}
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span className="text-xs">Back</span>
        </Button>

        <Separator orientation="vertical" className="h-5" />

        <Button
          variant="ghost"
          size="sm"
          className="h-7 w-7 p-0"
          title="Previous artifact"
          disabled={!canGoBackTrail}
          onClick={() => goTrail(trailIndex - 1)}
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 w-7 p-0"
          title="Next artifact"
          disabled={!canGoForwardTrail}
          onClick={() => goTrail(trailIndex + 1)}
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </Button>

        <div className="hidden min-w-0 items-center gap-1 border border-border/70 bg-muted/20 px-2 py-1 text-[11px] text-muted-foreground md:flex">
          {artifactTrail.map((id, index) => {
            const active = index === trailIndex;
            return (
              <React.Fragment key={`${id}-${index}`}>
                {index > 0 ? <span className="opacity-60">/</span> : null}
                {active ? (
                  <span className="max-w-[120px] truncate font-medium text-foreground">
                    {id.slice(0, 10)}…
                  </span>
                ) : (
                  <button
                    className="max-w-[120px] truncate hover:text-foreground"
                    onClick={() => goTrail(index)}
                    title={id}
                  >
                    {id.slice(0, 10)}…
                  </button>
                )}
              </React.Fragment>
            );
          })}
        </div>

        <FileText className="w-4 h-4 text-muted-foreground" />
        <div className="flex-1 min-w-0">
          <h2 className="text-sm font-semibold truncate">
            {artifact.type_name}
          </h2>
          <p className="text-[11px] text-muted-foreground font-mono truncate">
            {artifact.id}
          </p>
        </div>

        {dirty && (
          <Badge variant="secondary" className="text-[10px]">
            Unsaved
          </Badge>
        )}

        {/* mode toggle */}
        <Button
          variant={mode === "edit" ? "secondary" : "ghost"}
          size="sm"
          className="h-7 text-xs gap-1"
          onClick={() => {
            if (mode === "edit" && dirty) {
              if (!confirm("Discard unsaved changes?")) return;
              setDirty(false);
              setEditedMeta(artifact.metadata_json || {});
              setEditedUri(artifact.uri || "");
              setEditedTypeName(artifact.type_name || "");
            }
            setMode((m) => (m === "view" ? "edit" : "view"));
          }}
        >
          {mode === "view" ? (
            <Pencil className="w-3 h-3" />
          ) : (
            <Eye className="w-3 h-3" />
          )}
          {mode === "view" ? "Edit" : "View"}
        </Button>

        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2"
          onClick={() => artifactQ.refetch()}
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${artifactQ.isFetching ? "animate-spin" : ""}`}
          />
        </Button>
      </div>

      {/* ── body ── */}
      <ScrollArea className="flex-1">
        <div className="p-4 max-w-5xl mx-auto">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* ── left column ── */}
            <div className="space-y-4">
              <Accordion
                type="multiple"
                defaultValue={["preview", "identity", "ownership"]}
              >
                {/* Preview */}
                <AccordionItem value="preview">
                  <AccordionTrigger className="py-2 text-xs uppercase text-muted-foreground hover:no-underline font-semibold">
                    <div className="flex items-center gap-1.5">
                      <Eye className="w-3 h-3" /> Preview
                    </div>
                  </AccordionTrigger>
                  <AccordionContent>
                    <InspectorPreview api={api} artifact={artifact} />
                  </AccordionContent>
                </AccordionItem>

                {/* Identity */}
                <AccordionItem value="identity">
                  <AccordionTrigger className="py-2 text-xs uppercase text-muted-foreground hover:no-underline font-semibold">
                    Identity
                  </AccordionTrigger>
                  <AccordionContent>
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground w-20 shrink-0">
                          ID
                        </span>
                        <code className="text-[11px] font-mono flex-1 truncate">
                          {artifact.id}
                        </code>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-5 w-5 p-0"
                          onClick={handleCopyId}
                        >
                          <Copy className="w-3 h-3" />
                        </Button>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground w-20 shrink-0">
                          Type
                        </span>
                        {mode === "edit" ? (
                          <Input
                            className="h-6 text-xs flex-1"
                            value={editedTypeName}
                            onChange={(e) => {
                              setEditedTypeName(e.target.value);
                              setDirty(true);
                            }}
                          />
                        ) : (
                          <Badge variant="outline" className="text-xs">
                            {artifact.type_name}
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground w-20 shrink-0">
                          Base Type
                        </span>
                        <span className="text-xs">
                          {artifact.base_type_name}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground w-20 shrink-0">
                          URI
                        </span>
                        {mode === "edit" ? (
                          <Input
                            className="h-6 text-xs flex-1"
                            value={editedUri}
                            placeholder="No URI"
                            onChange={(e) => {
                              setEditedUri(e.target.value);
                              setDirty(true);
                            }}
                          />
                        ) : (
                          <span className="text-xs font-mono flex-1 min-w-0 break-all whitespace-pre-wrap">
                            {artifact.uri || (
                              <span className="text-muted-foreground italic">
                                none
                              </span>
                            )}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground w-20 shrink-0">
                          Created
                        </span>
                        <span className="text-xs">
                          {new Date(artifact.created_at).toLocaleString()}
                        </span>
                      </div>
                      {artifact.override_capabilities &&
                        artifact.override_capabilities.length > 0 && (
                          <div className="flex items-start gap-2">
                            <span className="text-xs text-muted-foreground w-20 shrink-0 pt-0.5">
                              Capabilities
                            </span>
                            <div className="flex flex-wrap gap-1">
                              {artifact.override_capabilities.map((cap) => (
                                <Badge
                                  key={cap}
                                  variant="outline"
                                  className="text-[10px]"
                                >
                                  {cap}
                                </Badge>
                              ))}
                            </div>
                          </div>
                        )}
                    </div>
                  </AccordionContent>
                </AccordionItem>

                {/* Ownership */}
                <AccordionItem value="ownership">
                  <AccordionTrigger className="py-2 text-xs uppercase text-muted-foreground hover:no-underline font-semibold">
                    Ownership
                  </AccordionTrigger>
                  <AccordionContent>
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <User className="w-3 h-3 text-muted-foreground" />
                        <span className="text-xs text-muted-foreground w-20 shrink-0">
                          Owner
                        </span>
                        <span className="text-xs font-mono truncate">
                          {artifact.owner_user_id || (
                            <span className="text-muted-foreground italic">
                              none
                            </span>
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
                            <span className="text-muted-foreground italic">
                              none
                            </span>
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
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </div>

            {/* ── right column ── */}
            <div className="space-y-4">
              <Accordion type="multiple" defaultValue={["metadata"]}>
                {/* Metadata */}
                <AccordionItem value="metadata">
                  <AccordionTrigger className="py-2 text-xs uppercase text-muted-foreground hover:no-underline font-semibold">
                    Metadata ({metaKeys.length} fields)
                  </AccordionTrigger>
                  <AccordionContent>
                    {mode === "view" ? (
                      <MetadataView data={artifact.metadata_json || {}} />
                    ) : (
                      <div className="space-y-0.5">
                        {metaKeys.map((key) => (
                          <MetadataFieldEdit
                            key={key}
                            name={key}
                            value={meta[key]}
                            onChangeValue={(v) => handleMetaFieldChange(key, v)}
                            onDelete={() => handleMetaFieldDelete(key)}
                          />
                        ))}
                        <div className="flex items-center gap-2 mt-3 pt-2 border-t border-border/50">
                          <Input
                            className="h-6 text-xs w-28"
                            placeholder="key"
                            value={newFieldKey}
                            onChange={(e) => setNewFieldKey(e.target.value)}
                            onKeyDown={(e) =>
                              e.key === "Enter" && handleAddField()
                            }
                          />
                          <Input
                            className="h-6 text-xs flex-1"
                            placeholder="value (JSON or string)"
                            value={newFieldValue}
                            onChange={(e) => setNewFieldValue(e.target.value)}
                            onKeyDown={(e) =>
                              e.key === "Enter" && handleAddField()
                            }
                          />
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-6 px-2 text-xs"
                            onClick={handleAddField}
                            disabled={!newFieldKey.trim()}
                          >
                            <Plus className="w-3 h-3" />
                          </Button>
                        </div>
                      </div>
                    )}
                  </AccordionContent>
                </AccordionItem>

                {/* Features / Relations / Lineage */}
                <AccordionItem value="features-relations">
                  <AccordionTrigger className="py-2 text-xs uppercase text-muted-foreground hover:no-underline font-semibold">
                    Features &amp; Relations
                  </AccordionTrigger>
                  <AccordionContent>
                    <ArtifactFeatureTabs
                      api={api}
                      artifact={artifact}
                      onNavigateArtifact={handleNavArtifact}
                    />
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </div>
          </div>
        </div>
      </ScrollArea>

      {/* ── footer (edit mode only) ── */}
      {mode === "edit" && (
        <div className="flex items-center gap-2 px-4 py-2 border-t border-border shrink-0">
          <Button
            variant="default"
            size="sm"
            className="text-xs gap-1"
            disabled={!dirty || saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            <Save className="w-3 h-3" />
            {saveMutation.isPending ? "Saving…" : "Save"}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-xs"
            disabled={!dirty}
            onClick={() => {
              setDirty(false);
              setEditedMeta(artifact.metadata_json || {});
              setEditedUri(artifact.uri || "");
              setEditedTypeName(artifact.type_name || "");
            }}
          >
            Reset
          </Button>
          <div className="flex-1" />
          <Button
            variant="ghost"
            size="sm"
            className="text-xs text-destructive hover:text-destructive gap-1"
            onClick={() => {
              if (confirm(`Delete artifact ${artifact.id}?`))
                deleteMutation.mutate();
            }}
          >
            <Trash2 className="w-3 h-3" />
            Delete
          </Button>
        </div>
      )}
    </div>
  );
};
