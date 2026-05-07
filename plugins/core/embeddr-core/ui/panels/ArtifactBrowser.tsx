import React, { useState, useCallback, useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import { usePluginStorage } from "@embeddr/react-ui/hooks";
import { EmbeddrArtifact } from "@embeddr/react-ui/components/embeddr";
import {
  Spinner,
  Button,
  Badge,
  ScrollArea,
} from "@embeddr/react-ui/ui";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@embeddr/react-ui/ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuCheckboxItem,
} from "@embeddr/react-ui/ui";
import {
  ChevronLeft,
  ChevronRight,
  Database,
  Plus,
  Eye,
  RefreshCw,
  ArrowUpDown,
  Trash2,
  LayoutGrid,
  Rows3,
  FileText,
  Sparkles,
  AlignJustify,
  Image,
  PanelTop,
  SlidersHorizontal,
  PanelsTopLeft,
  Network,
} from "lucide-react";
import { DeleteArtifactDialog } from "../components/DeleteArtifactDialog";
import { resolveRenderable } from "@embeddr/react-ui/lib/renderables";

// Inline registry accessor — shared via globalThis across UMD boundaries
function getTypeActions(typeName: string): any[] {
  const reg = (globalThis as any).__embeddrTypeActions || [];
  return reg.filter((a: any) => {
    if (a.type === typeName) return true;
    if (a.type?.endsWith?.(":*")) return typeName.startsWith(a.type.slice(0, -1));
    return false;
  });
}

/* ───────── constants ───────── */
const PAGE_SIZES = [25, 50, 100] as const;
const DEBOUNCE_MS = 300;

/* ───────── helpers ───────── */
function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = React.useState(value);
  React.useEffect(() => {
    const h = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(h);
  }, [value, delay]);
  return debounced;
}

function truncate(str: string, max: number): string {
  return str.length > max ? str.slice(0, max) + "…" : str;
}

function formatDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function metaSummary(meta: Record<string, any>): string {
  const keys = Object.keys(meta);
  if (keys.length === 0) return "—";
  const preview = keys.slice(0, 4).join(", ");
  return keys.length > 4 ? `${preview} (+${keys.length - 4})` : preview;
}

function isMediaArtifact(artifact: Artifact): boolean {
  const typeName = String(artifact.type_name || "").toLowerCase();
  const baseType = String(artifact.base_type_name || "").toLowerCase();
  const mediaTypes = ["image", "video", "audio", "media"];
  return mediaTypes.some((t) => typeName.startsWith(t) || baseType.startsWith(t));
}

function isAudioArtifact(artifact: Artifact): boolean {
  const typeName = String(artifact.type_name || "").toLowerCase();
  const baseType = String(artifact.base_type_name || "").toLowerCase();
  return typeName.startsWith("audio") || baseType.startsWith("audio");
}

function resolveMediaArtifactType(artifact: Artifact): string {
  const typeName = String(artifact.type_name || "").toLowerCase();
  const baseType = String(artifact.base_type_name || "").toLowerCase();

  // Check base_type first (most reliable after __init__ fix)
  if (baseType === "audio" || baseType.startsWith("audio")) return "audio";
  if (baseType === "video" || baseType.startsWith("video")) return "video";
  if (baseType === "image" || baseType.startsWith("image")) return "image";

  // Fallback to type_name prefix
  if (typeName.startsWith("audio")) return "audio";
  if (typeName.startsWith("video")) return "video";
  if (typeName.startsWith("image")) return "image";

  // Legacy: media:image, media:video etc.
  if (typeName.startsWith("media:audio")) return "audio";
  if (typeName.startsWith("media:video")) return "video";
  if (typeName.startsWith("media:image") || typeName.startsWith("media")) return "image";

  return typeName || baseType || "image";
}

/* ───────── types ───────── */
interface Artifact {
  id: string;
  created_at: string;
  uri?: string;
  type_name: string;
  base_type_name: string;
  metadata_json: Record<string, any>;
  override_capabilities?: string[];
}

interface ArtifactBrowserProps {
  api: EmbeddrAPI;
  storageId: string;
  typeName?: string; // pre-filter from panel props
  searchQuery?: string;
  searchMode?: "keyword" | "semantic";
  visibility?: "all" | "public" | "private";
  accessScope?: "personal" | "instance";
  onSelectArtifact?: (artifact: Artifact) => void;
  onInspectArtifact?: (artifact: Artifact) => void;
}

type ViewMode = "list" | "grid";

/* ───────── component ───────── */
export const ArtifactBrowser: React.FC<ArtifactBrowserProps> = ({
  api,
  storageId,
  typeName: propTypeName,
  searchQuery,
  searchMode = "keyword",
  visibility = "all",
  accessScope = "personal",
  onSelectArtifact,
  onInspectArtifact,
}) => {
  /* ── state ── */
  const browserStorageId = `${storageId}:browser`;
  const [typeName, setTypeName] = useState(propTypeName || "");
  const [page, setPage] = usePluginStorage<number>(browserStorageId, "page", 0);

  // Sync from parent prop (e.g. TypesPage sidebar)
  useEffect(() => {
    setTypeName(propTypeName || "");
  }, [propTypeName]);
  const [pageSize, setPageSize] = usePluginStorage<number>(
    browserStorageId,
    "page-size",
    50,
  );
  const [sortOrder, setSortOrder] = usePluginStorage<"new" | "random">(
    browserStorageId,
    "sort-order",
    "new",
  );
  const [viewMode, setViewMode] = usePluginStorage<ViewMode>(
    browserStorageId,
    "view-mode",
    "list",
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Artifact | null>(null);
  const [showGridDetails, setShowGridDetails] = usePluginStorage<boolean>(
    browserStorageId,
    "show-grid-details",
    false,
  );
  const [imageFit, setImageFit] = usePluginStorage<"cover" | "contain">(
    browserStorageId,
    "image-fit",
    "cover",
  );
  const [gridDensity, setGridDensity] = usePluginStorage<
    "compact" | "normal" | "large"
  >(browserStorageId, "grid-density", "normal");

  const debouncedSearch = useDebounce(searchQuery || "", DEBOUNCE_MS);

  // Reset to page 0 when filters change
  useEffect(() => {
    setPage(0);
  }, [typeName, debouncedSearch, pageSize, visibility, searchMode]);

  /* ── queries ── */

  const artifactsQ = useQuery({
    queryKey: [
      "artifacts-browse",
      typeName,
      debouncedSearch,
      searchMode,
      visibility,
      accessScope,
      page,
      pageSize,
      sortOrder,
    ],
    queryFn: async () => {
      const trimmedSearch = debouncedSearch.trim();
      const useSemanticSearch =
        searchMode === "semantic" && trimmedSearch.length > 0;

      if (useSemanticSearch) {
        try {
          const desiredLimit = Math.max(200, pageSize * 6);
          const response = await api.client.plugins.call(
            "embeddr-search",
            "/query",
            "POST",
            {
              query: trimmedSearch,
              limit: desiredLimit,
            },
          );

          const allIds = (Array.isArray(response?.items) ? response.items : [])
            .map((item: any) => String(item?.id || "").trim())
            .filter((id: string) => Boolean(id));

          const pagedIds = allIds.slice(page * pageSize, (page + 1) * pageSize);
          const loaded = await Promise.all(
            pagedIds.map(async (id: string) => {
              try {
                return (await api.artifacts.get(id)) as Artifact;
              } catch {
                return null;
              }
            }),
          );

          const filtered = loaded.filter((item): item is Artifact => {
            if (!item) return false;
            if (typeName && item.type_name !== typeName) return false;
            return true;
          });

          return {
            items: filtered,
            count: allIds.length,
            total: allIds.length,
          };
        } catch {
          // fallback to standard keyword query path below
        }
      }

      return api.artifacts.list({
        limit: pageSize,
        offset: page * pageSize,
        q: trimmedSearch || undefined,
        access_scope: accessScope,
        type_name: typeName || undefined,
        visibility,
        sort: sortOrder,
      });
    },
  });

  /* ── derived state ── */
  const artifacts = ((artifactsQ.data as any)?.items ?? []) as Artifact[];
  const totalCount =
    (artifactsQ.data as any)?.count ??
    (artifactsQ.data as any)?.total ??
    artifacts.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const gridMinWidth = useMemo(() => {
    if (gridDensity === "compact") return 140;
    if (gridDensity === "large") return 260;
    return 200;
  }, [gridDensity]);

  /* ── handlers ── */
  const handleSelectArtifact = useCallback(
    (artifact: Artifact) => {
      setSelectedId(artifact.id);
      onSelectArtifact?.(artifact);

      // Also emit an event so the detail panel can pick it up
      api.events.emit(
        "artifact:selected" as any,
        {
          artifactId: artifact.id,
          artifact,
        } as any,
      );
    },
    [api, onSelectArtifact],
  );

  const handleInspect = useCallback(
    (artifact: Artifact) => {
      onInspectArtifact?.(artifact);
    },
    [onInspectArtifact],
  );

  const handleOpenInGraph = useCallback(
    (artifact: Artifact) => {
      api.windows.spawn(
        "embeddr-editor-types-artifact-graph",
        `Graph: ${(artifact.metadata_json as any)?.name || (artifact.metadata_json as any)?.title || artifact.id.slice(0, 12)}`,
        { artifactId: artifact.id },
      );
    },
    [api],
  );

  const keepDropdownOpen = useCallback((event: Event) => {
    event.preventDefault();
  }, []);

  /* ── render ── */
  return (
    <div className="flex flex-col h-full bg-background text-foreground overflow-hidden">
      {/* ── toolbar ── */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border shrink-0 flex-wrap">
        <Database className="w-4 h-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold mr-2">Artifacts</h2>

        {searchMode === "semantic" && (
          <Badge variant="secondary" className="text-[10px] gap-1">
            <Sparkles className="w-3 h-3" /> Semantic
          </Badge>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2"
              title="View options"
            >
              <PanelsTopLeft className="w-3.5 h-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuLabel>View mode</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={viewMode}
              onValueChange={(value) => setViewMode(value as ViewMode)}
            >
              <DropdownMenuRadioItem value="list" onSelect={keepDropdownOpen}>
                List
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="grid" onSelect={keepDropdownOpen}>
                Grid
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>

            <DropdownMenuSeparator />
            <DropdownMenuLabel>Sort</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={sortOrder}
              onValueChange={(value) => setSortOrder(value as "new" | "random")}
            >
              <DropdownMenuRadioItem value="new" onSelect={keepDropdownOpen}>
                Newest
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="random" onSelect={keepDropdownOpen}>
                Random
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>

            {viewMode === "grid" && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Grid options</DropdownMenuLabel>

                <DropdownMenuCheckboxItem
                  checked={showGridDetails}
                  onCheckedChange={(checked) =>
                    setShowGridDetails(Boolean(checked))
                  }
                  onSelect={keepDropdownOpen}
                >
                  Show details
                </DropdownMenuCheckboxItem>

                <DropdownMenuItem
                  onSelect={keepDropdownOpen}
                  onClick={() =>
                    setImageFit((fit) =>
                      fit === "cover" ? "contain" : "cover",
                    )
                  }
                >
                  <Image className="w-3 h-3 mr-2" />
                  Image fit: {imageFit}
                </DropdownMenuItem>

                <DropdownMenuRadioGroup
                  value={gridDensity}
                  onValueChange={(value) =>
                    setGridDensity(value as "compact" | "normal" | "large")
                  }
                >
                  <DropdownMenuRadioItem
                    value="compact"
                    onSelect={keepDropdownOpen}
                  >
                    Density: Compact
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem
                    value="normal"
                    onSelect={keepDropdownOpen}
                  >
                    Density: Normal
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem
                    value="large"
                    onSelect={keepDropdownOpen}
                  >
                    Density: Large
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        <Badge variant="outline" className="text-[10px] gap-1">
          <ArrowUpDown className="w-3 h-3" />
          {sortOrder === "new" ? "Newest" : "Random"}
        </Badge>

        {viewMode === "grid" && (
          <Badge variant="outline" className="text-[10px] gap-1">
            <PanelTop className="w-3 h-3" />
            {gridDensity}
            <AlignJustify className="w-3 h-3 ml-1" />
            {showGridDetails ? "details" : "preview"}
          </Badge>
        )}

        {/* Refresh */}
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2"
          onClick={() => {
            artifactsQ.refetch();
          }}
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${artifactsQ.isFetching ? "animate-spin" : ""}`}
          />
        </Button>

        {/* Create */}
        <Button
          variant="outline"
          size="sm"
          className="h-7 text-xs gap-1"
          onClick={() =>
            api.events.emit(
              "artifact:create_request" as any,
              { type_name: typeName } as any,
            )
          }
        >
          <Plus className="w-3 h-3" /> New
        </Button>
      </div>

      {/* ── table ── */}
      <ScrollArea className="flex-1 min-h-0">
        {artifactsQ.isLoading ? (
          <div className="flex items-center justify-center h-40">
            <Spinner className="w-6 h-6" />
          </div>
        ) : artifacts.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-40 text-muted-foreground gap-2">
            <Database className="w-8 h-8 opacity-40" />
            <p className="text-sm">No artifacts found</p>
            {typeName && (
              <Button
                variant="link"
                size="sm"
                className="text-xs"
                onClick={() => setTypeName("")}
              >
                Clear type filter
              </Button>
            )}
          </div>
        ) : viewMode === "list" ? (
          <div className="min-w-[600px] overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="text-xs">
                  <TableHead className="w-[180px]">ID</TableHead>
                  <TableHead className="w-[120px]">Type</TableHead>
                  <TableHead className="min-w-[180px]">Summary</TableHead>
                  <TableHead className="w-[130px]">Created</TableHead>
                  <TableHead className="w-[50px] text-right"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {artifacts.map((artifact) => (
                  <TableRow
                    key={artifact.id}
                    className={`cursor-pointer text-xs hover:bg-accent/50 ${
                      selectedId === artifact.id ? "bg-accent" : ""
                    }`}
                    onClick={() => handleSelectArtifact(artifact)}
                  >
                    <TableCell className="font-mono text-[11px]">
                      {truncate(artifact.id, 16)}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-[10px]">
                        {artifact.type_name}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground max-w-[300px]">
                      <div
                        className="truncate"
                        title={
                          artifact.uri ||
                          metaSummary(artifact.metadata_json || {})
                        }
                      >
                        {artifact.uri
                          ? truncate(artifact.uri, 40)
                          : metaSummary(artifact.metadata_json || {})}
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDate(artifact.created_at)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 w-6 p-0"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenInGraph(artifact);
                          }}
                          title="Open in Graph"
                        >
                          <Network className="w-3 h-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 w-6 p-0"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleInspect(artifact);
                          }}
                          title="Open Inspector (full-page)"
                        >
                          <Eye className="w-3 h-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 w-6 p-0 text-destructive/60 hover:text-destructive"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget(artifact);
                          }}
                          title="Delete artifact"
                        >
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div
            className="p-3 grid gap-3"
            style={{
              gridTemplateColumns: `repeat(auto-fill, minmax(${gridMinWidth}px, 1fr))`,
            }}
          >
            {artifacts.map((artifact) => {
              const selected = selectedId === artifact.id;
              const media = isMediaArtifact(artifact);
              const isAudio = isAudioArtifact(artifact);
              const renderItem = {
                id: artifact.id,
                artifactId: artifact.id,
                type: artifact.type_name,
                url: artifact.uri || "",
                base_type_name: artifact.base_type_name,
                metadata_json: artifact.metadata_json || {},
              };
              const customRenderable = resolveRenderable(renderItem, { api });
              const RenderComp = customRenderable?.render;
              const shouldUseBuiltinAudioFallback = isAudio;

              return (
                <div
                  key={artifact.id}
                  className={`group rounded-md border overflow-hidden cursor-pointer transition-colors ${
                    selected
                      ? "border-primary bg-accent/30"
                      : "border-border hover:bg-accent/30"
                  }`}
                  onClick={() => handleSelectArtifact(artifact)}
                >
                  <div className="relative aspect-square w-full bg-muted/30 border-b border-border overflow-hidden">
                    {(media || artifact.uri) ? (
                      <EmbeddrArtifact
                        api={api}
                        id={artifact.id}
                        url={artifact.uri}
                        backendUrl={api.utils.backendUrl}
                        artifactType={resolveMediaArtifactType(artifact)}
                        variant={isAudio ? "content" : "preview"}
                        className={`h-full w-full ${
                          imageFit === "cover"
                            ? "object-cover"
                            : "object-contain"
                        }`}
                        artifactPayload={{
                          type_name: artifact.type_name,
                          base_type_name: artifact.base_type_name,
                          metadata_json: artifact.metadata_json,
                          uri: artifact.uri,
                        }}
                      />
                    ) : (
                      <div className="h-full w-full flex items-center justify-center text-muted-foreground">
                        <FileText className="w-6 h-6 opacity-60" />
                      </div>
                    )}
                    {/* Renderable overlay — plugin-defined badges/branding (pointer-events-none) */}
                    {RenderComp && (
                      <div className="absolute inset-0 pointer-events-none z-10">
                        <RenderComp api={api} item={renderItem} />
                      </div>
                    )}

                    <div className="absolute top-2 right-2 opacity-0 transition-opacity group-hover:opacity-100 flex gap-1">
                      <Button
                        variant="secondary"
                        size="sm"
                        className="h-7 w-7 p-0"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenInGraph(artifact);
                        }}
                        title="Open in Graph"
                      >
                        <Network className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        className="h-7 w-7 p-0"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleInspect(artifact);
                        }}
                        title="Open Inspector (full-page)"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>

                  <div
                    className={`p-2 space-y-1 ${showGridDetails ? "" : "hidden"}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Badge
                        variant="outline"
                        className="text-[10px] max-w-full"
                      >
                        <span className="truncate">{artifact.type_name}</span>
                      </Badge>
                      <div className="flex items-center gap-1 opacity-80 group-hover:opacity-100">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 w-6 p-0"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenInGraph(artifact);
                          }}
                          title="Open in Graph"
                        >
                          <Network className="w-3 h-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 w-6 p-0"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleInspect(artifact);
                          }}
                          title="Open Inspector (full-page)"
                        >
                          <Eye className="w-3 h-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 w-6 p-0 text-destructive/60 hover:text-destructive"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget(artifact);
                          }}
                          title="Delete artifact"
                        >
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </div>
                    </div>

                    <p className="font-mono text-[11px] text-foreground/80 truncate">
                      {truncate(artifact.id, 18)}
                    </p>

                    <p
                      className="text-[11px] text-muted-foreground truncate"
                      title={
                        artifact.uri ||
                        metaSummary(artifact.metadata_json || {})
                      }
                    >
                      {artifact.uri
                        ? truncate(artifact.uri, 34)
                        : metaSummary(artifact.metadata_json || {})}
                    </p>

                    <p className="text-[10px] text-muted-foreground">
                      {formatDate(artifact.created_at)}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </ScrollArea>

      {/* ── pagination ── */}
      <div className="flex items-center justify-between px-3 py-2 border-t border-border shrink-0 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <span>
            {totalCount} artifact{totalCount !== 1 ? "s" : ""}
          </span>
          <Select
            value={String(pageSize)}
            onValueChange={(v) => setPageSize(Number(v))}
          >
            <SelectTrigger className="h-6 w-16 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAGE_SIZES.map((s) => (
                <SelectItem key={s} value={String(s)}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span>per page</span>
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-6 w-6 p-0"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </Button>
          <span>
            {page + 1} / {totalPages}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 w-6 p-0"
            disabled={page >= totalPages - 1}
            onClick={() => setPage((p) => p + 1)}
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {/* delete confirmation dialog */}
      {deleteTarget && (
        <DeleteArtifactDialog
          api={api}
          artifactId={deleteTarget.id}
          typeName={deleteTarget.type_name}
          open={!!deleteTarget}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
          onDeleted={() => {
            setDeleteTarget(null);
            if (selectedId === deleteTarget.id) setSelectedId(null);
            artifactsQ.refetch();
          }}
        />
      )}
    </div>
  );
};
