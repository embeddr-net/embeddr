import { useState, useEffect, useMemo, useCallback } from "react";
import { Button } from "@embeddr/react-ui/ui";
import { Input } from "@embeddr/react-ui/ui";
import { Badge } from "@embeddr/react-ui/ui";
import { Card } from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import { Switch } from "@embeddr/react-ui/ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@embeddr/react-ui/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@embeddr/react-ui/ui";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@embeddr/react-ui/ui";
import {
  Plus,
  Trash2,
  Save,
  Check,
  X,
  Loader2,
  Server,
  Activity,
  Eye,
  EyeOff,
  Sparkles,
  Globe,
  Zap,
} from "lucide-react";
import { EmbeddrAPI } from "@embeddr/react-ui/types";
import { llmClient, type LLMProviderConfig } from "../client";

const PROVIDER_PRESETS: Record<
  string,
  Partial<LLMProviderConfig> & { label: string; description: string }
> = {
  lm_studio: {
    label: "LM Studio",
    description: "Local inference server",
    kind: "openai_compat",
    base_url: "http://localhost:1234/v1",
    api_key: "lm-studio",
    supports_tools: true,
    supports_streaming: true,
  },
  openai: {
    label: "OpenAI",
    description: "GPT-4o, o1, etc.",
    kind: "openai_compat",
    base_url: "",
    default_model: "gpt-4o-mini",
    supports_tools: true,
  },
  openrouter: {
    label: "OpenRouter",
    description: "Multi-provider gateway",
    kind: "openai_compat",
    base_url: "https://openrouter.ai/api/v1",
    supports_tools: true,
    extra_headers: { "HTTP-Referer": "https://embeddr.net" },
  },
  ollama: {
    label: "Ollama",
    description: "Local models via Ollama",
    kind: "openai_compat",
    base_url: "http://localhost:11434/v1",
    api_key: "ollama",
    supports_tools: false,
  },
  custom: {
    label: "Custom",
    description: "Any OpenAI-compatible API",
    kind: "openai_compat",
    base_url: "",
    supports_tools: true,
  },
  local_steered: {
    label: "Local Steered",
    description: "HuggingFace + personality steering",
    kind: "local_steered",
    base_url: "",
    api_key: "",
    default_model: "Qwen/Qwen2.5-3B-Instruct",
    supports_tools: false,
    supports_streaming: false,
    extra_params: { cache_dir: "/tmp/hf_cache" },
  },
};

const EMPTY_PROVIDER: LLMProviderConfig = {
  id: "",
  name: "",
  kind: "openai_compat",
  base_url: "",
  api_key: "",
  default_model: "",
  enabled: true,
  supports_tools: true,
  supports_streaming: false,
  max_context_tokens: 0,
  extra_headers: {},
  extra_params: {},
};

interface ProviderSettingsProps {
  api: EmbeddrAPI;
  onProviderChange?: () => void;
}

export function ProviderSettings({
  api,
  onProviderChange,
}: ProviderSettingsProps) {
  const client = useMemo(() => llmClient(api), [api]);

  const [providers, setProviders] = useState<LLMProviderConfig[]>([]);
  const [activeProviderId, setActiveProviderId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<LLMProviderConfig>(EMPTY_PROVIDER);
  const [isNew, setIsNew] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [healthStatus, setHealthStatus] = useState<
    Record<string, boolean | null>
  >({});
  const [showApiKey, setShowApiKey] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const loadProviders = useCallback(async () => {
    setLoading(true);
    try {
      const res = await client.listProviders();
      const items = res.data || [];
      setProviders(items);
      setActiveProviderId(res.active_provider_id || null);
      return items;
    } catch (e) {
      console.error("Failed to load providers", e);
      return [];
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    loadProviders().then((items) => {
      if (items.length > 0) {
        setSelectedId(items[0].id);
        setEditForm(items[0]);
      }
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSelect = (id: string) => {
    const p = providers.find((p) => p.id === id);
    if (p) {
      setSelectedId(id);
      setEditForm({ ...p });
      setIsNew(false);
      setShowApiKey(false);
    }
  };

  const handleNewProvider = (presetKey?: string) => {
    const preset = presetKey
      ? PROVIDER_PRESETS[presetKey]
      : PROVIDER_PRESETS.custom;
    const id = `provider-${Date.now()}`;
    setEditForm({
      ...EMPTY_PROVIDER,
      ...preset,
      id,
      name: preset?.label || "New Provider",
    });
    setSelectedId(null);
    setIsNew(true);
    setShowApiKey(true);
  };

  const handleSave = async () => {
    if (!editForm.id || !editForm.name) return;
    setSaving(true);
    try {
      if (isNew) {
        await client.addProvider(editForm);
      } else {
        await client.updateProvider(editForm.id, editForm);
      }
      await loadProviders();
      setSelectedId(editForm.id);
      setIsNew(false);
      onProviderChange?.();
    } catch (e) {
      console.error("Failed to save provider", e);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedId) return;
    try {
      await client.deleteProvider(selectedId);
      setSelectedId(null);
      setEditForm(EMPTY_PROVIDER);
      setDeleteOpen(false);
      await loadProviders();
      onProviderChange?.();
    } catch (e) {
      console.error("Failed to delete provider", e);
    }
  };

  const handleSetActive = async (id: string) => {
    try {
      await client.setActiveProvider(id);
      setActiveProviderId(id);
      onProviderChange?.();
    } catch (e) {
      console.error("Failed to set active provider", e);
    }
  };

  const handleHealthCheck = async (id: string) => {
    setHealthStatus((prev) => ({ ...prev, [id]: null }));
    try {
      const res = await client.checkProviderHealth(id);
      setHealthStatus((prev) => ({ ...prev, [id]: res.ok }));
    } catch {
      setHealthStatus((prev) => ({ ...prev, [id]: false }));
    }
  };

  const updateField = <K extends keyof LLMProviderConfig>(
    key: K,
    value: LLMProviderConfig[K],
  ) => {
    setEditForm((prev) => ({ ...prev, [key]: value }));
  };

  const isLocal = editForm.kind === "local_steered";

  return (
    <div className="flex gap-3 h-full min-h-0">
      {/* Provider List */}
      <div className="w-56 shrink-0 flex flex-col min-h-0">
        <div className="mb-2 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5" /> Providers
            </span>
            <Badge variant="outline" className="text-[10px]">{providers.length}</Badge>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="w-full h-7 text-xs">
                <Plus className="w-3 h-3 mr-1" /> Add Provider
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              {Object.entries(PROVIDER_PRESETS).map(([key, preset]) => (
                <DropdownMenuItem
                  key={key}
                  onClick={() => handleNewProvider(key)}
                  className="flex flex-col items-start gap-0"
                >
                  <span className="font-medium">{preset.label}</span>
                  <span className="text-[10px] text-muted-foreground">{preset.description}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <ScrollArea className="flex-1 min-h-0">
          <div className="space-y-1">
            {loading && (
              <div className="p-3 text-xs text-muted-foreground flex items-center gap-2">
                <Loader2 className="w-3 h-3 animate-spin" /> Loading...
              </div>
            )}
            {providers.filter((p) => p.id).map((p) => {
              const isActive = p.id === activeProviderId;
              const isSelected = selectedId === p.id;
              const health = healthStatus[p.id];
              return (
                <button
                  key={p.id}
                  onClick={() => handleSelect(p.id)}
                  className={`w-full text-left rounded-md border px-2.5 py-2 transition-colors text-xs ${
                    isSelected
                      ? "border-primary/50 bg-primary/5"
                      : "border-transparent hover:bg-muted/40"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <div className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      isActive ? "bg-green-500" : "bg-muted-foreground/20"
                    }`} />
                    <span className="font-medium truncate flex-1">{p.name}</span>
                    {health === true && <Check className="w-3 h-3 text-green-500 shrink-0" />}
                    {health === false && <X className="w-3 h-3 text-red-500 shrink-0" />}
                  </div>
                  <div className="text-[10px] text-muted-foreground/60 truncate pl-3 mt-0.5">
                    {p.kind === "local_steered"
                      ? p.default_model || "no model"
                      : p.base_url || "default endpoint"}
                  </div>
                </button>
              );
            })}
            {!loading && providers.length === 0 && (
              <div className="flex flex-col items-center py-8 text-muted-foreground/50">
                <Globe className="w-6 h-6 mb-2" />
                <div className="text-xs">No providers yet</div>
              </div>
            )}
          </div>
        </ScrollArea>
      </div>

      {/* Edit Form */}
      <Card className="flex-1 flex flex-col min-h-0">
        <div className="px-4 py-2.5 border-b border-border/40 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold truncate">
              {isNew ? "New Provider" : editForm.name || "Select a provider"}
            </span>
            {!isNew && selectedId && editForm.id === activeProviderId && (
              <Badge variant="default" className="text-[9px]">Active</Badge>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {selectedId && !isNew && (
              <>
                <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => handleHealthCheck(editForm.id)}>
                  <Activity className="w-3 h-3 mr-1" /> Test
                </Button>
                {editForm.id !== activeProviderId && (
                  <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => handleSetActive(editForm.id)}>
                    <Zap className="w-3 h-3 mr-1" /> Activate
                  </Button>
                )}
                <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => setDeleteOpen(true)}>
                  <Trash2 className="w-3 h-3 text-muted-foreground" />
                </Button>
              </>
            )}
            <Button size="sm" className="h-7 text-xs" onClick={handleSave} disabled={saving || !editForm.id || !editForm.name}>
              {saving ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : <Save className="w-3 h-3 mr-1" />}
              Save
            </Button>
          </div>
        </div>

        <ScrollArea className="flex-1 min-h-0">
          <div className="p-4 space-y-4">
            {/* Identity */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Provider ID</label>
                <Input value={editForm.id} onChange={(e) => updateField("id", e.target.value)} placeholder="my-provider" disabled={!isNew} className="h-8" />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Display Name</label>
                <Input value={editForm.name} onChange={(e) => updateField("name", e.target.value)} placeholder="My Provider" className="h-8" />
              </div>
            </div>

            {/* Type + Model */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Type</label>
                <Select value={editForm.kind} onValueChange={(v) => updateField("kind", v)}>
                  <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="openai_compat">OpenAI Compatible</SelectItem>
                    <SelectItem value="local_steered">Local Steered</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  {isLocal ? "HuggingFace Model" : "Default Model"}
                </label>
                <Input
                  value={editForm.default_model}
                  onChange={(e) => updateField("default_model", e.target.value)}
                  placeholder={isLocal ? "Qwen/Qwen2.5-3B-Instruct" : "gpt-4o-mini"}
                  className="h-8"
                />
              </div>
            </div>

            {/* Connection — conditional on type */}
            {isLocal ? (
              <Card className="p-3 space-y-3 border-primary/20 bg-primary/5">
                <div className="flex items-center gap-1.5 text-xs font-medium">
                  <Sparkles className="w-3.5 h-3.5 text-primary" />
                  Local Steered
                </div>
                <p className="text-[10px] text-muted-foreground leading-relaxed">
                  Loads a HuggingFace model locally with concept-lens steering.
                  Configure lenses in the Steering tab after activation.
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">Cache Dir</label>
                    <Input
                      value={(editForm.extra_params as Record<string, any>)?.cache_dir ?? "/tmp/hf_cache"}
                      onChange={(e) => updateField("extra_params", { ...editForm.extra_params, cache_dir: e.target.value })}
                      className="h-8 font-mono text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">Device</label>
                    <Select
                      value={(editForm.extra_params as Record<string, any>)?.device ?? "auto"}
                      onValueChange={(v) => updateField("extra_params", { ...editForm.extra_params, device: v })}
                    >
                      <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="auto">Auto</SelectItem>
                        <SelectItem value="cuda">CUDA</SelectItem>
                        <SelectItem value="cpu">CPU</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </Card>
            ) : (
              <>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">Base URL</label>
                  <Input
                    value={editForm.base_url}
                    onChange={(e) => updateField("base_url", e.target.value)}
                    placeholder="https://api.openai.com/v1"
                    className="h-8"
                  />
                  <div className="text-[10px] text-muted-foreground/60">
                    Leave empty for OpenAI default
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
                    API Key
                    <button onClick={() => setShowApiKey((v) => !v)} className="text-muted-foreground/60 hover:text-foreground">
                      {showApiKey ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    </button>
                  </label>
                  <Input
                    type={showApiKey ? "text" : "password"}
                    value={editForm.api_key}
                    onChange={(e) => updateField("api_key", e.target.value)}
                    placeholder="sk-..."
                    className="h-8"
                  />
                </div>
              </>
            )}

            {/* Capabilities */}
            <div className="flex items-center gap-5 pt-1">
              <label className="flex items-center gap-1.5 text-xs">
                <Switch checked={editForm.enabled} onCheckedChange={(v) => updateField("enabled", v)} />
                Enabled
              </label>
              <label className="flex items-center gap-1.5 text-xs">
                <Switch checked={editForm.supports_tools} onCheckedChange={(v) => updateField("supports_tools", v)} />
                Tools
              </label>
              <label className="flex items-center gap-1.5 text-xs">
                <Switch checked={editForm.supports_streaming} onCheckedChange={(v) => updateField("supports_streaming", v)} />
                Streaming
              </label>
            </div>

            {/* Context tokens */}
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">Max Context Tokens</label>
              <Input
                type="number"
                value={editForm.max_context_tokens}
                onChange={(e) => updateField("max_context_tokens", Number(e.target.value))}
                className="h-8 w-36"
                placeholder="0 = auto"
              />
            </div>
          </div>
        </ScrollArea>
      </Card>

      {/* Delete Dialog */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Delete Provider</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            Remove <strong>{editForm.name}</strong>? This cannot be undone.
          </p>
          <DialogFooter className="flex gap-2">
            <Button variant="ghost" onClick={() => setDeleteOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
