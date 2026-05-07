import React, { useState, useCallback, useMemo, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import type {
  ArtifactTypeSummary,
  EmbeddrAPI,
} from "@embeddr/react-ui/types";
import {
  usePanelStorageNamespace,
  usePluginStorage,
} from "@embeddr/react-ui/hooks";
import { Spinner, Button, ScrollArea, Input } from "@embeddr/react-ui/ui";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "@embeddr/react-ui/ui";
import * as LucideIcons from "lucide-react";
import {
  Database,
  ChevronRight,
  ChevronDown,
  Box,
  Search,
  PanelLeftClose,
  PanelLeftOpen,
  Sparkles,
  Type,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";

/** Resolve a lucide icon name (e.g. "Film") to a component, fallback to Box */
function resolveIcon(name?: string): React.ComponentType<any> {
  if (!name) return Box;
  return (LucideIcons as any)[name] || Box;
}
import { ArtifactBrowser } from "./ArtifactBrowser";
import { ArtifactDetail } from "./ArtifactDetail";
import { ArtifactInspector } from "../components/ArtifactInspector";

/* ───────── types ───────── */
interface ExplorerPageProps {
  api: EmbeddrAPI;
  pluginId?: string;
  pageId?: string;
  panelId?: string;
  storagePanelId?: string;
  windowId?: string;
  id?: string;
  panel?: { id?: string };
}

const AnyResizablePanelGroup = ResizablePanelGroup as any;

/* ───────── type hierarchy helpers ───────── */

interface TypeNode {
  item: ArtifactTypeSummary;
  children: TypeNode[];
}

/** Build a tree from the flat type list using parent_name relationships. */
function buildTypeTree(types: ArtifactTypeSummary[]): TypeNode[] {
  const byName = new Map<string, TypeNode>();
  for (const item of types) {
    byName.set(item.name, { item, children: [] });
  }

  const roots: TypeNode[] = [];
  for (const node of byName.values()) {
    const parentName = node.item.parent_name;
    if (parentName && byName.has(parentName)) {
      byName.get(parentName)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  // Sort: by artifact count desc, then name asc at each level
  const sortNodes = (nodes: TypeNode[]) => {
    nodes.sort(
      (a, b) =>
        b.item.artifact_count - a.item.artifact_count ||
        a.item.name.localeCompare(b.item.name),
    );
    for (const n of nodes) sortNodes(n.children);
  };
  sortNodes(roots);

  return roots;
}

/** Flatten tree back to list with depth info for rendering. */
function flattenTree(
  nodes: TypeNode[],
  depth: number = 0,
  collapsedSet: Set<string>,
): Array<{ item: ArtifactTypeSummary; depth: number; hasChildren: boolean }> {
  const result: Array<{
    item: ArtifactTypeSummary;
    depth: number;
    hasChildren: boolean;
  }> = [];
  for (const node of nodes) {
    result.push({
      item: node.item,
      depth,
      hasChildren: node.children.length > 0,
    });
    if (node.children.length > 0 && !collapsedSet.has(node.item.name)) {
      result.push(...flattenTree(node.children, depth + 1, collapsedSet));
    }
  }
  return result;
}

/* ───────── breadcrumb ───────── */
interface BreadcrumbSegment {
  label: string;
  onClick?: () => void;
}

const Breadcrumbs: React.FC<{ segments: BreadcrumbSegment[] }> = ({
  segments,
}) => (
  <div className="flex items-center gap-1 text-xs text-muted-foreground">
    {segments.map((seg, i) => (
      <React.Fragment key={i}>
        {i > 0 && <ChevronRight className="h-3 w-3 shrink-0 opacity-50" />}
        {seg.onClick ? (
          <button
            className="max-w-[200px] truncate transition-colors hover:text-foreground"
            onClick={seg.onClick}
          >
            {seg.label}
          </button>
        ) : (
          <span className="max-w-[200px] truncate font-medium text-foreground">
            {seg.label}
          </span>
        )}
      </React.Fragment>
    ))}
  </div>
);

const BreadcrumbHeader: React.FC<{
  segments: BreadcrumbSegment[];
  sidebarCollapsed: boolean;
  onShowFilters: () => void;
}> = ({ segments, sidebarCollapsed, onShowFilters }) => (
  <div className="flex shrink-0 items-center gap-2 border-b border-border bg-muted/30 px-3 py-1.5">
    {sidebarCollapsed && (
      <Button
        variant="outline"
        size="sm"
        className="h-7 w-7 shrink-0 p-0"
        title="Show sidebar"
        aria-label="Show sidebar"
        onClick={onShowFilters}
      >
        <PanelLeftOpen className="h-3 w-3" />
      </Button>
    )}
    <div className="min-w-0 flex-1 overflow-x-auto">
      <Breadcrumbs segments={segments} />
    </div>
  </div>
);

/* ───────── sidebar type item ───────── */
const TypeSidebarItem: React.FC<{
  item: ArtifactTypeSummary;
  depth: number;
  hasChildren: boolean;
  isCollapsed: boolean;
  isActive: boolean;
  onClick: () => void;
  onToggleCollapse: () => void;
}> = ({ item, depth, hasChildren, isCollapsed, isActive, onClick, onToggleCollapse }) => {
  /** Show the short name after the colon separator, or full name for root types. */
  const displayName = item.name.includes(":")
    ? item.name.split(":").pop()!
    : item.name;

  return (
    <div style={{ paddingLeft: `${depth * 12}px` }}>
      <button
        className={`group flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
          isActive
            ? "bg-accent text-accent-foreground"
            : "text-foreground/80 hover:bg-accent/40"
        }`}
        onClick={onClick}
      >
        {hasChildren ? (
          <button
            className="flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-muted"
            onClick={(e) => {
              e.stopPropagation();
              onToggleCollapse();
            }}
          >
            {isCollapsed ? (
              <ChevronRight className="h-3 w-3 text-muted-foreground" />
            ) : (
              <ChevronDown className="h-3 w-3 text-muted-foreground" />
            )}
          </button>
        ) : (() => {
          const Icon = resolveIcon(item.metadata?.icon);
          return (
            <span className="flex h-4 w-4 shrink-0 items-center justify-center">
              <Icon className="h-3 w-3 text-muted-foreground/60" />
            </span>
          );
        })()}
        <span className="min-w-0 flex-1 truncate font-medium">
          {displayName}
        </span>
        {item.artifact_count > 0 && (
          <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">
            {item.artifact_count}
          </span>
        )}
      </button>
    </div>
  );
};

const SidebarQueryError: React.FC<{ onRetry: () => void }> = ({ onRetry }) => (
  <div className="mx-2 rounded-lg border border-dashed border-destructive/40 bg-destructive/5 p-3 text-left">
    <div className="flex items-start gap-2">
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-foreground">
          Failed to load types
        </p>
        <Button
          variant="outline"
          size="sm"
          className="mt-2 h-7 gap-1.5 text-xs"
          onClick={onRetry}
        >
          <RefreshCw className="h-3 w-3" />
          Retry
        </Button>
      </div>
    </div>
  </div>
);

/* ───────── main component ───────── */
export const ExplorerPage: React.FC<ExplorerPageProps> = ({
  api,
  pluginId,
  pageId,
  panelId,
  storagePanelId,
  windowId,
  id,
  panel,
}) => {
  const pageStorageKey = [pluginId, pageId].filter(Boolean).join(":");

  const storageId = usePanelStorageNamespace("embeddr-editor-types:explorer", {
    storageId: storagePanelId,
    panelId: panel?.id || panelId,
    windowId,
    id,
    pluginId: pageStorageKey || pluginId,
  });

  const [selectedType, setSelectedType] = usePluginStorage<string>(
    storageId,
    "selected-type",
    "",
  );
  const [selectedArtifactId, setSelectedArtifactId] = useState<string>("");
  const [artifactTrail, setArtifactTrail] = useState<string[]>([]);
  const [showDetail, setShowDetail] = useState(false);
  const [inspectArtifactId, setInspectArtifactId] = useState<string | null>(
    null,
  );
  const [sidebarSearch, setSidebarSearch] = usePluginStorage<string>(
    storageId,
    "sidebar-search",
    "",
  );
  const [artifactSearch, setArtifactSearch] = usePluginStorage<string>(
    storageId,
    "artifact-search",
    "",
  );
  const [searchMode, setSearchMode] = usePluginStorage<"keyword" | "semantic">(
    storageId,
    "search-mode",
    "keyword",
  );
  const [sidebarCollapsed, setSidebarCollapsed] = usePluginStorage<boolean>(
    storageId,
    "sidebar-collapsed",
    false,
  );
  const [collapsedTypes, setCollapsedTypes] = useState<Set<string>>(new Set());

  // Detect whether semantic search is actually usable. The embeddr-search plugin
  // exposes search.info — if the index is empty (no embeddings generated for any
  // artifacts yet) the capability silently returns nothing, making the toggle
  // feel broken. Check once on mount and downgrade the toggle accordingly.
  const { data: searchInfo } = useQuery({
    queryKey: ["embeddr-search", "info"],
    queryFn: async () => {
      try {
        const res = await (api as any).lotus.invoke("search.info", {});
        return (res as { count?: number; ok?: boolean }) || null;
      } catch {
        return null;
      }
    },
    staleTime: 30_000,
    retry: false,
  });
  const semanticAvailable = Boolean(
    searchInfo && searchInfo.ok !== false && (searchInfo.count ?? 0) > 0,
  );

  // If the user previously persisted "semantic" but there's no index, snap back
  // to keyword. Otherwise searching silently falls back and confuses the user.
  useEffect(() => {
    if (searchMode === "semantic" && searchInfo && !semanticAvailable) {
      setSearchMode("keyword");
    }
  }, [searchMode, searchInfo, semanticAvailable, setSearchMode]);

  const toggleTypeCollapse = useCallback((name: string) => {
    setCollapsedTypes((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);

  useEffect(() => {
    const unsub = api.events.on(
      "types:open-artifact" as any,
      (payload: any) => {
        const artifactId = String(payload?.artifactId || "").trim();
        if (!artifactId) return;

        const mode = String(payload?.mode || "inspect");
        setSelectedArtifactId(artifactId);
        setArtifactTrail([artifactId]);
        if (mode === "inspect") {
          setInspectArtifactId(artifactId);
          setShowDetail(false);
        } else {
          setInspectArtifactId(null);
          setShowDetail(true);
        }
      },
    );
    return unsub;
  }, [api.events]);

  const typesSummaryQ = useQuery({
    queryKey: ["page-artifact-type-summary"],
    queryFn: async () => {
      // Use api.types.summary() if available, otherwise fetch directly
      if (api.types?.summary) {
        return api.types.summary();
      }
      const raw = (api.utils?.backendUrl || "").replace(/\/+$/, "");
      // backendUrl may already end with /api/v1 or /api — don't double it
      const base = raw.replace(/\/api(\/v\d+)?$/, "");
      const url = base ? `${base}/api/v1/types/summary` : "/api/v1/types/summary";
      const headers: Record<string, string> = {};
      const key = api.utils?.getApiKey?.();
      if (key) headers["X-API-Key"] = key;
      const res = await fetch(url, { headers, credentials: "include" });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      return res.json() as Promise<{
        types: ArtifactTypeSummary[];
        total_artifacts: number;
      }>;
    },
    staleTime: 30_000,
  });

  const totalArtifacts = typesSummaryQ.data?.total_artifacts ?? 0;
  const registeredTypeCount = typesSummaryQ.data?.types.length ?? 0;

  /** Hierarchical type list, filtered by sidebar search. */
  const flatTypeList = useMemo(() => {
    let types = typesSummaryQ.data?.types ?? [];
    const query = sidebarSearch.trim().toLowerCase();
    if (query) {
      types = types.filter((t) => t.name.toLowerCase().includes(query));
    }
    // When searching, show flat (no tree) so results aren't hidden by collapsed parents
    if (query) {
      return [...types]
        .sort(
          (a, b) =>
            b.artifact_count - a.artifact_count ||
            a.name.localeCompare(b.name),
        )
        .map((item) => ({ item, depth: 0, hasChildren: false }));
    }
    const tree = buildTypeTree(types);
    return flattenTree(tree, 0, collapsedTypes);
  }, [sidebarSearch, typesSummaryQ.data?.types, collapsedTypes]);

  useEffect(() => {
    if (!selectedType || !typesSummaryQ.data?.types) return;
    const stillRegistered = typesSummaryQ.data.types.some(
      (item) => item.name === selectedType,
    );
    if (!stillRegistered) {
      setSelectedType("");
    }
  }, [selectedType, setSelectedType, typesSummaryQ.data?.types]);

  /* ── handlers ── */
  const handleSelectArtifact = useCallback((artifact: any) => {
    setSelectedArtifactId(artifact.id);
    setArtifactTrail([artifact.id]);
    setShowDetail(true);
  }, []);

  const handleNavigateArtifact = useCallback(
    (artifactId: string) => {
      setArtifactTrail((prev) => {
        const clean = prev.filter(Boolean);
        const existingIdx = clean.indexOf(artifactId);
        if (existingIdx >= 0) {
          return clean.slice(0, existingIdx + 1);
        }
        return [...clean, artifactId];
      });
      if (inspectArtifactId) {
        setInspectArtifactId(artifactId);
      } else {
        setSelectedArtifactId(artifactId);
        setShowDetail(true);
      }
    },
    [inspectArtifactId],
  );

  const handleInspectArtifact = useCallback((artifact: any) => {
    setInspectArtifactId(artifact.id);
    setArtifactTrail([artifact.id]);
  }, []);

  const handleBackFromInspector = useCallback(() => {
    setInspectArtifactId(null);
  }, []);

  const handleJumpToTrail = useCallback(
    (index: number) => {
      setArtifactTrail((prev) => {
        const next = prev.slice(0, index + 1);
        const target = next[next.length - 1];
        if (!target) return prev;

        if (inspectArtifactId) {
          setInspectArtifactId(target);
        } else {
          setSelectedArtifactId(target);
          setShowDetail(true);
        }

        return next;
      });
    },
    [inspectArtifactId],
  );

  /* ── breadcrumbs ── */
  const breadcrumbs = useMemo<BreadcrumbSegment[]>(() => {
    const segs: BreadcrumbSegment[] = [
      {
        label: "Explorer",
        onClick:
          showDetail || selectedType || inspectArtifactId
            ? () => {
                setSelectedType("");
                setShowDetail(false);
                setSelectedArtifactId("");
                setArtifactTrail([]);
                setInspectArtifactId(null);
              }
            : undefined,
      },
    ];

    if (selectedType) {
      segs.push({
        label: selectedType,
        onClick:
          showDetail || inspectArtifactId
            ? () => {
                setShowDetail(false);
                setSelectedArtifactId("");
                setArtifactTrail([]);
                setInspectArtifactId(null);
              }
            : undefined,
      });
    }

    const activeTrail = artifactTrail.filter(Boolean);
    if (activeTrail.length > 0) {
      activeTrail.forEach((artifactId, index) => {
        const isLast = index === activeTrail.length - 1;
        segs.push({
          label: `${artifactId.slice(0, 12)}…`,
          onClick: isLast ? undefined : () => handleJumpToTrail(index),
        });
      });
    } else if (inspectArtifactId) {
      segs.push({ label: inspectArtifactId.slice(0, 12) + "…" });
    } else if (showDetail && selectedArtifactId) {
      segs.push({ label: selectedArtifactId.slice(0, 12) + "…" });
    }

    return segs;
  }, [
    selectedType,
    showDetail,
    selectedArtifactId,
    inspectArtifactId,
    artifactTrail,
    handleJumpToTrail,
  ]);

  /* ── render ── */
  return (
    <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
      <BreadcrumbHeader
        segments={breadcrumbs}
        sidebarCollapsed={sidebarCollapsed}
        onShowFilters={() => setSidebarCollapsed(false)}
      />

      <AnyResizablePanelGroup
        direction="horizontal"
        className="flex-1 min-h-0 overflow-hidden"
      >
        {!sidebarCollapsed && (
          <>
            <ResizablePanel
              defaultSize="22%"
              minSize="14%"
              maxSize="34%"
              className="flex min-h-0 flex-col overflow-hidden border-r border-border"
            >
              {/* ── sidebar header ── */}
              <div className="flex shrink-0 items-center justify-between border-b border-border px-3 py-2">
                <div className="flex items-center gap-2">
                  <Database className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="text-xs font-semibold">Types</span>
                  <span className="text-[10px] tabular-nums text-muted-foreground">
                    {registeredTypeCount}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 w-6 shrink-0 p-0"
                  title="Collapse sidebar"
                  onClick={() => setSidebarCollapsed(true)}
                >
                  <PanelLeftClose className="h-3 w-3" />
                </Button>
              </div>

              {/* ── search ── */}
              <div className="shrink-0 space-y-1.5 border-b border-border px-2 py-2">
                <div className="relative">
                  <Search className="absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    className="h-7 pl-7 text-xs"
                    placeholder="Filter types…"
                    value={sidebarSearch}
                    onChange={(e) => setSidebarSearch(e.target.value)}
                  />
                </div>
                <div className="flex items-center gap-1">
                  <div className="relative flex-1">
                    <Input
                      className="h-7 text-xs"
                      placeholder={
                        searchMode === "semantic"
                          ? "Semantic search…"
                          : "Search artifacts…"
                      }
                      value={artifactSearch}
                      onChange={(e) => setArtifactSearch(e.target.value)}
                    />
                  </div>
                  <Button
                    variant={searchMode === "semantic" ? "secondary" : "ghost"}
                    size="sm"
                    className="h-7 w-7 shrink-0 p-0"
                    disabled={!semanticAvailable}
                    title={
                      !semanticAvailable
                        ? "Semantic search unavailable — no embeddings have been generated yet. Install the embeddr-search plugin and index some artifacts to enable."
                        : searchMode === "semantic"
                          ? "Switch to keyword search"
                          : "Switch to semantic search"
                    }
                    onClick={() => {
                      if (!semanticAvailable) return;
                      setSearchMode(
                        searchMode === "semantic" ? "keyword" : "semantic",
                      );
                    }}
                  >
                    {searchMode === "semantic" && semanticAvailable ? (
                      <Sparkles className="h-3 w-3" />
                    ) : (
                      <Type className="h-3 w-3" />
                    )}
                  </Button>
                </div>
              </div>

              {/* ── type list ── */}
              <ScrollArea className="flex-1 min-h-0">
                <div className="space-y-0.5 p-1.5">
                  {/* "All" button */}
                  <button
                    className={`flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                      selectedType === ""
                        ? "bg-accent text-accent-foreground"
                        : "text-foreground/80 hover:bg-accent/40"
                    }`}
                    onClick={() => {
                      setSelectedType("");
                      setInspectArtifactId(null);
                    }}
                  >
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                      <Database className="h-3 w-3 text-muted-foreground" />
                    </span>
                    <span className="flex-1 truncate font-medium">All</span>
                    <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">
                      {totalArtifacts}
                    </span>
                  </button>

                  {/* type list */}
                  {typesSummaryQ.isLoading ? (
                    <div className="flex justify-center py-6">
                      <Spinner className="h-4 w-4" />
                    </div>
                  ) : typesSummaryQ.isError ? (
                    <SidebarQueryError
                      onRetry={() => void typesSummaryQ.refetch()}
                    />
                  ) : flatTypeList.length === 0 ? (
                    <div className="px-2 py-3 text-[11px] text-muted-foreground">
                      {registeredTypeCount === 0
                        ? "No types registered — connect a petal with type definitions"
                        : "No types match filter"}
                    </div>
                  ) : (
                    flatTypeList.map(({ item, depth, hasChildren }) => (
                      <TypeSidebarItem
                        key={item.name}
                        item={item}
                        depth={depth}
                        hasChildren={hasChildren}
                        isCollapsed={collapsedTypes.has(item.name)}
                        isActive={selectedType === item.name}
                        onClick={() => {
                          setSelectedType(item.name);
                          setInspectArtifactId(null);
                        }}
                        onToggleCollapse={() => toggleTypeCollapse(item.name)}
                      />
                    ))
                  )}
                </div>
              </ScrollArea>
            </ResizablePanel>

            <ResizableHandle />
          </>
        )}

        {inspectArtifactId ? (
          <ResizablePanel
            defaultSize="82%"
            minSize="40%"
            className="flex flex-col overflow-hidden"
          >
            <ArtifactInspector
              api={api}
              artifactId={inspectArtifactId}
              onBack={handleBackFromInspector}
              onNavigateArtifact={handleNavigateArtifact}
            />
          </ResizablePanel>
        ) : (
          <>
            <ResizablePanel
              defaultSize={
                sidebarCollapsed
                  ? showDetail
                    ? "70%"
                    : "100%"
                  : showDetail
                    ? "52%"
                    : "78%"
              }
              minSize="30%"
              className="flex flex-col overflow-hidden"
            >
              <ArtifactBrowser
                api={api}
                storageId={storageId}
                typeName={selectedType}
                searchQuery={artifactSearch}
                searchMode={searchMode}
                onSelectArtifact={handleSelectArtifact}
                onInspectArtifact={handleInspectArtifact}
              />
            </ResizablePanel>

            {showDetail && (
              <>
                <ResizableHandle />
                <ResizablePanel
                  defaultSize="30%"
                  minSize="18%"
                  maxSize="50%"
                  className="flex min-h-0 flex-col overflow-hidden border-l border-border"
                >
                  <div className="flex shrink-0 items-center justify-between border-b border-border px-3 py-1">
                    <span className="text-xs font-semibold">Detail</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 w-6 p-0"
                      onClick={() => setShowDetail(false)}
                    >
                      ×
                    </Button>
                  </div>
                  <div className="min-h-0 flex-1 overflow-hidden">
                    <ArtifactDetail
                      api={api}
                      artifactId={selectedArtifactId}
                      onNavigateArtifact={handleNavigateArtifact}
                      onOpenInspector={(artifactId) => {
                        if (!artifactId) return;
                        setInspectArtifactId(artifactId);
                      }}
                    />
                  </div>
                </ResizablePanel>
              </>
            )}
          </>
        )}
      </AnyResizablePanelGroup>
    </div>
  );
};

/** Backward-compatible alias */
export const TypesPage = ExplorerPage;
