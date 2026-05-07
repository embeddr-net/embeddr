import React, { useEffect, useMemo, useRef, useState } from "react";
import { EmbeddrDnDTypes } from "@embeddr/react-ui/lib/dnd";
import { publishReactiveArtifactState } from "@embeddr/react-ui/lib/reactive";
import { usePluginDrop, usePluginStorage } from "@embeddr/react-ui/hooks";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import {
  Badge,
  Button,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@embeddr/react-ui/ui";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@embeddr/react-ui/ui";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@embeddr/react-ui/ui";
import { Input } from "@embeddr/react-ui/ui";
import { Label } from "@embeddr/react-ui/ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import { Switch } from "@embeddr/react-ui/ui";
import { Textarea } from "@embeddr/react-ui/ui";
import {
  ArrowDown,
  ArrowUp,
  GripVertical,
  Link2,
  Play,
  RefreshCw,
  Shuffle,
  Square,
  Star,
  StarOff,
  Trash2,
  Zap,
} from "lucide-react";
import {
  CollectionSelector,
  Collection,
} from "../components/CollectionSelector";
import { PluginImageSelector } from "../components/PluginImageSelector";
import {
  type ComfyWorkflow,
  type ComfyEndpoint,
  type ExposedInput,
  EXPOSURE_ZEN,
  normalizeExposedInputs,
} from "../types";
import {
  buildComfyInputLinkId,
  makeComfyInputLinkArtifact,
  looksLikeUuid,
  readComfyInputLink,
  writeComfyInputLink,
} from "../lib/inputLinkState";
import { resolvePluginApiBase } from "../lib/utils";

const extractUuidFromValue = (value: unknown): string => {
  const text = String(value || "").trim();
  if (!text) return "";
  if (looksLikeUuid(text)) return text;
  const match = text.match(
    /\/artifacts\/([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:\/|$|\?)/i,
  );
  return match?.[1] || "";
};

const extractDroppedArtifactId = (artifact: any): string => {
  const directCandidates = [
    artifact?.id,
    artifact?.artifactId,
    artifact?.artifact_id,
    artifact?.embeddr_id,
  ];
  for (const candidate of directCandidates) {
    const resolved = extractUuidFromValue(candidate);
    if (resolved) return resolved;
  }

  const urlCandidates = [
    artifact?.content_url,
    artifact?.preview_url,
    artifact?.previewUrl,
    artifact?.imageUrl,
    artifact?.videoUrl,
    artifact?.url,
    artifact?.path,
  ];
  for (const candidate of urlCandidates) {
    const resolved = extractUuidFromValue(candidate);
    if (resolved) return resolved;
  }

  return "";
};

const formatEnumOptionLabel = (inp: ExposedInput, option: string): string => {
  if (inp.options_source === "comfy:loras") {
    const normalized = String(option || "");
    const filename = normalized.split(/[/\\]/).pop();
    return filename || normalized;
  }
  return String(option || "");
};

const shouldUseSearchableEnumInput = (
  inp: ExposedInput,
  options: string[],
): boolean => {
  return inp.options_source === "comfy:loras" || options.length >= 80;
};

const safeTimestamp = (value: any) => {
  const ts = new Date(value || 0).getTime();
  return Number.isFinite(ts) ? ts : 0;
};

const parseJsonObject = (value: any): Record<string, any> | null => {
  if (!value) return null;
  if (typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, any>;
  }
  if (typeof value !== "string") return null;
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, any>;
    }
  } catch {
    return null;
  }
  return null;
};

const extractWorkflowInputsPayload = (
  annotation: any,
): Record<string, any> | null => {
  const candidates = [
    annotation?.text,
    annotation?.value,
    annotation?.content,
    annotation?.payload,
    annotation?.data,
    annotation?.metadata_json,
  ];

  for (const candidate of candidates) {
    const parsed = parseJsonObject(candidate);
    if (!parsed) continue;
    const nested =
      parseJsonObject(parsed.workflow_inputs) ||
      parseJsonObject(parsed.provenance) ||
      parsed;
    if (!nested || typeof nested !== "object") continue;
    const hasWorkflowContext =
      nested.workflow_artifact_id ||
      nested.workflow_id ||
      nested.workflow_name ||
      nested.execution_id ||
      nested.inputs;
    if (hasWorkflowContext) return nested;
  }

  return null;
};

const normalizeApiItems = (value: any): any[] => {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return [];
  if (
    value.annotation_type ||
    value.annotationType ||
    value.plugin_name ||
    value.artifact_id
  ) {
    return [value];
  }
  if (Array.isArray(value?.items)) return value.items;
  if (Array.isArray(value?.annotations)) return value.annotations;
  if (Array.isArray(value?.data)) return value.data;
  if (value?.data && typeof value.data === "object") {
    const vals = Object.values(value.data);
    if (
      vals.length &&
      vals.every((entry) => entry && typeof entry === "object")
    ) {
      return vals;
    }
  }
  const rootVals = Object.values(value);
  if (
    rootVals.length &&
    rootVals.every((entry) => entry && typeof entry === "object")
  ) {
    return rootVals;
  }
  return [];
};

const pickRelatedArtifactId = (entry: any): string | null => {
  if (!entry || typeof entry !== "object") return null;

  const candidates = [
    entry?.id,
    entry?.artifact_id,
    entry?.artifactId,
    entry?.child_id,
    entry?.childId,
    entry?.target_id,
    entry?.targetId,
    entry?.source_id,
    entry?.sourceId,
  ];

  for (const candidate of candidates) {
    const value = String(candidate || "").trim();
    if (looksLikeUuid(value)) return value;
  }

  return null;
};

const latestOutputStorageKey = (backendUrl: string) => {
  const base = resolvePluginApiBase(backendUrl || "")
    .replace(/\/api(?:\/v\d+)?\/?$/, "")
    .replace(/\/$/, "");
  return `embeddr:comfy:latest-output-artifact:${base}`;
};

const getArtifactGenerationFeature = async (
  api: EmbeddrAPI,
  artifactId: string,
): Promise<Record<string, any> | null> => {
  // Try features API first (new ECS system)
  const backendUrl = ((api as any).utils?.backendUrl || "").replace(/\/+$/, "").replace(/\/api(\/v\d+)?$/, "");
  const apiBase = backendUrl ? `${backendUrl}/api/v1` : "/api/v1";
  const headers: Record<string, string> = {};
  const key = (api as any).utils?.getApiKey?.();
  if (key) headers["X-API-Key"] = key;

  try {
    const resp = await fetch(`${apiBase}/artifacts/${artifactId}/features`, { headers, credentials: "include" });
    if (resp.ok) {
      const features = await resp.json();
      const items = Array.isArray(features) ? features : features?.items || [];
      const gen = items.find(
        (f: any) => f.feature_type === "comfyui:generation" || f.name === "generation_params",
      );
      if (gen) {
        // Parse feature data from storage_ref or metadata_json
        const data = typeof gen.storage_ref === "string" ? JSON.parse(gen.storage_ref) : (gen.metadata_json || gen.storage_ref || {});
        if (data && typeof data === "object" && (data.workflow_id || data.workflow_artifact_id || data.inputs)) {
          return data;
        }
      }
    }
  } catch {
    // features API not available, fall through
  }
  return null;
};

const getArtifactAnnotations = async (api: EmbeddrAPI, artifactId: string) => {
  // Check features first
  const feature = await getArtifactGenerationFeature(api, artifactId);
  if (feature) {
    // Wrap in annotation-like shape so extractWorkflowInputsPayload can parse it
    return [{ annotation_type: "comfyui:workflow_inputs", text: JSON.stringify(feature) }];
  }

  // Legacy: fall back to annotations
  const artifactsApi: any = (api as any)?.artifacts;
  if (typeof artifactsApi?.getAnnotations === "function") {
    try {
      const direct = await artifactsApi.getAnnotations(artifactId);
      const items = normalizeApiItems(direct);
      if (items.length) return items;
    } catch {
      // fallback to lotus capability below
    }
  }

  const candidates = [
    "embeddr-core.artifact.annotations",
    "artifact.annotations",
  ];
  for (const capId of candidates) {
    try {
      const viaLotus = await api.lotus.invoke(capId, {
        artifact_id: artifactId,
        annotation_type: "comfyui:workflow_inputs",
      });
      return normalizeApiItems(
        viaLotus?.annotations || viaLotus?.data || viaLotus,
      );
    } catch {
      // try next capability id
    }
  }
  return [];
};

const getArtifactLineageChildren = async (
  api: EmbeddrAPI,
  artifactId: string,
) => {
  const artifactsApi: any = (api as any)?.artifacts;
  if (typeof artifactsApi?.getLineage === "function") {
    try {
      const direct = await artifactsApi.getLineage(artifactId);
      return normalizeApiItems(direct?.children || direct);
    } catch {
      // fallback to lotus capability below
    }
  }

  const candidates = ["embeddr-core.artifact.lineage", "artifact.lineage"];
  for (const capId of candidates) {
    try {
      const viaLotus = await api.lotus.invoke(capId, {
        artifact_id: artifactId,
        direction: "children",
        depth: 1,
      });
      return normalizeApiItems(
        viaLotus?.children || viaLotus?.data || viaLotus,
      );
    } catch {
      // try next capability id
    }
  }
  return [];
};

const getArtifactRelations = async (api: EmbeddrAPI, artifactId: string) => {
  const artifactsApi: any = (api as any)?.artifacts;
  if (typeof artifactsApi?.getRelations === "function") {
    try {
      const direct = await artifactsApi.getRelations(artifactId);
      return normalizeApiItems(direct);
    } catch {
      // fallback to lotus capability below
    }
  }

  const candidates = ["embeddr-core.artifact.relations", "artifact.relations"];
  for (const capId of candidates) {
    try {
      const viaLotus = await api.lotus.invoke(capId, {
        artifact_id: artifactId,
      });
      return normalizeApiItems(
        viaLotus?.relations || viaLotus?.data || viaLotus,
      );
    } catch {
      // try next capability id
    }
  }
  return [];
};

const ArtifactInput: React.FC<{
  api: EmbeddrAPI;
  value: string;
  onChange: (val: string) => void;
  label?: string;
}> = ({ api, value, onChange, label }) => {
  const { isDragOver, handleDragOver, handleDrop, handleDragLeave } =
    usePluginDrop({
      onArtifact: (artifact: any) => {
        const artifactId =
          artifact?.id || artifact?.artifactId || artifact?.artifact_id || null;
        const url = artifact?.url || artifact?.imageUrl || null;

        if (artifactId) {
          onChange(String(artifactId));
          api.toast.success("Updated artifact input.");
          return;
        }

        if (url && typeof url === "string") {
          onChange(url);
          api.toast.success("Updated artifact input.");
        }
      },
      onUrl: (url: string) => {
        if (!url) return;
        onChange(url);
        api.toast.success("Updated artifact input.");
      },
    });

  return (
    <div
      className={
        isDragOver ? "rounded-md ring-2 ring-primary/40" : "rounded-md"
      }
      onDragOver={(event) => {
        event.stopPropagation();
        handleDragOver(event);
      }}
      onDrop={(event) => {
        event.stopPropagation();
        handleDrop(event);
      }}
      onDragLeave={(event) => {
        event.stopPropagation();
        handleDragLeave(event);
      }}
    >
      <PluginImageSelector
        api={api}
        value={value}
        onChange={(v) => onChange(v)}
        label={label}
      />
    </div>
  );
};

export const ComfyUIQuickWorkflowRunnerPanel: React.FC<{
  api: EmbeddrAPI;
  pluginId?: string;
  id?: string;
  onClose?: () => void;
  [key: string]: any;
}> = ({ api, pluginId = "embeddr-comfyui", id, onClose, ...rest }) => {
  const backendUrl = (api as any)?.utils?.backendUrl || "";
  const panelId = id || rest.id || `${pluginId}-quick-run`;
  const storageId = rest.storagePanelId || panelId;
  const [workflows, setWorkflows] = useState<ComfyWorkflow[]>([]);
  const [selectedId, setSelectedId] = usePluginStorage<string>(
    storageId,
    "selected-workflow-id",
    "",
  );
  const [meta, setMeta] = useState<any>(null);
  const [inputsByWorkflow, setInputsByWorkflow] = usePluginStorage<
    Record<string, Record<string, any>>
  >(storageId, "inputs-by-workflow", {});
  const [loading, setLoading] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [colLoading, setColLoading] = useState(false);
  const [colCreating, setColCreating] = useState(false);
  const [enumOptions, setEnumOptions] = useState<Record<string, string[]>>({});
  const [intModesByWorkflow, setIntModesByWorkflow] = usePluginStorage<
    Record<string, Record<string, "static" | "increment" | "randomize">>
  >(storageId, "int-modes-by-workflow", {});
  const [autoQueueEnabled, setAutoQueueEnabled] = usePluginStorage<boolean>(
    storageId,
    "auto-queue",
    false,
  );
  const [runOnChangeEnabled, setRunOnChangeEnabled] = usePluginStorage<boolean>(
    storageId,
    "run-on-change",
    false,
  );
  const [queueRemaining, setQueueRemaining] = useState<number | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [endpoints, setEndpoints] = useState<ComfyEndpoint[]>([]);
  const [endpointsLoading, setEndpointsLoading] = useState(false);
  const [endpointStrategy, setEndpointStrategy] = usePluginStorage<string>(
    storageId,
    "endpoint-strategy",
    "default",
  );
  const [endpointId, setEndpointId] = usePluginStorage<string>(
    storageId,
    "endpoint-id",
    "",
  );
  const [workflowPanelOpen, setWorkflowPanelOpen] = usePluginStorage<boolean>(
    storageId,
    "workflow-panel-open",
    false,
  );
  const [curatedByWorkflow, setCuratedByWorkflow] = usePluginStorage<
    Record<string, string[]>
  >(storageId, "curated-inputs", {});
  const [showCuratedOnly, setShowCuratedOnly] = usePluginStorage<boolean>(
    storageId,
    "curated-only",
    false,
  );
  const [inputTypesByWorkflow, setInputTypesByWorkflow] = usePluginStorage<
    Record<string, Record<string, string>>
  >(storageId, "input-types-by-workflow", {});
  const [inputLabelsByWorkflow, setInputLabelsByWorkflow] = usePluginStorage<
    Record<string, Record<string, string>>
  >(storageId, "input-labels-by-workflow", {});
  const [inputOrderByWorkflow, setInputOrderByWorkflow] = usePluginStorage<
    Record<string, string[]>
  >(storageId, "input-order-by-workflow", {});
  const [runRequest, setRunRequest] = usePluginStorage<number>(
    storageId,
    "run-request",
    0,
  );

  const activeExecutionIdRef = useRef<string | null>(null);
  const queuedForExecutionRef = useRef<string | null>(null);
  const handleRunRef = useRef<() => void>(() => undefined);
  const runOnChangeTimerRef = useRef<number | null>(null);

  const workflowKey = selectedId || "__default__";
  const inputValues = inputsByWorkflow[workflowKey] || {};
  const intModes = intModesByWorkflow[workflowKey] || {};
  const curatedKeys = curatedByWorkflow[workflowKey] || [];
  const inputTypesForWorkflow = inputTypesByWorkflow[workflowKey] || {};
  const inputLabelsForWorkflow = inputLabelsByWorkflow[workflowKey] || {};
  const inputOrderForWorkflow = inputOrderByWorkflow[workflowKey] || [];
  const runButtonDragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [curatedDragKey, setCuratedDragKey] = useState<string | null>(null);
  const lastRunRequestRef = useRef(0);

  const selectedWorkflow = useMemo(
    () => workflows.find((wf) => wf.id === selectedId) || null,
    [workflows, selectedId],
  );

  const queueRunOnChange = () => {
    if (!runOnChangeEnabled || !selectedWorkflow) return;
    if (runOnChangeTimerRef.current) {
      window.clearTimeout(runOnChangeTimerRef.current);
    }
    runOnChangeTimerRef.current = window.setTimeout(() => {
      runOnChangeTimerRef.current = null;
      handleRunRef.current?.();
    }, 300);
  };

  const syncInputLinkState = (
    workflowId: string,
    inputKey: string,
    value: any,
    inputLabel?: string,
  ) => {
    const type = inputTypesForWorkflow[inputKey];
    if (!(type === "image" || type === "artifact_refs")) return;

    const normalizedValue =
      value !== undefined && value !== null ? String(value).trim() : "";
    const artifactId = looksLikeUuid(normalizedValue) ? normalizedValue : null;
    const linkId = buildComfyInputLinkId({
      pluginId,
      panelId: storageId,
      workflowId,
      inputKey,
    });

    writeComfyInputLink(linkId, {
      artifactId,
      inputValue: normalizedValue || undefined,
      workflowId,
      workflowName: selectedWorkflow?.name,
      inputKey,
      inputLabel: inputLabel || inputLabelsForWorkflow[inputKey] || inputKey,
    });
  };

  const handleInputLinkDragStart = (
    event: React.DragEvent,
    inp: ExposedInput,
  ) => {
    const inputKey = getInputKey(inp);
    const linkId = buildComfyInputLinkId({
      pluginId,
      panelId: storageId,
      workflowId: workflowKey,
      inputKey,
    });

    const currentValue = inputValues[inputKey];
    syncInputLinkState(
      workflowKey,
      inputKey,
      currentValue,
      inp.label || inp.port,
    );

    const linkedState = readComfyInputLink(linkId);
    const currentValueString = String(currentValue || "").trim();
    const linkedInputValueString = String(linkedState?.inputValue || "").trim();
    const artifactIdMatch = currentValueString.match(
      /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i,
    );
    const linkedInputValueMatch = linkedInputValueString.match(
      /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i,
    );
    const linkedArtifactId =
      String(linkedState?.artifactId || "").trim() ||
      linkedInputValueMatch?.[0] ||
      artifactIdMatch?.[0] ||
      "";

    const payload = makeComfyInputLinkArtifact({
      linkId,
      pluginId,
      backendUrl,
      workflowId: workflowKey,
      workflowName: selectedWorkflow?.name,
      inputKey,
      inputLabel: inp.label || inp.port,
      artifactId: looksLikeUuid(linkedArtifactId)
        ? linkedArtifactId
        : undefined,
    });

    event.dataTransfer.setData(
      EmbeddrDnDTypes.ARTIFACT,
      JSON.stringify(payload),
    );
    event.dataTransfer.setData(
      EmbeddrDnDTypes.ARTIFACT_TYPE,
      "comfy_input_link",
    );
    event.dataTransfer.setData(EmbeddrDnDTypes.IMAGE_URL, payload.url);
    event.dataTransfer.setData("text/plain", payload.url);
    event.dataTransfer.effectAllowed = "copy";
  };

  const fetchWorkflows = async () => {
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
      console.error("Failed to fetch workflows", e);
      api.toast.error("Failed to fetch workflows");
    } finally {
      setLoading(false);
    }
  };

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

  const loadWorkflowDetails = async (workflow: ComfyWorkflow | null) => {
    if (!workflow) return;
    setDetailsLoading(true);
    try {
      const details = await api.lotus.invoke(`${pluginId}.get_workflow`, {
        workflow_id: workflow.id,
        exposure_mask: EXPOSURE_ZEN,
      });
      const nextMeta = details?.meta || null;
      setMeta(nextMeta);

      const exposed = normalizeExposedInputs(nextMeta);
      if (exposed.some((i: any) => i.type === "collection_id")) {
        fetchCollections();
      }
    } catch (e) {
      console.error("Failed to load workflow details", e);
      api.toast.error("Failed to load workflow details");
    } finally {
      setDetailsLoading(false);
    }
  };

  const fetchEndpoints = async () => {
    setEndpointsLoading(true);
    try {
      const data = await api.lotus.invoke(`${pluginId}.list_endpoints`);
      const list = data?.data || data?.items || data;
      const normalized = Array.isArray(list) ? list : [];
      setEndpoints(normalized);

      if (!endpointId && normalized.length > 0) {
        const active = normalized.find((endpoint) => endpoint.active);
        setEndpointId(active?.id || normalized[0].id);
      }
    } catch (e) {
      console.warn("Failed to fetch endpoints", e);
    } finally {
      setEndpointsLoading(false);
    }
  };

  useEffect(() => {
    fetchWorkflows();
    fetchEndpoints();
  }, []);

  useEffect(() => {
    if (selectedWorkflow) {
      loadWorkflowDetails(selectedWorkflow);
    }
  }, [selectedWorkflow?.id]);

  const effectiveInputs: ExposedInput[] = useMemo(() => {
    const allInputs = normalizeExposedInputs(meta);
    const zenInputs = allInputs.filter(
      (inp) => ((inp.exposure ?? 0) & EXPOSURE_ZEN) === EXPOSURE_ZEN,
    );
    const visibleInputs = zenInputs.length > 0 ? zenInputs : allInputs;
    if (!visibleInputs.length || !inputOrderForWorkflow.length) {
      return visibleInputs;
    }

    const orderIndex = new Map(
      inputOrderForWorkflow.map((key, index) => [key, index]),
    );
    return [...visibleInputs].sort((a, b) => {
      const aKey = `${a.node}_${a.port}`;
      const bKey = `${b.node}_${b.port}`;
      const aIndex = orderIndex.get(aKey);
      const bIndex = orderIndex.get(bKey);
      if (aIndex === undefined && bIndex === undefined) return 0;
      if (aIndex === undefined) return 1;
      if (bIndex === undefined) return -1;
      return aIndex - bIndex;
    });
  }, [meta, inputOrderForWorkflow]);

  useEffect(() => {
    if (!effectiveInputs.length) return;
    const nextOrder = [
      ...inputOrderForWorkflow.filter((key) =>
        effectiveInputs.some((inp) => `${inp.node}_${inp.port}` === key),
      ),
      ...effectiveInputs
        .map((inp) => `${inp.node}_${inp.port}`)
        .filter((key) => !inputOrderForWorkflow.includes(key)),
    ];
    if (
      nextOrder.length === inputOrderForWorkflow.length &&
      nextOrder.every((key, index) => inputOrderForWorkflow[index] === key)
    ) {
      return;
    }
    setInputOrderByWorkflow((prev) => ({
      ...prev,
      [workflowKey]: nextOrder,
    }));
  }, [
    effectiveInputs,
    inputOrderForWorkflow,
    setInputOrderByWorkflow,
    workflowKey,
  ]);

  useEffect(() => {
    if (!effectiveInputs.length) return;
    const nextTypes: Record<string, string> = {};
    effectiveInputs.forEach((inp) => {
      nextTypes[`${inp.node}_${inp.port}`] = inp.type || "string";
    });

    const current = inputTypesForWorkflow;
    const currentKeys = Object.keys(current);
    const nextKeys = Object.keys(nextTypes);
    if (
      currentKeys.length === nextKeys.length &&
      nextKeys.every((key) => current[key] === nextTypes[key])
    ) {
      return;
    }

    setInputTypesByWorkflow((prev) => ({
      ...prev,
      [workflowKey]: nextTypes,
    }));
  }, [
    effectiveInputs,
    inputTypesForWorkflow,
    setInputTypesByWorkflow,
    workflowKey,
  ]);

  useEffect(() => {
    if (!effectiveInputs.length) return;
    const nextLabels: Record<string, string> = {};
    effectiveInputs.forEach((inp) => {
      nextLabels[`${inp.node}_${inp.port}`] = inp.label || inp.port;
    });

    const current = inputLabelsForWorkflow;
    const currentKeys = Object.keys(current);
    const nextKeys = Object.keys(nextLabels);
    if (
      currentKeys.length === nextKeys.length &&
      nextKeys.every((key) => current[key] === nextLabels[key])
    ) {
      return;
    }

    setInputLabelsByWorkflow((prev) => ({
      ...prev,
      [workflowKey]: nextLabels,
    }));
  }, [
    effectiveInputs,
    inputLabelsForWorkflow,
    setInputLabelsByWorkflow,
    workflowKey,
  ]);

  useEffect(() => {
    if (!effectiveInputs.length) return;
    effectiveInputs.forEach((inp) => {
      if (!(inp.type === "image" || inp.type === "artifact_refs")) return;
      const key = `${inp.node}_${inp.port}`;
      const val = inputValues[key];
      const normalizedValue =
        val !== undefined && val !== null ? String(val).trim() : "";
      const artifactId = looksLikeUuid(normalizedValue)
        ? normalizedValue
        : null;
      const linkId = buildComfyInputLinkId({
        pluginId,
        panelId: storageId,
        workflowId: workflowKey,
        inputKey: key,
      });
      writeComfyInputLink(linkId, {
        artifactId,
        inputValue: normalizedValue || undefined,
        workflowId: workflowKey,
        workflowName: selectedWorkflow?.name,
        inputKey: key,
        inputLabel: inp.label || inp.port,
      });
    });
  }, [
    effectiveInputs,
    inputValues,
    workflowKey,
    pluginId,
    storageId,
    selectedWorkflow?.name,
  ]);

  const handleLatestDragStart = (e: React.DragEvent) => {
    const latestUri = "embeddr://reactive/latest?channel=comfyui";
    const payload = {
      id: "comfy_latest",
      type: "comfy_latest",
      url: latestUri,
      backendUrl,
    };

    e.dataTransfer.setData(EmbeddrDnDTypes.ARTIFACT, JSON.stringify(payload));
    e.dataTransfer.setData(EmbeddrDnDTypes.ARTIFACT_TYPE, "comfy_latest");
    e.dataTransfer.setData(EmbeddrDnDTypes.IMAGE_URL, latestUri);
    e.dataTransfer.setData("text/plain", latestUri);
    e.dataTransfer.effectAllowed = "copy";
  };

  const handleLatestInputDragStart = (e: React.DragEvent) => {
    const sourceUri = "embeddr://reactive/latest?channel=comfyui";
    const lineageParentUri = `embeddr://reactive/lineage-parent?source=${encodeURIComponent(sourceUri)}`;
    const payload = {
      id: "comfy_latest_input",
      type: "comfy_latest_input",
      url: lineageParentUri,
      title: "Reactive Parent Input",
      backendUrl,
    };

    e.dataTransfer.setData(EmbeddrDnDTypes.ARTIFACT, JSON.stringify(payload));
    e.dataTransfer.setData(EmbeddrDnDTypes.ARTIFACT_TYPE, "comfy_latest_input");
    e.dataTransfer.setData(EmbeddrDnDTypes.IMAGE_URL, lineageParentUri);
    e.dataTransfer.setData("text/plain", lineageParentUri);
    e.dataTransfer.effectAllowed = "copy";
  };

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

  const updateInputValues = (next: Record<string, any>) => {
    setInputsByWorkflow((prev) => ({
      ...prev,
      [workflowKey]: next,
    }));
  };

  const updateInputValue = (key: string, val: any) => {
    setInputsByWorkflow((prev) => ({
      ...prev,
      [workflowKey]: {
        ...(prev[workflowKey] || {}),
        [key]: val,
      },
    }));

    syncInputLinkState(workflowKey, key, val);
    queueRunOnChange();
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

  const getInputKey = (inp: ExposedInput) => `${inp.node}_${inp.port}`;

  const isCurated = (key: string) => curatedKeys.includes(key);

  const toggleCurated = (key: string) => {
    setCuratedByWorkflow((prev) => {
      const current = prev[workflowKey] || [];
      const next = current.includes(key)
        ? current.filter((item) => item !== key)
        : [...current, key];
      return {
        ...prev,
        [workflowKey]: next,
      };
    });
  };

  const reorderInputKey = (sourceKey: string, targetKey: string) => {
    setInputOrderByWorkflow((prev) => {
      const baseOrder =
        prev[workflowKey]?.length
          ? [...prev[workflowKey]]
          : effectiveInputs.map((inp) => `${inp.node}_${inp.port}`);
      const from = baseOrder.indexOf(sourceKey);
      const to = baseOrder.indexOf(targetKey);
      if (from === -1 || to === -1 || from === to) return prev;
      const next = [...baseOrder];
      next.splice(from, 1);
      next.splice(to, 0, sourceKey);
      return {
        ...prev,
        [workflowKey]: next,
      };
    });
  };

  const moveInputKey = (key: string, direction: -1 | 1) => {
    setInputOrderByWorkflow((prev) => {
      const baseOrder =
        prev[workflowKey]?.length
          ? [...prev[workflowKey]]
          : effectiveInputs.map((inp) => `${inp.node}_${inp.port}`);
      const from = baseOrder.indexOf(key);
      if (from === -1) return prev;
      const to = from + direction;
      if (to < 0 || to >= baseOrder.length) return prev;
      const next = [...baseOrder];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return {
        ...prev,
        [workflowKey]: next,
      };
    });
  };

  const handleCuratedDragStart = (key: string, event: React.DragEvent) => {
    setCuratedDragKey(key);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", key);
  };

  const handleCuratedDragEnter = (key: string) => {
    if (!curatedDragKey || curatedDragKey === key) return;
    reorderInputKey(curatedDragKey, key);
  };

  const handleCuratedDragEnd = () => {
    setCuratedDragKey(null);
  };

  const handleInputDragStart = (inp: ExposedInput, event: React.DragEvent) => {
    const key = getInputKey(inp);
    const payload = {
      key,
      label: inp.label || inp.port,
      workflowKey,
    };
    event.dataTransfer.setData(
      "application/x-embeddr-comfy-input",
      JSON.stringify(payload),
    );
    event.dataTransfer.setData("text/plain", key);
    event.dataTransfer.effectAllowed = "copy";
  };

  const renderInput = (inp: ExposedInput) => {
    const key = getInputKey(inp);
    const value = inputValues[key] !== undefined ? inputValues[key] : "";
    const onChange = (val: any) => updateInputValue(key, val);

    if (inp.type === "collection_id") {
      return (
        <CollectionSelector
          collections={collections}
          loading={colLoading}
          fetchCollections={fetchCollections}
          createCollection={createCollection}
          creating={colCreating}
          selectedId={value}
          onSelect={(c) => onChange(c.id)}
        />
      );
    }

    if (inp.type === "artifact_refs" || inp.type === "image") {
      return (
        <div className="space-y-2">
          <ArtifactInput
            api={api}
            value={value}
            onChange={onChange}
            label={`Artifact ID for ${inp.label || inp.port}`}
          />
          <div
            className="inline-flex items-center gap-1 rounded-md border border-dashed px-2 py-1 text-[10px] text-muted-foreground cursor-grab"
            draggable
            onDragStart={(event) => handleInputLinkDragStart(event, inp)}
            title="Drag linked image input"
          >
            <Link2 className="h-3 w-3" />
            Drag input link
          </div>
        </div>
      );
    }

    if (inp.type === "enum" || inp.options_source) {
      const options = Array.isArray(inp.options_source)
        ? inp.options_source
        : inp.options_source
          ? enumOptions[inp.options_source]
          : undefined;

      if (options && options.length > 0) {
        if (shouldUseSearchableEnumInput(inp, options)) {
          const listId = `${pluginId}-${workflowKey}-${key}-options`;
          return (
            <div className="space-y-1">
              <Input
                value={value}
                onChange={(e) => onChange(e.target.value)}
                placeholder={
                  inp.options_source === "comfy:loras"
                    ? "Search LoRAs..."
                    : "Search options..."
                }
                list={listId}
              />
              <datalist id={listId}>
                {options.map((opt) => (
                  <option
                    key={opt}
                    value={opt}
                    label={formatEnumOptionLabel(inp, opt)}
                  />
                ))}
              </datalist>
              <div className="text-[10px] text-muted-foreground truncate">
                {value
                  ? formatEnumOptionLabel(inp, String(value))
                  : `${options.length} options available`}
              </div>
            </div>
          );
        }

        return (
          <Select value={value} onValueChange={onChange}>
            <SelectTrigger>
              <SelectValue placeholder="Select option" />
            </SelectTrigger>
            <SelectContent>
              {options.map((opt) => (
                <SelectItem key={opt} value={opt}>
                  {formatEnumOptionLabel(inp, opt)}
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
      const mode = intModes[key] || "static";
      return (
        <div className="flex items-center gap-2">
          <Input
            type="number"
            step={inp.type === "float" ? "0.01" : "1"}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="flex-1 h-8"
          />
          {inp.type === "int" && (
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

    if (inp.type === "boolean") {
      const checked =
        typeof value === "boolean"
          ? value
          : String(value).trim().toLowerCase() === "true";
      return (
        <div className="flex min-h-8 items-center justify-between rounded-md border border-border bg-background px-3 py-2">
          <span className="text-xs text-muted-foreground">
            {checked ? "Enabled" : "Disabled"}
          </span>
          <Switch checked={checked} onCheckedChange={onChange} />
        </div>
      );
    }

    if (inp.type === "string_multiline" || inp.multiline) {
      return (
        <Textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={5}
          className="min-h-[120px] resize-y"
        />
      );
    }

    return <Input value={value} onChange={(e) => onChange(e.target.value)} />;
  };

  const handleRun = async () => {
    if (!selectedWorkflow) return;

    const nextValues: Record<string, any> = { ...inputValues };
    effectiveInputs.forEach((inp) => {
      if (inp.type !== "int") return;
      const key = `${inp.node}_${inp.port}`;
      const mode = intModes[key] || "static";
      const raw = nextValues[key];
      const current = parseInt(raw) || 0;

      if (mode === "increment") {
        nextValues[key] = String(current + 1);
      } else if (mode === "randomize") {
        nextValues[key] = String(Math.floor(Math.random() * 1e15));
      }
    });

    updateInputValues(nextValues);

    const inputsPayload: Record<string, any> = {};
    effectiveInputs.forEach((inp) => {
      const key = `${inp.node}_${inp.port}`;
      const val = nextValues[key];
      if (
        val !== undefined &&
        !(typeof val === "string" && val === "")
      ) {
        if (!inputsPayload[inp.node]) inputsPayload[inp.node] = {};
        if (inp.type === "int") {
          const parsed = parseInt(val);
          if (!isNaN(parsed)) inputsPayload[inp.node][inp.port] = parsed;
        } else if (inp.type === "float") {
          const parsed = parseFloat(val);
          if (!isNaN(parsed)) inputsPayload[inp.node][inp.port] = parsed;
        } else if (inp.type === "boolean") {
          inputsPayload[inp.node][inp.port] =
            typeof val === "boolean"
              ? val
              : String(val).trim().toLowerCase() === "true";
        } else {
          inputsPayload[inp.node][inp.port] = val;
        }
      }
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
      const data = await api.lotus.invoke(`${pluginId}.run_workflow`, {
        workflow_name: selectedWorkflow.name,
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
        activeExecutionIdRef.current = String(promptId);
        queuedForExecutionRef.current = null;
        api.toast.success(`Started generation: ${promptId}`);
      } else {
        api.toast.success("Workflow started");
      }
    } catch (e) {
      console.error("Failed to run workflow", e);
      api.toast.error("Failed to run workflow");
    }
  };

  handleRunRef.current = () => {
    void handleRun();
  };

  const handleCancelRuns = async (interruptActive: boolean) => {
    const endpointPayload: Record<string, any> = {};
    if (endpointStrategy && endpointStrategy !== "default") {
      if (endpointStrategy === "specific") {
        if (endpointId) endpointPayload.endpoint_id = endpointId;
      } else {
        endpointPayload.endpoint_strategy = endpointStrategy;
      }
    }

    setCancelBusy(true);
    try {
      const result = await api.lotus.invoke(`${pluginId}.cancel_runs`, {
        clear_pending: true,
        interrupt_active: interruptActive,
        ...endpointPayload,
      });
      if (result?.ok === false || result?.status === "error") {
        api.toast.error(result?.message || "Failed to cancel ComfyUI jobs");
        return;
      }

      setAutoQueueEnabled(false);
      activeExecutionIdRef.current = null;
      queuedForExecutionRef.current = null;
      if (typeof result?.after?.pending === "number") {
        setQueueRemaining(result.after.pending);
      }
      const pendingAfter = result?.after?.pending ?? "?";
      api.toast.success(
        interruptActive
          ? `Interrupted active run and cleared pending queue (pending: ${pendingAfter})`
          : `Cleared pending queue (pending: ${pendingAfter})`,
      );
    } catch (error) {
      console.error("Failed to cancel comfy runs", error);
      api.toast.error("Failed to cancel ComfyUI jobs");
    } finally {
      setCancelBusy(false);
    }
  };

  useEffect(() => {
    if (!runRequest) return;
    if (runRequest === lastRunRequestRef.current) return;
    lastRunRequestRef.current = runRequest;
    handleRunRef.current?.();
  }, [runRequest]);

  useEffect(() => {
    return () => {
      if (runOnChangeTimerRef.current) {
        window.clearTimeout(runOnChangeTimerRef.current);
        runOnChangeTimerRef.current = null;
      }
    };
  }, []);

  const handleRunButtonDragStart = (event: React.DragEvent) => {
    runButtonDragStartRef.current = {
      x: event.clientX,
      y: event.clientY,
    };
    event.dataTransfer.setData("text/plain", "embeddr://comfy/run-button");
    event.dataTransfer.effectAllowed = "copy";
  };

  const handleRunButtonDragEnd = (event: React.DragEvent) => {
    const start = runButtonDragStartRef.current;
    runButtonDragStartRef.current = null;
    if (!start) return;
    const delta =
      Math.abs(event.clientX - start.x) + Math.abs(event.clientY - start.y);
    if (delta < 12) return;
    const componentId = `${pluginId}-comfy-run-button`;
    api.windows?.spawn?.(componentId, "Comfy Run", {
      linkedPanelId: panelId,
      storagePanelId: storageId,
      pluginId,
    });
  };

  const applyExecutionInputs = (execution: any) => {
    const execInputs = execution?.inputs || {};
    const workflowId =
      execInputs.workflow_artifact_id || execInputs.workflow_id || "";
    const workflowName = execInputs.workflow_name || "";

    let resolvedWorkflowId = workflowId ? String(workflowId) : "";
    if (!resolvedWorkflowId && workflowName) {
      const match = workflows.find((wf) => wf.name === workflowName);
      resolvedWorkflowId = match?.id || "";
    }

    if (resolvedWorkflowId) {
      setSelectedId(resolvedWorkflowId);
    }

    const rawInputs =
      execInputs.inputs || execInputs.arguments || execution?.inputs || {};

    const mapped: Record<string, any> = {};
    if (rawInputs && typeof rawInputs === "object") {
      Object.entries(rawInputs).forEach(([nodeId, ports]) => {
        if (!ports || typeof ports !== "object") return;
        Object.entries(ports as Record<string, any>).forEach(([port, val]) => {
          mapped[`${nodeId}_${port}`] = val;
        });
      });
    }

    const targetKey = resolvedWorkflowId || workflowKey;
    setInputsByWorkflow((prev) => ({
      ...prev,
      [targetKey]: {
        ...(prev[targetKey] || {}),
        ...mapped,
      },
    }));

    Object.entries(mapped).forEach(([key, value]) => {
      syncInputLinkState(targetKey, key, value);
    });

    if (Object.keys(mapped).length > 0) {
      setIntModesByWorkflow((prev) => {
        const nextModes = { ...(prev[targetKey] || {}) };
        effectiveInputs.forEach((inp) => {
          if (inp.type !== "int") return;
          const key = `${inp.node}_${inp.port}`;
          if (key in mapped) nextModes[key] = "static";
        });
        return {
          ...prev,
          [targetKey]: nextModes,
        };
      });
    }
  };

  const resolveArtifactProvenance = async (
    artifact: any,
    options?: { allowInputBinding?: boolean },
  ) => {
    try {
      const artifactId = extractDroppedArtifactId(artifact);
      const droppedUrl = String(
        artifact?.content_url ||
          artifact?.preview_url ||
          artifact?.previewUrl ||
          artifact?.imageUrl ||
          artifact?.url ||
          "",
      ).trim();

      const resolveFromArtifactComponent = async (
        candidateArtifactId: string,
      ) => {
        if (!candidateArtifactId) return null;

        console.debug("[ComfyQuickRunner] resolve component", {
          candidateArtifactId,
        });

        const annotations = await getArtifactAnnotations(
          api,
          candidateArtifactId,
        );
        console.debug("[ComfyQuickRunner] annotations fetched", {
          candidateArtifactId,
          count: annotations.length,
        });

        const provenance = annotations
          .filter((ann: any) => {
            const type = String(
              ann?.annotation_type || ann?.annotationType || "",
            ).toLowerCase();
            const plugin = String(ann?.plugin_name || "").toLowerCase();
            if (type === "comfyui:workflow_inputs") return true;
            if (type.endsWith("workflow_inputs") && plugin.includes("comfy")) {
              return true;
            }
            return false;
          })
          .sort((a: any, b: any) => {
            const aTs = Math.max(
              safeTimestamp(a?.updated_at),
              safeTimestamp(a?.created_at),
            );
            const bTs = Math.max(
              safeTimestamp(b?.updated_at),
              safeTimestamp(b?.created_at),
            );
            return bTs - aTs;
          })[0];

        if (!provenance) return null;
        return extractWorkflowInputsPayload(provenance);
      };

      const bindArtifactToImageInput = () => {
        const imageInputs = effectiveInputs.filter(
          (inp) => inp.type === "image" || inp.type === "artifact_refs",
        );
        if (imageInputs.length === 0) return false;
        if (!artifactId && !droppedUrl) return false;

        const preferred =
          imageInputs.find((inp) => {
            const key = `${inp.node}_${inp.port}`;
            const val = inputValues[key];
            return (
              val === undefined || val === null || String(val).trim() === ""
            );
          }) || imageInputs[0];

        const key = `${preferred.node}_${preferred.port}`;
        updateInputValue(key, artifactId || droppedUrl);
        api.toast.success(
          `Set ${preferred.label || preferred.port} from dropped artifact.`,
        );
        return true;
      };

      let fullArtifact = artifact;
      if (artifactId && !artifact?.metadata_json) {
        fullArtifact = await api.artifacts.get(artifactId);
      }

      if (artifactId) {
        try {
          let parsed = await resolveFromArtifactComponent(artifactId);

          if (!parsed) {
            const children = (
              await getArtifactLineageChildren(api, artifactId).catch(() => [])
            ).slice(0, 8);
            console.debug("[ComfyQuickRunner] lineage children", {
              artifactId,
              count: children.length,
            });
            for (const child of children) {
              const childId = pickRelatedArtifactId(child);
              if (!childId || childId === artifactId) continue;
              parsed = await resolveFromArtifactComponent(childId);
              if (parsed) break;
            }
          }

          if (!parsed) {
            const relations = await getArtifactRelations(api, artifactId).catch(
              () => [],
            );
            console.debug("[ComfyQuickRunner] relations", {
              artifactId,
              count: relations.length,
            });
            const related = relations
              .map((entry) => pickRelatedArtifactId(entry))
              .filter((id): id is string => Boolean(id && id !== artifactId))
              .slice(0, 8);

            for (const relatedId of related) {
              parsed = await resolveFromArtifactComponent(relatedId);
              if (parsed) break;
            }
          }

          if (parsed) {
            const workflowArtifactId =
              parsed.workflow_artifact_id || parsed.workflow_id || "";
            const workflowName = parsed.workflow_name || "";
            const inputs =
              parsed.inputs && typeof parsed.inputs === "object"
                ? parsed.inputs
                : {};
            const executionId = String(parsed.execution_id || "").trim();

            if (
              Object.keys(inputs).length > 0 ||
              workflowArtifactId ||
              workflowName
            ) {
              applyExecutionInputs({
                inputs: {
                  workflow_artifact_id: workflowArtifactId,
                  workflow_name: workflowName,
                  inputs,
                },
              });
              api.toast.success("Loaded inputs from artifact provenance.");
              return;
            }

            if (executionId) {
              const execution = await api.executions.get(executionId);
              if (execution?.inputs) {
                applyExecutionInputs(execution);
                api.toast.success("Loaded inputs from provenance execution.");
                return;
              }
            }
          }
        } catch (error) {
          console.warn("Failed to load persisted comfy provenance", error);
        }

        try {
          const comfyTags =
            fullArtifact?.metadata_json?.comfy_meta?.tags ||
            fullArtifact?.metadata?.comfy_meta?.tags ||
            [];
          const tags = Array.isArray(comfyTags)
            ? comfyTags
            : typeof comfyTags === "string"
              ? comfyTags
                  .split(",")
                  .map((t: string) => t.trim())
                  .filter(Boolean)
              : [];

          const execTag = tags.find(
            (tag: string) =>
              tag.startsWith("comfy_job_id:") || tag.startsWith("sys_job_id:"),
          );
          const executionId = execTag?.split(":", 2)?.[1]?.trim();

          if (executionId) {
            const execution = await api.executions.get(executionId);
            if (execution?.inputs) {
              applyExecutionInputs(execution);
              api.toast.success("Loaded inputs from execution metadata.");
              return;
            }
          }
        } catch (error) {
          console.warn(
            "Failed to resolve execution fallback from artifact tags",
            error,
          );
        }
      }

      if (options?.allowInputBinding && bindArtifactToImageInput()) {
        return;
      }

      api.toast.info(
        artifactId
          ? `No persisted Comfy provenance found on artifact ${artifactId}.`
          : "No persisted Comfy provenance found on that artifact.",
      );
    } catch (error) {
      console.error("Failed to resolve artifact provenance", error);
      api.toast.error("Failed to resolve artifact provenance.");
    }
  };

  const { isDragOver, handleDragOver, handleDrop, handleDragLeave } =
    usePluginDrop({
      onArtifact: (artifact: any) =>
        resolveArtifactProvenance(artifact, { allowInputBinding: false }),
      onUrl: (url: string) =>
        resolveArtifactProvenance(
          {
            url,
            content_url: url,
          },
          { allowInputBinding: false },
        ),
    });

  useEffect(() => {
    const events = (api as any)?.events;
    if (!events?.on) return;

    const handleMessage = (msg: any) => {
      const source = msg?.source;
      if (!(source === "comfyui" || source === "embeddr-comfyui")) return;

      const execId =
        msg?.data?.execution_id ||
        msg?.data?.executionId ||
        msg?.data?.prompt_id ||
        msg?.data?.promptId ||
        null;

      if (msg.type === "status" || msg.type === "status_response") {
        const remaining =
          msg.data?.status?.exec_info?.queue_remaining ??
          msg.data?.queue_status?.remaining ??
          null;
        if (typeof remaining === "number") {
          setQueueRemaining(remaining);
        }
      }

      if (msg.type === "execution_start" || msg.type === "executing") {
        if (
          !execId ||
          !activeExecutionIdRef.current ||
          execId === activeExecutionIdRef.current
        ) {
          activeExecutionIdRef.current = execId;
          queuedForExecutionRef.current = null;
        }
        return;
      }

      if (msg.type === "execution_error") {
        if (execId && execId === activeExecutionIdRef.current) {
          activeExecutionIdRef.current = null;
          queuedForExecutionRef.current = null;
        }
        return;
      }

      if (
        msg.type === "artifact_created" ||
        msg.type === "artifact.created" ||
        msg.type === "executed"
      ) {
        const latestArtifactId = String(
          msg?.data?.artifact_id || msg?.data?.id || "",
        ).trim();
        if (latestArtifactId && looksLikeUuid(latestArtifactId)) {
          try {
            if (typeof window !== "undefined" && window.localStorage) {
              window.localStorage.setItem(
                latestOutputStorageKey((api as any)?.utils?.backendUrl || ""),
                latestArtifactId,
              );
            }
          } catch {
            // no-op
          }
          publishReactiveArtifactState({
            uri: "embeddr://reactive/latest?channel=comfyui",
            artifactId: latestArtifactId,
            scope: (api as any)?.utils?.backendUrl || "",
          });
          publishReactiveArtifactState({
            uri: "embeddr://comfy/latest",
            artifactId: latestArtifactId,
            scope: (api as any)?.utils?.backendUrl || "",
          });
        }

        if (!autoQueueEnabled) return;
        if (!execId || execId !== activeExecutionIdRef.current) return;
        if (queuedForExecutionRef.current === execId) return;
        queuedForExecutionRef.current = execId;
        handleRunRef.current?.();
      }
    };

    const unsub = events.on("websocket:message", handleMessage);
    return () => {
      if (typeof unsub === "function") return unsub();
      events.off?.("websocket:message", handleMessage);
    };
  }, [api, autoQueueEnabled]);

  return (
    <div
      id={panelId}
      className="relative h-full w-full flex flex-col bg-background"
      {...rest}
    >
      <div className="flex-1 flex flex-col p-4 gap-4 min-h-0">
        <Card
          className={`relative border-muted/50 ${
            isDragOver ? "ring-2 ring-primary/40" : ""
          }`}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
          onDragLeave={handleDragLeave}
        >
          {isDragOver && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-lg bg-background/65 backdrop-blur-[1px]">
              <div className="rounded-md border border-primary/40 bg-background/95 px-3 py-2 text-xs font-medium text-foreground shadow-sm">
                Drop artifact to load workflow provenance
              </div>
            </div>
          )}
          <CardHeader className="py-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CardTitle className="text-sm">Workflow</CardTitle>
                {selectedWorkflow?.name && (
                  <span className="text-xs text-muted-foreground truncate max-w-[220px]">
                    {selectedWorkflow.name}
                  </span>
                )}
              </div>
              <div className="inline-flex items-center gap-2">
                <Select value={selectedId} onValueChange={setSelectedId}>
                  <SelectTrigger className="h-7 text-xs">
                    <SelectValue
                      placeholder={loading ? "Loading..." : "Select workflow"}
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
                <div
                  className="inline-flex"
                  draggable
                  onDragStart={handleLatestDragStart}
                  title="Drag reactive latest image"
                >
                  <Button variant="outline" size="icon" className="h-7 w-7">
                    <Zap className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <div
                  className="inline-flex"
                  draggable
                  onDragStart={handleLatestInputDragStart}
                  title="Drag reactive latest parent input"
                >
                  <Button variant="outline" size="icon" className="h-7 w-7">
                    <Link2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            <Accordion
              type="single"
              collapsible
              value={workflowPanelOpen ? "settings" : ""}
              onValueChange={(val) => setWorkflowPanelOpen(val === "settings")}
            >
              <AccordionItem value="settings">
                <AccordionTrigger className="py-2 text-xs">
                  Workflow settings
                </AccordionTrigger>
                <AccordionContent>
                  {selectedWorkflow?.description && (
                    <p className="text-xs text-muted-foreground">
                      {selectedWorkflow.description}
                    </p>
                  )}
                  <div className="grid gap-2 pt-2">
                    <Label className="text-xs">Endpoint</Label>
                    <Select
                      value={endpointStrategy}
                      onValueChange={setEndpointStrategy}
                    >
                      <SelectTrigger>
                        <SelectValue
                          placeholder={
                            endpointsLoading
                              ? "Loading endpoints..."
                              : "Strategy"
                          }
                        />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="default">Server default</SelectItem>
                        <SelectItem value="active">Active</SelectItem>
                        <SelectItem value="round_robin">Round robin</SelectItem>
                        <SelectItem value="least_queue">Least queue</SelectItem>
                        <SelectItem value="random">Random</SelectItem>
                        <SelectItem value="specific">
                          Specific endpoint
                        </SelectItem>
                      </SelectContent>
                    </Select>
                    {endpointStrategy === "specific" && (
                      <Select value={endpointId} onValueChange={setEndpointId}>
                        <SelectTrigger>
                          <SelectValue
                            placeholder={
                              endpointsLoading
                                ? "Loading endpoints..."
                                : "Endpoint"
                            }
                          />
                        </SelectTrigger>
                        <SelectContent>
                          {endpoints.map((endpoint) => (
                            <SelectItem key={endpoint.id} value={endpoint.id}>
                              {endpoint.name || endpoint.url || endpoint.id}
                              {endpoint.active ? " (active)" : ""}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={fetchEndpoints}
                      disabled={endpointsLoading}
                    >
                      <RefreshCw className="w-4 h-4 mr-2" /> Refresh endpoints
                    </Button>
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </CardContent>
        </Card>

        <Card className="flex-1 min-h-0 border-muted/50">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-sm">Zen Inputs</CardTitle>
              <div className="flex items-center gap-2">
                <Switch
                  checked={showCuratedOnly}
                  onCheckedChange={setShowCuratedOnly}
                />
                <span className="text-xs text-muted-foreground">
                  Curated only
                </span>
              </div>
            </div>
          </CardHeader>
          <CardContent className="flex-1 min-h-0">
            {detailsLoading ? (
              <div className="text-xs text-muted-foreground">
                Loading inputs…
              </div>
            ) : effectiveInputs.length === 0 ? (
              <div className="text-xs text-muted-foreground">
                No exposed inputs.
              </div>
            ) : (
              <ScrollArea className="h-full pr-2">
                <div className="space-y-4">
                  {curatedKeys.length > 0 && !showCuratedOnly && (
                    <div className="space-y-2">
                      <div className="text-[11px] uppercase text-muted-foreground font-semibold">
                        Curated
                      </div>
                      <div className="space-y-3">
                        {effectiveInputs
                          .filter((inp) => isCurated(getInputKey(inp)))
                          .map((inp) => (
                            <div
                              key={`curated-${getInputKey(inp)}`}
                              className={`space-y-1 rounded-md border border-transparent p-2 -mx-2 ${
                                curatedDragKey === getInputKey(inp)
                                  ? "bg-muted/40"
                                  : ""
                              }`}
                              onDragEnter={() =>
                                handleCuratedDragEnter(getInputKey(inp))
                              }
                              onDragOver={(event) => event.preventDefault()}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <Label className="text-xs">
                                  {inp.label || inp.port}
                                  <span className="text-muted-foreground ml-2">
                                    {inp.type}
                                  </span>
                                </Label>
                                <div className="flex items-center gap-1">
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6 cursor-grab"
                                    draggable
                                    onDragStart={(event) =>
                                      handleCuratedDragStart(
                                        getInputKey(inp),
                                        event,
                                      )
                                    }
                                    onDragEnd={handleCuratedDragEnd}
                                    title="Drag to reorder"
                                  >
                                    <GripVertical className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6"
                                    onClick={() =>
                                      toggleCurated(getInputKey(inp))
                                    }
                                    title="Remove from curated"
                                  >
                                    <StarOff className="h-3.5 w-3.5" />
                                  </Button>
                                </div>
                              </div>
                              {renderInput(inp)}
                            </div>
                          ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-3">
                    {showCuratedOnly && curatedKeys.length === 0 ? (
                      <div className="text-xs text-muted-foreground">
                        No curated inputs yet.
                      </div>
                    ) : (
                      effectiveInputs
                        .filter((inp) =>
                          showCuratedOnly ? isCurated(getInputKey(inp)) : true,
                        )
                        .map((inp, index, arr) => (
                          <div key={getInputKey(inp)} className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <Label className="text-xs">
                                {inp.label || inp.port}
                                <span className="text-muted-foreground ml-2">
                                  {inp.type}
                                </span>
                              </Label>
                              <div className="flex items-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-6 w-6"
                                  onClick={() =>
                                    moveInputKey(getInputKey(inp), -1)
                                  }
                                  disabled={index === 0}
                                  title="Move up"
                                >
                                  <ArrowUp className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-6 w-6"
                                  onClick={() =>
                                    moveInputKey(getInputKey(inp), 1)
                                  }
                                  disabled={index === arr.length - 1}
                                  title="Move down"
                                >
                                  <ArrowDown className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-6 w-6 cursor-grab"
                                  draggable
                                  onDragStart={(event) =>
                                    handleInputDragStart(inp, event)
                                  }
                                  title="Drag input"
                                >
                                  <GripVertical className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-6 w-6"
                                  onClick={() =>
                                    toggleCurated(getInputKey(inp))
                                  }
                                  title={
                                    isCurated(getInputKey(inp))
                                      ? "Remove from curated"
                                      : "Add to curated"
                                  }
                                >
                                  {isCurated(getInputKey(inp)) ? (
                                    <StarOff className="h-3.5 w-3.5" />
                                  ) : (
                                    <Star className="h-3.5 w-3.5" />
                                  )}
                                </Button>
                              </div>
                            </div>
                            {renderInput(inp)}
                          </div>
                        ))
                    )}
                  </div>
                </div>
              </ScrollArea>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-md border border-border/70 bg-background/80 px-2 py-1">
              <Zap
                className={`h-3.5 w-3.5 ${runOnChangeEnabled ? "text-primary" : "text-muted-foreground"}`}
              />
              <div className="min-w-0">
                <div className="text-[10px] font-medium leading-none">
                  On change
                </div>
              </div>
              <Switch
                checked={runOnChangeEnabled}
                onCheckedChange={setRunOnChangeEnabled}
                aria-label="Run workflow when inputs change"
              />
            </div>

            <div className="inline-flex items-center gap-2 rounded-md border border-border/70 bg-background/80 px-2 py-1">
              <RefreshCw
                className={`h-3.5 w-3.5 ${autoQueueEnabled ? "text-primary" : "text-muted-foreground"}`}
              />
              <div className="min-w-0">
                <div className="text-[10px] font-medium leading-none">
                  On complete
                </div>
              </div>
              <Switch
                checked={autoQueueEnabled}
                onCheckedChange={setAutoQueueEnabled}
                aria-label="Queue a new run when the current execution completes"
              />
            </div>

            {queueRemaining !== null && (
              <Badge
                variant="outline"
                className="h-7 gap-1 rounded-md border-border/70 bg-background/80 px-2 font-mono text-[10px]"
              >
                <RefreshCw className="h-3 w-3" />
                Queue {queueRemaining}
              </Badge>
            )}
          </div>

          <div className="inline-flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => void handleCancelRuns(false)}
                  disabled={cancelBusy}
                  aria-label="Clear pending queue"
                  title="Clear pending queue"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" className="text-xs">
                Clear pending queue
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-destructive hover:text-destructive"
                  onClick={() => void handleCancelRuns(true)}
                  disabled={cancelBusy}
                  aria-label="Interrupt active run and clear queue"
                  title="Interrupt active run and clear queue"
                >
                  <Square className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" className="text-xs">
                Interrupt active run and clear queue
              </TooltipContent>
            </Tooltip>

            <div
              className="inline-flex"
              draggable
              onDragStart={handleRunButtonDragStart}
              onDragEnd={handleRunButtonDragEnd}
              title="Drag out to spawn a run button"
            >
              <Button
                size="sm"
                className="gap-1.5"
                onClick={handleRun}
                disabled={!selectedWorkflow}
              >
                <Play className="h-3.5 w-3.5" />
                Run
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
