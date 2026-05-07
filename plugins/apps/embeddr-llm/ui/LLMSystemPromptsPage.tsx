import React, { useEffect, useMemo, useState } from "react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@embeddr/react-ui/ui";
import { Button } from "@embeddr/react-ui/ui";
import { Input } from "@embeddr/react-ui/ui";
import { Textarea } from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import { Checkbox } from "@embeddr/react-ui/ui";
import { Badge } from "@embeddr/react-ui/ui";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@embeddr/react-ui/ui";
import {
  Search,
  Plus,
  Save,
  Trash2,
  Wand2,
  ChevronRight,
  Eye,
  Wrench,
} from "lucide-react";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import { normalizeAccentColor } from "./utils/personality";
import { llmClient } from "./client";

// The backend's embeddr-llm.list_system_prompts returns canonical flat
// shape. This guards against any legacy artifact leaking through.
function normalizeExpert(raw: any) {
  if (!raw) return null;
  return {
    id: String(raw.id || ""),
    title: raw.title || raw.name || "Untitled Prompt",
    description: raw.description || "",
    text: raw.system_prompt || raw.text_content || "",
    personalityIcon: raw.personality_icon || "🧠",
    personalityColor: normalizeAccentColor(raw.personality_color),
    enabledPlugins: Array.isArray(raw.enabled_plugins) ? raw.enabled_plugins : [],
    enabledTools: Array.isArray(raw.enabled_tools) ? raw.enabled_tools : [],
    updatedAt: raw.updated_at || raw.created_at || "",
  };
}

interface ToolRow {
  id: string;
  title: string;
  description: string;
  kind: string;
  plugin: string;
}

function normalizeTool(cap: any): ToolRow {
  return {
    id: String(cap?.id || ""),
    title: String(cap?.title || cap?.name || cap?.id || ""),
    description: String(cap?.description || ""),
    kind: String(cap?.kind || "action"),
    plugin: String(cap?.plugin || "other"),
  };
}

function buildPromptPreview(params: {
  systemPrompt: string;
  enabledPlugins: string[];
  enabledTools: ToolRow[];
}) {
  const lines: string[] = [];
  if (params.systemPrompt?.trim()) {
    lines.push(params.systemPrompt.trim());
  }
  if (params.enabledPlugins.length > 0) {
    lines.push("", "## Enabled Plugins");
    params.enabledPlugins.forEach((name) => lines.push(`- ${name}`));
  }
  if (params.enabledTools.length > 0) {
    lines.push("", "## Enabled Tools");
    params.enabledTools.forEach((tool) => {
      const plugin = tool.plugin ? ` (${tool.plugin})` : "";
      lines.push(`- ${tool.title}${plugin}`);
    });
  }
  if (lines.length === 0) {
    lines.push("Add a system prompt and select tools to build a preview.");
  }
  return lines.join("\n");
}

export const LLMSystemPromptsPage: React.FC<{
  api: EmbeddrAPI;
  pluginId?: string;
}> = ({ api }) => {
  const [prompts, setPrompts] = useState<any[]>([]);
  const [plugins, setPlugins] = useState<Array<{ id: string; name: string }>>([]);
  const [tools, setTools] = useState<any[]>([]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [personalityIcon, setPersonalityIcon] = useState("🧠");
  const [personalityColor, setPersonalityColor] = useState("#7c3aed");
  const [enabledPlugins, setEnabledPlugins] = useState<string[]>([]);
  const [enabledTools, setEnabledTools] = useState<string[]>([]);

  const [promptSearch, setPromptSearch] = useState("");
  const [toolSearch, setToolSearch] = useState("");
  const [rightTab, setRightTab] = useState<"tools" | "preview">("tools");
  const [expandedPlugins, setExpandedPlugins] = useState<Record<string, boolean>>({});

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isCreatingNew, setIsCreatingNew] = useState(false);

  const client = useMemo(() => llmClient(api), [api]);

  // ── Data loaders ──────────────────────────────────────────

  const loadPrompts = async () => {
    setLoading(true);
    try {
      const data = await client.listExperts(200);
      const items = Array.isArray(data?.data) ? data.data : [];
      setPrompts(items.map(normalizeExpert).filter(Boolean));
    } catch (e: any) {
      api.toast.error(e?.message || "Failed to load prompts");
    } finally {
      setLoading(false);
    }
  };

  const loadPlugins = async () => {
    try {
      const data = await api.plugins.list();
      const normalized = (data || [])
        .map((p: any) => ({ id: p.name || p.id, name: p.name || p.id }))
        .filter((p: any) => Boolean(p.id))
        .sort((a: any, b: any) => a.name.localeCompare(b.name));
      setPlugins(normalized);
    } catch (e: any) {
      api.toast.error(e?.message || "Failed to load plugins");
    }
  };

  const loadTools = async () => {
    try {
      // Single list call with no kind filter — server returns every
      // capability. Splitting into two calls caused duplicates because
      // some endpoints return the full set regardless of the `kind`
      // param; dedup by id on the client to be safe either way.
      const resp = await api.lotus.list({ limit: 1000 });
      const items = Array.isArray(resp?.items) ? resp.items : [];
      const seen = new Set<string>();
      const cleaned: ToolRow[] = [];
      for (const cap of items) {
        const id = String(cap?.id || "");
        if (!id) continue;
        if (id.startsWith("lotus.")) continue; // meta-tools are implicit
        const kind = String(cap?.kind || "action");
        // Only tool-like capabilities show up in the picker — panels,
        // widgets, renderables, configs, types are not selectable tools.
        if (kind !== "action" && kind !== "query" && kind !== "resolver")
          continue;
        if (seen.has(id)) continue;
        seen.add(id);
        cleaned.push(normalizeTool(cap));
      }
      setTools(cleaned);
    } catch (e: any) {
      api.toast.error(e?.message || "Failed to load tools");
    }
  };

  useEffect(() => {
    loadPrompts();
    loadPlugins();
    loadTools();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-select first prompt if nothing is selected.
  useEffect(() => {
    if (
      !selectedId &&
      prompts.length > 0 &&
      !title &&
      !systemPrompt &&
      !isCreatingNew
    ) {
      const first = prompts[0];
      setSelectedId(first.id);
      setTitle(first.title);
      setDescription(first.description);
      setSystemPrompt(first.text);
      setPersonalityIcon(first.personalityIcon || "🧠");
      setPersonalityColor(first.personalityColor || "#7c3aed");
      setEnabledPlugins(first.enabledPlugins);
      setEnabledTools(first.enabledTools);
    }
  }, [prompts, selectedId, title, systemPrompt, isCreatingNew]);

  // ── Derived data ──────────────────────────────────────────

  const filteredPrompts = useMemo(() => {
    const term = promptSearch.trim().toLowerCase();
    if (!term) return prompts;
    return prompts.filter((p) =>
      [p.title, p.description].some((field: string) =>
        field.toLowerCase().includes(term),
      ),
    );
  }, [promptSearch, prompts]);

  // Group tools by plugin. A search term filters the visible tools and
  // force-expands matching plugin groups so the user sees results.
  const { groupedTools, pluginOrder } = useMemo(() => {
    const term = toolSearch.trim().toLowerCase();
    const groups = new Map<string, ToolRow[]>();
    const includePlugin = (pluginId: string) => {
      if (!term) return true;
      return pluginId.toLowerCase().includes(term);
    };
    for (const t of tools as ToolRow[]) {
      const matchesSearch =
        !term ||
        includePlugin(t.plugin) ||
        t.title.toLowerCase().includes(term) ||
        t.id.toLowerCase().includes(term) ||
        t.description.toLowerCase().includes(term);
      if (!matchesSearch) continue;
      if (!groups.has(t.plugin)) groups.set(t.plugin, []);
      groups.get(t.plugin)!.push(t);
    }
    const order = Array.from(groups.keys()).sort();
    for (const arr of groups.values()) {
      arr.sort((a, b) => a.title.localeCompare(b.title));
    }
    return { groupedTools: groups, pluginOrder: order };
  }, [tools, toolSearch]);

  const selectedToolObjects = useMemo(
    () => (tools as ToolRow[]).filter((tool) => enabledTools.includes(tool.id)),
    [enabledTools, tools],
  );

  const preview = useMemo(
    () =>
      buildPromptPreview({
        systemPrompt,
        enabledPlugins,
        enabledTools: selectedToolObjects,
      }),
    [systemPrompt, enabledPlugins, selectedToolObjects],
  );

  // ── Handlers ──────────────────────────────────────────────

  const resetForm = () => {
    setSelectedId(null);
    setTitle("");
    setDescription("");
    setSystemPrompt("");
    setPersonalityIcon("🧠");
    setPersonalityColor("#7c3aed");
    setEnabledPlugins([]);
    setEnabledTools([]);
    setIsCreatingNew(true);
  };

  const handleSelectPrompt = (id: string) => {
    const selected = prompts.find((p) => p.id === id);
    if (!selected) return;
    setIsCreatingNew(false);
    setSelectedId(selected.id);
    setTitle(selected.title);
    setDescription(selected.description);
    setSystemPrompt(selected.text);
    setPersonalityIcon(selected.personalityIcon || "🧠");
    setPersonalityColor(selected.personalityColor || "#7c3aed");
    setEnabledPlugins(selected.enabledPlugins);
    setEnabledTools(selected.enabledTools);
  };

  const handleSave = async () => {
    try {
      const result = await client.saveExpert({
        id: selectedId || undefined,
        title: title.trim() || "Untitled Prompt",
        description: description.trim(),
        system_prompt: systemPrompt,
        enabled_tools: enabledTools,
        enabled_plugins: enabledPlugins,
        personality_icon: personalityIcon.trim() || "🧠",
        personality_color: normalizeAccentColor(personalityColor) || "",
      });
      if (result?.ok === false) {
        api.toast.error(result.error || "Failed to save prompt");
        return;
      }
      if (!selectedId && result?.id) {
        setSelectedId(String(result.id));
        setIsCreatingNew(false);
      }
      api.toast.success("Expert saved");
      await loadPrompts();
    } catch (e: any) {
      api.toast.error(e?.message || "Failed to save prompt");
    }
  };

  const handleDelete = async () => {
    if (!selectedId) return;
    try {
      const result = await client.deleteExpert(selectedId);
      if (result?.ok === false) {
        api.toast.error(result.error || "Failed to delete prompt");
        return;
      }
      api.toast.success("Expert deleted");
      await loadPrompts();
      resetForm();
      setDeleteOpen(false);
    } catch (e: any) {
      api.toast.error(e?.message || "Failed to delete prompt");
    }
  };

  const togglePluginExpanded = (pluginId: string) => {
    setExpandedPlugins((prev) => ({ ...prev, [pluginId]: !prev[pluginId] }));
  };

  const togglePluginEnabled = (pluginId: string, next: boolean) => {
    setEnabledPlugins((prev) =>
      next
        ? Array.from(new Set([...prev, pluginId]))
        : prev.filter((p) => p !== pluginId),
    );
  };

  // Toggle ALL tools belonging to a plugin at once.
  const setPluginToolsEnabled = (pluginId: string, enabled: boolean) => {
    const pluginToolIds = (groupedTools.get(pluginId) ?? []).map((t) => t.id);
    if (pluginToolIds.length === 0) return;
    setEnabledTools((prev) => {
      if (enabled) {
        return Array.from(new Set([...prev, ...pluginToolIds]));
      }
      const toRemove = new Set(pluginToolIds);
      return prev.filter((id) => !toRemove.has(id));
    });
  };

  const toggleToolEnabled = (toolId: string, next: boolean) => {
    setEnabledTools((prev) =>
      next
        ? Array.from(new Set([...prev, toolId]))
        : prev.filter((t) => t !== toolId),
    );
  };

  // ── Render ────────────────────────────────────────────────

  const displayColor = normalizeAccentColor(personalityColor);
  const totalTools = tools.length;

  return (
    // Flex row with clamped side columns. Each side pane sets `basis` +
    // matching `min-width` + `max-width` so it's pinned to an exact width
    // regardless of inner content. `min-w-0` on each card lets children
    // truncate (flex items default to `min-width: auto` which respects
    // content min-size — that's what was pushing panes wider than their
    // `w-[…]` class before).
    <div className="flex h-full w-full min-h-0 overflow-hidden gap-2 p-2">
      {/* ── Left: Prompts list (pinned 280px) ──────────────── */}
      <Card
        className="flex flex-col min-h-0 h-full min-w-0 overflow-hidden"
        style={{ flex: "0 0 280px", width: 280, maxWidth: 280 }}
      >
        <CardHeader className="space-y-2 shrink-0 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <CardTitle className="flex items-center gap-1.5 text-sm min-w-0 truncate">
              <Wand2 className="h-4 w-4 shrink-0" />
              <span className="truncate">Experts</span>
            </CardTitle>
            <Button
              size="sm"
              variant="secondary"
              onClick={resetForm}
              className="h-7 shrink-0 px-2"
            >
              <Plus className="h-3.5 w-3.5 mr-1" /> New
            </Button>
          </div>
          <div className="relative w-full">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2 top-2 pointer-events-none" />
            <Input
              className="pl-7 h-8 text-xs w-full"
              placeholder="Search experts"
              value={promptSearch}
              onChange={(e: any) => setPromptSearch(e.target.value)}
            />
          </div>
        </CardHeader>
        <CardContent className="flex-1 min-h-0 px-0 flex flex-col overflow-hidden">
          <ScrollArea className="flex-1 min-h-0 h-full">
            <div className="px-2 pb-2 space-y-1">
              {loading && (
                <div className="px-2 py-2 text-[11px] text-muted-foreground">
                  Loading...
                </div>
              )}
              {!loading && filteredPrompts.length === 0 && (
                <div className="px-2 py-2 text-[11px] text-muted-foreground">
                  No experts yet. Click "New" to create one.
                </div>
              )}
              {filteredPrompts.map((prompt) => (
                <button
                  key={prompt.id}
                  className={`w-full text-left rounded-md border px-2.5 py-2 transition-colors overflow-hidden ${
                    selectedId === prompt.id
                      ? "border-primary bg-primary/10"
                      : "border-transparent hover:bg-muted/40"
                  }`}
                  onClick={() => handleSelectPrompt(prompt.id)}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span aria-hidden="true" className="text-sm shrink-0">
                      {prompt.personalityIcon || "🧠"}
                    </span>
                    <span className="truncate text-sm font-medium flex-1 min-w-0">
                      {prompt.title}
                    </span>
                    {prompt.personalityColor && (
                      <span
                        className="h-2 w-2 rounded-full border border-border/60 shrink-0"
                        style={{ backgroundColor: prompt.personalityColor }}
                      />
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted-foreground min-w-0">
                    <span className="shrink-0">
                      {prompt.enabledTools.length} tools
                    </span>
                    {prompt.description && (
                      <>
                        <span className="shrink-0">·</span>
                        <span className="truncate min-w-0">
                          {prompt.description}
                        </span>
                      </>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* ── Center: Editor (takes remaining space) ─────────── */}
      <Card
        className="flex flex-col min-h-0 h-full min-w-0 overflow-hidden"
        style={{ flex: "1 1 0%", minWidth: 0 }}
      >
        <CardHeader className="shrink-0 px-3 py-2.5 space-y-2">
          {/* Row 1: identity + actions */}
          <div className="flex items-center gap-2 min-w-0">
            <div
              className="shrink-0 flex h-9 w-9 items-center justify-center rounded-md border text-lg"
              style={{
                backgroundColor: displayColor ? `${displayColor}22` : undefined,
                borderColor: displayColor || undefined,
              }}
            >
              {personalityIcon || "🧠"}
            </div>
            <Input
              placeholder="Expert title"
              value={title}
              onChange={(e: any) => setTitle(e.target.value)}
              className="h-8 text-sm font-medium flex-1 min-w-0"
            />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setDeleteOpen(true)}
              disabled={!selectedId}
              className="h-8 shrink-0 px-2"
              title="Delete expert"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="sm"
              onClick={handleSave}
              className="h-8 shrink-0 px-3"
            >
              <Save className="h-3.5 w-3.5 mr-1" /> Save
            </Button>
          </div>

          {/* Row 2: description (full-width, truncates on its own) */}
          <Input
            placeholder="Short description (optional)"
            value={description}
            onChange={(e: any) => setDescription(e.target.value)}
            className="h-7 text-xs w-full"
          />

          {/* Row 3: personality controls + stats, all shrink-0 or constrained */}
          <div className="flex items-center gap-3 pt-1 border-t border-border/40 min-w-0 flex-wrap">
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                Icon
              </span>
              <Input
                value={personalityIcon}
                onChange={(e: any) => setPersonalityIcon(e.target.value)}
                className="h-7 w-14 text-sm text-center px-1"
              />
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                Color
              </span>
              <Input
                type="color"
                value={displayColor || "#7c3aed"}
                onChange={(e: any) => setPersonalityColor(e.target.value)}
                className="h-7 w-10 p-0.5"
              />
            </div>
            <div className="flex-1 min-w-0" />
            <Badge variant="secondary" className="text-[10px] shrink-0">
              {enabledTools.length}/{totalTools} tools
            </Badge>
            <Badge variant="outline" className="text-[10px] shrink-0">
              {enabledPlugins.length} plugins
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="flex-1 min-h-0 p-0 flex flex-col overflow-hidden">
          <div className="flex h-full min-h-0 flex-col gap-2 px-4 pb-4">
            <div className="flex items-center justify-between shrink-0">
              <div className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                System Prompt
              </div>
              <div className="text-[10px] text-muted-foreground">
                {systemPrompt.length} chars
              </div>
            </div>
            <Textarea
              className="flex-1 min-h-0 font-mono text-[13px] resize-none"
              placeholder="You are a helpful assistant specializing in..."
              value={systemPrompt}
              onChange={(e: any) => setSystemPrompt(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      {/* ── Right: Tools picker / Preview (pinned 380px) ───── */}
      <Card
        className="flex flex-col min-h-0 h-full min-w-0 overflow-hidden"
        style={{ flex: "0 0 380px", width: 380, maxWidth: 380 }}
      >
        <CardHeader className="shrink-0 px-3 py-2.5 space-y-2">
          <div className="flex items-center gap-1 rounded-md bg-muted/40 p-0.5 min-w-0">
            <button
              className={`flex-1 min-w-0 flex items-center justify-center gap-1.5 rounded px-2 py-1 text-xs font-medium transition-colors ${
                rightTab === "tools"
                  ? "bg-background shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => setRightTab("tools")}
            >
              <Wrench className="h-3 w-3 shrink-0" /> Tools
            </button>
            <button
              className={`flex-1 min-w-0 flex items-center justify-center gap-1.5 rounded px-2 py-1 text-xs font-medium transition-colors ${
                rightTab === "preview"
                  ? "bg-background shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => setRightTab("preview")}
            >
              <Eye className="h-3 w-3 shrink-0" /> Preview
            </button>
          </div>
          {rightTab === "tools" && (
            <div className="relative w-full">
              <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2 top-2 pointer-events-none" />
              <Input
                className="pl-7 h-8 text-xs w-full"
                placeholder="Filter tools or plugins"
                value={toolSearch}
                onChange={(e: any) => setToolSearch(e.target.value)}
              />
            </div>
          )}
        </CardHeader>

        <CardContent className="flex-1 min-h-0 p-0 flex flex-col overflow-hidden">
          {rightTab === "tools" ? (
            <ScrollArea className="flex-1 min-h-0 h-full">
              <div className="px-2 pb-2 space-y-0.5">
                {pluginOrder.length === 0 && (
                  <div className="px-2 py-6 text-center text-[11px] text-muted-foreground">
                    {toolSearch
                      ? "No tools match your search"
                      : "Loading tools... If this stays empty, check petal is running."}
                  </div>
                )}
                {pluginOrder.map((pluginId) => {
                  const pluginTools = groupedTools.get(pluginId) ?? [];
                  const pluginEnabled = enabledPlugins.includes(pluginId);
                  const allToolsSelected = pluginTools.every((t) =>
                    enabledTools.includes(t.id),
                  );
                  const anyToolSelected = pluginTools.some((t) =>
                    enabledTools.includes(t.id),
                  );
                  const expanded =
                    expandedPlugins[pluginId] ?? Boolean(toolSearch);
                  const selectedCount = pluginTools.filter((t) =>
                    enabledTools.includes(t.id),
                  ).length;

                  return (
                    <div
                      key={pluginId}
                      className="rounded-md border border-border/40 overflow-hidden"
                    >
                      <div className="flex items-center gap-1.5 px-2 py-1.5 bg-muted/30 min-w-0">
                        <button
                          className="shrink-0 p-0.5 rounded hover:bg-muted/60"
                          onClick={() => togglePluginExpanded(pluginId)}
                          aria-label={expanded ? "Collapse" : "Expand"}
                        >
                          <ChevronRight
                            className={`h-3 w-3 transition-transform ${
                              expanded ? "rotate-90" : ""
                            }`}
                          />
                        </button>
                        <Checkbox
                          checked={
                            allToolsSelected
                              ? true
                              : anyToolSelected
                                ? "indeterminate"
                                : false
                          }
                          onCheckedChange={(next: any) =>
                            setPluginToolsEnabled(pluginId, Boolean(next))
                          }
                          className="shrink-0"
                        />
                        <button
                          className="flex-1 min-w-0 text-left text-xs font-mono font-medium truncate"
                          onClick={() => togglePluginExpanded(pluginId)}
                          title={pluginId}
                        >
                          {pluginId}
                        </button>
                        <Badge
                          variant="secondary"
                          className="text-[9px] h-4 px-1 shrink-0 font-mono"
                        >
                          {selectedCount}/{pluginTools.length}
                        </Badge>
                      </div>

                      {expanded && (
                        <div className="divide-y divide-border/30">
                          {pluginTools.map((tool) => {
                            const checked = enabledTools.includes(tool.id);
                            return (
                              <label
                                key={tool.id}
                                className={`flex items-start gap-2 px-2 py-1.5 cursor-pointer text-xs min-w-0 ${
                                  checked ? "bg-primary/5" : "hover:bg-muted/30"
                                }`}
                              >
                                <Checkbox
                                  checked={checked}
                                  onCheckedChange={(next: any) =>
                                    toggleToolEnabled(tool.id, Boolean(next))
                                  }
                                  className="mt-0.5 shrink-0"
                                />
                                <div className="min-w-0 flex-1 overflow-hidden">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span
                                      className="truncate font-mono text-[11px] min-w-0 flex-1"
                                      title={tool.id}
                                    >
                                      {tool.title}
                                    </span>
                                    {tool.kind && tool.kind !== "action" && (
                                      <Badge
                                        variant="outline"
                                        className="h-4 text-[9px] px-1 shrink-0"
                                      >
                                        {tool.kind}
                                      </Badge>
                                    )}
                                  </div>
                                  {tool.description && (
                                    <div className="text-[10px] text-muted-foreground line-clamp-2 wrap-break-word">
                                      {tool.description}
                                    </div>
                                  )}
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </ScrollArea>
          ) : (
            <ScrollArea className="flex-1 min-h-0 h-full">
              <div className="px-3 pb-3 space-y-3">
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">
                    Enabled tools ({selectedToolObjects.length})
                  </div>
                  {selectedToolObjects.length === 0 ? (
                    <div className="text-[11px] text-muted-foreground">
                      None selected — the agent will use its default capability set.
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {selectedToolObjects.map((t) => (
                        <Badge
                          key={t.id}
                          variant="secondary"
                          className="text-[10px] font-mono"
                        >
                          {t.title}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>

                {enabledPlugins.length > 0 && (
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">
                      Plugin-scoped ({enabledPlugins.length})
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {enabledPlugins.map((id) => (
                        <Badge
                          key={id}
                          variant="outline"
                          className="text-[10px] font-mono"
                        >
                          {id}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">
                    Compiled system prompt
                  </div>
                  <Textarea
                    className="min-h-[400px] font-mono text-[11px] resize-none"
                    readOnly
                    value={preview}
                  />
                </div>
              </div>
            </ScrollArea>
          )}
        </CardContent>
      </Card>

      {/* Delete confirmation */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete expert</DialogTitle>
            <DialogDescription>
              This removes the expert system prompt permanently. Conversations
              that were using it will still have its text baked into their
              history but the expert itself will be gone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex gap-2">
            <Button variant="ghost" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={!selectedId}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default LLMSystemPromptsPage;
