import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import {
  Spinner,
  Button,
  Badge,
  ScrollArea,
  Input,
} from "@embeddr/react-ui/ui";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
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
  listRenderableCatalog,
  resolveRenderable,
  type RenderableCatalogEntry,
} from "@embeddr/react-ui/lib/renderables";
import {
  listReactiveContexts,
  resolveReactiveContext,
  type ReactiveRegistryEntry,
} from "@embeddr/react-ui/lib/reactive";
import {
  Terminal,
  Activity,
  Route,
  Users,
  Server,
  RefreshCw,
  Search,
  CheckCircle2,
  XCircle,
  Clock,
  Loader2,
  Cpu,
  Database,
  Plug,
  Sparkles,
  Hand,
} from "lucide-react";

interface DebugPanelProps {
  api: EmbeddrAPI;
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

function formatDate(iso: string): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

const statusIcon = (s: string) => {
  switch (s) {
    case "completed":
      return <CheckCircle2 className="h-3.5 w-3.5 text-green-500" />;
    case "failed":
      return <XCircle className="h-3.5 w-3.5 text-red-500" />;
    case "running":
      return <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-500" />;
    case "pending":
      return <Clock className="h-3.5 w-3.5 text-yellow-500" />;
    default:
      return <Clock className="h-3.5 w-3.5 text-muted-foreground" />;
  }
};

const statusColor = (s: string) => {
  switch (s) {
    case "completed":
      return "default" as const;
    case "failed":
      return "destructive" as const;
    case "running":
      return "secondary" as const;
    default:
      return "outline" as const;
  }
};

/* ── Executions Tab — Reactive Trace View ── */

interface TraceEvent {
  id: string;
  type: string;
  source: string;
  time: string;
  data: any;
}

const ExecutionsTab: React.FC<{ api: EmbeddrAPI }> = ({ api }) => {
  const [filter, setFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [liveEvents, setLiveEvents] = useState<TraceEvent[]>([]);
  const queryClient = useQueryClient();
  const scrollRef = useRef<HTMLDivElement>(null);

  const q = useQuery({
    queryKey: ["debug-executions"],
    queryFn: () => fetchJson(api, "/executions?limit=50"),
    refetchInterval: 10000,
  });

  // Subscribe to real-time WebSocket events for live updates
  useEffect(() => {
    const events = api?.events;
    if (!events?.on) return;

    const handler = (msg: any) => {
      const type = String(msg?.type || "");
      const source = String(msg?.source || "");
      const data = msg?.data || {};

      // Capture execution lifecycle events
      if (type.startsWith("execution.") || type.startsWith("execution:")) {
        queryClient.invalidateQueries({ queryKey: ["debug-executions"] });
      }

      // Capture all comfy events + execution events as trace items
      if (type.startsWith("comfy.") || type.startsWith("execution.") || type.startsWith("artifact.")) {
        const evt: TraceEvent = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type,
          source,
          time: new Date().toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" }),
          data,
        };
        setLiveEvents((prev) => {
          const next = [evt, ...prev];
          return next.length > 200 ? next.slice(0, 200) : next;
        });
      }
    };

    const unsub = events.on("websocket:message", handler);
    return () => {
      if (typeof unsub === "function") return unsub();
      events.off?.("websocket:message", handler);
    };
  }, [api, queryClient]);

  const executions = useMemo(() => {
    let list = Array.isArray(q.data) ? q.data : q.data?.items || [];
    if (statusFilter !== "all") {
      list = list.filter((e: any) => e.status === statusFilter);
    }
    if (filter) {
      const lc = filter.toLowerCase();
      list = list.filter(
        (e: any) =>
          (e.job_type || "").toLowerCase().includes(lc) ||
          (e.plugin_name || "").toLowerCase().includes(lc) ||
          (e.id || "").toLowerCase().includes(lc),
      );
    }
    // Sort: running first, then pending, then by created_at desc
    return [...list].sort((a: any, b: any) => {
      const order: Record<string, number> = { running: 0, pending: 1, completed: 2, failed: 3 };
      const oa = order[a.status] ?? 4, ob = order[b.status] ?? 4;
      if (oa !== ob) return oa - ob;
      return (b.created_at || "").localeCompare(a.created_at || "");
    });
  }, [q.data, statusFilter, filter]);

  const selectedExec = selectedId ? executions.find((e: any) => e.id === selectedId) : null;

  // Events related to the selected execution
  const relatedEvents = useMemo(() => {
    if (!selectedExec) return liveEvents;
    const promptId = selectedExec.inputs?.prompt_id;
    const execId = selectedExec.id;
    if (!promptId && !execId) return [];
    return liveEvents.filter((e) => {
      const d = e.data || {};
      return d.prompt_id === promptId || d.execution_id === execId || d.id === execId;
    });
  }, [selectedExec, liveEvents]);

  const duration = (exec: any) => {
    if (!exec.started_at) return "";
    const start = new Date(exec.started_at).getTime();
    const end = exec.finished_at ? new Date(exec.finished_at).getTime() : Date.now();
    const s = Math.round((end - start) / 1000);
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${s % 60}s`;
  };

  const eventTypeColor = (type: string) => {
    if (type.includes("complete") || type.includes("created")) return "text-green-400";
    if (type.includes("error") || type.includes("fail")) return "text-red-400";
    if (type.includes("start") || type.includes("executing")) return "text-blue-400";
    if (type.includes("progress") || type.includes("preview")) return "text-yellow-400";
    if (type.includes("status")) return "text-zinc-500";
    return "text-zinc-400";
  };

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <div className="relative flex-1">
          <Search className="absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
          <Input className="h-7 pl-7 text-xs" placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        {["all", "running", "completed", "failed"].map((s) => (
          <Button key={s} variant={statusFilter === s ? "secondary" : "ghost"} size="sm" className="h-7 text-[11px]" onClick={() => setStatusFilter(s)}>
            {s}
          </Button>
        ))}
        <Button variant="ghost" size="sm" className="h-7 text-[10px] text-muted-foreground" onClick={() => setLiveEvents([])}>
          clear
        </Button>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Left: Execution list */}
        <ScrollArea className="w-[45%] shrink-0 border-r border-border">
          <div className="divide-y divide-border">
            {executions.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                {q.isLoading ? <Spinner className="mx-auto h-4 w-4" /> : "No executions"}
              </div>
            ) : (
              executions.map((exec: any) => (
                <button
                  key={exec.id}
                  className={`flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-accent/50 ${
                    selectedId === exec.id ? "bg-accent" : ""
                  }`}
                  onClick={() => setSelectedId(selectedId === exec.id ? null : exec.id)}
                >
                  <div className="shrink-0">{statusIcon(exec.status)}</div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-[11px]">{exec.job_type || "—"}</div>
                    <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                      <span>{(exec.id || "").slice(0, 8)}</span>
                      {exec.status === "running" && <span className="text-blue-400">{duration(exec)}</span>}
                      {exec.status === "completed" && exec.started_at && (
                        <span className="text-green-500">{duration(exec)}</span>
                      )}
                      {exec.progress > 0 && exec.progress < 100 && (
                        <span className="text-yellow-400">{exec.progress}%</span>
                      )}
                    </div>
                  </div>
                  <Badge variant={statusColor(exec.status)} className="shrink-0 text-[10px]">
                    {exec.status}
                  </Badge>
                </button>
              ))
            )}
          </div>
        </ScrollArea>

        {/* Right: Trace / Event stream */}
        <div className="flex min-w-0 flex-1 flex-col">
          {selectedExec ? (
            <>
              {/* Selected execution header */}
              <div className="shrink-0 border-b border-border px-3 py-2">
                <div className="flex items-center gap-2">
                  {statusIcon(selectedExec.status)}
                  <span className="font-mono text-xs font-medium">{selectedExec.job_type}</span>
                  <Badge variant={statusColor(selectedExec.status)} className="text-[10px]">{selectedExec.status}</Badge>
                  {selectedExec.status === "running" && (
                    <span className="text-[10px] text-blue-400">{duration(selectedExec)}</span>
                  )}
                </div>
                {selectedExec.inputs && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {Object.entries(selectedExec.inputs).slice(0, 4).map(([k, v]: [string, any]) => (
                      <span key={k} className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
                        {k}: <span className="text-zinc-300">{String(v).slice(0, 30)}</span>
                      </span>
                    ))}
                  </div>
                )}
                {selectedExec.outputs && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {Object.entries(selectedExec.outputs).slice(0, 3).map(([k, v]: [string, any]) => (
                      <span key={k} className="rounded bg-green-900/30 px-1.5 py-0.5 text-[10px] text-green-400">
                        {k}: <span className="text-green-300">{typeof v === "object" ? JSON.stringify(v).slice(0, 40) : String(v).slice(0, 40)}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
              {/* Related events */}
              <ScrollArea className="min-h-0 flex-1">
                <div className="space-y-0.5 p-2">
                  {relatedEvents.length === 0 ? (
                    <div className="py-4 text-center text-[11px] text-muted-foreground">
                      No live events captured yet — run the workflow to see traces
                    </div>
                  ) : (
                    relatedEvents.map((evt) => (
                      <div key={evt.id} className="flex items-start gap-2 rounded px-2 py-1 text-[11px] hover:bg-accent/30">
                        <span className="shrink-0 font-mono text-[10px] text-zinc-600">{evt.time}</span>
                        <span className={`shrink-0 font-mono font-medium ${eventTypeColor(evt.type)}`}>
                          {evt.type.replace("comfy.", "").replace("artifact.", "art.")}
                        </span>
                        <span className="min-w-0 truncate text-zinc-500">
                          {evt.data?.prompt_id ? `[${String(evt.data.prompt_id).slice(0, 8)}] ` : ""}
                          {evt.data?.message || evt.data?.filename || evt.data?.node || ""}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </ScrollArea>
            </>
          ) : (
            /* All events stream when no execution selected */
            <ScrollArea className="min-h-0 flex-1" ref={scrollRef}>
              <div className="space-y-0.5 p-2">
                {liveEvents.length === 0 ? (
                  <div className="py-8 text-center text-[11px] text-muted-foreground">
                    Waiting for events…
                  </div>
                ) : (
                  liveEvents.map((evt) => (
                    <div key={evt.id} className="flex items-start gap-2 rounded px-2 py-1 text-[11px] hover:bg-accent/30">
                      <span className="shrink-0 font-mono text-[10px] text-zinc-600">{evt.time}</span>
                      <span className={`shrink-0 font-mono font-medium ${eventTypeColor(evt.type)}`}>
                        {evt.type}
                      </span>
                      <span className="shrink-0 text-zinc-600">{evt.source}</span>
                      <span className="min-w-0 truncate text-zinc-500">
                        {evt.data?.prompt_id ? `[${String(evt.data.prompt_id).slice(0, 8)}]` : ""}
                        {evt.data?.message || evt.data?.filename || ""}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </ScrollArea>
          )}
        </div>
      </div>
    </div>
  );
};

/* ── Routes Tab ── */

const RoutesTab: React.FC<{ api: EmbeddrAPI }> = ({ api }) => {
  const [filter, setFilter] = useState("");

  const q = useQuery({
    queryKey: ["debug-routes"],
    queryFn: () => fetchJson(api, "/system/routes"),
    staleTime: 120_000,
  });

  const routes = useMemo(() => {
    const list = q.data?.routes || [];
    if (!filter) return list;
    const lc = filter.toLowerCase();
    return list.filter((r: any) => r.path?.toLowerCase().includes(lc));
  }, [q.data, filter]);

  const methodColor = (m: string) => {
    switch (m) {
      case "GET":
        return "default" as const;
      case "POST":
        return "secondary" as const;
      case "PUT":
        return "outline" as const;
      case "DELETE":
        return "destructive" as const;
      default:
        return "outline" as const;
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <div className="relative flex-1">
          <Search className="absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-7 pl-7 text-xs"
            placeholder="Filter routes…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
        <Badge variant="outline" className="text-[10px]">
          {routes.length} routes
        </Badge>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <Table>
          <TableHeader>
            <TableRow className="text-[11px]">
              <TableHead className="w-24">Method</TableHead>
              <TableHead>Path</TableHead>
              <TableHead>Tags</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {routes.map((route: any, i: number) => (
              <TableRow key={i} className="text-xs">
                <TableCell className="space-x-1">
                  {(route.methods || []).map((m: string) => (
                    <Badge key={m} variant={methodColor(m)} className="text-[10px]">
                      {m}
                    </Badge>
                  ))}
                </TableCell>
                <TableCell className="font-mono text-[11px]">{route.path}</TableCell>
                <TableCell className="space-x-1">
                  {(route.tags || []).map((t: string) => (
                    <Badge key={t} variant="outline" className="text-[10px]">
                      {t}
                    </Badge>
                  ))}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ScrollArea>
    </div>
  );
};

/* ── Clients Tab ── */

const ClientsTab: React.FC<{ api: EmbeddrAPI }> = ({ api }) => {
  const q = useQuery({
    queryKey: ["debug-clients"],
    queryFn: () => fetchJson(api, "/system/debug/clients"),
    refetchInterval: 5000,
  });

  const sessions = q.data?.sessions || [];
  const petals = q.data?.petals || [];

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <Users className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="text-xs font-medium">Sessions</span>
        <Badge variant="outline" className="text-[10px]">{sessions.length}</Badge>
        <span className="mx-2 text-border">|</span>
        <Plug className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="text-xs font-medium">Petals</span>
        <Badge variant="outline" className="text-[10px]">{petals.length}</Badge>
        <div className="flex-1" />
        <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => q.refetch()}>
          <RefreshCw className="h-3 w-3" />
        </Button>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-3 p-3">
          {/* Petals */}
          {petals.map((p: any) => (
            <div key={p.id || p.name} className="rounded-lg border border-border bg-muted/20 p-3">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-primary" />
                <span className="text-xs font-semibold">{p.name}</span>
                <Badge variant="secondary" className="text-[10px]">petal</Badge>
                <span className="text-[10px] text-muted-foreground">{(p.id || "").slice(0, 8)}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {(p.plugins || []).map((pl: string) => (
                  <Badge key={pl} variant="outline" className="text-[10px]">{pl}</Badge>
                ))}
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {(p.capabilities || []).map((c: string) => (
                  <Badge key={c} variant="secondary" className="text-[10px]">{c}</Badge>
                ))}
              </div>
              <div className="mt-1 text-[10px] text-muted-foreground">
                active jobs: {p.active_jobs ?? 0} / {p.max_concurrent_jobs ?? "?"}
                {p.http_url && <> &middot; {p.http_url}</>}
              </div>
            </div>
          ))}

          {/* Sessions */}
          {sessions.map((s: any) => (
            <div key={s.client_id} className="flex items-center gap-3 rounded-md border border-border px-3 py-2">
              <Users className="h-3.5 w-3.5 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium">{s.username || "anonymous"}</div>
                <div className="text-[10px] text-muted-foreground font-mono">
                  {(s.client_id || "").slice(0, 12)}
                  {s.operator_id && <> &middot; op:{s.operator_id.slice(0, 8)}</>}
                </div>
              </div>
              {s.is_admin && <Badge variant="secondary" className="text-[10px]">admin</Badge>}
            </div>
          ))}

          {sessions.length === 0 && petals.length === 0 && (
            <div className="py-8 text-center text-xs text-muted-foreground">
              {q.isLoading ? <Spinner className="mx-auto h-4 w-4" /> : "No connections"}
            </div>
          )}
        </div>
      </ScrollArea>
    </div>
  );
};

/* ── System Tab ── */

const SystemTab: React.FC<{ api: EmbeddrAPI }> = ({ api }) => {
  const infoQ = useQuery({
    queryKey: ["debug-system-info"],
    queryFn: () => fetchJson(api, "/system/info"),
    staleTime: 30_000,
  });

  const typesQ = useQuery({
    queryKey: ["debug-types"],
    queryFn: () => fetchJson(api, "/types/summary"),
    staleTime: 30_000,
  });

  const info = infoQ.data || {};
  const types = typesQ.data?.types || [];
  const totalArtifacts = typesQ.data?.total_artifacts ?? 0;

  return (
    <ScrollArea className="h-full">
      <div className="space-y-4 p-3">
        {/* Server info */}
        <div className="rounded-lg border border-border bg-muted/20 p-3">
          <div className="flex items-center gap-2 mb-2">
            <Server className="h-4 w-4 text-primary" />
            <span className="text-xs font-semibold">Server</span>
          </div>
          <div className="grid grid-cols-2 gap-y-1 text-xs">
            <span className="text-muted-foreground">Name</span>
            <span className="font-mono">{info.name || "—"}</span>
            <span className="text-muted-foreground">Version</span>
            <span className="font-mono">{info.version || "—"}</span>
            <span className="text-muted-foreground">Auth mode</span>
            <span className="font-mono">{info.auth_mode || "—"}</span>
            <span className="text-muted-foreground">Petals</span>
            <span className="font-mono">{info.petals_connected ?? "—"}</span>
            <span className="text-muted-foreground">Capabilities</span>
            <span className="font-mono">{info.capabilities_count ?? "—"}</span>
          </div>
        </div>

        {/* Type ontology */}
        <div className="rounded-lg border border-border bg-muted/20 p-3">
          <div className="flex items-center gap-2 mb-2">
            <Database className="h-4 w-4 text-primary" />
            <span className="text-xs font-semibold">Type Ontology</span>
            <Badge variant="outline" className="text-[10px]">{totalArtifacts} artifacts</Badge>
          </div>
          <div className="space-y-1">
            {types.map((t: any) => (
              <div key={t.name} className="flex items-center gap-2 text-xs">
                <span className="font-mono font-medium">{t.name}</span>
                {t.parent_name && (
                  <span className="text-[10px] text-muted-foreground">← {t.parent_name}</span>
                )}
                <div className="flex-1" />
                <span className="tabular-nums text-[10px] text-muted-foreground">
                  {t.artifact_count}
                </span>
              </div>
            ))}
            {types.length === 0 && (
              <div className="text-xs text-muted-foreground">No types registered</div>
            )}
          </div>
        </div>

        {/* Capabilities */}
        {info.capabilities && (
          <div className="rounded-lg border border-border bg-muted/20 p-3">
            <div className="flex items-center gap-2 mb-2">
              <Activity className="h-4 w-4 text-primary" />
              <span className="text-xs font-semibold">Capabilities</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {(info.capabilities || []).map((c: string) => (
                <Badge key={c} variant="secondary" className="text-[10px]">{c}</Badge>
              ))}
            </div>
          </div>
        )}
      </div>
    </ScrollArea>
  );
};

/* ── Main Panel ── */

/* ── Renderables Tab ── */

const toneClass = (tone?: string) => {
  if (tone === "warning") return "bg-amber-500/10 text-amber-500/80";
  if (tone === "brand") return "bg-primary/15 text-primary";
  if (tone === "accent") return "bg-blue-500/10 text-blue-500/80";
  return "bg-muted/40 text-muted-foreground";
};

const RenderablesTab: React.FC<{ api: EmbeddrAPI }> = ({ api }) => {
  const [renderables, setRenderables] = useState<RenderableCatalogEntry[]>([]);
  const [contexts, setContexts] = useState<ReactiveRegistryEntry[]>([]);
  const [tick, setTick] = useState(0);
  const [testUri, setTestUri] = useState("embeddr://reactive/comfyui/latest");
  const [testType, setTestType] = useState("");

  // Refresh snapshots: both registries are populated asynchronously
  // (UMD bundles stream in after manifest load), so poll for a short
  // window after mount and on manual refresh.
  useEffect(() => {
    const snap = () => {
      setRenderables(listRenderableCatalog());
      setContexts(listReactiveContexts() as ReactiveRegistryEntry[]);
    };
    snap();
    const interval = setInterval(snap, 1500);
    return () => clearInterval(interval);
  }, [tick]);

  const backendBase = useMemo(() => {
    const raw = (api.utils?.backendUrl || "").replace(/\/+$/, "");
    return raw.replace(/\/api(\/v\d+)?$/, "");
  }, [api]);

  const resolveLogoUrl = useCallback(
    (logoUrl?: string) => {
      if (!logoUrl) return undefined;
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(logoUrl)) return logoUrl;
      return `${backendBase}${logoUrl.startsWith("/") ? "" : "/"}${logoUrl}`;
    },
    [backendBase],
  );

  const testItem = useMemo(
    () => ({
      url: testUri || undefined,
      type: testType || undefined,
    }),
    [testUri, testType],
  );

  const matchedRenderable = useMemo(
    () => resolveRenderable(testItem, { api }),
    [testItem, api],
  );
  const matchedContext = useMemo(
    () =>
      resolveReactiveContext({
        type: testType,
        url: testUri,
        artifactType: testType,
      }),
    [testType, testUri],
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Toolbar */}
      <div className="flex shrink-0 items-center gap-2 border-b border-border bg-muted/20 px-3 py-2">
        <Badge variant="outline" className="text-[10px]">
          {renderables.length} renderables
        </Badge>
        <Badge variant="outline" className="text-[10px]">
          {contexts.length} reactive contexts
        </Badge>
        <div className="flex-1" />
        <Button
          size="sm"
          variant="ghost"
          className="h-7 gap-1 text-[11px]"
          onClick={() => setTick((n) => n + 1)}
        >
          <RefreshCw className="h-3 w-3" />
          Refresh
        </Button>
      </div>

      {/* URI tester */}
      <div className="shrink-0 border-b border-border bg-background/50 px-3 py-2">
        <div className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">
          URI / type tester
        </div>
        <div className="flex items-center gap-2">
          <Input
            placeholder="embeddr://reactive/comfyui/latest"
            value={testUri}
            onChange={(e) => setTestUri(e.target.value)}
            className="h-7 flex-1 font-mono text-[11px]"
          />
          <Input
            placeholder="item.type (optional)"
            value={testType}
            onChange={(e) => setTestType(e.target.value)}
            className="h-7 w-40 font-mono text-[11px]"
          />
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded border border-border bg-muted/30 p-2">
            <div className="mb-1 flex items-center gap-1 text-[10px] font-medium uppercase text-muted-foreground">
              <Sparkles className="h-3 w-3" />
              Matched renderable
            </div>
            {matchedRenderable ? (
              <div>
                <div className="font-mono text-[11px]">
                  {matchedRenderable.id}
                </div>
                <div className="text-[10px] text-muted-foreground">
                  priority {matchedRenderable.priority ?? 0}
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-muted-foreground">
                No match
              </div>
            )}
          </div>
          <div className="rounded border border-border bg-muted/30 p-2">
            <div className="mb-1 flex items-center gap-1 text-[10px] font-medium uppercase text-muted-foreground">
              <Activity className="h-3 w-3" />
              Matched reactive context
            </div>
            {matchedContext ? (
              <div>
                <div className="font-mono text-[11px]">
                  {matchedContext.match.urlPrefix ||
                    matchedContext.match.type ||
                    "—"}
                </div>
                <div className="text-[10px] text-muted-foreground">
                  {matchedContext.config.types?.length ?? 0} event types ·{" "}
                  {matchedContext.presentation?.label || "no presentation"}
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-muted-foreground">
                No match
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Registries — split pane */}
      <div className="flex min-h-0 flex-1">
        {/* Renderables list */}
        <ScrollArea className="h-full w-1/2 border-r border-border">
          <div className="px-3 py-2">
            <div className="mb-2 text-[10px] uppercase tracking-wide text-muted-foreground">
              Renderable registry
            </div>
            {renderables.length === 0 ? (
              <div className="py-8 text-center text-[11px] text-muted-foreground">
                No renderables registered yet
              </div>
            ) : (
              <div className="space-y-1.5">
                {renderables.map((r) => (
                  <div
                    key={r.id}
                    className="rounded border border-border bg-card/50 p-2 text-[11px]"
                  >
                    <div className="flex items-center gap-2">
                      <div className="font-mono text-[11px] font-medium">
                        {r.id}
                      </div>
                      {r.hasRenderer ? (
                        <Badge
                          variant="secondary"
                          className="h-4 px-1 text-[9px]"
                        >
                          live
                        </Badge>
                      ) : (
                        <Badge
                          variant="outline"
                          className="h-4 px-1 text-[9px]"
                        >
                          meta only
                        </Badge>
                      )}
                    </div>
                    {r.plugin && (
                      <div className="mt-0.5 text-[10px] text-muted-foreground">
                        plugin: <span className="font-mono">{r.plugin}</span>
                      </div>
                    )}
                    <div className="mt-0.5 text-[10px] text-muted-foreground">
                      match:{" "}
                      <span className="font-mono">
                        {r.match?.type && `type=${r.match.type}`}
                        {r.match?.type && r.match?.urlPrefix && " · "}
                        {r.match?.urlPrefix &&
                          `urlPrefix=${r.match.urlPrefix}`}
                        {!r.match?.type && !r.match?.urlPrefix && "—"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </ScrollArea>

        {/* Reactive contexts list */}
        <ScrollArea className="h-full w-1/2">
          <div className="px-3 py-2">
            <div className="mb-2 text-[10px] uppercase tracking-wide text-muted-foreground">
              Reactive contexts
            </div>
            {contexts.length === 0 ? (
              <div className="py-8 text-center text-[11px] text-muted-foreground">
                No reactive contexts registered yet
              </div>
            ) : (
              <div className="space-y-1.5">
                {contexts.map((ctx, idx) => {
                  const logoUrl = resolveLogoUrl(ctx.presentation?.logoUrl);
                  const matchKey =
                    ctx.match.urlPrefix ||
                    ctx.match.type ||
                    ctx.match.artifactType ||
                    `context-${idx}`;
                  return (
                    <div
                      key={`${matchKey}-${idx}`}
                      className="rounded border border-border bg-card/50 p-2 text-[11px]"
                    >
                      <div className="flex items-center gap-2">
                        {logoUrl ? (
                          <img
                            src={logoUrl}
                            alt={ctx.presentation?.label || "logo"}
                            className="h-4 w-4 rounded"
                          />
                        ) : (
                          <div
                            className={`flex h-4 w-4 items-center justify-center rounded text-[9px] font-bold ${toneClass(
                              ctx.presentation?.tone,
                            )}`}
                          >
                            {(ctx.presentation?.shortLabel || "R").charAt(0)}
                          </div>
                        )}
                        <div className="font-mono text-[11px] font-medium">
                          {ctx.presentation?.label || "(no label)"}
                        </div>
                      </div>
                      <div className="mt-0.5 text-[10px] text-muted-foreground">
                        match:{" "}
                        <span className="font-mono">
                          {ctx.match.type && `type=${ctx.match.type}`}
                          {ctx.match.type && ctx.match.urlPrefix && " · "}
                          {ctx.match.urlPrefix &&
                            `urlPrefix=${ctx.match.urlPrefix}`}
                          {!ctx.match.type && !ctx.match.urlPrefix && "—"}
                        </span>
                      </div>
                      <div className="mt-1 grid grid-cols-3 gap-1 text-[10px] text-muted-foreground">
                        <div>
                          events:{" "}
                          <span className="font-mono text-foreground">
                            {ctx.config.types?.length ?? 0}
                          </span>
                        </div>
                        <div>
                          done:{" "}
                          <span className="font-mono text-foreground">
                            {ctx.config.doneTypes?.length ?? 0}
                          </span>
                        </div>
                        <div>
                          error:{" "}
                          <span className="font-mono text-foreground">
                            {ctx.config.errorTypes?.length ?? 0}
                          </span>
                        </div>
                      </div>
                      {Array.isArray(ctx.config.source) &&
                        ctx.config.source.length > 0 && (
                          <div className="mt-0.5 truncate text-[10px] text-muted-foreground">
                            sources:{" "}
                            <span className="font-mono">
                              {ctx.config.source.join(", ")}
                            </span>
                          </div>
                        )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </ScrollArea>
      </div>
    </div>
  );
};

// ── Drag-and-Drop inspector ──────────────────────────────────────
// Drop anything (artifact, image URL, internal payload) here and see the
// raw DataTransfer keys, the parsed JSON payload (if any), and what the
// artifact resolver returns. Ported from old plugins/core/embeddr-core debug.

const DnDTab: React.FC<{ api: EmbeddrAPI }> = ({ api }) => {
  const [dropPayload, setDropPayload] = React.useState<any>(null);
  const [rawTypes, setRawTypes] = React.useState<Record<string, string>>({});
  const [resolved, setResolved] = React.useState<any>(null);
  const [dropError, setDropError] = React.useState<string | null>(null);

  const handleDrop = React.useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault();
      setDropError(null);
      setResolved(null);

      // Capture every DataTransfer type — raw key -> raw string value.
      const types: Record<string, string> = {};
      try {
        for (const t of Array.from(e.dataTransfer.types as ReadonlyArray<string>)) {
          try {
            types[t] = e.dataTransfer.getData(t);
          } catch {
            types[t] = "(unreadable)";
          }
        }
      } catch {
        // no-op
      }
      setRawTypes(types);

      // Parse each key as JSON when possible. Show the FULL map so callers
      // can see exactly which keys carry which data — MediaFrame typically
      // reads multiple keys to figure out what was dropped.
      const parsedByKey: Record<string, any> = {};
      for (const key of Object.keys(types)) {
        const value = types[key];
        if (!value) {
          parsedByKey[key] = null;
          continue;
        }
        try {
          parsedByKey[key] = JSON.parse(value);
        } catch {
          parsedByKey[key] = value; // raw string
        }
      }
      setDropPayload(parsedByKey);

      // Mirror MediaFrame's path: pull a candidate URL/URI from the payload
      // and pass it to embeddr-core.resource.resolve. That's the Lotus call
      // that expands stash galleries into items, resolves stash:// URIs to
      // http(s), etc. — the rich resolution MediaFrame relies on.
      let candidateUrl: string | null = null;
      let candidateId: string | null = null;
      for (const v of Object.values(parsedByKey)) {
        if (!v) continue;
        if (typeof v === "string") {
          if (!candidateUrl) candidateUrl = v;
          continue;
        }
        if (typeof v === "object") {
          candidateUrl =
            candidateUrl ||
            v.url ||
            v.uri ||
            v.content_url ||
            v.previewUrl ||
            null;
          candidateId =
            candidateId ||
            v.id ||
            v.artifactId ||
            v.artifact_id ||
            null;
        }
      }

      const trace: Record<string, any> = { candidateUrl, candidateId };

      // 1) Lotus resource.resolve — this is what MediaFrame actually uses.
      if (candidateUrl && (api as any)?.lotus?.invoke) {
        try {
          const out = await (api as any).lotus.invoke(
            "embeddr-core.resource.resolve",
            { url: candidateUrl, hint_type: undefined },
          );
          trace["lotus:embeddr-core.resource.resolve"] = out;
        } catch (err: any) {
          trace["lotus:embeddr-core.resource.resolve.error"] =
            err?.message || String(err);
        }
      }

      // 2) Direct artifact lookup (only if id looks like a UUID — avoids
      // the invalid_input error you saw earlier for non-UUID payloads).
      const looksLikeUuid = (s: string) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          s,
        );
      if (candidateId && looksLikeUuid(String(candidateId))) {
        try {
          const art = await api.artifacts.get(String(candidateId));
          trace["api.artifacts.get"] = art;
        } catch (err: any) {
          trace["api.artifacts.get.error"] = err?.message || String(err);
        }
      }

      setResolved(trace);
    },
    [api],
  );

  return (
    <div className="h-full overflow-auto p-3 space-y-3">
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        className="rounded-md border border-dashed border-border bg-muted/20 p-8 text-center text-xs text-muted-foreground"
      >
        Drop here — drag any artifact, image URL, or internal payload
      </div>
      {dropError && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {dropError}
        </div>
      )}
      <div>
        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
          DataTransfer types
        </div>
        <pre className="text-[11px] whitespace-pre-wrap break-all bg-muted/30 rounded-md p-2 max-h-48 overflow-auto">
          {Object.keys(rawTypes).length
            ? JSON.stringify(rawTypes, null, 2)
            : "(nothing dropped yet)"}
        </pre>
      </div>
      <div>
        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
          Parsed payload
        </div>
        <pre className="text-[11px] whitespace-pre-wrap break-all bg-muted/30 rounded-md p-2 max-h-48 overflow-auto">
          {JSON.stringify(dropPayload ?? null, null, 2)}
        </pre>
      </div>
      <div>
        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
          Resolved (artifact lookup or URI passthrough)
        </div>
        <pre className="text-[11px] whitespace-pre-wrap break-all bg-muted/30 rounded-md p-2 max-h-96 overflow-auto">
          {JSON.stringify(resolved ?? null, null, 2)}
        </pre>
      </div>
    </div>
  );
};

export const DebugPanel: React.FC<DebugPanelProps> = ({ api }) => {
  return (
    <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
      <Tabs defaultValue="executions" className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 border-b border-border bg-muted/30 px-2">
          <TabsList className="h-9 bg-transparent">
            <TabsTrigger value="executions" className="gap-1.5 text-xs">
              <Activity className="h-3 w-3" />
              Executions
            </TabsTrigger>
            <TabsTrigger value="clients" className="gap-1.5 text-xs">
              <Users className="h-3 w-3" />
              Clients
            </TabsTrigger>
            <TabsTrigger value="routes" className="gap-1.5 text-xs">
              <Route className="h-3 w-3" />
              Routes
            </TabsTrigger>
            <TabsTrigger value="system" className="gap-1.5 text-xs">
              <Server className="h-3 w-3" />
              System
            </TabsTrigger>
            <TabsTrigger value="renderables" className="gap-1.5 text-xs">
              <Sparkles className="h-3 w-3" />
              Renderables
            </TabsTrigger>
            <TabsTrigger value="dnd" className="gap-1.5 text-xs">
              <Hand className="h-3 w-3" />
              DnD
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="executions" className="mt-0 min-h-0 flex-1">
          <ExecutionsTab api={api} />
        </TabsContent>
        <TabsContent value="clients" className="mt-0 min-h-0 flex-1">
          <ClientsTab api={api} />
        </TabsContent>
        <TabsContent value="routes" className="mt-0 min-h-0 flex-1">
          <RoutesTab api={api} />
        </TabsContent>
        <TabsContent value="system" className="mt-0 min-h-0 flex-1">
          <SystemTab api={api} />
        </TabsContent>
        <TabsContent value="renderables" className="mt-0 min-h-0 flex-1">
          <RenderablesTab api={api} />
        </TabsContent>
        <TabsContent value="dnd" className="mt-0 min-h-0 flex-1">
          <DnDTab api={api} />
        </TabsContent>
      </Tabs>
    </div>
  );
};
