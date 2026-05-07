import React, { useDeferredValue, useEffect, useMemo, useState } from "react";
import {
  Badge,
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@embeddr/react-ui/ui";
import { Button } from "@embeddr/react-ui/ui";
import { Input } from "@embeddr/react-ui/ui";
import { Label } from "@embeddr/react-ui/ui";
import { Textarea } from "@embeddr/react-ui/ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@embeddr/react-ui/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import { Play, Plus, Loader2, Pencil, Trash2 } from "lucide-react";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import { CollectionSelector, Collection } from "./CollectionSelector";
import { PluginImageSelector } from "./PluginImageSelector";
import {
  type ComfyWorkflow,
  type ExposedInput,
  EXPOSURE_PANEL,
  normalizeExposedInputs,
} from "../types";
import { useMeasuredElement } from "../lib/useMeasuredElement";

const WorkflowCard: React.FC<{
  workflow: ComfyWorkflow;
  onEdit: () => void;
  onRun: () => void;
  onDelete: () => void;
  /** When true, shrink the card for narrow sidebars (icon-only Run button,
   * hide the short-id chip, tighter description). */
  compact?: boolean;
}> = ({ workflow, onEdit, onRun, onDelete, compact }) => {
  return (
    <div className="rounded-2xl border border-border bg-card p-3 shadow-sm transition hover:border-border hover:shadow-sm">
      <div className={`flex ${compact ? "flex-col gap-2" : "items-start gap-3"}`}>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex min-w-0 items-center gap-2">
            {!compact && (
              <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[10px] font-mono text-muted-foreground shrink-0">
                {String(workflow.id).slice(0, 8)}
              </span>
            )}
            <div className="min-w-0 flex-1 truncate text-sm font-medium">
              {workflow.name || "Untitled workflow"}
            </div>
          </div>
          <p
            className={`text-xs leading-5 text-muted-foreground ${
              compact ? "line-clamp-2" : ""
            }`}
          >
            {workflow.description || "No description provided."}
          </p>
        </div>

        <div
          className={`flex items-center gap-1.5 ${
            compact ? "justify-end" : "shrink-0"
          }`}
        >
          <Button
            size="sm"
            className={compact ? "h-8 w-8 rounded-xl p-0" : "h-8 rounded-xl px-3"}
            onClick={onRun}
            title="Run workflow"
          >
            <Play className={compact ? "h-3.5 w-3.5" : "mr-1.5 h-3.5 w-3.5"} />
            {!compact && "Run"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8 w-8 rounded-xl p-0"
            onClick={onEdit}
            title="Edit workflow"
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 rounded-xl p-0 text-destructive hover:text-destructive"
            onClick={onDelete}
            title="Delete workflow"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
};

export const WorkflowList: React.FC<{
  api: EmbeddrAPI;
  pluginId: string;
}> = ({ api, pluginId }) => {
  const { ref, width } = useMeasuredElement<HTMLDivElement>();
  const [workflows, setWorkflows] = useState<ComfyWorkflow[]>([]);
  const [loading, setLoading] = useState(false);
  const [workflowQuery, setWorkflowQuery] = useState("");
  const deferredWorkflowQuery = useDeferredValue(workflowQuery);

  // Add Dialog State
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newJson, setNewJson] = useState("");
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editJson, setEditJson] = useState("");

  // Run Dialog State
  const [runOpen, setRunOpen] = useState(false);
  const [selectedWorkflow, setSelectedWorkflow] =
    useState<ComfyWorkflow | null>(null);
  const [runMeta, setRunMeta] = useState<any>(null);
  const [inputValues, setInputValues] = useState<Record<string, any>>({});
  const [metaLoading, setMetaLoading] = useState(false);

  // New Collection State
  const [collections, setCollections] = useState<Collection[]>([]);
  const [colLoading, setColLoading] = useState(false);
  const [colCreating, setColCreating] = useState(false);
  const [enumOptions, setEnumOptions] = useState<Record<string, string[]>>({});
  const [syncingRemote, setSyncingRemote] = useState(false);

  const fetchCollections = async () => {
    setColLoading(true);
    try {
      const data = await api.client.plugins.call<{ items?: Collection[] }>(
        pluginId,
        "/collections?limit=100",
        "GET",
      );
      setCollections(data.items || (Array.isArray(data) ? data : []));
    } catch (e) {
      console.error(e);
    } finally {
      setColLoading(false);
    }
  };

  const createCollection = async (label: string): Promise<boolean> => {
    setColCreating(true);
    try {
      const newCol = await api.client.plugins.call<Collection>(
        pluginId,
        "/collections",
        "POST",
        { label },
      );
      setCollections((prev) => [newCol, ...prev]);
      return true;
    } catch (e) {
      console.error(e);
    } finally {
      setColCreating(false);
    }
    return false;
  };

  useEffect(() => {
    fetchWorkflows();
    void backgroundResyncRemoteWorkflows();
  }, []);

  const fetchWorkflows = async () => {
    setLoading(true);
    try {
      const data = await api.lotus.invoke(`${pluginId}.list_workflows`);
      const list = data?.workflows || data?.data || data?.items || data;
      setWorkflows(Array.isArray(list) ? list : []);
    } catch (e) {
      console.error("Failed to fetch workflows", e);
    } finally {
      setLoading(false);
    }
  };

  const syncRemoteWorkflows = async () => {
    setSyncingRemote(true);
    try {
      const result = await api.client.plugins.call<{
        imported?: number;
        updated?: number;
        skipped?: number;
        errors?: Array<{ path?: string; error?: string }>;
      }>(pluginId, "/workflows/import", "POST", {
        sync_all: true,
        allow_update: true,
      });

      const imported = result?.imported || 0;
      const updated = result?.updated || 0;
      const skipped = result?.skipped || 0;
      api.toast.success(
        `Synced Comfy workflows (imported ${imported}, updated ${updated}, skipped ${skipped})`,
      );
      if (Array.isArray(result?.errors) && result.errors.length > 0) {
        const first = result.errors[0];
        api.toast.info(
          `Some workflows failed to import: ${first?.path || first?.error || "unknown"}`,
        );
      }
      await fetchWorkflows();
    } catch (error) {
      console.error("Failed to sync remote workflows", error);
      api.toast.error("Failed to sync workflows from ComfyUI endpoint");
    } finally {
      setSyncingRemote(false);
    }
  };

  const backgroundResyncRemoteWorkflows = async () => {
    try {
      const result = await api.client.plugins.call<{
        imported?: number;
        updated?: number;
        skipped?: number;
      }>(pluginId, "/workflows/import", "POST", {
        sync_all: true,
        allow_update: true,
      });

      const imported = result?.imported || 0;
      const updated = result?.updated || 0;
      if (imported > 0 || updated > 0) {
        await fetchWorkflows();
      }
    } catch {
      // Silent by design: background sync should never interrupt workflow browsing.
    }
  };

  const openRunDialog = async (wf: ComfyWorkflow) => {
    setSelectedWorkflow(wf);
    setRunOpen(true);
    setMetaLoading(true);
    setInputValues({});
    setRunMeta(null);

    try {
      const details = await api.lotus.invoke(`${pluginId}.get_workflow`, {
        workflow_id: wf.id,
        exposure_mask: EXPOSURE_PANEL,
      });
      const meta = details?.meta || {};
      meta.exposed_inputs = normalizeExposedInputs(meta);

      setRunMeta(meta);

      // If we have collection inputs, pre-fetch collections
      if (meta.exposed_inputs?.some((i: any) => i.type === "collection_id")) {
        fetchCollections();
      }
    } catch (e) {
      console.error("Failed to fetch workflow details", e);
    } finally {
      setMetaLoading(false);
    }
  };

  const openEditDialog = async (wf: ComfyWorkflow) => {
    setEditId(wf.id);
    setEditName(wf.name || "");
    setEditDesc(wf.description || "");
    setEditJson("");
    setEditOpen(true);
    try {
      const details = await api.lotus.invoke(`${pluginId}.get_workflow`, {
        workflow_id: wf.id,
        include_payload: true,
      });
      const payload = details?.meta?.payload || {};
      setEditJson(JSON.stringify(payload, null, 2));
    } catch (e) {
      console.error("Failed to load workflow", e);
    }
  };

  const handleDelete = async (wf: ComfyWorkflow) => {
    if (!confirm(`Delete workflow "${wf.name}"?`)) return;
    try {
      const data = await api.lotus.invoke(`${pluginId}.delete_workflow`, {
        id: wf.id,
      });
      if (data?.status === "success") {
        fetchWorkflows();
      } else {
        api.toast.error(data?.message || "Failed to delete workflow");
      }
    } catch (e) {
      console.error("Failed to delete workflow", e);
      api.toast.error("Failed to delete workflow");
    }
  };

  const handleRun = async () => {
    if (!selectedWorkflow) return;

    // Construct inputs map: { "NodeID": { "portName": value } }
    const inputsPayload: Record<string, any> = {};

    const allInputs: ExposedInput[] = runMeta?.exposed_inputs || [];
    const userInputs = allInputs.filter(
      (inp) => ((inp.exposure ?? 0) & EXPOSURE_PANEL) === EXPOSURE_PANEL,
    );
    const effectiveInputs = userInputs.length > 0 ? userInputs : allInputs;

    if (effectiveInputs.length) {
      effectiveInputs.forEach((inp: ExposedInput) => {
        const key = `${inp.node}_${inp.port}`; // Unique key for form state
        const val = inputValues[key];
        if (val !== undefined && val !== "") {
          if (!inputsPayload[inp.node]) inputsPayload[inp.node] = {};
          // Handle type conversion
          if (inp.type === "int") {
            const parsed = parseInt(val);
            if (!isNaN(parsed)) inputsPayload[inp.node][inp.port] = parsed;
          } else if (inp.type === "float") {
            const parsed = parseFloat(val);
            if (!isNaN(parsed)) inputsPayload[inp.node][inp.port] = parsed;
          } else {
            inputsPayload[inp.node][inp.port] = val;
          }
        }
      });
    }

    try {
      console.log(`Queuing ${selectedWorkflow.name}...`, inputsPayload);
      const data = await api.lotus.invoke(`${pluginId}.run_workflow`, {
        workflow_name: selectedWorkflow.name,
        inputs: inputsPayload,
      });
      if (data?.error || data?.status === "error") {
        const msg = data?.error || data?.message || "Failed to run workflow";
        console.error(`Error: ${msg}`);
        api.toast.error(msg);
        return;
      }

      const promptId = data?.prompt_id || data?.promptId;
      if (promptId) {
        api.toast.success(`Started generation: ${promptId}`);
      } else {
        api.toast.success("Workflow started");
      }
      setRunOpen(false);
    } catch (e) {
      console.error("Network error");
      api.toast.error("Failed to run workflow");
    }
  };

  const effectiveInputs: ExposedInput[] = React.useMemo(() => {
    const allInputs: ExposedInput[] = runMeta?.exposed_inputs || [];
    const userInputs = allInputs.filter(
      (inp) => ((inp.exposure ?? 0) & EXPOSURE_PANEL) === EXPOSURE_PANEL,
    );
    return userInputs.length > 0 ? userInputs : allInputs;
  }, [runMeta]);

  const filteredWorkflows = useMemo(() => {
    const normalizedQuery = deferredWorkflowQuery.trim().toLowerCase();
    if (!normalizedQuery) return workflows;
    return workflows.filter((workflow) => {
      const haystack = [
        workflow.name || "",
        workflow.description || "",
        String(workflow.id || ""),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [deferredWorkflowQuery, workflows]);
  const compactLayout = width > 0 && width < 720;
  const stackedActions = width > 0 && width < 560;

  useEffect(() => {
    let alive = true;

    const fetchOptions = async (source: string) => {
      if (!source || enumOptions[source]) return;

      const map: Record<string, string> = {
        "comfy:samplers": "/introspection/samplers",
        "comfy:schedulers": "/introspection/schedulers",
        "comfy:checkpoints": "/introspection/checkpoints",
        "comfy:loras": "/introspection/loras",
      };
      const endpoint = map[source];
      if (!endpoint) return;

      try {
        const data = await api.client.plugins.call<any>(
          pluginId,
          endpoint,
          "GET",
        );
        const list = Array.isArray(data)
          ? data
          : Array.isArray(data?.items)
            ? data.items
            : [];
        if (!alive) return;
        setEnumOptions((prev) => ({
          ...prev,
          [source]: list.map((v: any) => String(v)),
        }));
      } catch (e) {
        console.warn("Failed to fetch options", source, e);
      }
    };

    effectiveInputs.forEach((inp) => {
      if (typeof inp.options_source === "string") {
        fetchOptions(inp.options_source);
      }
    });

    return () => {
      alive = false;
    };
  }, [api, pluginId, effectiveInputs, enumOptions]);

  const handleSave = async () => {
    if (!newName || !newJson) {
      api.toast.error("Name and JSON are required");
      return;
    }
    setSaving(true);
    try {
      let parsedData;
      try {
        parsedData = JSON.parse(newJson);
      } catch {
        api.toast.error("Invalid JSON");
        setSaving(false);
        return;
      }
      const data = await api.lotus.invoke(`${pluginId}.save_workflow`, {
        name: newName,
        description: newDesc,
        payload: parsedData,
      });
      if (data?.error || data?.status === "error") {
        api.toast.error(`Error: ${data?.error || data?.message || "Failed"}`);
      } else {
        setAddOpen(false);
        setNewName("");
        setNewDesc("");
        setNewJson("");
        fetchWorkflows();
      }
    } catch (e) {
      console.error(e);
      api.toast.error("Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async () => {
    if (!editId) return;
    if (!editName || !editJson) {
      api.toast.error("Name and JSON are required");
      return;
    }
    setEditing(true);
    try {
      let parsedData;
      try {
        parsedData = JSON.parse(editJson);
      } catch {
        api.toast.error("Invalid JSON");
        setEditing(false);
        return;
      }
      const data = await api.lotus.invoke(`${pluginId}.update_workflow`, {
        id: editId,
        name: editName,
        description: editDesc,
        payload: parsedData,
      });
      if (data?.status === "success") {
        setEditOpen(false);
        fetchWorkflows();
      } else {
        api.toast.error(data?.message || "Failed to update workflow");
      }
    } catch (e) {
      console.error(e);
      api.toast.error("Failed to update workflow");
    } finally {
      setEditing(false);
    }
  };

  const renderInput = (inp: ExposedInput) => {
    const key = `${inp.node}_${inp.port}`;
    const value = inputValues[key] !== undefined ? inputValues[key] : "";
    const onChange = (val: any) =>
      setInputValues((prev) => ({ ...prev, [key]: val }));

    if (inp.type === "collection_id") {
      return (
        <div className="space-y-2">
          <CollectionSelector
            collections={collections}
            loading={colLoading}
            fetchCollections={fetchCollections}
            createCollection={createCollection}
            creating={colCreating}
            selectedId={value}
            onSelect={(c) => onChange(c.id)}
          />
          {value && (
            <div className="text-xs text-primary mt-1 px-1">
              Selected ID: {value}
            </div>
          )}
        </div>
      );
    }

    if (inp.type === "artifact_refs" || inp.type === "image") {
      return (
        <PluginImageSelector
          api={api}
          value={value}
          onChange={(v) => onChange(v)}
          label={`Artifact ID for ${inp.label || inp.port}`}
        />
      );
    }

    if (inp.type === "enum" || inp.options_source) {
      const options = Array.isArray(inp.options_source)
        ? inp.options_source
        : inp.options_source
          ? enumOptions[inp.options_source]
          : undefined;

      if (options && options.length > 0) {
        return (
          <Select value={value} onValueChange={onChange}>
            <SelectTrigger>
              <SelectValue placeholder="Select option" />
            </SelectTrigger>
            <SelectContent>
              {options.map((opt) => (
                <SelectItem key={opt} value={opt}>
                  {opt}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      }

      return (
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={
            inp.options_source ? `Option from ${inp.options_source}` : "Value"
          }
        />
      );
    }

    if (inp.type === "int" || inp.type === "float") {
      return (
        <Input
          type="number"
          step={inp.type === "float" ? "0.01" : "1"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    }

    if (inp.type === "string" && inp.multiline) {
      return (
        <Textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={3}
        />
      );
    }

    return <Input value={value} onChange={(e) => onChange(e.target.value)} />;
  };

  return (
    <Card
      ref={ref}
      className="flex h-full min-h-0 flex-col border-0 bg-transparent shadow-none"
    >
      <CardHeader className="space-y-3 px-0 pb-3 pt-0 shrink-0">
        <div
          className={`flex gap-3 ${compactLayout ? "flex-col" : "flex-row items-center"}`}
        >
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="outline" className="rounded-full px-2.5 py-1">
              {filteredWorkflows.length}/{workflows.length} workflows
            </Badge>
            {loading && (
              <Badge variant="secondary" className="rounded-full px-2.5 py-1">
                Loading
              </Badge>
            )}
            {syncingRemote && (
              <Badge variant="secondary" className="rounded-full px-2.5 py-1">
                Syncing
              </Badge>
            )}
          </div>

          <div
            className={`flex flex-1 gap-2 ${stackedActions ? "flex-col" : "flex-row items-center justify-end"}`}
          >
            <Input
              value={workflowQuery}
              onChange={(e) => setWorkflowQuery(e.target.value)}
              placeholder="Search workflows by name, description, or id"
              className={`h-9 ${stackedActions ? "w-full" : "max-w-[280px]"}`}
            />

            <div
              className={`flex gap-2 ${stackedActions ? "flex-wrap" : "shrink-0"}`}
            >
              <Dialog open={addOpen} onOpenChange={setAddOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" className="h-9 rounded-xl px-3">
                    <Plus className="mr-1.5 h-3.5 w-3.5" />
                    Add
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-w-2xl h-[85vh] max-h-[85vh] flex flex-col overflow-hidden">
                  <DialogHeader>
                    <DialogTitle>Add New Workflow</DialogTitle>
                    <DialogDescription>
                      Paste a ComfyUI workflow JSON (API or Editor format).
                    </DialogDescription>
                  </DialogHeader>
                  <div className="flex-1 min-h-0">
                    <ScrollArea className="h-full pr-2">
                      <div className="grid gap-4 py-4">
                        <div className="grid gap-2">
                          <Label htmlFor="name">Name</Label>
                          <Input
                            id="name"
                            value={newName}
                            autoComplete="off"
                            onChange={(e) => setNewName(e.target.value)}
                            placeholder="my-workflow-v1"
                          />
                        </div>
                        <div className="grid gap-2">
                          <Label htmlFor="desc">Description</Label>
                          <Input
                            id="desc"
                            value={newDesc}
                            onChange={(e) => setNewDesc(e.target.value)}
                            placeholder="Generates cool cats"
                          />
                        </div>
                        <div className="grid gap-2">
                          <Label htmlFor="json">Workflow JSON</Label>
                          <div className="mb-1 flex items-center gap-2">
                            <Label className="w-auto text-xs text-muted-foreground">
                              Or upload file:
                            </Label>
                            <Input
                              type="file"
                              accept=".json"
                              className="h-8 w-auto flex-1 cursor-pointer text-xs"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) {
                                  const reader = new FileReader();
                                  reader.onload = (ev) => {
                                    setNewJson(ev.target?.result as string);
                                    if (!newName)
                                      setNewName(
                                        file.name
                                          .replace(".json", "")
                                          .replace(/_/g, " "),
                                      );
                                  };
                                  reader.readAsText(file);
                                }
                              }}
                            />
                          </div>
                          <Textarea
                            id="json"
                            value={newJson}
                            onChange={(e) => setNewJson(e.target.value)}
                            className="h-full min-h-[200px] font-mono text-xs"
                            placeholder="{...}"
                          />
                        </div>
                      </div>
                    </ScrollArea>
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setAddOpen(false)}>
                      Cancel
                    </Button>
                    <Button onClick={handleSave} disabled={saving}>
                      {saving && (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      )}
                      Save Workflow
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>

              <Button
                variant="outline"
                size="sm"
                className="h-9 rounded-xl px-3"
                onClick={fetchWorkflows}
              >
                Refresh
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-9 rounded-xl px-3"
                onClick={syncRemoteWorkflows}
                disabled={syncingRemote}
              >
                {syncingRemote ? "Syncing..." : "Sync Comfy"}
              </Button>
            </div>
          </div>
        </div>
      </CardHeader>

      <CardContent className="min-h-0 flex-1 px-0 pb-0">
        {loading ? (
          <div className="flex h-full items-center justify-center rounded-2xl border border-dashed border-border bg-muted p-8 text-sm text-muted-foreground">
            Loading workflows...
          </div>
        ) : workflows.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded-2xl border border-dashed border-border bg-muted p-8 text-sm text-muted-foreground">
            No workflows found.
          </div>
        ) : filteredWorkflows.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded-2xl border border-dashed border-border bg-muted p-8 text-sm text-muted-foreground">
            No workflows match the current search.
          </div>
        ) : (
          <ScrollArea className="h-full pr-2">
            <div className="space-y-2 pb-2">
              {filteredWorkflows.map((wf) => (
                <WorkflowCard
                  key={wf.id}
                  workflow={wf}
                  onEdit={() => openEditDialog(wf)}
                  onRun={() => openRunDialog(wf)}
                  onDelete={() => handleDelete(wf)}
                  compact={stackedActions}
                />
              ))}
            </div>
          </ScrollArea>
        )}
      </CardContent>

      {/* Edit Dialog */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-2xl h-[85vh] max-h-[85vh] flex flex-col overflow-hidden">
          <DialogHeader>
            <DialogTitle>Edit Workflow</DialogTitle>
            <DialogDescription>
              Update name, description, or payload.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 min-h-0">
            <ScrollArea className="h-full pr-2">
              <div className="grid gap-4 py-4">
                <div className="grid gap-2">
                  <Label htmlFor="edit-name">Name</Label>
                  <Input
                    id="edit-name"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="edit-desc">Description</Label>
                  <Input
                    id="edit-desc"
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="edit-json">Workflow JSON</Label>
                  <Textarea
                    id="edit-json"
                    value={editJson}
                    onChange={(e) => setEditJson(e.target.value)}
                    className="font-mono text-xs min-h-[200px] h-full"
                  />
                </div>
              </div>
            </ScrollArea>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleUpdate} disabled={editing}>
              {editing && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Runner Dialog */}
      <Dialog open={runOpen} onOpenChange={setRunOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col p-0 gap-0">
          <DialogHeader className="p-6 pb-2">
            <DialogTitle>Run Workflow: {selectedWorkflow?.name}</DialogTitle>
            <DialogDescription>
              Configure inputs for this run.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto p-6 pt-2">
            {metaLoading ? (
              <div className="flex justify-center p-4">
                <Loader2 className="w-6 h-6 animate-spin" />
              </div>
            ) : (
              <>
                {!effectiveInputs.length ? (
                  <div className="rounded border border-dashed border-border bg-muted p-2 text-sm text-muted-foreground">
                    No exposed inputs detected. The workflow will run with
                    default values.
                  </div>
                ) : (
                  effectiveInputs.map((inp: ExposedInput, idx: number) => (
                    <div key={idx} className="grid gap-2">
                      <Label>
                        {inp.label || inp.port}{" "}
                        <span className="text-xs text-muted-foreground ml-2">
                          ({inp.type})
                        </span>
                      </Label>
                      {renderInput(inp)}
                    </div>
                  ))
                )}
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRunOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleRun} disabled={metaLoading}>
              <Play className="w-4 h-4 mr-2" />
              Start Generation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
};
