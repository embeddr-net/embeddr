/**
 * PluginExplorer — three-panel plugin manager / browser.
 *
 * Left:   Filter sidebar (collapsible)
 * Center: Compact sortable table
 * Right:  Detail inspector
 *
 * Works as both a panel (in Zen Shell) and a page.
 * Fetches installed plugins from the instance API and optionally
 * merges data from a registry URL for browsable/installable plugins.
 */
import React, { useState, useMemo, useCallback } from "react";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import {
  usePanelStorageNamespace,
  usePluginStorage,
} from "@embeddr/react-ui/hooks";
import {
  Button,
  Input,
  Spinner,
} from "@embeddr/react-ui/ui";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "@embeddr/react-ui/ui";
import {
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  PlugZap,
  Globe,
  Settings2,
} from "lucide-react";
import { PluginFilterSidebar } from "./PluginFilters";
import { PluginTable } from "./PluginTable";
import { PluginDetail } from "./PluginDetail";
import { usePluginData, filterAndSort } from "./use-plugin-data";
import type { PluginFilters, SortConfig, OrgInfo } from "./types";
import { DEFAULT_FILTERS, DEFAULT_NELUMBO_PORT, DEFAULT_REGISTRY_PORT } from "./types";

/**
 * Derive the Nelumbo bootstrap URL from the backend URL.
 * Same hostname as the backend, but on the Nelumbo port (8898).
 */
function deriveNelumboUrl(api: EmbeddrAPI): string {
  try {
    const backendUrl = api.utils?.backendUrl || "";
    if (backendUrl) {
      const parsed = new URL(backendUrl);
      return `${parsed.protocol}//${parsed.hostname}:${DEFAULT_NELUMBO_PORT}`;
    }
  } catch {}
  try {
    const loc = window.location;
    return `${loc.protocol}//${loc.hostname}:${DEFAULT_NELUMBO_PORT}`;
  } catch {}
  return `http://127.0.0.1:${DEFAULT_NELUMBO_PORT}`;
}

/**
 * Derive the registry URL from the backend URL.
 * Same hostname as the backend, but on the registry port (8899).
 */
function deriveRegistryUrl(api: EmbeddrAPI): string {
  try {
    const backendUrl = api.utils?.backendUrl || "";
    if (backendUrl) {
      const parsed = new URL(backendUrl);
      return `${parsed.protocol}//${parsed.hostname}:${DEFAULT_REGISTRY_PORT}`;
    }
  } catch {}
  try {
    const loc = window.location;
    return `${loc.protocol}//${loc.hostname}:${DEFAULT_REGISTRY_PORT}`;
  } catch {}
  return `http://127.0.0.1:${DEFAULT_REGISTRY_PORT}`;
}

/* ── Props ── */
interface PluginExplorerProps {
  api: EmbeddrAPI;
  pluginId?: string;
  panelId?: string;
  storagePanelId?: string;
  windowId?: string;
  id?: string;
  panel?: { id?: string };
  /** Optional Nelumbo bootstrap API URL (default derived from backend hostname:8898) */
  nelumboUrl?: string;
  /** Optional direct registry URL (default derived from backend hostname:8899) */
  registryUrl?: string;
}



export const PluginExplorer: React.FC<PluginExplorerProps> = ({
  api,
  pluginId,
  panelId,
  storagePanelId,
  windowId,
  id,
  panel,
  nelumboUrl: propNelumboUrl,
  registryUrl: propRegistryUrl,
}) => {
  /* ── Storage ── */
  const storageId = usePanelStorageNamespace("embeddr-core:plugin-explorer", {
    storageId: storagePanelId,
    panelId: panel?.id || panelId,
    windowId,
    id,
    pluginId,
  });

  /* ── Persisted state ── */
  const [filterState, setFilterState] = usePluginStorage<PluginFilters>(
    storageId,
    "filters",
    { ...DEFAULT_FILTERS },
  );
  const [sortState, setSortState] = usePluginStorage<SortConfig>(
    storageId,
    "sort",
    { field: "name", direction: "asc" },
  );
  const [sidebarCollapsed, setSidebarCollapsed] = usePluginStorage<boolean>(
    storageId,
    "sidebar-collapsed",
    false,
  );
  const [detailCollapsed, setDetailCollapsed] = usePluginStorage<boolean>(
    storageId,
    "detail-collapsed",
    false,
  );
  const derivedNelumboUrl = deriveNelumboUrl(api);
  const derivedRegistryUrl = deriveRegistryUrl(api);
  const [nelumboUrl, setNelumboUrl] = usePluginStorage<string>(
    storageId,
    "nelumbo-url",
    propNelumboUrl || derivedNelumboUrl,
  );
  const [registryUrl, setRegistryUrl] = usePluginStorage<string>(
    storageId,
    "registry-url",
    propRegistryUrl || derivedRegistryUrl,
  );

  /* ── Local state ── */
  const [selectedPluginId, setSelectedPluginId] = useState<string | null>(null);
  const [showRegistryConfig, setShowRegistryConfig] = useState(false);
  const [tempNelumboUrl, setTempNelumboUrl] = useState(nelumboUrl);
  const [tempRegistryUrl, setTempRegistryUrl] = useState(registryUrl);

  /* ── Data ── */
  const {
    allPlugins,
    orgs,
    registryStatus,
    connectionMode,
    facets,
    logos,
    loading,
    registryLoading,
    error,
    registryError,
    refresh,
    refreshRegistry,
    installPlugin,
  } = usePluginData(api, nelumboUrl || undefined, registryUrl || undefined);

  /* ── Filtered + sorted ── */
  const filtered = useMemo(
    () => filterAndSort(allPlugins, filterState, sortState),
    [allPlugins, filterState, sortState],
  );

  /* ── Selected plugin ── */
  const selectedPlugin = useMemo(
    () => allPlugins.find((p) => p.id === selectedPluginId) || null,
    [allPlugins, selectedPluginId],
  );

  /* ── Selection handler ── */
  const handleSelect = useCallback(
    (id: string) => {
      setSelectedPluginId(id);
      if (detailCollapsed) setDetailCollapsed(false);
    },
    [detailCollapsed],
  );

  /* ── Save config URLs ── */
  const saveConfig = () => {
    setNelumboUrl(tempNelumboUrl);
    setRegistryUrl(tempRegistryUrl);
    setShowRegistryConfig(false);
  };

  /* ── Refresh all ── */
  const refreshAll = useCallback(async () => {
    await refresh();
    // Registry will auto-refresh via effect when installed plugins change
  }, [refresh]);

  /* ── Loading state ── */
  if (loading && allPlugins.length === 0) {
    return (
      <div className="flex items-center justify-center h-full gap-2">
        <Spinner className="w-4 h-4" />
        <span className="text-xs text-muted-foreground">
          Loading plugins...
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full overflow-hidden bg-background">
      {/* Top bar */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border bg-muted/20 shrink-0">
        <PlugZap className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        <span className="text-xs font-semibold">Plugin Explorer</span>

        <div className="flex-1" />

        {/* Registry status indicator */}
        {registryStatus?.ok ? (
          <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
            <Globe className="w-3 h-3 text-emerald-400" />
            <span className="truncate max-w-[120px]">
              {registryStatus.base_url?.replace(/^https?:\/\//, "") || "registry"}
            </span>
            <span className="text-[9px] text-muted-foreground/60">
              {registryStatus.plugins}p/{registryStatus.themes}t
            </span>
            {connectionMode === "direct" && (
              <span className="text-[9px] text-amber-400/70" title="Direct registry (no install support — start Nelumbo bootstrap for installs)">
                direct
              </span>
            )}
            {connectionMode === "nelumbo" && (
              <span className="text-[9px] text-emerald-400/70" title="Connected via Nelumbo bootstrap (install supported)">
                nelumbo
              </span>
            )}
            {registryLoading && <Spinner className="w-3 h-3" />}
            {!registryLoading && orgs.length > 0 && (
              <span className="text-[9px] text-muted-foreground/60">
                {orgs.length} org{orgs.length !== 1 ? "s" : ""}
              </span>
            )}
          </div>
        ) : (nelumboUrl || registryUrl) ? (
          <div className="flex items-center gap-1 text-[10px] text-amber-400/80">
            <Globe className="w-3 h-3" />
            <span className="truncate max-w-[100px]">{registryError ? "Error" : "Connecting..."}</span>
            {registryLoading && <Spinner className="w-3 h-3" />}
          </div>
        ) : (
          <button
            onClick={() => setShowRegistryConfig(true)}
            className="flex items-center gap-1 text-[10px] text-muted-foreground/50 hover:text-muted-foreground transition-colors"
          >
            <Globe className="w-3 h-3" />
            Connect Nelumbo
          </button>
        )}

        <Button
          variant="ghost"
          size="sm"
          className="h-6 w-6 p-0"
          onClick={() => setShowRegistryConfig((v) => !v)}
          title="Nelumbo settings"
        >
          <Settings2 className="w-3 h-3" />
        </Button>

        <Button
          variant="ghost"
          size="sm"
          className="h-6 w-6 p-0"
          onClick={refreshAll}
          title="Refresh all"
        >
          <RefreshCw className="w-3 h-3" />
        </Button>

        <Button
          variant="ghost"
          size="sm"
          className="h-6 w-6 p-0"
          onClick={() => setSidebarCollapsed((v) => !v)}
          title={sidebarCollapsed ? "Show filters" : "Hide filters"}
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen className="w-3 h-3" />
          ) : (
            <PanelLeftClose className="w-3 h-3" />
          )}
        </Button>

        <Button
          variant="ghost"
          size="sm"
          className="h-6 w-6 p-0"
          onClick={() => setDetailCollapsed((v) => !v)}
          title={detailCollapsed ? "Show detail" : "Hide detail"}
        >
          {detailCollapsed ? (
            <PanelRightOpen className="w-3 h-3" />
          ) : (
            <PanelRightClose className="w-3 h-3" />
          )}
        </Button>
      </div>

      {/* Registry config bar */}
      {showRegistryConfig && (
        <div className="flex flex-col gap-1.5 px-3 py-1.5 border-b border-border bg-muted/30 shrink-0">
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-muted-foreground w-16 shrink-0">Registry</span>
            <Input
              value={tempRegistryUrl}
              onChange={(e) => setTempRegistryUrl(e.target.value)}
              placeholder={derivedRegistryUrl || "http://hostname:8899"}
              className="h-6 text-[10px] flex-1"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-muted-foreground w-16 shrink-0">Nelumbo</span>
            <Input
              value={tempNelumboUrl}
              onChange={(e) => setTempNelumboUrl(e.target.value)}
              placeholder={derivedNelumboUrl || "http://hostname:8898"}
              className="h-6 text-[10px] flex-1"
            />
          </div>
          <div className="flex items-center gap-2 justify-end">
            <span className="text-[9px] text-muted-foreground/60 mr-auto">
              Registry = browse plugins. Nelumbo = install plugins.
            </span>
            <Button
              variant="outline"
              size="sm"
              className="h-6 text-[10px] px-2"
              onClick={saveConfig}
            >
              Save
            </Button>
            {(nelumboUrl || registryUrl) && (
              <Button
                variant="ghost"
                size="sm"
                className="h-6 text-[10px] px-2"
                onClick={() => {
                  refreshRegistry();
                  setShowRegistryConfig(false);
                }}
              >
                Test
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Error banners */}
      {error && (
        <div className="px-3 py-1 border-b border-red-500/30 bg-red-500/10 text-[10px] text-red-600 shrink-0">
          {error}
        </div>
      )}
      {registryError && (
        <div className="px-3 py-1 border-b border-amber-500/30 bg-amber-500/10 text-[10px] text-amber-600 shrink-0 flex items-center gap-1.5">
          <Globe className="w-3 h-3 shrink-0" />
          {registryError}
          <button
            onClick={() => setShowRegistryConfig(true)}
            className="ml-auto text-[9px] underline hover:no-underline"
          >
            Configure
          </button>
        </div>
      )}

      {/* Main 3-column layout */}
      <div className="flex-1 min-h-0">
        <ResizablePanelGroup direction="horizontal" className="h-full">
          {/* Left: Filters */}
          {!sidebarCollapsed && (
            <>
              <ResizablePanel
                defaultSize={"18%"}
                minSize={"14%"}
                maxSize={"28%"}
                className="border-r border-border"
              >
                <PluginFilterSidebar
                  filters={filterState}
                  onChange={setFilterState}
                  facets={facets}
                  totalCount={allPlugins.length}
                  filteredCount={filtered.length}
                />
              </ResizablePanel>
              <ResizableHandle />
            </>
          )}

          {/* Center: Table */}
          <ResizablePanel defaultSize={sidebarCollapsed && detailCollapsed ? "100%" : detailCollapsed ? "82%" : sidebarCollapsed ? "58%" : "52%"} minSize={"30%"}>
            <PluginTable
              plugins={filtered}
              selectedId={selectedPluginId}
              onSelect={handleSelect}
              sort={sortState}
              onSort={setSortState}
              logos={logos}
            />
          </ResizablePanel>

          {/* Right: Detail */}
          {!detailCollapsed && (
            <>
              <ResizableHandle />
              <ResizablePanel
                defaultSize={"30%"}
                minSize={"20%"}
                maxSize={"45%"}
                className="border-l border-border"
              >
                <PluginDetail
                  plugin={selectedPlugin}
                  onClose={() => setSelectedPluginId(null)}
                  logos={logos}
                  orgs={orgs}
                  onInstall={installPlugin}
                />
              </ResizablePanel>
            </>
          )}
        </ResizablePanelGroup>
      </div>
    </div>
  );
};

export default PluginExplorer;
