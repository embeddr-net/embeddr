import React from "react";
import { Badge } from "@embeddr/react-ui/ui";
import { Button } from "@embeddr/react-ui/ui";
import { Card } from "@embeddr/react-ui/ui";
import { Input } from "@embeddr/react-ui/ui";
import { Checkbox } from "@embeddr/react-ui/ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@embeddr/react-ui/ui";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@embeddr/react-ui/ui";
import { Trash2, Plus, Server, Cloud, HelpCircle } from "lucide-react";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import type { ComfyEndpoint, ComfyBackendType } from "../types";

type ComfyEndpointConfig = ComfyEndpoint;

interface ComfyConfigRendererProps {
  api: EmbeddrAPI;
  pluginId: string;
  configId: string;
  value: Record<string, any>;
  effective?: Record<string, any>;
  dirty?: boolean;
  saving?: boolean;
  onChange: (next: Record<string, any>) => void;
  onSave: () => void;
  onReset: () => void;
}

const selectionModes = [
  { value: "active", label: "Active" },
  { value: "round_robin", label: "Round Robin" },
  { value: "random", label: "Random" },
  { value: "least_queue", label: "Least Queue" },
  { value: "least_busy", label: "Least Busy" },
];

function deriveEndpointName(url: string) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    return host || url;
  } catch {
    return url;
  }
}

async function invokeCap<TOut>(
  api: EmbeddrAPI,
  capId: string,
  input?: Record<string, any>,
): Promise<TOut> {
  if (api?.lotus?.invoke) {
    return api.lotus.invoke<TOut>(capId, input ?? {});
  }
  throw new Error(`Lotus invoke unavailable for ${capId}`);
}

export const ComfyConfigRenderer: React.FC<ComfyConfigRendererProps> = ({
  api,
  pluginId,
  value,
  effective,
  dirty,
  saving,
  onChange,
  onSave,
  onReset,
}) => {
  const [newName, setNewName] = React.useState("");
  const [newUrl, setNewUrl] = React.useState("");
  const [newBackendType, setNewBackendType] = React.useState<ComfyBackendType>("local");
  const [newApiKey, setNewApiKey] = React.useState("");
  const [newUseWorkflows, setNewUseWorkflows] = React.useState(true);
  const isCloud = newBackendType === "cloud";
  const [registeredEndpoints, setRegisteredEndpoints] = React.useState<
    ComfyEndpointConfig[]
  >([]);
  const [endpointsStatus, setEndpointsStatus] = React.useState<{
    loading: boolean;
    error?: string;
  }>({ loading: false });
  const [checkState, setCheckState] = React.useState<{
    status: "idle" | "checking" | "ok" | "unauthorized" | "error";
    detail?: string;
    items?: Array<any>;
  }>({ status: "idle" });

  const pluginFetch = React.useCallback(
    async (path: string, options?: RequestInit) => {
      if (api?.plugin?.fetch) {
        return api.plugin.fetch(path, options);
      }
      throw new Error("Plugin fetch unavailable");
    },
    [api],
  );

  const updateField = (key: string, next: any) => {
    onChange({ ...value, [key]: next });
  };

  const fetchRegisteredEndpoints = React.useCallback(async () => {
    setEndpointsStatus({ loading: true });
    try {
      const data = await invokeCap<any>(api, `${pluginId}.list_endpoints`, {});
      const items = Array.isArray(data?.data)
        ? data.data
        : Array.isArray(data?.items)
          ? data.items
          : [];
      setRegisteredEndpoints(items);
      setEndpointsStatus({ loading: false });
    } catch (error) {
      setEndpointsStatus({
        loading: false,
        error: error instanceof Error ? error.message : "Request failed.",
      });
    }
  }, [api, pluginId]);

  React.useEffect(() => {
    fetchRegisteredEndpoints();
  }, [fetchRegisteredEndpoints]);

  const setActiveEndpoint = async (endpoint: ComfyEndpointConfig) => {
    if (!endpoint.id) return;
    setEndpointsStatus({ loading: true });
    try {
      await invokeCap<any>(api, `${pluginId}.set_active_endpoint`, {
        endpoint_id: endpoint.id,
      });
      await fetchRegisteredEndpoints();
      setEndpointsStatus({ loading: false });
    } catch (error) {
      setEndpointsStatus({
        loading: false,
        error: error instanceof Error ? error.message : "Request failed.",
      });
    }
  };

  const removeEndpoint = async (endpoint: ComfyEndpointConfig) => {
    if (!endpoint.id) return;
    setEndpointsStatus({ loading: true });
    try {
      await invokeCap<any>(api, `${pluginId}.remove_endpoint`, {
        endpoint_id: endpoint.id,
      });
      await fetchRegisteredEndpoints();
      setEndpointsStatus({ loading: false });
    } catch (error) {
      setEndpointsStatus({
        loading: false,
        error: error instanceof Error ? error.message : "Request failed.",
      });
    }
  };

  const renameEndpoint = async (endpoint: ComfyEndpointConfig) => {
    if (!endpoint.id) return;
    const nextName = window.prompt(
      "Rename ComfyUI endpoint",
      endpoint.name || endpoint.url || "",
    );
    if (nextName === null) return;
    const trimmed = nextName.trim();
    if (!trimmed) return;

    setEndpointsStatus({ loading: true });
    try {
      const response = await pluginFetch(`/endpoints/${endpoint.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });

      if (!response.ok) {
        throw new Error(`Request failed (${response.status}).`);
      }

      await fetchRegisteredEndpoints();
      setEndpointsStatus({ loading: false });
    } catch (error) {
      setEndpointsStatus({
        loading: false,
        error: error instanceof Error ? error.message : "Request failed.",
      });
    }
  };

  const toggleEndpointWorkflows = async (endpoint: ComfyEndpointConfig) => {
    if (!endpoint.id) return;
    setEndpointsStatus({ loading: true });
    try {
      const response = await pluginFetch(`/endpoints/${endpoint.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          use_workflows: endpoint.use_workflows === false,
        }),
      });

      if (!response.ok) {
        throw new Error(`Request failed (${response.status}).`);
      }

      await fetchRegisteredEndpoints();
      setEndpointsStatus({ loading: false });
    } catch (error) {
      setEndpointsStatus({
        loading: false,
        error: error instanceof Error ? error.message : "Request failed.",
      });
    }
  };

  const addEndpoint = async () => {
    const adding_cloud = newBackendType === "cloud";
    if (!adding_cloud && !newUrl.trim()) return;
    if (adding_cloud && !newApiKey.trim()) return;

    const effectiveUrl = adding_cloud
      ? newUrl.trim() || "https://cloud.comfy.org"
      : newUrl.trim();
    const name = newName.trim() || (adding_cloud ? "ComfyUI Cloud" : deriveEndpointName(effectiveUrl));
    setEndpointsStatus({ loading: true });
    try {
      await invokeCap<any>(api, `${pluginId}.register_endpoint`, {
        name,
        url: effectiveUrl,
        backend_type: newBackendType,
        api_key: adding_cloud ? newApiKey.trim() : undefined,
        set_active: registeredEndpoints.length === 0,
        use_workflows: newUseWorkflows,
      });

      await fetchRegisteredEndpoints();
      setNewName("");
      setNewUrl("");
      setNewApiKey("");
      setNewBackendType("local");
      setNewUseWorkflows(true);
      setEndpointsStatus({ loading: false });
    } catch (error) {
      setEndpointsStatus({
        loading: false,
        error: error instanceof Error ? error.message : "Request failed.",
      });
    }
  };

  const runCheck = React.useCallback(async () => {
    setCheckState({ status: "checking" });

    try {
      const response = await pluginFetch(`/instances/health`, {
        method: "GET",
      });

      if (response.status === 403) {
        setCheckState({
          status: "unauthorized",
          detail: "Session expired or insufficient permissions. Try logging in again.",
        });
        return;
      }

      if (!response.ok) {
        setCheckState({
          status: "error",
          detail: `Request failed (${response.status}).`,
        });
        return;
      }

      const data = await response.json();
      const items = Array.isArray(data?.items) ? data.items : [];
      if (!items.length) {
        setCheckState({
          status: "error",
          detail: "No ComfyUI endpoints registered.",
          items,
        });
        return;
      }

      const failed = items.filter((item) => !item.ok);
      setCheckState({
        status: failed.length ? "unauthorized" : "ok",
        detail: failed.length
          ? `${failed.length} instance(s) need attention.`
          : "All instances ready to upload.",
        items,
      });
    } catch (error) {
      setCheckState({
        status: "error",
        detail: error instanceof Error ? error.message : "Request failed.",
      });
    }
  }, [pluginFetch]);

  React.useEffect(() => {
    runCheck();
  }, [runCheck]);

  return (
    <div className="space-y-4">
      <Tabs defaultValue="setup">
        <TabsList className="h-8">
          <TabsTrigger value="setup" className="text-xs h-7">
            Setup
          </TabsTrigger>
          <TabsTrigger value="endpoints" className="text-xs h-7">
            Endpoints
          </TabsTrigger>
          <TabsTrigger value="guide" className="text-xs h-7">
            Guide
          </TabsTrigger>
        </TabsList>

        <TabsContent value="setup" className="mt-3 space-y-3">
          <Card className="p-4 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-sm font-semibold">ComfyUI Setup</div>
                <div className="text-xs text-muted-foreground">
                  Configure how Embeddr selects from registered instances.
                </div>
              </div>
              <Badge variant={dirty ? "default" : "secondary"}>
                {dirty ? "Unsaved" : "Saved"}
              </Badge>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold">Selection Mode</label>
              <Select
                value={value.selection_mode || "active"}
                onValueChange={(next) => updateField("selection_mode", next)}
              >
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="Select mode" />
                </SelectTrigger>
                <SelectContent>
                  {selectionModes.map((mode) => (
                    <SelectItem key={mode.value} value={mode.value}>
                      {mode.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="text-[11px] text-muted-foreground">
              Instances are managed in the Endpoints tab.
            </div>

            <div className="rounded-md border p-3 space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold">Connection check</div>
                  <div className="text-[11px] text-muted-foreground">
                    Verify ComfyUI instances are reachable and ready.
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={checkState.status === "checking"}
                  onClick={runCheck}
                >
                  {checkState.status === "checking" ? "Checking..." : "Run"}
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge
                  variant={
                    checkState.status === "ok"
                      ? "default"
                      : checkState.status === "unauthorized"
                        ? "destructive"
                        : checkState.status === "error"
                          ? "destructive"
                          : "secondary"
                  }
                >
                  {checkState.status === "idle"
                    ? "Not checked"
                    : checkState.status === "checking"
                      ? "Checking"
                      : checkState.status === "unauthorized"
                        ? "Unauthorized"
                        : checkState.status === "error"
                          ? "Failed"
                          : "Ready"}
                </Badge>
                <span className="text-[11px] text-muted-foreground">
                  {checkState.detail ||
                    (checkState.status === "ok" ? "Ready to upload." : "")}
                </span>
              </div>
              {checkState.items?.length ? (
                <div className="space-y-2">
                  {checkState.items.map((item) => {
                    const health = item.health || {};
                    const statusLabel =
                      health.status || item.status || "unknown";
                    const note = health.note || item.note || "OK";
                    return (
                      <div
                        key={item.id || item.url}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-2 py-1 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="font-medium truncate">
                            {item.name || item.url}
                          </div>
                          <div className="text-muted-foreground truncate">
                            {item.url}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge
                            variant={item.ok ? "secondary" : "destructive"}
                            className="text-[10px]"
                          >
                            {item.ok ? "Ready" : "Error"}
                          </Badge>
                          <span className="text-muted-foreground">
                            {statusLabel}
                          </span>
                          <span className="text-muted-foreground">{note}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </Card>
        </TabsContent>

        <TabsContent value="endpoints" className="mt-3 space-y-3">
          <Card className="p-4 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold">
                  Registered Endpoints
                </div>
                <div className="text-xs text-muted-foreground">
                  Manage ComfyUI instances and choose which one is active.
                </div>
              </div>
              <Badge variant="outline">{registeredEndpoints.length}</Badge>
            </div>

            <div className="space-y-2">
              {endpointsStatus.loading ? (
                <div className="text-xs text-muted-foreground">
                  Loading endpoints...
                </div>
              ) : endpointsStatus.error ? (
                <div className="text-xs text-destructive">
                  {endpointsStatus.error}
                </div>
              ) : registeredEndpoints.length === 0 ? (
                <div className="text-xs text-muted-foreground">
                  No endpoints registered yet.
                </div>
              ) : (
                registeredEndpoints.map((endpoint: ComfyEndpointConfig) => (
                  <div
                    key={endpoint.id || endpoint.url}
                    className="flex items-center justify-between rounded-md border p-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-sm">
                        {endpoint.backend_type === "cloud" ? (
                          <Cloud className="h-3.5 w-3.5 text-blue-400" />
                        ) : (
                          <Server className="h-3.5 w-3.5 text-muted-foreground" />
                        )}
                        <span className="font-medium">
                          {endpoint.name || "Unnamed"}
                        </span>
                        {endpoint.active ? (
                          <Badge variant="secondary">Active</Badge>
                        ) : null}
                        {endpoint.backend_type === "cloud" ? (
                          <Badge variant="outline" className="text-[10px]">Cloud</Badge>
                        ) : null}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {endpoint.url || "Missing URL"}
                      </div>
                      <div className="text-[11px] text-muted-foreground flex items-center gap-3">
                        <span>Workflow sync: {endpoint.use_workflows === false ? "Off" : "On"}</span>
                        {endpoint.backend_type === "cloud" && endpoint.api_key ? (
                          <span>API Key: {"*".repeat(8)}{endpoint.api_key.length > 8 ? endpoint.api_key.slice(-4) : "****"}</span>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setActiveEndpoint(endpoint)}
                      >
                        Set active
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => renameEndpoint(endpoint)}
                      >
                        Rename
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => toggleEndpointWorkflows(endpoint)}
                      >
                        {endpoint.use_workflows === false
                          ? "Enable workflows"
                          : "Disable workflows"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => removeEndpoint(endpoint)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="rounded-md border border-dashed p-3 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Plus className="h-3.5 w-3.5" />
                Add endpoint
              </div>

              <div className="space-y-2">
                <label className="text-[11px] font-medium">Backend</label>
                <Select
                  value={newBackendType}
                  onValueChange={(v) => setNewBackendType(v as ComfyBackendType)}
                >
                  <SelectTrigger className="h-8">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="local">
                      <span className="flex items-center gap-1.5">
                        <Server className="h-3 w-3" /> Local / Self-hosted
                      </span>
                    </SelectItem>
                    <SelectItem value="cloud">
                      <span className="flex items-center gap-1.5">
                        <Cloud className="h-3 w-3" /> ComfyUI Cloud
                      </span>
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-2 md:grid-cols-[1fr_2fr_auto]">
                <Input
                  value={newName}
                  onChange={(event) => setNewName(event.target.value)}
                  placeholder={isCloud ? "ComfyUI Cloud" : "Name"}
                />
                <Input
                  value={newUrl}
                  onChange={(event) => setNewUrl(event.target.value)}
                  placeholder={isCloud ? "https://cloud.comfy.org (default)" : "http://127.0.0.1:8188"}
                />
                <Button size="sm" onClick={addEndpoint}>
                  Add
                </Button>
              </div>

              {isCloud ? (
                <div className="space-y-1">
                  <label className="text-[11px] font-medium">API Key</label>
                  <Input
                    type="password"
                    value={newApiKey}
                    onChange={(event) => setNewApiKey(event.target.value)}
                    placeholder="Your ComfyUI Cloud API key"
                  />
                  <div className="text-[11px] text-muted-foreground">
                    Get your key at{" "}
                    <a
                      href="https://platform.comfy.org/profile/api-keys"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline"
                    >
                      platform.comfy.org
                    </a>
                    . Workflows run on your cloud credits — outputs are saved to Embeddr automatically.
                  </div>
                </div>
              ) : null}

              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Checkbox
                  checked={newUseWorkflows}
                  onCheckedChange={(next) => setNewUseWorkflows(next === true)}
                />
                Enable workflow-folder sync for this endpoint
              </label>
            </div>
          </Card>
        </TabsContent>

        <TabsContent value="guide" className="mt-3 space-y-3">
          <Card className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <HelpCircle className="h-4 w-4 text-muted-foreground" />
              <div className="text-sm font-semibold">Connection guide</div>
            </div>
            <div className="text-xs text-muted-foreground">
              Embeddr auto-detects ComfyUI on common ports at startup.
              Authentication is handled automatically through your Embeddr session.
            </div>
            <div className="grid gap-2 text-xs text-muted-foreground">
              <div className="font-medium text-foreground">Local / Self-hosted</div>
              <div>
                1. Start ComfyUI with the API enabled (default port 8188).
              </div>
              <div>
                2. Embeddr auto-detects and registers local ComfyUI instances.
                You can also add endpoints manually in the Endpoints tab.
              </div>
              <div>
                3. Pick a selection mode to balance workloads across instances.
              </div>
              <div className="font-medium text-foreground mt-2">ComfyUI Cloud</div>
              <div>
                1. Get an API key from{" "}
                <a
                  href="https://platform.comfy.org/profile/api-keys"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                >
                  platform.comfy.org
                </a>
                .
              </div>
              <div>
                2. Add a Cloud endpoint in the Endpoints tab with your API key.
              </div>
              <div>
                3. Run your existing workflows — they execute on cloud GPUs
                using your credits. Outputs are downloaded and saved as
                Embeddr artifacts automatically.
              </div>
              <div>
                4. Cloud and local endpoints can coexist — use selection modes
                to balance between them.
              </div>
            </div>
          </Card>
        </TabsContent>
      </Tabs>

      <div className="flex items-center justify-end gap-2">
        <Button variant="outline" size="sm" onClick={onReset} disabled={!dirty}>
          Reset
        </Button>
        <Button size="sm" onClick={onSave} disabled={saving || !dirty}>
          {saving ? "Saving..." : "Save changes"}
        </Button>
      </div>
    </div>
  );
};
