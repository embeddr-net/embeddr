import React, { useEffect, useMemo, useState } from "react";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import { Button } from "@embeddr/react-ui/ui";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@embeddr/react-ui/ui";
import { Badge } from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import { EmbeddrDnDTypes } from "@embeddr/react-ui/lib/dnd";
import { EmbeddrImage } from "@embeddr/react-ui/components/embeddr";
import { Activity, GripVertical, RefreshCw, Zap } from "lucide-react";
import type { EmbeddrMessage } from "@embeddr/react-ui/types";
import { resolvePluginApiBase } from "../lib/utils";

interface ComfyEventState {
  promptId?: string | null;
  executionId?: string | null;
  workflowArtifactId?: string | null;
  zenInputs?: Record<string, unknown> | null;
  node?: string | null;
  status?: string | null;
  progress?: { value: number; max: number } | null;
  output?: Record<string, unknown> | null;
  preview?: string | null;
  artifactId?: string | null;
  queueRemaining?: number | null;
  updatedAt?: string;
}

const normalizePreview = (data: any) => {
  if (!data) return null;
  if (typeof data === "string") {
    if (data.startsWith("data:")) return data;
    return `data:image/png;base64,${data}`;
  }
  if (typeof data === "object") {
    const raw = data?.data || data?.payload || data?.image;
    if (typeof raw === "string") {
      if (raw.startsWith("data:")) return raw;
      return `data:image/png;base64,${raw}`;
    }
  }
  return null;
};

export const LatestComfyGenerationPanel: React.FC<{
  api: EmbeddrAPI;
  pluginId?: string;
  id?: string;
  onClose?: () => void;
  [key: string]: any;
}> = ({ api, pluginId = "embeddr-comfyui", id, onClose, ...rest }) => {
  const [state, setState] = useState<ComfyEventState>({});
  const backendUrl = (api as any)?.utils?.backendUrl || "";
  const v2Base = useMemo(() => resolvePluginApiBase(backendUrl), [backendUrl]);

  useEffect(() => {
    const events = (api as any).events;
    if (!events?.on) return;

    const handleMessage = (msg: EmbeddrMessage) => {
      if (!msg?.source) return;
      const source = msg.source;
      const isComfy = source === "comfyui" || source === "embeddr-comfyui";
      if (!isComfy) return;
      const now = new Date().toLocaleTimeString();
      if (msg.type === "progress") {
        setState((prev) => ({
          ...prev,
          progress: msg.data || null,
          node: msg.data?.display_node || msg.data?.node || prev.node || null,
          updatedAt: now,
        }));
      } else if (msg.type === "status") {
        const remaining = msg.data?.status?.exec_info?.queue_remaining;
        setState((prev) => ({
          ...prev,
          queueRemaining:
            typeof remaining === "number" ? remaining : prev.queueRemaining,
          status:
            typeof remaining === "number" && remaining === 0
              ? "idle"
              : prev.status || "status",
          updatedAt: now,
        }));
      } else if (msg.type === "executing") {
        setState((prev) => ({
          ...prev,
          node: msg.data?.display_node || msg.data?.node || prev.node || null,
          promptId: msg.data?.prompt_id || prev.promptId,
          status: "executing",
          updatedAt: now,
        }));
      } else if (msg.type === "executed") {
        setState((prev) => ({
          ...prev,
          node: msg.data?.display_node || msg.data?.node || prev.node || null,
          output: msg.data?.output || null,
          promptId: msg.data?.prompt_id || prev.promptId,
          artifactId:
            msg.data?.output?.embeddr_id ||
            msg.data?.output?.embeddr_ids?.[0] ||
            prev.artifactId,
          status: "completed",
          updatedAt: now,
        }));
      } else if (msg.type === "execution_start") {
        setState((prev) => ({
          ...prev,
          promptId: msg.data?.prompt_id || prev.promptId,
          executionId: msg.data?.execution_id || prev.executionId,
          workflowArtifactId:
            msg.data?.workflow_artifact_id || prev.workflowArtifactId,
          zenInputs: msg.data?.zen_inputs || prev.zenInputs,
          status: "started",
          updatedAt: now,
        }));
      } else if (msg.type === "execution_error") {
        setState((prev) => ({
          ...prev,
          status: "failed",
          updatedAt: now,
        }));
      } else if (
        msg.type === "artifact_created" ||
        msg.type === "artifact.created"
      ) {
        setState((prev) => ({
          ...prev,
          artifactId: msg.data?.artifact_id || msg.data?.id || prev.artifactId,
          preview: msg.data?.preview_url || prev.preview,
          updatedAt: now,
        }));
      } else if (msg.type === "preview" || msg.type === "artifact.preview") {
        setState((prev) => {
          const normalized = normalizePreview(msg.data);
          const previewUrl =
            normalized || msg.data?.preview_url || prev.preview || null;
          return {
            ...prev,
            preview: previewUrl,
            updatedAt: now,
          };
        });
      }
    };

    const unsub = events.on("websocket:message", handleMessage);
    return () => {
      if (typeof unsub === "function") return unsub();
      events.off?.("websocket:message", handleMessage);
    };
  }, [api]);

  const progressLabel = useMemo(() => {
    if (!state.progress) return "—";
    const { value, max } = state.progress;
    if (!max) return `${value}`;
    return `${value} / ${max}`;
  }, [state.progress]);

  const handleDragStart = (e: React.DragEvent) => {
    if (!state.artifactId) return;

    const latestUri = "embeddr://reactive/latest?channel=comfyui";

    const artifactId = state.artifactId;
    const contentUrl = `${v2Base}/artifacts/${artifactId}/content`;
    const previewUrl = `${v2Base}/artifacts/${artifactId}/preview`;

    const payload = {
      id: artifactId,
      type: "comfy_latest",
      artifactId,
      previewUrl,
      content_url: contentUrl,
      backendUrl,
      url: latestUri,
    };

    e.dataTransfer.setData(EmbeddrDnDTypes.ARTIFACT_ID, artifactId);
    e.dataTransfer.setData(EmbeddrDnDTypes.IMAGE_ID, artifactId);
    e.dataTransfer.setData(EmbeddrDnDTypes.ARTIFACT_TYPE, "comfy_latest");
    e.dataTransfer.setData(EmbeddrDnDTypes.PREVIEW_URL, previewUrl);
    e.dataTransfer.setData(EmbeddrDnDTypes.IMAGE_URL, latestUri);
    e.dataTransfer.setData(EmbeddrDnDTypes.ARTIFACT, JSON.stringify(payload));
    e.dataTransfer.setData("text/plain", latestUri);
    e.dataTransfer.effectAllowed = "copy";
  };

  return (
    <div
      id={id || rest.id || `${pluginId}-latest-generation`}
      className="h-full w-full flex flex-col bg-background"
      {...rest}
    >
      <div className="flex-1 flex flex-col p-4 gap-4 min-h-0">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold">Latest ComfyUI Generation</h2>
            <p className="text-xs text-muted-foreground">
              Live updates from the ComfyUI websocket stream.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setState({})}>
              <RefreshCw className="w-4 h-4 mr-2" /> Clear
            </Button>
            {onClose && (
              <Button variant="ghost" size="sm" onClick={onClose}>
                Close
              </Button>
            )}
          </div>
        </div>

        <Card className="border-muted/50">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-sm">Status</CardTitle>
            <Badge variant="outline" className="text-[10px]">
              {state.updatedAt || "no updates"}
            </Badge>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-2 text-xs">
            <div className="flex items-center gap-2">
              <Activity className="w-3 h-3 text-muted-foreground" />
              <span>{state.status || "idle"}</span>
            </div>
            <div className="flex items-center gap-2">
              <Zap className="w-3 h-3 text-muted-foreground" />
              <span>{progressLabel}</span>
            </div>
            <div className="col-span-2 text-muted-foreground">
              Prompt: {state.promptId || "—"}
            </div>
            <div className="col-span-2 text-muted-foreground">
              Execution: {state.executionId || "—"}
            </div>
            <div className="col-span-2 text-muted-foreground">
              Workflow: {state.workflowArtifactId || "—"}
            </div>
            <div className="col-span-2 text-muted-foreground">
              Node: {state.node || "—"}
            </div>
            <div className="col-span-2 text-muted-foreground">
              Queue remaining: {state.queueRemaining ?? "—"}
            </div>
            <div className="col-span-2 text-muted-foreground">
              Artifact: {state.artifactId || "—"}
            </div>
          </CardContent>
        </Card>

        <Card className="flex-1 min-h-0 border-muted/50">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-sm">Latest Output</CardTitle>
              {state.artifactId && (
                <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
                  <div
                    className="flex items-center gap-1 rounded-md border border-dashed px-2 py-1 cursor-grab"
                    draggable
                    onDragStart={handleDragStart}
                    title="Drag to Media Frame"
                  >
                    <GripVertical className="h-3 w-3" />
                    Drag to Media Frame
                  </div>
                </div>
              )}
            </div>
          </CardHeader>
          <CardContent className="flex-1 min-h-0">
            <div className="grid grid-cols-1 gap-3 h-full">
              {state.artifactId ? (
                <div className="space-y-2">
                  {state.preview && state.status !== "completed" && (
                    <div className="space-y-1">
                      <div className="text-[10px] text-muted-foreground">
                        Live preview
                      </div>
                      <img
                        src={state.preview}
                        alt="Comfy preview"
                        className="w-full max-h-40 object-contain rounded-md border"
                      />
                    </div>
                  )}
                  <EmbeddrImage
                    id={state.artifactId}
                    src={`${v2Base}/artifacts/${state.artifactId}/preview`}
                    className="w-full max-h-64 object-contain rounded-md border"
                    alt="Comfy artifact"
                    backendUrl={backendUrl}
                    artifactType="image"
                    contentUrl={`${v2Base}/artifacts/${state.artifactId}/content`}
                    previewUrl={`${v2Base}/artifacts/${state.artifactId}/preview`}
                    artifactPayload={{ id: state.artifactId, type: "image" }}
                  />
                </div>
              ) : (
                state.preview && (
                  <img
                    src={state.preview}
                    alt="Comfy preview"
                    className="w-full max-h-64 object-contain rounded-md border"
                  />
                )
              )}
              <ScrollArea className="h-full pr-2">
                <div className="space-y-3">
                  <div>
                    <div className="text-[10px] font-medium text-foreground/80">
                      Zen Inputs
                    </div>
                    <pre className="text-[10px] text-muted-foreground whitespace-pre-wrap break-all">
                      {state.zenInputs
                        ? JSON.stringify(state.zenInputs, null, 2)
                        : "No inputs captured."}
                    </pre>
                  </div>
                  <div>
                    <div className="text-[10px] font-medium text-foreground/80">
                      Output
                    </div>
                    <pre className="text-[10px] text-muted-foreground whitespace-pre-wrap break-all">
                      {state.output
                        ? JSON.stringify(state.output, null, 2)
                        : "No output yet."}
                    </pre>
                  </div>
                </div>
              </ScrollArea>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
