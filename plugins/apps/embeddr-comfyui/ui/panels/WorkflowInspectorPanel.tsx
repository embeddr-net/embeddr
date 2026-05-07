import React, { useEffect, useMemo, useState } from "react";
import { Badge } from "@embeddr/react-ui/ui";
import { Button } from "@embeddr/react-ui/ui";
import { Input } from "@embeddr/react-ui/ui";
import { Switch } from "@embeddr/react-ui/ui";
import { Textarea } from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@embeddr/react-ui/ui";
import { Loader2, RefreshCw, Save, Wand2 } from "lucide-react";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import {
  type ComfyWorkflow,
  type ExposedInput,
  type TransportKey,
  type TransportToggles,
  EXPOSURE_ZEN,
  EXPOSURE_PANEL,
  EXPOSURE_MCP,
  TRANSPORTS,
  normalizeExposedInputs,
} from "../types";

/* ------------------------------------------------------------------ */
/*  Exposure flag helpers                                              */
/* ------------------------------------------------------------------ */

const EXPOSURE_FLAGS = [
  { flag: EXPOSURE_ZEN, label: "Zen", icon: "⚡", transportKey: "zen" as TransportKey },
  { flag: EXPOSURE_PANEL, label: "Panel", icon: "🖥", transportKey: "panel" as TransportKey },
  { flag: EXPOSURE_MCP, label: "MCP", icon: "🤖", transportKey: "mcp" as TransportKey },
] as const;

/* ------------------------------------------------------------------ */
/*  Single input row                                                   */
/* ------------------------------------------------------------------ */

const InputRow: React.FC<{
  inp: ExposedInput;
  idx: number;
  transports: TransportToggles;
  onUpdate: (idx: number, patch: Partial<ExposedInput>) => void;
  onToggleExposure: (idx: number, flag: number, enabled: boolean) => void;
}> = ({ inp, idx, transports, onUpdate, onToggleExposure }) => (
  <div className="rounded-lg border border-border/40 bg-card/50 p-3 space-y-2">
    {/* Row header: label + type + node info */}
    <div className="flex items-start gap-2">
      <div className="flex-1 min-w-0">
        <Input
          value={inp.label || ""}
          onChange={(e) => onUpdate(idx, { label: e.target.value })}
          placeholder={`${inp.node}.${inp.port}`}
          className="h-8 text-sm font-medium"
        />
      </div>
      <Badge variant="outline" className="shrink-0 text-[10px] font-mono">
        {inp.type || "any"}
      </Badge>
    </div>

    {/* Node / port info */}
    <div className="flex items-center gap-2 text-[11px] text-muted-foreground font-mono">
      <span>node: {inp.node}</span>
      <span className="text-border">|</span>
      <span>port: {inp.port}</span>
    </div>

    {/* Exposure toggles — inline row */}
    <div className="flex flex-wrap items-center gap-3">
      {EXPOSURE_FLAGS.map((ef) => {
        const disabled = transports[ef.transportKey] === false;
        return (
          <label
            key={ef.transportKey}
            className={`inline-flex items-center gap-1.5 text-[11px] ${
              disabled
                ? "opacity-40 pointer-events-none"
                : "text-muted-foreground cursor-pointer"
            }`}
          >
            <Switch
              checked={((inp.exposure ?? 0) & ef.flag) === ef.flag}
              onCheckedChange={(val) =>
                onToggleExposure(idx, ef.flag, Boolean(val))
              }
              disabled={disabled}
              className="scale-75 origin-left"
            />
            <span>
              {ef.icon} {ef.label}
            </span>
          </label>
        );
      })}
    </div>

    {/* Description */}
    <Textarea
      value={inp.description || ""}
      onChange={(e) => onUpdate(idx, { description: e.target.value })}
      rows={1}
      placeholder="Usage guidance (optional)"
      className="text-xs resize-none"
    />
  </div>
);

/* ------------------------------------------------------------------ */
/*  Main component                                                     */
/* ------------------------------------------------------------------ */

export const ComfyUIWorkflowInspectorPanel: React.FC<{
  api: EmbeddrAPI;
  pluginId?: string;
  id?: string;
  defaultPosition?: { x: number; y: number };
  defaultSize?: { width: number; height: number };
  onClose?: () => void;
  /** When true, uses compact layout without the outer wrapper chrome */
  embedded?: boolean;
  [key: string]: any;
}> = ({ api, pluginId = "embeddr-comfyui", id, onClose, embedded, ...rest }) => {
  const [workflows, setWorkflows] = useState<ComfyWorkflow[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [meta, setMeta] = useState<any>(null);
  const [editableInputs, setEditableInputs] = useState<ExposedInput[]>([]);
  const [transports, setTransports] = useState<TransportToggles>({});
  const [loading, setLoading] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const selectedWorkflow = useMemo(
    () => workflows.find((wf) => wf.id === selectedId) || null,
    [workflows, selectedId],
  );

  const loadWorkflows = async () => {
    setLoading(true);
    try {
      const data = await api.lotus.invoke(`${pluginId}.list_workflows`);
      const list = data?.workflows || data?.data || data?.items || data;
      const normalized = Array.isArray(list) ? list : [];
      setWorkflows(normalized);
      if (!selectedId && normalized.length > 0) {
        setSelectedId(normalized[0].id);
      }
    } catch (e) {
      console.error("Failed to load workflows", e);
      api.toast.error("Failed to load workflows");
    } finally {
      setLoading(false);
    }
  };

  const loadWorkflowDetails = async (workflow: ComfyWorkflow | null) => {
    if (!workflow) return;
    setDetailsLoading(true);
    try {
      const details = await api.lotus.invoke(`${pluginId}.get_workflow`, {
        workflow_id: workflow.id,
        include_payload: true,
      });
      const nextMeta = details?.meta || null;
      setMeta(nextMeta);
      setTransports(nextMeta?.transports || {});
      const initialInputs = normalizeExposedInputs(nextMeta);
      if (initialInputs.length > 0) {
        setEditableInputs(initialInputs);
        return;
      }

      const graph = nextMeta?.payload || nextMeta?.graph || nextMeta;
      if (graph) {
        const parsed = (await api.lotus.invoke(
          "embeddr-comfyui.parse_workflow",
          { graph },
        )) as { exposed_inputs?: ExposedInput[] };
        if (parsed?.exposed_inputs?.length) {
          setEditableInputs(parsed.exposed_inputs);
          return;
        }
      }

      setEditableInputs([]);
    } catch (e) {
      console.error("Failed to load workflow details", e);
      api.toast.error("Failed to load workflow details");
    } finally {
      setDetailsLoading(false);
    }
  };

  useEffect(() => {
    loadWorkflows();
  }, []);

  useEffect(() => {
    if (selectedWorkflow) {
      loadWorkflowDetails(selectedWorkflow);
    } else {
      setMeta(null);
    }
  }, [selectedWorkflow?.id]);

  const updateInput = (idx: number, patch: Partial<ExposedInput>) => {
    setEditableInputs((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  };

  const toggleExposure = (idx: number, flag: number, enabled: boolean) => {
    const current = editableInputs[idx]?.exposure ?? 0;
    const next = enabled ? current | flag : current & ~flag;
    updateInput(idx, { exposure: next });
  };

  const handleSave = async () => {
    if (!selectedWorkflow) return;
    setSaving(true);
    try {
      const payload = editableInputs.map((item) => ({
        ...item,
        exposure: item.exposure ?? 0,
      }));
      const res = await api.lotus.invoke(
        `${pluginId}.update_workflow_interface`,
        {
          id: selectedWorkflow.id,
          name: selectedWorkflow.name,
          exposed_inputs: payload,
          transports,
        },
      );
      if (res?.status === "error") {
        api.toast.error(res?.message || "Failed to save inputs");
      } else {
        api.toast.success("Workflow inputs updated");
        if (res?.meta) {
          setMeta(res.meta);
          setEditableInputs(normalizeExposedInputs(res.meta));
          setTransports(res.meta?.transports || {});
        } else {
          await loadWorkflowDetails(selectedWorkflow);
        }
      }
    } catch (e) {
      console.error("Failed to save workflow inputs", e);
      api.toast.error("Failed to save workflow inputs");
    } finally {
      setSaving(false);
    }
  };

  const handleSyncFromParser = async () => {
    if (!selectedWorkflow) return;
    try {
      const graph = meta?.payload || meta?.graph || meta;
      if (!graph) {
        api.toast.error("No workflow graph available");
        return;
      }
      const parsed = (await api.lotus.invoke(
        "embeddr-comfyui.parse_workflow",
        { graph },
      )) as { exposed_inputs?: ExposedInput[] };
      if (parsed?.exposed_inputs?.length) {
        setEditableInputs(parsed.exposed_inputs);
        api.toast.success("Inputs loaded from parser");
      } else {
        api.toast.error("Parser returned no inputs");
      }
    } catch (e) {
      console.error("Failed to parse workflow", e);
      api.toast.error("Failed to parse workflow");
    }
  };

  /* ---------------------------------------------------------------- */
  /*  Content                                                          */
  /* ---------------------------------------------------------------- */

  const content = (
    <div className="flex-1 flex flex-col min-h-0 gap-3">
      {/* ── Header bar: workflow selector + actions ── */}
      <div className="shrink-0 flex flex-wrap items-center gap-2 px-3 pt-3">
        <Select
          value={selectedId}
          onValueChange={(val) => setSelectedId(val)}
          disabled={loading || workflows.length === 0}
        >
          <SelectTrigger className="h-8 text-xs flex-1 min-w-[180px] max-w-[320px]">
            <SelectValue
              placeholder={
                loading ? "Loading..." : "Select a workflow"
              }
            />
          </SelectTrigger>
          <SelectContent>
            {workflows.map((wf) => (
              <SelectItem key={wf.id} value={wf.id}>
                {wf.name || wf.id}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="flex items-center gap-1 ml-auto">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0"
            onClick={handleSyncFromParser}
            disabled={!selectedWorkflow}
            title="Sync from parser"
          >
            <Wand2 className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0"
            onClick={() => {
              loadWorkflows();
              if (selectedWorkflow) loadWorkflowDetails(selectedWorkflow);
            }}
            title="Refresh"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            className="h-8 gap-1.5"
            onClick={handleSave}
            disabled={saving || !selectedWorkflow}
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? "Saving..." : "Save"}
          </Button>
        </div>
      </div>

      {/* ── Workflow info badge ── */}
      {selectedWorkflow && (
        <div className="shrink-0 flex flex-wrap items-center gap-2 px-3 text-[11px] text-muted-foreground">
          <Badge variant="outline" className="text-[10px] font-mono">
            {String(selectedWorkflow.id).slice(0, 12)}
          </Badge>
          {selectedWorkflow.description && (
            <span className="truncate max-w-[300px]">
              {selectedWorkflow.description}
            </span>
          )}
        </div>
      )}

      {/* ── Transport toggles — compact inline row ── */}
      {selectedWorkflow && (
        <div className="shrink-0 flex flex-wrap items-center gap-3 px-3 py-2 mx-3 rounded-md border border-border/40 bg-muted/20">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Transports
          </span>
          {TRANSPORTS.map((t) => (
            <label
              key={t.key}
              className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer"
            >
              <Switch
                checked={transports[t.key] !== false}
                onCheckedChange={(val) =>
                  setTransports((prev) => ({
                    ...prev,
                    [t.key]: Boolean(val),
                  }))
                }
                className="scale-75 origin-left"
              />
              <span>
                {t.icon} {t.label}
              </span>
            </label>
          ))}
        </div>
      )}

      {/* ── Input list ── */}
      <div className="flex-1 min-h-0">
        {detailsLoading ? (
          <div className="flex items-center justify-center h-32 text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
        ) : editableInputs.length === 0 ? (
          <div className="text-xs text-muted-foreground border border-dashed rounded-md p-4 mx-3">
            {selectedWorkflow
              ? "No exposed inputs found for this workflow."
              : "Select a workflow to inspect its inputs."}
          </div>
        ) : (
          <ScrollArea className="h-full">
            <div className="px-3 pb-3 space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Exposed Inputs ({editableInputs.length})
              </div>
              {editableInputs.map((inp, idx) => (
                <InputRow
                  key={`${inp.node}-${inp.port}-${idx}`}
                  inp={inp}
                  idx={idx}
                  transports={transports}
                  onUpdate={updateInput}
                  onToggleExposure={toggleExposure}
                />
              ))}
            </div>
          </ScrollArea>
        )}
      </div>
    </div>
  );

  /* ── Embedded mode: no outer wrapper ── */
  if (embedded) {
    return <div className="h-full flex flex-col min-h-0">{content}</div>;
  }

  /* ── Standalone mode: full window chrome ── */
  return (
    <div
      id={id || rest.id || `${pluginId}-workflow-inspector`}
      className="h-full w-full flex flex-col bg-background"
      {...rest}
    >
      <div className="shrink-0 flex items-center justify-between px-4 py-2 border-b border-border/40">
        <h1 className="text-sm font-semibold">Workflow Inputs</h1>
        {onClose && (
          <Button variant="ghost" size="sm" className="h-7" onClick={onClose}>
            Close
          </Button>
        )}
      </div>
      {content}
    </div>
  );
};
