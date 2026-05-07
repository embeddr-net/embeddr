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
import { Activity, RefreshCw, Server, Zap } from "lucide-react";
import type { EmbeddrMessage } from "@embeddr/react-ui/types";
import type { ComfyEndpoint } from "../types";

interface InstanceState {
  status?: string | null;
  progress?: { value: number; max: number } | null;
  node?: string | null;
  promptId?: string | null;
  executionId?: string | null;
  artifactId?: string | null;
  queueRemaining?: number | null;
  preview?: string | null;
  updatedAt?: string;
}

const normalizePreview = (data: any) => {
  if (!data) return null;
  if (typeof data === "string") {
    if (data.startsWith("data:")) return data;
    return `data:image/png;base64,${data}`;
  }
  if (typeof data === "object") {
    const raw =
      (data as any).data || (data as any).payload || (data as any).image;
    if (typeof raw === "string") {
      if (raw.startsWith("data:")) return raw;
      return `data:image/png;base64,${raw}`;
    }
  }
  return null;
};

const normalizeUrl = (value?: string | null) =>
  (value || "").trim().replace(/\/+$/, "");

const resolveInstanceKey = (
  msg: EmbeddrMessage,
  endpoints: ComfyEndpoint[],
): string => {
  const data = (msg as any)?.data || {};
  const endpointId =
    data?.endpoint_id || data?.endpointId || data?.endpoint?.id || null;
  if (endpointId) return String(endpointId);

  const endpointUrl =
    data?.endpoint_url ||
    data?.endpointUrl ||
    data?.endpoint?.url ||
    data?.server ||
    data?.host ||
    null;
  if (endpointUrl) {
    const normalized = normalizeUrl(String(endpointUrl));
    const match = endpoints.find((ep) => normalizeUrl(ep.url) === normalized);
    return match?.id || normalized || String(endpointUrl);
  }

  const active = endpoints.find((ep) => ep.active);
  return active?.id || "unknown";
};

export const ComfyUIInstanceStatusPanel: React.FC<{
  api: EmbeddrAPI;
  pluginId?: string;
  id?: string;
  onClose?: () => void;
  [key: string]: any;
}> = ({ api, pluginId = "embeddr-comfyui", id, onClose, ...rest }) => {
  const [endpoints, setEndpoints] = useState<ComfyEndpoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [instances, setInstances] = useState<Record<string, InstanceState>>({});

  const fetchEndpoints = async () => {
    setLoading(true);
    try {
      const data = await api.lotus.invoke(`${pluginId}.list_endpoints`);
      const list = data?.data || data?.items || data;
      const normalized = Array.isArray(list) ? list : [];
      setEndpoints(normalized);
    } catch (e) {
      console.warn("Failed to fetch endpoints", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchEndpoints();
  }, []);

  useEffect(() => {
    const events = (api as any)?.events;
    if (!events?.on) return;

    const handleMessage = (msg: EmbeddrMessage) => {
      if (!msg?.source) return;
      const source = msg.source;
      if (!(source === "comfyui" || source === "embeddr-comfyui")) return;

      const instanceKey = resolveInstanceKey(msg, endpoints);
      const now = new Date().toLocaleTimeString();
      const execId =
        (msg as any)?.data?.execution_id ||
        (msg as any)?.data?.executionId ||
        (msg as any)?.data?.prompt_id ||
        (msg as any)?.data?.promptId ||
        null;

      setInstances((prev) => {
        const current = prev[instanceKey] || {};
        let next: InstanceState = { ...current };

        if (msg.type === "status" || msg.type === "status_response") {
          const remaining =
            (msg as any)?.data?.status?.exec_info?.queue_remaining ??
            (msg as any)?.data?.queue_status?.remaining ??
            null;
          next = {
            ...next,
            queueRemaining:
              typeof remaining === "number" ? remaining : next.queueRemaining,
            status:
              typeof remaining === "number" && remaining === 0
                ? "idle"
                : next.status || "status",
          };
        } else if (msg.type === "execution_start" || msg.type === "executing") {
          next = {
            ...next,
            status: "running",
            executionId: execId || next.executionId,
            promptId:
              (msg as any)?.data?.prompt_id ||
              (msg as any)?.data?.promptId ||
              next.promptId,
            node:
              (msg as any)?.data?.display_node ||
              (msg as any)?.data?.node ||
              next.node,
          };
        } else if (msg.type === "progress") {
          next = {
            ...next,
            status: "running",
            progress: (msg as any)?.data || null,
          };
        } else if (msg.type === "executed") {
          next = {
            ...next,
            status: "completed",
            node: (msg as any)?.data?.node || next.node,
            promptId:
              (msg as any)?.data?.prompt_id ||
              (msg as any)?.data?.promptId ||
              next.promptId,
            artifactId:
              (msg as any)?.data?.output?.embeddr_id ||
              (msg as any)?.data?.output?.embeddr_ids?.[0] ||
              next.artifactId,
          };
        } else if (
          msg.type === "artifact_created" ||
          msg.type === "artifact.created"
        ) {
          next = {
            ...next,
            artifactId:
              (msg as any)?.data?.artifact_id ||
              (msg as any)?.data?.id ||
              next.artifactId,
          };
        } else if (msg.type === "execution_error") {
          next = {
            ...next,
            status: "failed",
          };
        } else if (msg.type === "preview" || msg.type === "artifact.preview") {
          next = {
            ...next,
            preview: normalizePreview((msg as any)?.data) || next.preview,
            status: next.status || "running",
          };
        }

        return {
          ...prev,
          [instanceKey]: {
            ...next,
            updatedAt: now,
          },
        };
      });
    };

    const unsub = events.on("websocket:message", handleMessage);
    return () => {
      if (typeof unsub === "function") return unsub();
      events.off?.("websocket:message", handleMessage);
    };
  }, [api, endpoints]);

  const endpointCards = useMemo(() => {
    if (endpoints.length === 0) return [];
    return endpoints.map((endpoint) => {
      const key = endpoint.id || endpoint.url || "unknown";
      return { endpoint, key };
    });
  }, [endpoints]);

  const unknownInstance = instances.unknown || null;

  const renderInstance = (endpoint: ComfyEndpoint | null, key: string) => {
    const state =
      instances[key] ||
      (endpoint?.url ? instances[normalizeUrl(endpoint.url)] : undefined) ||
      {};
    const progressLabel = state.progress
      ? state.progress.max
        ? `${state.progress.value} / ${state.progress.max}`
        : `${state.progress.value}`
      : "—";

    return (
      <Card key={key} className="border-muted/50">
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-muted-foreground" />
            <CardTitle className="text-sm">
              {endpoint?.name || endpoint?.url || "Unknown instance"}
            </CardTitle>
          </div>
          <Badge
            variant={endpoint?.active ? "default" : "outline"}
            className="text-[10px]"
          >
            {endpoint?.active ? "active" : state.status || "idle"}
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
            Queue: {state.queueRemaining ?? "—"}
          </div>
          <div className="col-span-2 text-muted-foreground">
            Prompt: {state.promptId || "—"}
          </div>
          <div className="col-span-2 text-muted-foreground">
            Node: {state.node || "—"}
          </div>
          <div className="col-span-2 text-muted-foreground">
            Artifact: {state.artifactId || "—"}
          </div>
          {state.preview && (
            <div className="col-span-2">
              <img
                src={state.preview}
                alt="preview"
                className="w-full max-h-48 object-contain rounded-md border"
              />
            </div>
          )}
          <div className="col-span-2 text-[10px] text-muted-foreground">
            Updated: {state.updatedAt || "—"}
          </div>
        </CardContent>
      </Card>
    );
  };

  return (
    <div
      id={id || rest.id || `${pluginId}-instance-status`}
      className="h-full w-full flex flex-col bg-background"
      {...rest}
    >
      <div className="flex-1 flex flex-col p-4 gap-4 min-h-0">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold">ComfyUI Instances</h2>
            <p className="text-xs text-muted-foreground">
              Live status and previews per ComfyUI endpoint.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={fetchEndpoints}>
              <RefreshCw className="w-4 h-4 mr-2" /> Refresh
            </Button>
            {onClose && (
              <Button variant="ghost" size="sm" onClick={onClose}>
                Close
              </Button>
            )}
          </div>
        </div>

        <ScrollArea className="flex-1">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pr-2">
            {endpointCards.length === 0 && !loading && (
              <Card className="border-muted/50">
                <CardContent className="text-xs text-muted-foreground p-4">
                  No endpoints configured.
                </CardContent>
              </Card>
            )}
            {endpointCards.map(({ endpoint, key }) =>
              renderInstance(endpoint, key),
            )}
            {unknownInstance && renderInstance(null, "unknown")}
          </div>
        </ScrollArea>
      </div>
    </div>
  );
};
