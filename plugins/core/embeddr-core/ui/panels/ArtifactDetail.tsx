import React, { useState, useEffect, useCallback, useMemo } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import { EmbeddrArtifact } from "@embeddr/react-ui/components/embeddr";
import {
  Spinner,
  Button,
  Input,
  Badge,
  ScrollArea,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from "@embeddr/react-ui/ui";
import { resolveRenderable } from "@embeddr/react-ui/lib/renderables";
import {
  FileText,
  Save,
  Trash2,
  Copy,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  Plus,
  X,
  Eye,
  Pencil,
  User,
  Shield,
  Network,
} from "lucide-react";
import { ArtifactFeatureTabs } from "../components/ArtifactFeatureTabs";
import { DeleteArtifactDialog } from "../components/DeleteArtifactDialog";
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
  visibility?: "public" | "private";
  owner_user?: {
    id: string;
    username?: string;
    display_name?: string;
    avatar_url?: string | null;
  };
  owner_operator?: {
    id: string;
    name?: string;
    display_name?: string;
    avatar_url?: string | null;
  };
}

interface ArtifactDetailProps {
  api: EmbeddrAPI;
  artifactId?: string;
  onNavigateArtifact?: (artifactId: string) => void;
  onOpenInspector?: (artifactId: string) => void;
}

/* ───────── metadata editor ───────── */
interface MetadataFieldProps {
  path: string;
  name: string;
  value: any;
  onChange: (path: string, value: any) => void;
  onDelete: (path: string) => void;
  depth?: number;
}

const MetadataField: React.FC<MetadataFieldProps> = ({
  path,
  name,
  value,
  onChange,
  onDelete,
  depth = 0,
}) => {
  const [expanded, setExpanded] = useState(depth < 2);

  if (value === null || value === undefined) {
    return (
      <div
        className="flex items-center gap-2 py-1"
        style={{ paddingLeft: depth * 16 }}
      >
        <span
          className="text-xs font-medium text-muted-foreground w-32 shrink-0 truncate"
          title={name}
        >
          {name}
        </span>
        <Badge variant="outline" className="text-[10px]">
          null
        </Badge>
        <button
          className="ml-auto text-destructive/60 hover:text-destructive"
          onClick={() => onDelete(path)}
          title="Remove field"
        >
          <X className="w-3 h-3" />
        </button>
      </div>
    );
  }

  if (typeof value === "object" && !Array.isArray(value)) {
    const keys = Object.keys(value);
    return (
      <div style={{ paddingLeft: depth * 16 }}>
        <div
          className="flex items-center gap-1 py-1 cursor-pointer hover:bg-accent/30 rounded-sm px-1"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? (
            <ChevronDown className="w-3 h-3 text-muted-foreground" />
          ) : (
            <ChevronRight className="w-3 h-3 text-muted-foreground" />
          )}
          <span className="text-xs font-medium">{name}</span>
          <Badge variant="outline" className="text-[10px] ml-1">
            {keys.length} fields
          </Badge>
          <button
            className="ml-auto text-destructive/60 hover:text-destructive"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(path);
            }}
            title="Remove field"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
        {expanded &&
          keys.map((k) => (
            <MetadataField
              key={`${path}.${k}`}
              path={`${path}.${k}`}
              name={k}
              value={value[k]}
              onChange={onChange}
              onDelete={onDelete}
              depth={depth + 1}
            />
          ))}
      </div>
    );
  }

  if (Array.isArray(value)) {
    return (
      <div style={{ paddingLeft: depth * 16 }}>
        <div
          className="flex items-center gap-1 py-1 cursor-pointer hover:bg-accent/30 rounded-sm px-1"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? (
            <ChevronDown className="w-3 h-3 text-muted-foreground" />
          ) : (
            <ChevronRight className="w-3 h-3 text-muted-foreground" />
          )}
          <span className="text-xs font-medium">{name}</span>
          <Badge variant="outline" className="text-[10px] ml-1">
            [{value.length}]
          </Badge>
        </div>
        {expanded && (
          <div className="pl-3">
            {value.map((item, idx) => (
              <MetadataField
                key={`${path}[${idx}]`}
                path={`${path}[${idx}]`}
                name={`[${idx}]`}
                value={item}
                onChange={onChange}
                onDelete={onDelete}
                depth={depth + 1}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  // Primitive value
  const isBoolean = typeof value === "boolean";
  const isNumber = typeof value === "number";

  return (
    <div
      className="flex items-center gap-2 py-1"
      style={{ paddingLeft: depth * 16 }}
    >
      <span
        className="text-xs font-medium text-muted-foreground w-32 shrink-0 truncate"
        title={name}
      >
        {name}
      </span>
      {isBoolean ? (
        <button
          className={`text-xs px-2 py-0.5 rounded border ${
            value
              ? "bg-green-500/20 border-green-500/50 text-green-500"
              : "bg-red-500/20 border-red-500/50 text-red-500"
          }`}
          onClick={() => onChange(path, !value)}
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
            if (isNumber) {
              const n = Number(raw);
              onChange(path, isNaN(n) ? raw : n);
            } else {
              onChange(path, raw);
            }
          }}
        />
      )}
      <button
        className="text-destructive/60 hover:text-destructive shrink-0"
        onClick={() => onDelete(path)}
        title="Remove field"
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  );
};

/* ───────── helpers ───────── */
function setNestedValue(
  obj: Record<string, any>,
  path: string,
  value: any,
): Record<string, any> {
  const clone = JSON.parse(JSON.stringify(obj));
  const parts = path.split(".").filter(Boolean);
  let current: any = clone;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    const arrMatch = key.match(/^(.+)\[(\d+)\]$/);
    if (arrMatch) {
      current = current[arrMatch[1]][Number(arrMatch[2])];
    } else {
      current = current[key];
    }
  }
  const last = parts[parts.length - 1];
  const arrMatch = last.match(/^(.+)\[(\d+)\]$/);
  if (arrMatch) {
    current[arrMatch[1]][Number(arrMatch[2])] = value;
  } else {
    current[last] = value;
  }
  return clone;
}

function deleteNestedKey(
  obj: Record<string, any>,
  path: string,
): Record<string, any> {
  const clone = JSON.parse(JSON.stringify(obj));
  const parts = path.split(".").filter(Boolean);
  let current: any = clone;
  for (let i = 0; i < parts.length - 1; i++) {
    current = current[parts[i]];
    if (!current) return clone;
  }
  delete current[parts[parts.length - 1]];
  return clone;
}

/* ───────── preview component ───────── */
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
  // Check type_name first, then base_type_name
  if (MEDIA_TYPES.has(typeFamily) || MEDIA_TYPES.has(baseFamily))
    return "media";
  if (TEXT_TYPES.has(typeFamily) || TEXT_TYPES.has(baseFamily))
    return "text";
  // Also detect by mime_type in metadata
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

/** Inline text preview — fetches artifact content and displays it */
const TextPreviewContent: React.FC<{ api: EmbeddrAPI; artifact: Artifact }> = ({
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
    <pre className="text-xs font-mono whitespace-pre-wrap wrap-break-word p-2 w-full text-left">
      {text.length > 2000 ? text.slice(0, 2000) + "\n…(truncated)" : text}
    </pre>
  );
};

const ArtifactPreview: React.FC<{ api: EmbeddrAPI; artifact: Artifact }> = ({
  api,
  artifact,
}) => {
  // Build an "item" for the renderable resolver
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

  // Try custom renderable first
  const customRenderable = useMemo(
    () => resolveRenderable(renderItem, { api }),
    [renderItem, api],
  );

  const previewKind = resolvePreviewKind(artifact);

  // Text types — fetch and display content inline
  if (previewKind === "text") {
    return (
      <div className="h-full w-full overflow-auto rounded-md border border-border bg-muted/30">
        <TextPreviewContent api={api} artifact={artifact} />
      </div>
    );
  }

  // Any artifact with an ID gets EmbeddrArtifact — the /preview endpoint handles
  // all fallbacks: blob → external.preview_url → content redirect
  const mediaType = previewKind === "media" ? resolveMediaType(artifact) : "image";
  const mediaVariant = previewKind === "media" && mediaType === "image" ? "content" : "preview";
  return (
    <div className="relative h-full w-full overflow-hidden rounded-md border border-border bg-muted/20 flex items-center justify-center">
      <EmbeddrArtifact
        api={api}
        id={artifact.id}
        url={artifact.uri}
        backendUrl={api.utils.backendUrl}
        artifactType={mediaType}
        variant={mediaVariant}
        className="h-full w-full object-contain"
      />
      {/* Renderable overlay */}
      {customRenderable?.render && (
        <div className="absolute inset-0 pointer-events-none z-10">
          {React.createElement(customRenderable.render, { api, item: renderItem })}
        </div>
      )}
    </div>
  );
};

/* ───────── main component ───────── */
export const ArtifactDetail: React.FC<ArtifactDetailProps> = ({
  api,
  artifactId: propArtifactId,
  onNavigateArtifact,
  onOpenInspector,
}) => {
  const [artifactId, setArtifactId] = useState(propArtifactId || "");
  const [editedMeta, setEditedMeta] = useState<Record<string, any> | null>(
    null,
  );
  const [editedUri, setEditedUri] = useState<string>("");
  const [editedTypeName, setEditedTypeName] = useState<string>("");
  const [dirty, setDirty] = useState(false);
  const [newFieldKey, setNewFieldKey] = useState("");
  const [newFieldValue, setNewFieldValue] = useState("");
  const [mode, setMode] = useState<"view" | "edit">("view");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  // Listen for artifact selection events from the browser
  useEffect(() => {
    const unsub = api.events.on("artifact:selected" as any, (payload: any) => {
      if (payload?.artifactId) {
        setArtifactId(payload.artifactId);
        setDirty(false);
        setEditedMeta(null);
        setMode("view");
      }
    });
    return unsub;
  }, [api]);

  // Update from prop changes
  useEffect(() => {
    if (propArtifactId && propArtifactId !== artifactId) {
      setArtifactId(propArtifactId);
      setDirty(false);
      setEditedMeta(null);
      setMode("view");
    }
  }, [propArtifactId]);

  const artifactQ = useQuery({
    queryKey: ["artifact-detail", artifactId],
    queryFn: () =>
      api.artifacts.get(artifactId, { include_owner_profiles: true }),
    enabled: !!artifactId,
  });

  const artifact = (artifactQ.data ?? null) as Artifact | null;

  // Sync local state when artifact loads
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
      artifactQ.refetch();
    },
    onError: (err: any) => {
      api.toast.error(err?.message || "Failed to save artifact");
    },
  });

  /* (delete is now handled by DeleteArtifactDialog) */

  /* ── handlers ── */
  const handleMetaChange = useCallback((path: string, value: any) => {
    // Strip leading "meta." prefix
    const metaPath = path.startsWith("meta.") ? path.slice(5) : path;
    setEditedMeta((prev) => setNestedValue(prev || {}, metaPath, value));
    setDirty(true);
  }, []);

  const handleMetaDelete = useCallback((path: string) => {
    const metaPath = path.startsWith("meta.") ? path.slice(5) : path;
    setEditedMeta((prev) => deleteNestedKey(prev || {}, metaPath));
    setDirty(true);
  }, []);

  const handleAddField = useCallback(() => {
    if (!newFieldKey.trim()) return;
    let parsedValue: any = newFieldValue;
    // Try to parse as JSON for objects/arrays/numbers
    try {
      parsedValue = JSON.parse(newFieldValue);
    } catch {
      // keep as string
    }
    setEditedMeta((prev) => ({ ...prev, [newFieldKey.trim()]: parsedValue }));
    setDirty(true);
    setNewFieldKey("");
    setNewFieldValue("");
  }, [newFieldKey, newFieldValue]);

  const handleCopyId = useCallback(() => {
    if (artifact?.id) {
      navigator.clipboard.writeText(artifact.id);
      api.toast.info("Copied artifact ID");
    }
  }, [artifact, api]);

  const currentVisibility: "public" | "private" =
    artifact?.visibility ||
    (artifact?.owner_user_id || artifact?.owner_operator_id
      ? "private"
      : "public");

  const handleToggleVisibility = useCallback(async () => {
    if (!artifact) return;

    const nextVisibility =
      currentVisibility === "public" ? "private" : "public";
    try {
      await api.artifacts.update(artifact.id, { visibility: nextVisibility });
      api.toast.success(`Visibility set to ${nextVisibility}`);
      artifactQ.refetch();
    } catch (err: any) {
      api.toast.error(err?.message || "Failed to update visibility");
    }
  }, [artifact, artifactQ, api, currentVisibility]);

  /* ── render: no artifact selected ── */
  if (!artifactId) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-3 p-6">
        <FileText className="w-10 h-10 opacity-30" />
        <p className="text-sm">Select an artifact to view details</p>
        <p className="text-xs">Click on a row in the Artifact Browser</p>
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
      <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-2 p-6">
        <FileText className="w-8 h-8 opacity-30" />
        <p className="text-sm">Artifact not found</p>
        <p className="text-xs font-mono">{artifactId}</p>
      </div>
    );
  }

  const meta = editedMeta ?? artifact.metadata_json ?? {};
  const metaKeys = Object.keys(meta);

  return (
    <div className="flex flex-col h-full min-h-0 bg-background text-foreground">
      {/* ── header ── */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border shrink-0">
        <FileText className="w-4 h-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold flex-1 truncate">
          {artifact.type_name}
        </h2>
        {dirty && (
          <Badge variant="secondary" className="text-[10px]">
            Unsaved
          </Badge>
        )}
        <Button
          variant={mode === "edit" ? "secondary" : "ghost"}
          size="sm"
          className="h-6 w-6 p-0"
          title={mode === "view" ? "Switch to edit" : "Switch to view"}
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
        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2 text-[11px]"
          onClick={() => {
            if (artifact?.id) {
              api.windows.spawn(
                "embeddr-editor-types-artifact-graph",
                `Graph: ${(artifact.metadata_json as any)?.name || (artifact.metadata_json as any)?.title || artifact.id.slice(0, 12)}`,
                { artifactId: artifact.id },
              );
            }
          }}
          title="Open in Graph"
        >
          <Network className="w-3 h-3 mr-1" />
          Graph
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2 text-[11px]"
          onClick={() => {
            if (artifact?.id) onOpenInspector?.(artifact.id);
          }}
          title="Open Inspector (full-page)"
        >
          Inspector
        </Button>
      </div>

      <Tabs defaultValue="overview" className="flex flex-col flex-1 min-h-0">
        <div className="border-b border-border px-2 py-1 shrink-0">
          <TabsList className="grid w-full grid-cols-4 h-7">
            <TabsTrigger value="overview" className="h-6 px-0" title="Overview">
              <Eye className="h-3.5 w-3.5" />
            </TabsTrigger>
            <TabsTrigger value="ownership" className="h-6 px-0" title="Ownership">
              <User className="h-3.5 w-3.5" />
            </TabsTrigger>
            <TabsTrigger value="metadata" className="h-6 px-0" title="Metadata">
              <FileText className="h-3.5 w-3.5" />
            </TabsTrigger>
            <TabsTrigger value="relations" className="h-6 px-0" title="Relations">
              <Network className="h-3.5 w-3.5" />
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="overview" className="flex-1 min-h-0 m-0">
          <ScrollArea className="h-full min-h-0">
            <div className="p-3 space-y-3">
              {/* preview */}
              <div
                className="h-[220px] w-full overflow-hidden rounded-md bg-muted/20 md:h-[280px] xl:h-[340px]"
              >
                <ArtifactPreview api={api} artifact={artifact} />
              </div>

              {/* title + type header */}
              {((artifact.metadata_json as any)?.title || (artifact.metadata_json as any)?.name) && (
                <div className="text-sm font-semibold leading-tight">
                  {(artifact.metadata_json as any)?.title || (artifact.metadata_json as any)?.name}
                </div>
              )}
              <div className="flex items-center gap-1.5 flex-wrap">
                <Badge variant="outline" className="text-[10px]">{artifact.type_name}</Badge>
                {artifact.base_type_name !== artifact.type_name && (
                  <Badge variant="secondary" className="text-[10px]">{artifact.base_type_name}</Badge>
                )}
                <Badge
                  variant={currentVisibility === "public" ? "secondary" : "outline"}
                  className="text-[10px]"
                >
                  {currentVisibility === "public" ? "Public" : "Private"}
                </Badge>
              </div>

              {/* core fields */}
              <div className="space-y-1 text-xs overflow-hidden">
                <div className="flex items-center gap-1.5" style={{ maxWidth: "100%" }}>
                  <span className="text-muted-foreground shrink-0 text-[10px]">ID</span>
                  <code className="font-mono text-[10px] text-muted-foreground/80 overflow-hidden text-ellipsis whitespace-nowrap" style={{ maxWidth: "calc(100% - 50px)" }} title={artifact.id}>
                    {artifact.id.slice(0, 8)}
                  </code>
                  <Button variant="ghost" size="sm" className="h-4 w-4 p-0 shrink-0 ml-auto" onClick={handleCopyId} title="Copy full ID">
                    <Copy className="w-2.5 h-2.5" />
                  </Button>
                </div>
                {artifact.uri && (
                  <div className="overflow-hidden">
                    <span className="font-mono text-[10px] text-muted-foreground/80 block overflow-hidden text-ellipsis whitespace-nowrap" title={artifact.uri}>
                      {artifact.uri}
                    </span>
                  </div>
                )}
                <div className="text-[10px] text-muted-foreground">
                  {new Date(artifact.created_at).toLocaleDateString()}
                </div>
                {mode === "edit" && (
                  <div className="space-y-1">
                    <Input className="h-6 text-xs w-full" value={editedTypeName} placeholder="Type name"
                      onChange={(e) => { setEditedTypeName(e.target.value); setDirty(true); }} />
                    <Input className="h-6 text-xs w-full" value={editedUri} placeholder="URI"
                      onChange={(e) => { setEditedUri(e.target.value); setDirty(true); }} />
                  </div>
                )}
              </div>
                {artifact.override_capabilities && artifact.override_capabilities.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {artifact.override_capabilities.map((cap) => (
                      <Badge key={cap} variant="outline" className="text-[10px]">{cap}</Badge>
                    ))}
                  </div>
                )}
            </div>
          </ScrollArea>
        </TabsContent>

            <TabsContent value="ownership" className="flex-1 min-h-0 m-0">
              <ScrollArea className="h-full min-h-0">
                <div className="p-3 space-y-3">
                  <div className="rounded-md border border-border/60 p-2 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <User className="w-3 h-3" />
                      <span>Owner User</span>
                    </div>
                    {artifact.owner_user ? (
                      <div className="space-y-1">
                        <p className="text-xs font-medium">
                          {artifact.owner_user.display_name ||
                            artifact.owner_user.username ||
                            "Unknown user"}
                        </p>
                        {artifact.owner_user.username && (
                          <p className="text-[11px] text-muted-foreground">
                            @{artifact.owner_user.username}
                          </p>
                        )}
                        <p className="text-[11px] font-mono break-all leading-relaxed">
                          {artifact.owner_user.id}
                        </p>
                      </div>
                    ) : artifact.owner_user_id ? (
                      <p className="text-[11px] font-mono break-all leading-relaxed">
                        {artifact.owner_user_id}
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground italic">
                        Unassigned
                      </p>
                    )}
                  </div>

                  <div className="rounded-md border border-border/60 p-2 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Shield className="w-3 h-3" />
                      <span>Owner Operator</span>
                    </div>
                    {artifact.owner_operator ? (
                      <div className="space-y-1">
                        <p className="text-xs font-medium">
                          {artifact.owner_operator.display_name ||
                            artifact.owner_operator.name ||
                            "Unknown operator"}
                        </p>
                        {artifact.owner_operator.name && (
                          <p className="text-[11px] text-muted-foreground">
                            {artifact.owner_operator.name}
                          </p>
                        )}
                        <p className="text-[11px] font-mono break-all leading-relaxed">
                          {artifact.owner_operator.id}
                        </p>
                      </div>
                    ) : artifact.owner_operator_id ? (
                      <p className="text-[11px] font-mono break-all leading-relaxed">
                        {artifact.owner_operator_id}
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground italic">
                        Unassigned
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between rounded-md border border-border/60 p-2">
                    <span className="text-xs text-muted-foreground">
                      Visibility
                    </span>
                    <div className="flex items-center gap-2">
                      <Badge
                        variant={
                          currentVisibility === "public"
                            ? "secondary"
                            : "outline"
                        }
                        className="text-[10px]"
                      >
                        {currentVisibility === "public" ? "Public" : "Private"}
                      </Badge>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={handleToggleVisibility}
                      >
                        Make{" "}
                        {currentVisibility === "public" ? "Private" : "Public"}
                      </Button>
                    </div>
                  </div>
                </div>
              </ScrollArea>
            </TabsContent>

            <TabsContent value="metadata" className="flex-1 min-h-0 m-0">
              <ScrollArea className="h-full min-h-0">
                <div className="p-3 space-y-2">
                  <div className="text-xs font-semibold uppercase text-muted-foreground">
                    Metadata ({metaKeys.length})
                  </div>
                  {mode === "view" ? (
                    metaKeys.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No metadata fields
                      </p>
                    ) : (
                      <div className="space-y-0.5">
                        {metaKeys.map((key) => {
                          const val = meta[key];
                          if (typeof val === "object" && val !== null) {
                            return (
                              <div key={key}>
                                <span className="text-xs font-medium">
                                  {key}
                                </span>
                                <Badge
                                  variant="outline"
                                  className="text-[10px] ml-1"
                                >
                                  {Array.isArray(val)
                                    ? `[${val.length}]`
                                    : `${Object.keys(val).length}`}
                                </Badge>
                                <pre className="text-[10px] font-mono bg-muted/30 rounded p-1 mt-0.5 max-h-16 overflow-auto">
                                  {JSON.stringify(val, null, 2)}
                                </pre>
                              </div>
                            );
                          }
                          return (
                            <div
                              key={key}
                              className="flex items-center gap-2 py-0.5"
                            >
                              <span className="text-xs text-muted-foreground w-28 shrink-0 truncate font-medium">
                                {key}
                              </span>
                              <span className="text-xs text-foreground/90 truncate flex-1">
                                {String(val ?? "null")}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )
                  ) : (
                    <>
                      {metaKeys.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          No metadata fields
                        </p>
                      ) : (
                        <div className="space-y-0.5">
                          {metaKeys.map((key) => (
                            <MetadataField
                              key={key}
                              path={`meta.${key}`}
                              name={key}
                              value={meta[key]}
                              onChange={handleMetaChange}
                              onDelete={handleMetaDelete}
                            />
                          ))}
                        </div>
                      )}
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
                    </>
                  )}
                </div>
              </ScrollArea>
            </TabsContent>

            <TabsContent value="relations" className="flex-1 min-h-0 m-0">
              <ScrollArea className="h-full min-h-0">
                <div className="p-3">
                  <ArtifactFeatureTabs
                    api={api}
                    artifact={artifact}
                    onNavigateArtifact={onNavigateArtifact}
                  />
                </div>
              </ScrollArea>
            </TabsContent>
      </Tabs>

      {/* ── footer actions (edit mode) ── */}
      {mode === "edit" && (
        <div className="flex items-center gap-2 px-3 py-2 border-t border-border shrink-0">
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
            onClick={() => setDeleteDialogOpen(true)}
          >
            <Trash2 className="w-3 h-3" />
            Delete
          </Button>
        </div>
      )}

      {/* delete confirmation dialog */}
      {artifact && (
        <DeleteArtifactDialog
          api={api}
          artifactId={artifact.id}
          typeName={artifact.type_name}
          open={deleteDialogOpen}
          onOpenChange={setDeleteDialogOpen}
          onDeleted={() => {
            setArtifactId("");
            setDeleteDialogOpen(false);
          }}
        />
      )}
    </div>
  );
};
