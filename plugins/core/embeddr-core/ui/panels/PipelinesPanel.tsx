import React, { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import {
  Badge,
  Button,
  Input,
  ScrollArea,
  Spinner,
  Switch,
} from "@embeddr/react-ui/ui";
import { Plus, Trash2, Zap, Link2, RefreshCw, ChevronDown, ChevronRight } from "lucide-react";

interface PipelinesPanelProps {
  api: EmbeddrAPI;
}

function fetchJson(api: EmbeddrAPI, path: string) {
  const raw = (api.utils?.backendUrl || "").replace(/\/+$/, "");
  const base = raw.replace(/\/api(\/v\d+)?$/, "");
  const url = base ? `${base}/api/v1${path}` : `/api/v1${path}`;
  const headers: Record<string, string> = {};
  const key = api.utils?.getApiKey?.();
  if (key) headers["X-API-Key"] = key;
  return fetch(url, { headers, credentials: "include" }).then((r) => r.json());
}

function postJson(api: EmbeddrAPI, path: string, body: any) {
  const raw = (api.utils?.backendUrl || "").replace(/\/+$/, "");
  const base = raw.replace(/\/api(\/v\d+)?$/, "");
  const url = base ? `${base}/api/v1${path}` : `/api/v1${path}`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const key = api.utils?.getApiKey?.();
  if (key) headers["X-API-Key"] = key;
  return fetch(url, { method: "POST", headers, credentials: "include", body: JSON.stringify(body) }).then((r) => r.json());
}

function putJson(api: EmbeddrAPI, path: string, body: any) {
  const raw = (api.utils?.backendUrl || "").replace(/\/+$/, "");
  const base = raw.replace(/\/api(\/v\d+)?$/, "");
  const url = base ? `${base}/api/v1${path}` : `/api/v1${path}`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const key = api.utils?.getApiKey?.();
  if (key) headers["X-API-Key"] = key;
  return fetch(url, { method: "PUT", headers, credentials: "include", body: JSON.stringify(body) }).then((r) => r.json());
}

function deleteJson(api: EmbeddrAPI, path: string) {
  const raw = (api.utils?.backendUrl || "").replace(/\/+$/, "");
  const base = raw.replace(/\/api(\/v\d+)?$/, "");
  const url = base ? `${base}/api/v1${path}` : `/api/v1${path}`;
  const headers: Record<string, string> = {};
  const key = api.utils?.getApiKey?.();
  if (key) headers["X-API-Key"] = key;
  return fetch(url, { method: "DELETE", headers, credentials: "include" }).then((r) => r.json());
}

// Baseline generic types that don't belong to any specific plugin.
// Plugin-specific types (image:comfyui, stash:scene, etc.) are fetched
// live from /types/summary so suggestions reflect the installed plugin set
// rather than hardcoding the assumed plugin universe into core.
const GENERIC_TYPE_SUGGESTIONS = [
  "image", "image:*", "video", "video:*",
  "audio", "text", "document", "entity", "collection",
];

// ── Trigger Rule Card ──

const TriggerRuleCard: React.FC<{
  rule: any;
  api: EmbeddrAPI;
  onUpdate: () => void;
}> = ({ rule, api, onUpdate }) => {
  const [expanded, setExpanded] = useState(false);
  const [editingFilter, setEditingFilter] = useState(false);
  const [filterText, setFilterText] = useState("");

  const typeFilter: string[] = rule.type_filter || [];

  // Live type suggestions: generic baseline + whatever plugins have declared.
  // Falls back to just generics if the types API is unavailable.
  const typesQ = useQuery({
    queryKey: ["types-summary"],
    queryFn: () => fetchJson(api, "/types/summary"),
    staleTime: 60_000,
  });
  const liveTypes: string[] = Array.isArray(typesQ.data?.types)
    ? typesQ.data.types.map((t: any) => String(t?.name || "")).filter(Boolean)
    : [];
  const suggestions = Array.from(
    new Set<string>([...GENERIC_TYPE_SUGGESTIONS, ...liveTypes]),
  );

  const handleToggle = async (enabled: boolean) => {
    await putJson(api, `/triggers/${rule.id}`, { enabled });
    onUpdate();
  };

  const handleAddType = async (type: string) => {
    if (!type.trim() || typeFilter.includes(type.trim())) return;
    const newFilter = [...typeFilter, type.trim()];
    await putJson(api, `/triggers/${rule.id}`, { type_filter: newFilter });
    setFilterText("");
    onUpdate();
  };

  const handleRemoveType = async (type: string) => {
    const newFilter = typeFilter.filter((t: string) => t !== type);
    await putJson(api, `/triggers/${rule.id}`, { type_filter: newFilter });
    onUpdate();
  };

  const handleDelete = async () => {
    await deleteJson(api, `/triggers/${rule.id}`);
    onUpdate();
  };

  return (
    <div className={`border rounded-lg p-3 transition-colors ${rule.enabled ? "border-border bg-card" : "border-border/40 bg-muted/30 opacity-60"}`}>
      {/* Header: toggle + expand */}
      <div className="flex items-center gap-2">
        <Switch checked={rule.enabled} onCheckedChange={handleToggle} className="shrink-0" />
        <button onClick={() => setExpanded(!expanded)} className="flex-1 min-w-0 text-left">
          {/* Flow description: When [types] are created → run [capability] */}
          <div className="text-xs">
            <span className="text-muted-foreground">When </span>
            {typeFilter.length > 0 ? (
              <span className="text-foreground font-medium">{typeFilter.join(", ")}</span>
            ) : (
              <span className="text-foreground font-medium">any artifact</span>
            )}
            <span className="text-muted-foreground"> is created → run </span>
            <span className="font-mono text-foreground font-medium">{rule.capability}</span>
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <Badge variant="outline" className="text-[9px]">{rule.resource_class}</Badge>
            {rule.source_plugin && (
              <span className="text-[9px] text-muted-foreground">from {rule.source_plugin}</span>
            )}
          </div>
        </button>
        <span className="text-muted-foreground shrink-0">
          {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </span>
      </div>

      {/* Type filter badges (always visible, clickable when expanded) */}
      <div className="flex flex-wrap gap-1 mt-2 pl-10">
        {typeFilter.map((t: string) => (
          <Badge
            key={t}
            variant="secondary"
            className={`text-[10px] ${expanded ? "cursor-pointer hover:bg-destructive/20 group" : ""}`}
            onClick={() => expanded && handleRemoveType(t)}
          >
            {t}
            {expanded && <span className="ml-1 opacity-0 group-hover:opacity-100">×</span>}
          </Badge>
        ))}
        {typeFilter.length === 0 && (
          <span className="text-[10px] text-muted-foreground italic">all types (no filter)</span>
        )}
      </div>

      {/* Expanded: edit type filter + delete */}
      {expanded && (
        <div className="mt-3 pl-6 space-y-2 border-t border-border/30 pt-2">
          <div className="flex items-center gap-2">
            <Input
              className="h-7 text-xs flex-1"
              placeholder="Add type filter (e.g. stash:performer)..."
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleAddType(filterText);
              }}
            />
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => handleAddType(filterText)}>
              Add
            </Button>
          </div>
          <div className="flex flex-wrap gap-1">
            {suggestions.filter((t) => !typeFilter.includes(t)).slice(0, 8).map((t) => (
              <button
                key={t}
                className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200"
                onClick={() => handleAddType(t)}
              >
                + {t}
              </button>
            ))}
          </div>
          <div className="flex justify-between items-center pt-1">
            <span className="text-[10px] text-muted-foreground">
              {rule.created_by === "user" ? "User-created" : `Seeded by ${rule.created_by || "system"}`}
            </span>
            <Button size="sm" variant="ghost" className="h-6 text-[10px] text-destructive hover:text-destructive" onClick={handleDelete}>
              <Trash2 className="w-3 h-3 mr-1" /> Delete
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};

// ── Chain Rule Card ──

const ChainRuleCard: React.FC<{ chain: any }> = ({ chain }) => (
  <div className={`flex items-center gap-2 px-3 py-2 border rounded-lg ${chain.enabled ? "border-border" : "border-border/40 opacity-60"}`}>
    <Link2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
    <div className="text-xs min-w-0">
      <span className="text-muted-foreground">After </span>
      <span className="font-mono font-medium">{chain.after_capability}</span>
      <span className="text-muted-foreground"> completes → run </span>
      <span className="font-mono font-medium">{chain.capability}</span>
    </div>
    <Badge variant="outline" className="text-[10px] ml-auto shrink-0">{chain.resource_class}</Badge>
  </div>
);

// ── Create Rule Form ──

const CreateRuleForm: React.FC<{
  api: EmbeddrAPI;
  capabilities: string[];
  onCreated: () => void;
}> = ({ api, capabilities, onCreated }) => {
  const [capability, setCapability] = useState("");
  const [typeFilter, setTypeFilter] = useState("image, image:*");
  const [resourceClass, setResourceClass] = useState("cpu");

  const handleCreate = async () => {
    if (!capability) return;
    const filter = typeFilter.split(",").map((t) => t.trim()).filter(Boolean);
    await postJson(api, "/triggers", {
      event_type: "artifact.created",
      type_filter: filter,
      capability,
      resource_class: resourceClass,
    });
    setCapability("");
    onCreated();
  };

  return (
    <div className="border border-dashed border-border rounded-lg p-3 space-y-2">
      <div className="text-xs font-medium text-muted-foreground">Create Trigger Rule</div>
      <div className="flex gap-2">
        <select
          className="flex-1 h-7 text-xs bg-background border border-border rounded px-2"
          value={capability}
          onChange={(e) => setCapability(e.target.value)}
        >
          <option value="">Select capability...</option>
          {capabilities.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select
          className="h-7 text-xs bg-background border border-border rounded px-2 w-20"
          value={resourceClass}
          onChange={(e) => setResourceClass(e.target.value)}
        >
          <option value="cpu">cpu</option>
          <option value="gpu">gpu</option>
          <option value="io">io</option>
        </select>
      </div>
      <Input
        className="h-7 text-xs"
        placeholder="Type filter (comma-separated, e.g. image, image:*)"
        value={typeFilter}
        onChange={(e) => setTypeFilter(e.target.value)}
      />
      <Button size="sm" className="h-7 text-xs w-full" onClick={handleCreate} disabled={!capability}>
        <Plus className="w-3 h-3 mr-1" /> Create Rule
      </Button>
    </div>
  );
};

// ── Main Panel ──

export const PipelinesPanel: React.FC<PipelinesPanelProps> = ({ api }) => {
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);

  const rulesQ = useQuery({
    queryKey: ["trigger-rules"],
    queryFn: () => fetchJson(api, "/triggers"),
    staleTime: 5000,
  });

  const chainsQ = useQuery({
    queryKey: ["chain-rules"],
    queryFn: () => fetchJson(api, "/triggers/chains"),
    staleTime: 5000,
  });

  const capsQ = useQuery({
    queryKey: ["lotus-capabilities"],
    queryFn: () => fetchJson(api, "/lotus/list"),
    staleTime: 60000,
  });

  const rules = Array.isArray(rulesQ.data) ? rulesQ.data : [];
  const chains = Array.isArray(chainsQ.data) ? chainsQ.data : [];
  const capabilities = useMemo(() => {
    const items = capsQ.data?.items || [];
    return items.map((c: any) => c.id).sort();
  }, [capsQ.data]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["trigger-rules"] });
    queryClient.invalidateQueries({ queryKey: ["chain-rules"] });
  };

  const enabledCount = rules.filter((r: any) => r.enabled).length;

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="shrink-0 flex items-center justify-between border-b border-border px-3 py-2">
        <div className="flex items-center gap-2">
          <Zap className="w-4 h-4 text-yellow-500" />
          <span className="text-sm font-medium">Pipelines</span>
          <Badge variant="outline" className="text-[10px]">
            {enabledCount}/{rules.length} active
          </Badge>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={refresh}>
            <RefreshCw className="w-3 h-3" />
          </Button>
          <Button
            variant={showCreate ? "secondary" : "ghost"}
            size="sm"
            className="h-7 text-xs"
            onClick={() => setShowCreate(!showCreate)}
          >
            <Plus className="w-3 h-3 mr-1" /> New
          </Button>
        </div>
      </div>

      <ScrollArea className="flex-1 min-h-0">
        <div className="p-3 space-y-3">
          {/* Pipeline flow summary */}
          {rules.length > 0 && !showCreate && (
            <div className="border border-border/40 rounded-lg p-3 bg-zinc-900/30">
              <div className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider mb-2">Flow</div>
              <div className="space-y-1 text-[11px]">
                <div className="flex items-center gap-1.5 text-muted-foreground">
                  <span className="w-2 h-2 rounded-full bg-green-500 shrink-0" />
                  <span>New artifact created</span>
                </div>
                {rules.filter((r: any) => r.enabled).map((r: any) => (
                  <div key={r.id} className="flex items-center gap-1.5 pl-3">
                    <span className="text-muted-foreground">↳</span>
                    <span className="text-yellow-400">⚡</span>
                    <span className="font-mono">{r.capability}</span>
                    <span className="text-muted-foreground text-[10px]">({(r.type_filter || []).join(", ") || "all"})</span>
                  </div>
                ))}
                {chains.filter((c: any) => c.enabled).map((c: any) => (
                  <div key={c.id} className="flex items-center gap-1.5 pl-6">
                    <span className="text-muted-foreground">↳</span>
                    <span className="text-blue-400">🔗</span>
                    <span className="font-mono">{c.capability}</span>
                    <span className="text-muted-foreground text-[10px]">(after {c.after_capability})</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Create form */}
          {showCreate && (
            <CreateRuleForm
              api={api}
              capabilities={capabilities}
              onCreated={() => { refresh(); setShowCreate(false); }}
            />
          )}

          {/* Trigger Rules */}
          <div className="space-y-1">
            <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider px-1">
              Trigger Rules
            </div>
            {rulesQ.isLoading ? (
              <div className="py-4 flex justify-center"><Spinner className="w-4 h-4" /></div>
            ) : rules.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">
                No trigger rules. Plugins will seed defaults on next restart.
              </p>
            ) : (
              <div className="space-y-2">
                {rules.map((rule: any) => (
                  <TriggerRuleCard key={rule.id} rule={rule} api={api} onUpdate={refresh} />
                ))}
              </div>
            )}
          </div>

          {/* Chain Rules */}
          {chains.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider px-1">
                Chain Rules
              </div>
              <div className="space-y-2">
                {chains.map((chain: any) => (
                  <ChainRuleCard key={chain.id} chain={chain} />
                ))}
              </div>
            </div>
          )}

          {/* Capability info */}
          <div className="text-[10px] text-muted-foreground border-t border-border/30 pt-2 px-1">
            {capabilities.length} capabilities available · Rules fire on artifact creation matching type filters
          </div>
        </div>
      </ScrollArea>
    </div>
  );
};
