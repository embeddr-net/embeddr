import React from "react";
import { useQuery } from "@tanstack/react-query";
import * as LucideIcons from "lucide-react";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import { Badge, Spinner, Input } from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import { Button } from "@embeddr/react-ui/ui";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@embeddr/react-ui/ui";
import {
  Server,
  Cpu,
  Plug,
  Activity,
  RefreshCw,
  Database,
  Zap,
  Settings2,
  LayoutGrid,
  ExternalLink,
  PlugZap,
  Pin,
  PinOff,
  User,
  Building2,
  ChevronRight,
  ChevronLeft,
  Sliders,
} from "lucide-react";

interface SystemPanelProps {
  api: EmbeddrAPI;
  defaultTab?: string;
  /**
   * When `defaultTab === "config"`, pre-select this plugin's config editor
   * on mount. Used by other plugins that link directly to their own config.
   */
  defaultPluginConfig?: string;
}

/* ── helpers ── */

function fetchJson(api: EmbeddrAPI, path: string) {
  const raw = (api.utils?.backendUrl || "").replace(/\/+$/, "");
  const base = raw.replace(/\/api(\/v\d+)?$/, "");
  const url = base ? `${base}/api/v1${path}` : `/api/v1${path}`;
  const headers: Record<string, string> = {};
  const key = api.utils?.getApiKey?.();
  if (key) headers["X-API-Key"] = key;
  return fetch(url, { headers, credentials: "include" }).then((r) => r.json());
}

function getLucideIcon(name?: string | null): React.ComponentType<any> | null {
  if (!name) return null;
  return (LucideIcons as any)[name] || null;
}

const PINNED_PANELS_KEY = "zen-pinned-panels";

function useLocalStorageState<T>(key: string, fallback: T) {
  const fallbackRef = React.useRef(fallback);
  const lastSerializedRef = React.useRef<string | null>(null);
  const [value, setValue] = React.useState<T>(() => {
    try {
      const raw = window.localStorage.getItem(key);
      lastSerializedRef.current = raw;
      return raw ? (JSON.parse(raw) as T) : fallbackRef.current;
    } catch {
      return fallbackRef.current;
    }
  });

  const setStoredValue = React.useCallback(
    (next: T | ((current: T) => T)) => {
      setValue((current) => {
        const resolved = next instanceof Function ? next(current) : next;
        return Object.is(current, resolved) ? current : resolved;
      });
    },
    [],
  );

  React.useEffect(() => {
    try {
      const serialized = JSON.stringify(value);
      if (serialized === lastSerializedRef.current) {
        return;
      }
      window.localStorage.setItem(key, serialized);
      lastSerializedRef.current = serialized;
      window.dispatchEvent(
        new CustomEvent("local-storage-update", { detail: { key } }),
      );
    } catch {}
  }, [key, value]);

  React.useEffect(() => {
    const handle = (e: any) => {
      if (e.type === "local-storage-update" && e.detail?.key !== key) return;
      try {
        const raw = window.localStorage.getItem(key);
        if (raw === lastSerializedRef.current) {
          return;
        }
        lastSerializedRef.current = raw;
        setValue(raw ? JSON.parse(raw) : fallbackRef.current);
      } catch {}
    };
    window.addEventListener("storage", handle);
    window.addEventListener("local-storage-update", handle);
    return () => {
      window.removeEventListener("storage", handle);
      window.removeEventListener("local-storage-update", handle);
    };
  }, [key]);

  return [value, setStoredValue] as const;
}

/* ── Panels Tab ── */

const PanelsTab: React.FC<{ api: EmbeddrAPI }> = ({ api }) => {
  const [pinnedPanels, setPinnedPanels] = useLocalStorageState<string[]>(
    PINNED_PANELS_KEY,
    [],
  );

  const pluginsQ = useQuery({
    queryKey: ["control-plugins"],
    queryFn: () => fetchJson(api, "/plugins"),
    staleTime: 30_000,
  });

  const logosQ = useQuery({
    queryKey: ["control-logos"],
    queryFn: async () => {
      try {
        const data = await fetchJson(api, "/plugins/logos");
        return (data?.logos || {}) as Record<string, string | null>;
      } catch {
        return {} as Record<string, string | null>;
      }
    },
    staleTime: 60_000,
  });

  const plugins: any[] = Array.isArray(pluginsQ.data) ? pluginsQ.data : [];
  const logos = logosQ.data || {};

  const getPanelKey = React.useCallback(
    (panel: any) => String(panel?.id || panel?.name || panel?.component || ""),
    [],
  );

  const visibleEntriesByPlugin = React.useMemo(() => {
    const map = new Map<string, any[]>();

    for (const plugin of plugins) {
      const pluginId = plugin.id || plugin.name;
      const entries = [...(plugin.panels || []), ...(plugin.pages || [])];

      if (pluginId !== "embeddr-core") {
        map.set(pluginId, entries);
        continue;
      }

      const hasExplorer = entries.some((entry) => {
        const key = getPanelKey(entry);
        return (
          key === "explorer" ||
          entry?.route === "/explorer" ||
          entry?.component === "ExplorerPage"
        );
      });

      if (!hasExplorer) {
        map.set(pluginId, entries);
        continue;
      }

      map.set(
        pluginId,
        entries.filter((entry) => {
          const key = getPanelKey(entry);
          return (
            key !== "artifact-browser" &&
            key !== "artifact-detail" &&
            entry?.component !== "ArtifactBrowser" &&
            entry?.component !== "ArtifactDetail"
          );
        }),
      );
    }

    return map;
  }, [plugins, getPanelKey]);

  const signUrl = (url: string) => {
    if (!url) return url;
    const key = api.utils?.getApiKey?.();
    if (!key) return url;
    const raw = (api.utils?.backendUrl || "").replace(/\/+$/, "");
    const base = raw.replace(/\/api(\/v\d+)?$/, "");
    try {
      const full = url.startsWith("/") ? `${base}${url}` : url;
      const parsed = new URL(full);
      parsed.searchParams.set("api_key", key);
      return parsed.toString();
    } catch {
      return url;
    }
  };

  const spawnPanel = (pluginId: string, panel: any) => {
    const componentId = `${pluginId}-${panel.component || panel.name || panel.id}`;
    api.windows.spawn(componentId, panel.label || panel.title || panel.name, {
      pluginId,
      componentName: panel.component,
      defaultPosition: panel.props?.defaultPosition,
      defaultSize: panel.props?.defaultSize,
    });
  };

  const togglePinned = (componentId: string) => {
    setPinnedPanels((cur) =>
      cur.includes(componentId)
        ? cur.filter((id) => id !== componentId)
        : [...cur, componentId],
    );
  };

  const renderPanelRow = (pluginId: string, panel: any) => {
    const componentId = `${pluginId}-${panel.component || panel.name || panel.id}`;
    const logoUrl = logos[pluginId];
    const isPinned = pinnedPanels.includes(componentId);
    const LIcon = getLucideIcon(panel.icon);

    return (
      <div
        key={componentId}
        className="flex items-center gap-2 rounded-md border border-border bg-card px-2.5 py-2"
      >
        {logoUrl ? (
          <img
            src={signUrl(logoUrl)}
            alt=""
            className="h-5 w-5 rounded-sm object-contain"
          />
        ) : LIcon ? (
          <LIcon className="h-4 w-4 text-muted-foreground" />
        ) : (
          <PlugZap className="h-4 w-4 text-muted-foreground" />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">
            {panel.label || panel.title || panel.name}
          </div>
          <div className="truncate text-[10px] text-muted-foreground">
            {pluginId}
          </div>
        </div>
        <Button
          variant={isPinned ? "secondary" : "ghost"}
          size="sm"
          className="h-7 w-7 p-0"
          onClick={() => togglePinned(componentId)}
          title={isPinned ? "Unpin" : "Pin"}
        >
          {isPinned ? <Pin className="h-3.5 w-3.5" /> : <PinOff className="h-3.5 w-3.5" />}
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-7 gap-1 text-xs"
          onClick={() => spawnPanel(pluginId, panel)}
        >
          <ExternalLink className="h-3 w-3" />
          Open
        </Button>
      </div>
    );
  };

  // Group by plugin
  const pluginsWithPanels = plugins.filter((plugin) => {
    const pluginId = plugin.id || plugin.name;
    return (visibleEntriesByPlugin.get(pluginId)?.length || 0) > 0;
  });
  const backendPlugins = plugins.filter(
    (plugin) => {
      const pluginId = plugin.id || plugin.name;
      return (visibleEntriesByPlugin.get(pluginId)?.length || 0) === 0;
    },
  );

  // Collect all panel defs for pinning lookup
  const allPanelDefs: Array<{ pluginId: string; panel: any }> = [];
  for (const p of pluginsWithPanels) {
    const pid = p.id || p.name;
    for (const panel of visibleEntriesByPlugin.get(pid) || []) {
      allPanelDefs.push({ pluginId: pid, panel });
    }
  }

  return (
    <ScrollArea className="h-full">
      <div className="space-y-4 p-3">
        {/* Pinned */}
        {pinnedPanels.length > 0 && (
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Pinned
            </div>
            {pinnedPanels
              .map((id) =>
                allPanelDefs.find(
                  ({ pluginId, panel }) =>
                    `${pluginId}-${panel.component || panel.name || panel.id}` === id,
                ),
              )
              .filter(Boolean)
              .map(({ pluginId, panel }: any) => renderPanelRow(pluginId, panel))}
          </div>
        )}

        {/* Plugins with UI */}
        {pluginsWithPanels.map((plugin: any) => {
          const pid = plugin.id || plugin.name;
          const logoUrl = logos[pid];
          const visibleEntries = visibleEntriesByPlugin.get(pid) || [];
          const GroupIcon = getLucideIcon(visibleEntries[0]?.icon);
          return (
            <div key={pid} className="space-y-2">
              <div className="flex items-center gap-2 text-[11px] font-semibold text-muted-foreground">
                {logoUrl ? (
                  <img src={signUrl(logoUrl)} alt="" className="h-4 w-4 rounded-sm object-contain" />
                ) : GroupIcon ? (
                  <GroupIcon className="h-4 w-4" />
                ) : (
                  <PlugZap className="h-4 w-4" />
                )}
                <span className="uppercase tracking-wider">{pid.replace("embeddr-", "")}</span>
                <Badge variant="secondary" className="h-4 px-1.5 text-[9px]">
                  {visibleEntries.length}
                </Badge>
              </div>
              <div className="space-y-1.5">
                {visibleEntries.map((panel: any) =>
                  renderPanelRow(pid, panel),
                )}
              </div>
            </div>
          );
        })}

        {/* Backend plugins */}
        {backendPlugins.length > 0 && (
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Backend Plugins
            </div>
            <div className="flex flex-wrap gap-1.5">
              {backendPlugins.map((p: any) => {
                const pid = p.id || p.name;
                const logoUrl = logos[pid];
                return (
                  <div
                    key={pid}
                    className="flex items-center gap-1.5 rounded border border-border px-2 py-1"
                  >
                    {logoUrl ? (
                      <img src={signUrl(logoUrl)} alt="" className="h-3.5 w-3.5 rounded-sm object-contain" />
                    ) : (
                      <Plug className="h-3 w-3 text-muted-foreground" />
                    )}
                    <span className="text-[10px]">{pid.replace("embeddr-", "")}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {plugins.length === 0 && (
          <div className="py-8 text-center text-xs text-muted-foreground">
            {pluginsQ.isLoading ? "Loading…" : "No plugins connected"}
          </div>
        )}
      </div>
    </ScrollArea>
  );
};

/* ── System Tab ── */

const SystemInfoTab: React.FC<{ api: EmbeddrAPI }> = ({ api }) => {
  const infoQ = useQuery({
    queryKey: ["system-info"],
    queryFn: () => fetchJson(api, "/system/info"),
    refetchInterval: 10_000,
  });
  const clientsQ = useQuery({
    queryKey: ["system-clients"],
    queryFn: () => fetchJson(api, "/system/debug/clients"),
    refetchInterval: 10_000,
  });
  const statsQ = useQuery({
    queryKey: ["system-stats"],
    queryFn: async () => {
      const [arts, execs] = await Promise.all([
        fetchJson(api, "/artifacts?limit=1&offset=0"),
        fetchJson(api, "/executions/active-count"),
      ]);
      return {
        artifacts: arts?.total ?? arts?.count ?? 0,
        activeJobs: execs?.count ?? 0,
      };
    },
    refetchInterval: 10_000,
  });
  const secQ = useQuery({
    queryKey: ["system-security"],
    queryFn: async () => {
      try {
        const [overview, operator] = await Promise.all([
          api.security?.overview?.(),
          api.security?.operatorProfile?.(),
        ]);
        return { user: (overview as any)?.current_user, operator };
      } catch {
        return { user: null, operator: null };
      }
    },
    staleTime: 60_000,
  });

  const info = infoQ.data || {};
  const petals = clientsQ.data?.petals || [];
  const stats = statsQ.data || { artifacts: 0, activeJobs: 0 };
  const userInfo = secQ.data?.user;
  const operatorInfo = secQ.data?.operator as any;

  return (
    <ScrollArea className="h-full">
      <div className="space-y-4 p-3">
        {/* Identity */}
        {(userInfo || operatorInfo) && (
          <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/20 px-3 py-2 text-xs">
            {userInfo && (
              <div className="flex items-center gap-1.5">
                <User className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="font-medium">{userInfo.display_name || userInfo.username}</span>
                {userInfo.is_admin && <Badge variant="secondary" className="h-4 px-1 text-[9px]">Admin</Badge>}
              </div>
            )}
            {userInfo && operatorInfo && <span className="text-muted-foreground/40">/</span>}
            {operatorInfo && (
              <div className="flex items-center gap-1.5">
                <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
                <span>{operatorInfo.display_name || operatorInfo.name || "Operator"}</span>
              </div>
            )}
          </div>
        )}

        {/* Stats */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-lg border border-border p-2.5 text-center">
            <Database className="mx-auto mb-1 h-4 w-4 text-muted-foreground" />
            <div className="text-lg font-bold">{stats.artifacts}</div>
            <div className="text-[10px] text-muted-foreground">artifacts</div>
          </div>
          <div className="rounded-lg border border-border p-2.5 text-center">
            <Activity className="mx-auto mb-1 h-4 w-4 text-muted-foreground" />
            <div className="text-lg font-bold">{stats.activeJobs}</div>
            <div className="text-[10px] text-muted-foreground">active jobs</div>
          </div>
          <div className="rounded-lg border border-border p-2.5 text-center">
            <Plug className="mx-auto mb-1 h-4 w-4 text-muted-foreground" />
            <div className="text-lg font-bold">{petals.length}</div>
            <div className="text-[10px] text-muted-foreground">petals</div>
          </div>
        </div>

        {/* Server */}
        <div className="rounded-lg border border-border p-3">
          <div className="mb-2 flex items-center gap-2">
            <Server className="h-4 w-4 text-primary" />
            <span className="text-xs font-semibold">Server</span>
            {info.version && <Badge variant="outline" className="text-[10px]">v{info.version}</Badge>}
          </div>
          <div className="grid grid-cols-2 gap-y-1 text-xs">
            <span className="text-muted-foreground">Name</span>
            <span className="font-mono">{info.name || "embeddr-server"}</span>
            <span className="text-muted-foreground">Auth</span>
            <span className="font-mono">{info.auth_mode || "open"}</span>
            <span className="text-muted-foreground">Capabilities</span>
            <span className="font-mono">{info.capabilities_count ?? "—"}</span>
          </div>
        </div>

        {/* Petals */}
        {petals.map((petal: any) => (
          <div key={petal.id || petal.name} className="rounded-lg border border-border p-3">
            <div className="mb-2 flex items-center gap-2">
              <Cpu className="h-4 w-4 text-primary" />
              <span className="text-xs font-semibold">{petal.name}</span>
              <span className="font-mono text-[10px] text-muted-foreground">{(petal.id || "").slice(0, 8)}</span>
              {(petal.active_jobs ?? 0) > 0 && (
                <Badge variant="secondary" className="text-[10px]">{petal.active_jobs} jobs</Badge>
              )}
            </div>
            <div className="mb-2">
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Plugins ({(petal.plugins || []).length})
              </div>
              <div className="flex flex-wrap gap-1">
                {(petal.plugins || []).map((p: string) => (
                  <Badge key={p} variant="secondary" className="text-[10px]">{p.replace("embeddr-", "")}</Badge>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Capabilities ({(petal.capabilities || []).length})
              </div>
              <div className="flex flex-wrap gap-1">
                {(petal.capabilities || []).map((c: string) => (
                  <Badge key={c} variant="outline" className="font-mono text-[10px]">
                    <Zap className="mr-0.5 h-2.5 w-2.5" />{c}
                  </Badge>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </ScrollArea>
  );
};

/* ── Config Tab ── */

/* ── Custom renderer hook — loads a plugin UMD and resolves a named component ── */

function usePluginComponent(
  api: EmbeddrAPI,
  pluginName: string | null,
  componentName: string | null,
): React.ComponentType<any> | null {
  const [Component, setComponent] = React.useState<React.ComponentType<any> | null>(null);

  // Fetch plugin manifests to find the UMD URL
  const pluginsQ = useQuery({
    queryKey: ["plugin-manifests"],
    queryFn: () => fetchJson(api, "/plugins"),
    staleTime: 60_000,
    enabled: !!pluginName && !!componentName,
  });

  React.useEffect(() => {
    if (!pluginName || !componentName || !pluginsQ.data) return;

    const plugins: any[] = Array.isArray(pluginsQ.data) ? pluginsQ.data : [];
    const manifest = plugins.find(
      (p: any) => p.id === pluginName || p.name === pluginName,
    );
    if (!manifest?.url) return;

    // Resolve the script URL (may be relative)
    const raw = (api.utils?.backendUrl || "").replace(/\/+$/, "");
    const base = raw.replace(/\/api(\/v\d+)?$/, "");
    const scriptUrl = manifest.url.startsWith("http")
      ? manifest.url
      : `${base}${manifest.url}`;

    const libName = pluginName.replace(/[^a-zA-Z0-9]/g, "_") + "Plugin";

    const tryResolve = (): boolean => {
      const lib = (window as any)[libName];
      if (!lib) return false;
      const candidate =
        lib[componentName] ||
        lib.default?.[componentName] ||
        null;
      if (candidate && (typeof candidate === "function" || candidate?.$$typeof)) {
        setComponent(() => candidate);
        return true;
      }
      return false;
    };

    // Already loaded?
    if (tryResolve()) return;

    // Load the UMD bundle
    const existing = document.querySelector(`script[src="${scriptUrl}"]`);
    if (existing) {
      // Script tag exists but component not ready — poll briefly
      let attempts = 0;
      const interval = setInterval(() => {
        if (tryResolve() || ++attempts > 30) clearInterval(interval);
      }, 100);
      return () => clearInterval(interval);
    }

    const script = document.createElement("script");
    script.src = scriptUrl;
    script.async = true;
    script.onload = () => {
      // Poll a few times — UMD may register async
      let attempts = 0;
      const interval = setInterval(() => {
        if (tryResolve() || ++attempts > 20) clearInterval(interval);
      }, 50);
    };
    document.body.appendChild(script);
  }, [pluginName, componentName, pluginsQ.data, api]);

  return Component;
}

const ConfigTab: React.FC<{ api: EmbeddrAPI; defaultPlugin?: string }> = ({
  api,
  defaultPlugin,
}) => {
  const [selectedPlugin, setSelectedPlugin] = React.useState<string | null>(
    defaultPlugin || null,
  );
  const [draft, setDraft] = React.useState<Record<string, any>>({});
  const [saving, setSaving] = React.useState(false);
  const [saveMsg, setSaveMsg] = React.useState<string | null>(null);

  const schemasQ = useQuery({
    queryKey: ["config-schemas"],
    queryFn: () => fetchJson(api, "/config/schemas"),
    staleTime: 30_000,
  });

  const logosQ = useQuery({
    queryKey: ["config-logos"],
    queryFn: async () => {
      try {
        const data = await fetchJson(api, "/plugins/logos");
        return (data?.logos || {}) as Record<string, string | null>;
      } catch {
        return {} as Record<string, string | null>;
      }
    },
    staleTime: 60_000,
  });
  const logos = logosQ.data || {};

  const signLogoUrl = (url: string) => {
    if (!url) return url;
    const key = api.utils?.getApiKey?.();
    if (!key) return url;
    const raw = (api.utils?.backendUrl || "").replace(/\/+$/, "");
    const base = raw.replace(/\/api(\/v\d+)?$/, "");
    try {
      const full = url.startsWith("/") ? `${base}${url}` : url;
      const parsed = new URL(full);
      parsed.searchParams.set("api_key", key);
      return parsed.toString();
    } catch {
      return url;
    }
  };

  const configQ = useQuery({
    queryKey: ["config-value", selectedPlugin],
    queryFn: () => selectedPlugin ? fetchJson(api, `/config/${selectedPlugin}`) : null,
    enabled: !!selectedPlugin,
    staleTime: 10_000,
  });

  // When config loads, reset draft
  React.useEffect(() => {
    if (configQ.data?.value) {
      setDraft({ ...configQ.data.value });
      setSaveMsg(null);
    }
  }, [configQ.data]);

  const schemas: any[] = Array.isArray(schemasQ.data) ? schemasQ.data : [];
  const currentSchema = configQ.data;
  const schemaProps = currentSchema?.schema?.properties || {};
  const uiHints = currentSchema?.ui || {};
  const widgets = uiHints.widgets || {};
  const fieldOrder = uiHints.order || Object.keys(schemaProps);
  const rendererName = currentSchema?.renderer || null;

  // Load custom renderer component if specified
  const CustomRenderer = usePluginComponent(api, selectedPlugin, rendererName);

  const handleSave = async () => {
    if (!selectedPlugin) return;
    setSaving(true);
    setSaveMsg(null);
    try {
      const raw = (api.utils?.backendUrl || "").replace(/\/+$/, "");
      const base = raw.replace(/\/api(\/v\d+)?$/, "");
      const url = base ? `${base}/api/v1/config/${selectedPlugin}` : `/api/v1/config/${selectedPlugin}`;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      const key = api.utils?.getApiKey?.();
      if (key) headers["X-API-Key"] = key;

      const res = await fetch(url, {
        method: "PUT",
        headers,
        credentials: "include",
        body: JSON.stringify({ value: draft }),
      });
      if (!res.ok) throw new Error(await res.text());
      setSaveMsg("Saved");
      configQ.refetch();
    } catch (e: any) {
      setSaveMsg(`Error: ${e?.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    if (configQ.data?.value) {
      setDraft({ ...configQ.data.value });
      setSaveMsg(null);
    }
  };

  const updateField = (key: string, value: any) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setSaveMsg(null);
  };

  // Schema-driven field renderer
  const renderField = (key: string) => {
    const prop = schemaProps[key];
    if (!prop) return null;
    const widget = widgets[key] || prop.type;
    const label = prop.title || key;
    const desc = prop.description || "";
    const value = draft[key];

    return (
      <div key={key} className="space-y-1">
        <label className="text-xs font-medium">{label}</label>
        {desc && <p className="text-[10px] text-muted-foreground">{desc}</p>}

        {widget === "password" ? (
          <Input
            type="password"
            className="h-8 font-mono text-xs"
            placeholder={value === null ? "(stored — leave blank to keep)" : ""}
            value={value === null ? "" : String(value ?? "")}
            onChange={(e) => updateField(key, e.target.value || null)}
          />
        ) : prop.type === "boolean" ? (
          <Button
            variant={value ? "secondary" : "outline"}
            size="sm"
            className="h-8 text-xs"
            onClick={() => updateField(key, !value)}
          >
            {value ? "Enabled" : "Disabled"}
          </Button>
        ) : prop.type === "integer" || prop.type === "number" ? (
          <Input
            type="number"
            className="h-8 font-mono text-xs"
            min={prop.minimum}
            max={prop.maximum}
            value={value ?? prop.default ?? ""}
            onChange={(e) => updateField(key, prop.type === "integer" ? parseInt(e.target.value) || 0 : parseFloat(e.target.value) || 0)}
          />
        ) : prop.enum ? (
          <select
            className="h-8 w-full rounded border border-border bg-background px-2 text-xs"
            value={String(value ?? "")}
            onChange={(e) => updateField(key, e.target.value)}
          >
            {prop.enum.map((opt: string) => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
        ) : (
          <Input
            className="h-8 text-xs"
            value={String(value ?? "")}
            onChange={(e) => updateField(key, e.target.value)}
          />
        )}
      </div>
    );
  };

  // List view
  if (!selectedPlugin) {
    return (
      <ScrollArea className="h-full">
        <div className="space-y-2 p-3">
          {schemas.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted-foreground">
              {schemasQ.isLoading ? "Loading…" : "No plugins have registered config schemas"}
            </div>
          ) : (
            schemas.map((s: any) => {
              const logoUrl = logos[s.plugin_name];
              return (
                <button
                  key={s.config_id}
                  className="flex w-full items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5 text-left transition-colors hover:bg-accent/40"
                  onClick={() => setSelectedPlugin(s.plugin_name)}
                >
                  {logoUrl ? (
                    <img
                      src={signLogoUrl(logoUrl)}
                      alt=""
                      className="h-5 w-5 shrink-0 rounded-sm object-contain"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display = "none";
                      }}
                    />
                  ) : (
                    <Settings2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{s.title || s.config_id}</div>
                    <div className="text-[10px] text-muted-foreground">{s.plugin_name}</div>
                    {s.description && (
                      <div className="mt-0.5 text-[10px] text-muted-foreground">{s.description}</div>
                    )}
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </button>
              );
            })
          )}
        </div>
      </ScrollArea>
    );
  }

  // Editor view — custom renderer or auto-generated form
  const dirty = JSON.stringify(draft) !== JSON.stringify(configQ.data?.value || {});

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <Button
          variant="ghost"
          size="sm"
          className="h-7 w-7 p-0"
          onClick={() => { setSelectedPlugin(null); setSaveMsg(null); }}
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold">{currentSchema?.title || selectedPlugin}</div>
          <div className="text-[10px] text-muted-foreground">{selectedPlugin}</div>
        </div>
      </div>
      {rendererName && CustomRenderer ? (
        /* Custom renderer — plugin provides its own config UI */
        <div className="min-h-0 flex-1 overflow-auto">
          <CustomRenderer
            api={api}
            pluginId={selectedPlugin}
            value={draft}
            effective={configQ.data?.value || {}}
            dirty={dirty}
            saving={saving}
            saveMsg={saveMsg}
            onChange={(newValue: Record<string, any>) => {
              setDraft(newValue);
              setSaveMsg(null);
            }}
            onSave={handleSave}
            onReset={handleReset}
          />
        </div>
      ) : (
        /* Auto-generated schema-driven form */
        <>
          <ScrollArea className="min-h-0 flex-1">
            <div className="space-y-4 p-3">
              {configQ.isLoading ? (
                <div className="flex justify-center py-8">
                  <Spinner className="h-4 w-4" />
                </div>
              ) : (
                fieldOrder
                  .filter((key: string) => schemaProps[key])
                  .map((key: string) => renderField(key))
              )}
            </div>
          </ScrollArea>
          <div className="flex shrink-0 items-center gap-2 border-t border-border px-3 py-2">
            <Button size="sm" className="h-8 text-xs" onClick={handleSave} disabled={saving}>
              {saving ? <Spinner className="mr-1 h-3 w-3" /> : null}
              Save
            </Button>
            <Button variant="outline" size="sm" className="h-8 text-xs" onClick={handleReset}>
              Reset
            </Button>
            {saveMsg && (
              <span className={`text-[11px] ${saveMsg.startsWith("Error") ? "text-destructive" : "text-green-600"}`}>
                {saveMsg}
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
};

/* ── Main ── */

export const SystemPanel: React.FC<SystemPanelProps> = ({
  api,
  defaultTab,
  defaultPluginConfig,
}) => {
  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-background">
      <Tabs defaultValue={defaultTab || "panels"} className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 border-b border-border bg-muted/30 px-2">
          <TabsList className="h-9 bg-transparent">
            <TabsTrigger value="panels" className="gap-1.5 text-xs">
              <LayoutGrid className="h-3 w-3" />
              Panels
            </TabsTrigger>
            <TabsTrigger value="config" className="gap-1.5 text-xs">
              <Sliders className="h-3 w-3" />
              Config
            </TabsTrigger>
            <TabsTrigger value="system" className="gap-1.5 text-xs">
              <Settings2 className="h-3 w-3" />
              System
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="panels" className="mt-0 min-h-0 flex-1">
          <PanelsTab api={api} />
        </TabsContent>
        <TabsContent value="config" className="mt-0 min-h-0 flex-1">
          <ConfigTab api={api} defaultPlugin={defaultPluginConfig} />
        </TabsContent>
        <TabsContent value="system" className="mt-0 min-h-0 flex-1">
          <SystemInfoTab api={api} />
        </TabsContent>
      </Tabs>
    </div>
  );
};
