import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import {
  Spinner,
  Button,
  Badge,
  ScrollArea,
  Input,
} from "@embeddr/react-ui/ui";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@embeddr/react-ui/ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@embeddr/react-ui/ui";
import {
  Upload,
  Plus,
  Play,
  Globe,
  CheckCircle2,
  XCircle,
  FileText,
  Wrench,
} from "lucide-react";

interface DevToolsProps {
  api: EmbeddrAPI;
}

function fetchJson(api: EmbeddrAPI, path: string, init?: RequestInit) {
  const raw = (api.utils?.backendUrl || "").replace(/\/+$/, "");
  const base = raw.replace(/\/api(\/v\d+)?$/, "");
  const url = base ? `${base}/api/v1${path}` : `/api/v1${path}`;
  const headers: Record<string, string> = {
    ...(init?.headers as Record<string, string> || {}),
  };
  const key = api.utils?.getApiKey?.();
  if (key) headers["X-API-Key"] = key;
  return fetch(url, { ...init, headers, credentials: "include" }).then((r) => r.json());
}

/* ── Upload Tab ── */

const UploadTab: React.FC<{ api: EmbeddrAPI }> = ({ api }) => {
  const [file, setFile] = useState<File | null>(null);
  const [typeName, setTypeName] = useState("image");
  const [title, setTitle] = useState("");
  const [storageBackend, setStorageBackend] = useState<string>("");
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [history, setHistory] = useState<any[]>([]);

  const typesQ = useQuery({
    queryKey: ["devtools-types"],
    queryFn: () => fetchJson(api, "/types/summary"),
    staleTime: 60_000,
  });
  const types = typesQ.data?.types || [];

  // Available storage providers from the blob registry. Refetch on Upload tab
  // open so newly-configured S3 instances appear without a full page reload.
  const registryQ = useQuery({
    queryKey: ["devtools-blob-registry"],
    queryFn: () => fetchJson(api, "/system/blob-registry"),
    staleTime: 10_000,
  });
  const providers: string[] = Array.isArray(registryQ.data?.providers)
    ? registryQ.data.providers
    : [];
  const defaultProvider: string = registryQ.data?.default_provider || "";

  const handleUpload = async () => {
    if (!file) {
      setError("Select a file first");
      return;
    }
    setError(null);
    setResult(null);
    setUploading(true);
    try {
      // Atomic upload: server stores content first, only commits the artifact
      // on success. Don't pre-create an artifact — that's how empty rows leaked
      // through when storage failed.
      const meta: Record<string, any> = {};
      if (title) meta.name = title;
      meta.filename = file.name;
      meta.content_type = file.type;
      meta.size = file.size;

      const formData = new FormData();
      formData.append("file", file);
      formData.append("type_name", typeName);
      formData.append("metadata_json", JSON.stringify(meta));
      // Empty = let the server pick the default provider; explicit = pin to
      // the chosen backend (e.g. "s3:seaweed-lupanar").
      if (storageBackend) formData.append("storage_backend", storageBackend);

      const raw = (api.utils?.backendUrl || "").replace(/\/+$/, "");
      const base = raw.replace(/\/api(\/v\d+)?$/, "");
      const uploadUrl = base
        ? `${base}/api/v1/artifacts/upload`
        : "/api/v1/artifacts/upload";

      const headers: Record<string, string> = {};
      const key = api.utils?.getApiKey?.();
      if (key) headers["X-API-Key"] = key;

      const uploadRes = await fetch(uploadUrl, {
        method: "POST",
        headers,
        body: formData,
        credentials: "include",
      });
      const uploadData = await uploadRes.json();
      if (!uploadRes.ok) {
        throw new Error(uploadData?.detail || uploadData?.message || `Upload failed (${uploadRes.status})`);
      }

      const entry = { at: new Date().toISOString(), upload: uploadData, file: file.name };
      setResult(entry);
      setHistory((prev) => [entry, ...prev].slice(0, 20));
    } catch (e: any) {
      setError(e?.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  return (
    <ScrollArea className="h-full">
      <div className="space-y-4 p-3">
        <div className="rounded-lg border border-border p-3 space-y-3">
          <div className="text-xs font-semibold">Upload Artifact</div>

          <Select value={typeName} onValueChange={setTypeName}>
            <SelectTrigger className="h-8 text-xs">
              <SelectValue placeholder="Type" />
            </SelectTrigger>
            <SelectContent>
              {types.map((t: any) => (
                <SelectItem key={t.name} value={t.name}>
                  {t.name}
                </SelectItem>
              ))}
              {types.length === 0 && (
                <SelectItem value="image">image</SelectItem>
              )}
            </SelectContent>
          </Select>

          <Input
            className="h-8 text-xs"
            placeholder="Title (optional)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />

          {/* Storage backend picker — empty = server default. Listed
              entries come straight from /system/blob-registry so newly
              configured s3 instances show up automatically. */}
          <div className="space-y-1">
            <label className="text-[10px] uppercase tracking-wide text-muted-foreground">
              Storage backend
            </label>
            <Select value={storageBackend || "__default__"} onValueChange={(v) => setStorageBackend(v === "__default__" ? "" : v)}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="Default" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__default__">
                  Default {defaultProvider ? `(${defaultProvider})` : ""}
                </SelectItem>
                {providers.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
                {providers.length === 0 && (
                  <SelectItem value="__none__" disabled>
                    No providers registered
                  </SelectItem>
                )}
              </SelectContent>
            </Select>
          </div>

          <input
            type="file"
            className="text-xs"
            onChange={(e) => setFile(e.target.files?.[0] || null)}
          />

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={handleUpload}
              disabled={uploading || !file}
            >
              {uploading ? (
                <Spinner className="h-3 w-3" />
              ) : (
                <Upload className="h-3 w-3" />
              )}
              Upload
            </Button>
            {file && (
              <span className="text-[10px] text-muted-foreground">
                {file.name} ({(file.size / 1024).toFixed(1)}KB)
              </span>
            )}
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-xs text-destructive">
              <XCircle className="h-3.5 w-3.5 shrink-0" />
              {error}
            </div>
          )}

          {result && (
            <div className="flex items-center gap-2 rounded border border-green-500/30 bg-green-500/5 px-2 py-1.5 text-xs text-green-600">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              Created: {result.created?.id?.slice(0, 12)}…
            </div>
          )}
        </div>

        {history.length > 0 && (
          <div className="rounded-lg border border-border p-3 space-y-2">
            <div className="text-xs font-semibold">History</div>
            {history.map((h, i) => (
              <div key={i} className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <CheckCircle2 className="h-3 w-3 text-green-500 shrink-0" />
                <span className="font-mono">{h.created?.id?.slice(0, 8)}</span>
                <span>{h.file}</span>
                <span className="ml-auto">{new Date(h.at).toLocaleTimeString()}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </ScrollArea>
  );
};

/* ── Execute Tab ── */

const ExecuteTab: React.FC<{ api: EmbeddrAPI }> = ({ api }) => {
  const [capability, setCapability] = useState("");
  const [inputsJson, setInputsJson] = useState("{}");
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const capsQ = useQuery({
    queryKey: ["devtools-caps"],
    queryFn: () => fetchJson(api, "/lotus/list"),
    staleTime: 30_000,
  });
  const caps = capsQ.data?.items || [];

  const handleExecute = async () => {
    setError(null);
    setResult(null);
    setRunning(true);
    try {
      let inputs: any = {};
      try {
        inputs = JSON.parse(inputsJson);
      } catch {
        throw new Error("Invalid JSON inputs");
      }
      const res = await fetchJson(api, `/lotus/${encodeURIComponent(capability)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(inputs),
      });
      setResult(res);
    } catch (e: any) {
      setError(e?.message || "Execution failed");
    } finally {
      setRunning(false);
    }
  };

  return (
    <ScrollArea className="h-full">
      <div className="space-y-4 p-3">
        <div className="rounded-lg border border-border p-3 space-y-3">
          <div className="text-xs font-semibold">Execute Capability</div>

          <Select value={capability} onValueChange={setCapability}>
            <SelectTrigger className="h-8 text-xs">
              <SelectValue placeholder="Select capability…" />
            </SelectTrigger>
            <SelectContent>
              {caps.map((c: any) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.id}
                  {c.plugin && c.plugin !== "unknown" && (
                    <span className="ml-1 text-muted-foreground">({c.plugin})</span>
                  )}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div>
            <div className="mb-1 text-[10px] text-muted-foreground">Inputs (JSON)</div>
            <textarea
              className="w-full rounded border border-border bg-background px-2 py-1.5 font-mono text-xs"
              rows={4}
              value={inputsJson}
              onChange={(e) => setInputsJson(e.target.value)}
            />
          </div>

          <Button
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={handleExecute}
            disabled={running || !capability}
          >
            {running ? <Spinner className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            Execute
          </Button>

          {error && (
            <div className="rounded border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-xs text-destructive">
              {error}
            </div>
          )}

          {result && (
            <div className="rounded border border-border bg-muted/20 p-2">
              <div className="mb-1 text-[10px] font-semibold text-muted-foreground">Result</div>
              <pre className="overflow-auto whitespace-pre-wrap text-[11px]">
                {JSON.stringify(result, null, 2)}
              </pre>
            </div>
          )}
        </div>
      </div>
    </ScrollArea>
  );
};

/* ── API Tab ── */

const ApiTab: React.FC<{ api: EmbeddrAPI }> = ({ api }) => {
  const [method, setMethod] = useState("GET");
  const [path, setPath] = useState("/system/info");
  const [body, setBody] = useState("");
  const [result, setResult] = useState<any>(null);
  const [status, setStatus] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSend = async () => {
    setResult(null);
    setStatus(null);
    setLoading(true);
    try {
      const raw = (api.utils?.backendUrl || "").replace(/\/+$/, "");
      const base = raw.replace(/\/api(\/v\d+)?$/, "");
      const url = base ? `${base}/api/v1${path}` : `/api/v1${path}`;
      const headers: Record<string, string> = {};
      const key = api.utils?.getApiKey?.();
      if (key) headers["X-API-Key"] = key;
      if (body && method !== "GET") headers["Content-Type"] = "application/json";

      const res = await fetch(url, {
        method,
        headers,
        body: method !== "GET" && body ? body : undefined,
        credentials: "include",
      });
      setStatus(res.status);
      const text = await res.text();
      try {
        setResult(JSON.parse(text));
      } catch {
        setResult(text);
      }
    } catch (e: any) {
      setResult({ error: e?.message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollArea className="h-full">
      <div className="space-y-3 p-3">
        <div className="flex items-center gap-2">
          <Select value={method} onValueChange={setMethod}>
            <SelectTrigger className="h-8 w-24 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="GET">GET</SelectItem>
              <SelectItem value="POST">POST</SelectItem>
              <SelectItem value="PUT">PUT</SelectItem>
              <SelectItem value="DELETE">DELETE</SelectItem>
            </SelectContent>
          </Select>
          <Input
            className="h-8 flex-1 font-mono text-xs"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="/system/info"
          />
          <Button size="sm" className="h-8 gap-1.5 text-xs" onClick={handleSend} disabled={loading}>
            {loading ? <Spinner className="h-3 w-3" /> : <Globe className="h-3 w-3" />}
            Send
          </Button>
        </div>

        {method !== "GET" && (
          <textarea
            className="w-full rounded border border-border bg-background px-2 py-1.5 font-mono text-xs"
            rows={3}
            placeholder='{"key": "value"}'
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        )}

        {status !== null && (
          <div className="flex items-center gap-2">
            <Badge variant={status < 400 ? "default" : "destructive"} className="text-[10px]">
              {status}
            </Badge>
          </div>
        )}

        {result !== null && (
          <div className="rounded border border-border bg-muted/20 p-2">
            <pre className="overflow-auto whitespace-pre-wrap text-[11px]">
              {typeof result === "string" ? result : JSON.stringify(result, null, 2)}
            </pre>
          </div>
        )}
      </div>
    </ScrollArea>
  );
};

/* ── Main ── */

export const DevTools: React.FC<DevToolsProps> = ({ api }) => {
  return (
    <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
      <Tabs defaultValue="upload" className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 border-b border-border bg-muted/30 px-2">
          <TabsList className="h-9 bg-transparent">
            <TabsTrigger value="upload" className="gap-1.5 text-xs">
              <Upload className="h-3 w-3" />
              Upload
            </TabsTrigger>
            <TabsTrigger value="execute" className="gap-1.5 text-xs">
              <Play className="h-3 w-3" />
              Execute
            </TabsTrigger>
            <TabsTrigger value="api" className="gap-1.5 text-xs">
              <Globe className="h-3 w-3" />
              API
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="upload" className="mt-0 min-h-0 flex-1">
          <UploadTab api={api} />
        </TabsContent>
        <TabsContent value="execute" className="mt-0 min-h-0 flex-1">
          <ExecuteTab api={api} />
        </TabsContent>
        <TabsContent value="api" className="mt-0 min-h-0 flex-1">
          <ApiTab api={api} />
        </TabsContent>
      </Tabs>
    </div>
  );
};
