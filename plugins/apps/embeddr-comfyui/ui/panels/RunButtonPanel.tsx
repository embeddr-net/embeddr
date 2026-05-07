import React, { useEffect, useMemo, useState } from "react";
import { usePluginStorage } from "@embeddr/react-ui/hooks";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import { Button } from "@embeddr/react-ui/ui";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@embeddr/react-ui/ui";
import { Input } from "@embeddr/react-ui/ui";
import { Label } from "@embeddr/react-ui/ui";
import { Badge } from "@embeddr/react-ui/ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@embeddr/react-ui/ui";
import {
  ArrowUp,
  Eye,
  EyeOff,
  GripVertical,
  Play,
  Shuffle,
  X,
} from "lucide-react";
import { PluginImageSelector } from "../components/PluginImageSelector";
import { Textarea } from "@embeddr/react-ui/ui";

interface ComfyWorkflow {
  id: string;
  name: string;
}

type InputTypeMap = Record<string, Record<string, string>>;
type InputLabelMap = Record<string, Record<string, string>>;

type InputValuesMap = Record<string, Record<string, any>>;

const parseInputPayload = (event: React.DragEvent) => {
  const raw = event.dataTransfer.getData("application/x-embeddr-comfy-input");
  if (!raw) return null;
  try {
    return JSON.parse(raw) as {
      key?: string;
      label?: string;
      workflowKey?: string;
    };
  } catch {
    return null;
  }
};

export const ComfyUIRunButtonPanel: React.FC<{
  api: EmbeddrAPI;
  pluginId?: string;
  id?: string;
  linkedPanelId?: string;
  sourcePanelId?: string;
  [key: string]: any;
}> = ({
  api,
  pluginId = "embeddr-comfyui",
  id,
  linkedPanelId,
  sourcePanelId,
  ...rest
}) => {
  const panelId = id || rest.id || `${pluginId}-run-button`;
  const storagePanelId =
    rest.storagePanelId ||
    linkedPanelId ||
    sourcePanelId ||
    rest.windowId ||
    `${pluginId}-quick-run`;
  const quickRunnerComponentId = `${pluginId}-comfy-quick-runner`;
  const quickRunnerWindowId = `${pluginId}-quick-runner`;
  const [workflows, setWorkflows] = useState<ComfyWorkflow[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId] = usePluginStorage<string>(
    storagePanelId,
    "selected-workflow-id",
    "",
  );
  const [inputsByWorkflow, setInputsByWorkflow] =
    usePluginStorage<InputValuesMap>(storagePanelId, "inputs-by-workflow", {});
  const [inputTypesByWorkflow] = usePluginStorage<InputTypeMap>(
    storagePanelId,
    "input-types-by-workflow",
    {},
  );
  const [inputLabelsByWorkflow] = usePluginStorage<InputLabelMap>(
    storagePanelId,
    "input-labels-by-workflow",
    {},
  );
  const [intModesByWorkflow, setIntModesByWorkflow] = usePluginStorage<
    Record<string, Record<string, "static" | "increment" | "randomize">>
  >(storagePanelId, "int-modes-by-workflow", {});
  const [endpointStrategy] = usePluginStorage<string>(
    storagePanelId,
    "endpoint-strategy",
    "default",
  );
  const [endpointId] = usePluginStorage<string>(
    storagePanelId,
    "endpoint-id",
    "",
  );
  const [showLabels, setShowLabels] = usePluginStorage<boolean>(
    panelId,
    "run-panel-show-labels",
    true,
  );
  const [curatedByWorkflow, setCuratedByWorkflow] = usePluginStorage<
    Record<string, string[]>
  >(storagePanelId, "curated-inputs", {});

  const workflowKey = selectedId || "__default__";
  const inputTypes = inputTypesByWorkflow[workflowKey] || {};
  const intModes = intModesByWorkflow[workflowKey] || {};

  const updateInputValue = (key: string, value: any) => {
    setInputsByWorkflow((prev) => ({
      ...prev,
      [workflowKey]: {
        ...(prev[workflowKey] || {}),
        [key]: value,
      },
    }));
  };
  const updateIntMode = (
    key: string,
    mode: "static" | "increment" | "randomize",
  ) => {
    setIntModesByWorkflow((prev) => ({
      ...prev,
      [workflowKey]: {
        ...(prev[workflowKey] || {}),
        [key]: mode,
      },
    }));
  };
  const inputLabels = inputLabelsByWorkflow[workflowKey] || {};
  const curatedKeys = curatedByWorkflow[workflowKey] || [];

  const renderPinnedInput = (key: string) => {
    const type = inputTypes[key];
    const value = inputsByWorkflow[workflowKey]?.[key] ?? "";
    const mode = intModes[key] || "static";

    if (type === "artifact_refs" || type === "image") {
      return (
        <PluginImageSelector
          api={api}
          value={value}
          onChange={(val) => updateInputValue(key, val)}
          label={inputLabels[key] || key}
        />
      );
    }

    if (type === "int" || type === "float") {
      return (
        <div className="flex items-center gap-2">
          <Input
            value={value}
            onChange={(event) => updateInputValue(key, event.target.value)}
            type="number"
            className="flex-1 h-8"
          />
          {type === "int" && (
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="icon"
                variant={mode === "static" ? "secondary" : "ghost"}
                className="h-8 w-8"
                title="Static"
                onClick={() => updateIntMode(key, "static")}
              >
                1
              </Button>
              <Button
                type="button"
                size="icon"
                variant={mode === "increment" ? "secondary" : "ghost"}
                className="h-8 w-8"
                title="Increment"
                onClick={() => updateIntMode(key, "increment")}
              >
                <ArrowUp className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant={mode === "randomize" ? "secondary" : "ghost"}
                className="h-8 w-8"
                title="Randomize"
                onClick={() => updateIntMode(key, "randomize")}
              >
                <Shuffle className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>
      );
    }

    return (
      <Textarea
        value={value}
        onChange={(event) => updateInputValue(key, event.target.value)}
      />
    );
  };

  const selectedWorkflow = useMemo(
    () => workflows.find((wf) => wf.id === selectedId) || null,
    [workflows, selectedId],
  );

  useEffect(() => {
    let alive = true;
    const fetchWorkflows = async () => {
      setLoading(true);
      try {
        const data = await api.lotus.invoke(`${pluginId}.list_workflows`);
        const list = data?.workflows || data?.data || data?.items || data;
        const normalized = Array.isArray(list) ? list : [];
        if (!alive) return;
        setWorkflows(normalized);
      } catch (e) {
        console.warn("Failed to fetch workflows", e);
      } finally {
        if (alive) setLoading(false);
      }
    };
    fetchWorkflows();
    return () => {
      alive = false;
    };
  }, [api, pluginId]);

  const handleRun = async () => {
    if (!selectedId) {
      api.toast.info("Select a workflow in the quick runner first.");
      return;
    }
    const nextValues: Record<string, any> = {
      ...(inputsByWorkflow[workflowKey] || {}),
    };

    Object.entries(inputTypes).forEach(([key, type]) => {
      if (type !== "int") return;
      const mode = intModes[key] || "static";
      const raw = nextValues[key];
      const current = parseInt(raw, 10) || 0;

      if (mode === "increment") {
        nextValues[key] = String(current + 1);
      } else if (mode === "randomize") {
        nextValues[key] = String(Math.floor(Math.random() * 1e15));
      }
    });

    setInputsByWorkflow((prev) => ({
      ...prev,
      [workflowKey]: nextValues,
    }));

    const inputsPayload: Record<string, any> = {};
    Object.entries(nextValues).forEach(([key, value]) => {
      if (value === undefined || value === "") return;
      const type = inputTypes[key];
      const [node, ...rest] = key.split("_");
      const port = rest.join("_");
      if (!node || !port) return;
      if (!inputsPayload[node]) inputsPayload[node] = {};

      if (type === "int") {
        const parsed = parseInt(value, 10);
        if (!Number.isNaN(parsed)) inputsPayload[node][port] = parsed;
        return;
      }
      if (type === "float") {
        const parsed = parseFloat(value);
        if (!Number.isNaN(parsed)) inputsPayload[node][port] = parsed;
        return;
      }
      inputsPayload[node][port] = value;
    });

    const endpointPayload: Record<string, any> = {};
    if (endpointStrategy && endpointStrategy !== "default") {
      if (endpointStrategy === "specific") {
        if (endpointId) endpointPayload.endpoint_id = endpointId;
      } else {
        endpointPayload.endpoint_strategy = endpointStrategy;
      }
    }

    try {
      const workflowName =
        selectedWorkflow?.name || selectedWorkflow?.id || selectedId;
      const data = await api.lotus.invoke(`${pluginId}.run_workflow`, {
        workflow_name: workflowName,
        inputs: inputsPayload,
        wait_for_completion: false,
        ...endpointPayload,
      });
      if (data?.error || data?.status === "error") {
        const msg = data?.error || data?.message || "Failed to run workflow";
        api.toast.error(msg);
        return;
      }
      const promptId = data?.prompt_id || data?.promptId;
      if (promptId) {
        api.toast.success(`Started generation: ${promptId}`);
      } else {
        api.toast.success("Workflow started");
      }
    } catch (e) {
      console.error("Failed to run workflow", e);
      api.toast.error("Failed to run workflow");
    }

    const state = api.windows?.getState?.();
    const existing = state?.windows?.[quickRunnerWindowId];
    if (!existing) {
      if (api.windows?.open) {
        api.windows.open(
          quickRunnerWindowId,
          "Comfy Quick Runner",
          quickRunnerComponentId,
          { storagePanelId },
        );
      } else if (api.windows?.spawn) {
        api.windows.spawn(quickRunnerComponentId, "Comfy Quick Runner", {
          storagePanelId,
        });
      }
    }
  };

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    const payload = parseInputPayload(event);
    if (!payload?.key) return;
    if (payload.workflowKey && payload.workflowKey !== workflowKey) {
      api.toast.info("Input belongs to a different workflow.");
      return;
    }
    setCuratedByWorkflow((prev) => {
      const current = prev[workflowKey] || [];
      if (current.includes(payload.key as string)) return prev;
      return {
        ...prev,
        [workflowKey]: [...current, payload.key as string],
      };
    });
  };

  const headerTitle =
    selectedWorkflow?.name ||
    selectedWorkflow?.id ||
    selectedId ||
    (loading ? "Loading workflows…" : "No workflow selected");

  return (
    <div id={panelId} className="h-full w-full" {...rest}>
      <Card className="h-full border-muted/40 bg-background/60 backdrop-blur">
        <CardHeader className="py-1 px-3 flex flex-row items-center justify-between">
          <CardTitle className="text-[11px] font-medium truncate">
            {headerTitle}
          </CardTitle>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7"
            onClick={() => setShowLabels((prev) => !prev)}
            title={showLabels ? "Hide labels" : "Show labels"}
          >
            {showLabels ? (
              <EyeOff className="h-4 w-4" />
            ) : (
              <Eye className="h-4 w-4" />
            )}
          </Button>
        </CardHeader>
        <CardContent
          className="flex h-full flex-col gap-2"
          onDragOver={(event) => event.preventDefault()}
          onDrop={handleDrop}
        >
          {curatedKeys.length > 0 ? (
            <div className="space-y-2">
              {curatedKeys.map((key) => (
                <div key={key} className="space-y-1">
                  {showLabels && (
                    <div className="flex items-center justify-between gap-2">
                      <Label className="text-[11px] text-muted-foreground">
                        {inputLabels[key] || key}
                      </Label>
                      <div className="flex items-center gap-2">
                        <GripVertical className="h-3 w-3 text-muted-foreground" />
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-6 w-6"
                          onClick={() =>
                            setCuratedByWorkflow((prev) => {
                              const current = prev[workflowKey] || [];
                              return {
                                ...prev,
                                [workflowKey]: current.filter(
                                  (item) => item !== key,
                                ),
                              };
                            })
                          }
                          title="Unpin"
                        >
                          <X className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  )}
                  {renderPinnedInput(key)}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-xs text-muted-foreground">
              Drag inputs here to pin them.
            </div>
          )}
          <Button
            size="lg"
            className="mt-auto"
            onClick={handleRun}
            disabled={!selectedId}
          >
            <Play className="w-5 h-5 mr-2" /> Run Workflow
          </Button>
        </CardContent>
      </Card>
    </div>
  );
};
