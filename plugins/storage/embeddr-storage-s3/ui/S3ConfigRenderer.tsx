import React from "react";
import { Badge } from "@embeddr/react-ui/ui";
import { Button } from "@embeddr/react-ui/ui";
import { Card } from "@embeddr/react-ui/ui";
import { Input } from "@embeddr/react-ui/ui";
import { Checkbox } from "@embeddr/react-ui/ui";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@embeddr/react-ui/ui";
import { Trash2, Plus, Cloud, HardDrive, HelpCircle, Pencil, X } from "lucide-react";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";

interface S3Instance {
  name: string;
  s3_bucket?: string;
  s3_endpoint_url?: string | null;
  s3_region?: string | null;
  s3_access_key_id?: string | null;
  s3_secret_access_key?: string | null;
  s3_session_token?: string | null;
  s3_public_base_url?: string | null;
  s3_prefix?: string | null;
  s3_use_path_style?: boolean;
  set_default?: boolean;
}

type Preset = {
  id: string;
  label: string;
  icon: React.ReactNode;
  endpoint: string;
  region: string;
  path_style: boolean;
  hint: string;
};

const PRESETS: Preset[] = [
  {
    id: "aws",
    label: "AWS S3",
    icon: <Cloud className="h-3 w-3" />,
    endpoint: "",
    region: "us-east-1",
    path_style: false,
    hint: "Native AWS — virtual-host style, region matters.",
  },
  {
    id: "seaweed",
    label: "SeaweedFS",
    icon: <HardDrive className="h-3 w-3" />,
    endpoint: "http://192.168.x.x:8333",
    region: "us-east-1",
    path_style: true,
    hint: "SeaweedFS S3 gateway. Path-style only, region ignored.",
  },
  {
    id: "minio",
    label: "MinIO",
    icon: <HardDrive className="h-3 w-3" />,
    endpoint: "http://localhost:9000",
    region: "us-east-1",
    path_style: true,
    hint: "MinIO. Path-style, http for self-hosted.",
  },
  {
    id: "r2",
    label: "Cloudflare R2",
    icon: <Cloud className="h-3 w-3" />,
    endpoint: "https://<account>.r2.cloudflarestorage.com",
    region: "auto",
    path_style: false,
    hint: "Cloudflare R2 with `auto` region. Use the account-specific endpoint.",
  },
];

interface S3ConfigRendererProps {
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

const blankForm = (): S3Instance => ({
  name: "",
  s3_bucket: "",
  s3_endpoint_url: "",
  s3_region: "us-east-1",
  s3_access_key_id: "",
  s3_secret_access_key: "",
  s3_prefix: "artifacts/uploads",
  s3_public_base_url: "",
  s3_use_path_style: true,
  set_default: false,
});

export const S3ConfigRenderer: React.FC<S3ConfigRendererProps> = ({
  api,
  pluginId,
  dirty,
  saving,
  onSave,
  onReset,
}) => {
  const [instances, setInstances] = React.useState<S3Instance[]>([]);
  const [activeInstance, setActiveInstance] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [form, setForm] = React.useState<S3Instance>(blankForm());
  const [editingKey, setEditingKey] = React.useState<string | null>(null);

  const [testState, setTestState] = React.useState<{
    status: "idle" | "running" | "ok" | "error";
    detail?: string;
    target?: string;
  }>({ status: "idle" });

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await invokeCap<any>(
        api,
        `${pluginId}.instances.list`,
        {},
      );
      setInstances(Array.isArray(data?.instances) ? data.instances : []);
      setActiveInstance(data?.active_instance ?? null);
    } catch (e: any) {
      setError(e?.message || "Failed to load instances.");
    } finally {
      setLoading(false);
    }
  }, [api, pluginId]);

  React.useEffect(() => {
    refresh();
  }, [refresh]);

  const applyPreset = (preset: Preset) => {
    setForm((cur) => ({
      ...cur,
      s3_endpoint_url: preset.endpoint,
      s3_region: preset.region,
      s3_use_path_style: preset.path_style,
    }));
  };

  const resetForm = () => {
    setForm(blankForm());
    setEditingKey(null);
  };

  const startEdit = (inst: S3Instance) => {
    // Secrets aren't returned by list_instances (redacted) — leave them
    // blank in the form so the user knows they're untouched unless they
    // type a new value.
    setForm({
      name: inst.name,
      s3_bucket: inst.s3_bucket || "",
      s3_endpoint_url: inst.s3_endpoint_url || "",
      s3_region: inst.s3_region || "us-east-1",
      s3_access_key_id: inst.s3_access_key_id || "",
      s3_secret_access_key: "",
      s3_prefix: inst.s3_prefix || "artifacts/uploads",
      s3_public_base_url: inst.s3_public_base_url || "",
      s3_use_path_style: inst.s3_use_path_style !== false,
      set_default: !!inst.set_default,
    });
    setEditingKey(inst.name);
  };

  const submit = async () => {
    if (!form.name?.trim()) {
      setError("Name is required.");
      return;
    }
    if (!form.s3_bucket?.trim()) {
      setError("Bucket is required.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      if (editingKey) {
        const payload: Record<string, any> = {
          instance_key: editingKey,
          new_name: form.name !== editingKey ? form.name : "",
          s3_bucket: form.s3_bucket,
          s3_endpoint_url: form.s3_endpoint_url,
          s3_region: form.s3_region,
          s3_access_key_id: form.s3_access_key_id,
          s3_prefix: form.s3_prefix,
          s3_public_base_url: form.s3_public_base_url,
          s3_use_path_style: form.s3_use_path_style,
          set_default: form.set_default,
        };
        // Only send a secret when the user typed one — blank means keep current.
        if (form.s3_secret_access_key) {
          payload.s3_secret_access_key = form.s3_secret_access_key;
        }
        const result = await invokeCap<any>(
          api,
          `${pluginId}.instances.update`,
          payload,
        );
        if (!result?.ok) {
          setError(result?.error || "Update failed.");
          return;
        }
      } else {
        const result = await invokeCap<any>(
          api,
          `${pluginId}.instances.register`,
          {
            name: form.name,
            s3_bucket: form.s3_bucket,
            s3_endpoint_url: form.s3_endpoint_url,
            s3_region: form.s3_region,
            s3_access_key_id: form.s3_access_key_id,
            s3_secret_access_key: form.s3_secret_access_key,
            s3_prefix: form.s3_prefix,
            s3_public_base_url: form.s3_public_base_url,
            s3_use_path_style: form.s3_use_path_style,
            set_default: form.set_default,
            set_active: instances.length === 0,
          },
        );
        if (!result?.ok) {
          setError(result?.error || "Register failed.");
          return;
        }
      }
      await refresh();
      resetForm();
    } catch (e: any) {
      setError(e?.message || "Request failed.");
    } finally {
      setLoading(false);
    }
  };

  const setActive = async (name: string) => {
    setLoading(true);
    try {
      await invokeCap<any>(api, `${pluginId}.instances.use`, {
        instance_key: name,
      });
      await refresh();
    } catch (e: any) {
      setError(e?.message || "Failed to set active.");
    } finally {
      setLoading(false);
    }
  };

  const remove = async (name: string) => {
    if (!window.confirm(`Remove S3 instance "${name}"? Existing artifacts in this bucket are not deleted.`)) {
      return;
    }
    setLoading(true);
    try {
      await invokeCap<any>(api, `${pluginId}.instances.remove`, {
        instance_key: name,
      });
      await refresh();
      if (editingKey === name) resetForm();
    } catch (e: any) {
      setError(e?.message || "Failed to remove.");
    } finally {
      setLoading(false);
    }
  };

  const testForm = async () => {
    setTestState({ status: "running", target: form.name || form.s3_bucket });
    try {
      const result = await invokeCap<any>(api, `${pluginId}.instances.test`, {
        s3_bucket: form.s3_bucket,
        s3_endpoint_url: form.s3_endpoint_url,
        s3_region: form.s3_region,
        s3_access_key_id: form.s3_access_key_id,
        s3_secret_access_key: form.s3_secret_access_key,
        s3_use_path_style: form.s3_use_path_style,
      });
      if (result?.ok) {
        setTestState({
          status: "ok",
          detail: `Reached ${result.bucket} at ${result.endpoint_url || "<aws default>"}`,
          target: form.s3_bucket,
        });
      } else {
        setTestState({
          status: "error",
          detail: result?.error || "Test failed.",
          target: form.s3_bucket,
        });
      }
    } catch (e: any) {
      setTestState({ status: "error", detail: e?.message || "Test failed." });
    }
  };

  const testSaved = async (name: string) => {
    setTestState({ status: "running", target: name });
    try {
      const result = await invokeCap<any>(api, `${pluginId}.instances.test`, {
        instance_key: name,
      });
      if (result?.ok) {
        setTestState({
          status: "ok",
          detail: `Reached ${result.bucket} at ${result.endpoint_url || "<aws default>"}`,
          target: name,
        });
      } else {
        setTestState({
          status: "error",
          detail: result?.error || "Test failed.",
          target: name,
        });
      }
    } catch (e: any) {
      setTestState({ status: "error", detail: e?.message || "Test failed.", target: name });
    }
  };

  return (
    <div className="space-y-4">
      <Tabs defaultValue="instances">
        <TabsList className="h-8">
          <TabsTrigger value="instances" className="text-xs h-7">
            Instances
          </TabsTrigger>
          <TabsTrigger value="add" className="text-xs h-7">
            {editingKey ? "Edit instance" : "Add instance"}
          </TabsTrigger>
          <TabsTrigger value="guide" className="text-xs h-7">
            Guide
          </TabsTrigger>
        </TabsList>

        {/* ── Instances list ─────────────────────────────────────────── */}
        <TabsContent value="instances" className="mt-3 space-y-3">
          <Card className="p-4 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold">Registered Instances</div>
                <div className="text-xs text-muted-foreground">
                  Each instance points at one bucket on an S3-compatible endpoint.
                </div>
              </div>
              <Badge variant="outline">{instances.length}</Badge>
            </div>

            {error ? (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
                {error}
              </div>
            ) : null}

            <div className="space-y-2">
              {loading && instances.length === 0 ? (
                <div className="text-xs text-muted-foreground">Loading…</div>
              ) : instances.length === 0 ? (
                <div className="text-xs text-muted-foreground">
                  No instances registered yet. Use the <strong>Add instance</strong> tab to create one.
                </div>
              ) : (
                instances.map((inst) => {
                  const isActive = inst.name === activeInstance;
                  return (
                    <div
                      key={inst.name}
                      className="flex items-center justify-between rounded-md border p-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 text-sm">
                          <span className="font-medium truncate">{inst.name}</span>
                          {isActive ? <Badge variant="secondary">Active</Badge> : null}
                          {inst.set_default ? (
                            <Badge variant="outline" className="text-[10px]">Default backend</Badge>
                          ) : null}
                          {inst.s3_use_path_style === false ? (
                            <Badge variant="outline" className="text-[10px]">virtual-host</Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px]">path-style</Badge>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground truncate">
                          {inst.s3_bucket || "(no bucket)"} @{" "}
                          {inst.s3_endpoint_url || "aws default"} · {inst.s3_region || "us-east-1"}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          Prefix: {inst.s3_prefix || "artifacts/uploads"}
                          {inst.s3_access_key_id
                            ? ` · key: ${String(inst.s3_access_key_id).slice(0, 4)}…`
                            : " · no access key"}
                        </div>
                        {testState.target === inst.name && testState.status !== "idle" ? (
                          <div className="text-[11px] flex items-center gap-1.5">
                            <Badge
                              variant={
                                testState.status === "ok"
                                  ? "secondary"
                                  : testState.status === "error"
                                    ? "destructive"
                                    : "outline"
                              }
                            >
                              {testState.status === "running" ? "Testing" : testState.status === "ok" ? "Reachable" : "Error"}
                            </Badge>
                            <span className="text-muted-foreground truncate">
                              {testState.detail}
                            </span>
                          </div>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => testSaved(inst.name)}
                          title="Test connection"
                        >
                          Test
                        </Button>
                        {!isActive ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setActive(inst.name)}
                          >
                            Set active
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => startEdit(inst)}
                          title="Edit"
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => remove(inst.name)}
                          title="Remove"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </Card>
        </TabsContent>

        {/* ── Add / edit form ────────────────────────────────────────── */}
        <TabsContent value="add" className="mt-3 space-y-3">
          <Card className="p-4 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold">
                  {editingKey ? `Edit "${editingKey}"` : "Add new S3 instance"}
                </div>
                <div className="text-xs text-muted-foreground">
                  Works with AWS S3, SeaweedFS, MinIO, Cloudflare R2, Backblaze B2, …
                </div>
              </div>
              {editingKey ? (
                <Button size="sm" variant="ghost" onClick={resetForm}>
                  <X className="h-4 w-4 mr-1" /> Cancel edit
                </Button>
              ) : null}
            </div>

            {/* Preset chips */}
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <Button
                  key={p.id}
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() => applyPreset(p)}
                >
                  <span className="mr-1.5">{p.icon}</span>
                  {p.label}
                </Button>
              ))}
            </div>

            <div className="grid gap-2 md:grid-cols-2">
              <Field label="Instance name *">
                <Input
                  value={form.name}
                  placeholder="seaweed-homelab"
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </Field>
              <Field label="Bucket *">
                <Input
                  value={form.s3_bucket}
                  placeholder="my-test-bucket"
                  onChange={(e) => setForm({ ...form, s3_bucket: e.target.value })}
                />
              </Field>

              <Field label="Endpoint URL">
                <Input
                  value={form.s3_endpoint_url || ""}
                  placeholder="http://192.168.8.120:8333"
                  onChange={(e) => setForm({ ...form, s3_endpoint_url: e.target.value })}
                />
              </Field>
              <Field label="Region">
                <Input
                  value={form.s3_region || ""}
                  placeholder="us-east-1"
                  onChange={(e) => setForm({ ...form, s3_region: e.target.value })}
                />
              </Field>

              <Field label="Access key ID">
                <Input
                  value={form.s3_access_key_id || ""}
                  placeholder="AKIA… or seaweed admin key"
                  onChange={(e) => setForm({ ...form, s3_access_key_id: e.target.value })}
                />
              </Field>
              <Field label={editingKey ? "Secret access key (blank = keep current)" : "Secret access key"}>
                <Input
                  type="password"
                  value={form.s3_secret_access_key || ""}
                  placeholder={editingKey ? "•••• (unchanged)" : "secret"}
                  onChange={(e) => setForm({ ...form, s3_secret_access_key: e.target.value })}
                />
              </Field>

              <Field label="Key prefix">
                <Input
                  value={form.s3_prefix || ""}
                  placeholder="artifacts/uploads"
                  onChange={(e) => setForm({ ...form, s3_prefix: e.target.value })}
                />
              </Field>
              <Field label="Public base URL (optional)">
                <Input
                  value={form.s3_public_base_url || ""}
                  placeholder="https://cdn.example.com/<bucket>"
                  onChange={(e) => setForm({ ...form, s3_public_base_url: e.target.value })}
                />
              </Field>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="flex items-center gap-1.5">
                <Checkbox
                  checked={form.s3_use_path_style !== false}
                  onCheckedChange={(next) =>
                    setForm({ ...form, s3_use_path_style: next === true })
                  }
                />
                Path-style addressing
                <span className="text-muted-foreground">
                  (required for SeaweedFS / MinIO)
                </span>
              </label>
              <label className="flex items-center gap-1.5">
                <Checkbox
                  checked={!!form.set_default}
                  onCheckedChange={(next) =>
                    setForm({ ...form, set_default: next === true })
                  }
                />
                Use S3 as the default storage backend
              </label>
            </div>

            <div className="flex items-center justify-between gap-3 pt-2">
              <div className="text-[11px] flex-1 min-w-0">
                {testState.status !== "idle" && !testState.target ? (
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={
                        testState.status === "ok"
                          ? "secondary"
                          : testState.status === "error"
                            ? "destructive"
                            : "outline"
                      }
                    >
                      {testState.status === "running" ? "Testing" : testState.status === "ok" ? "Reachable" : "Error"}
                    </Badge>
                    <span className="text-muted-foreground truncate">
                      {testState.detail}
                    </span>
                  </div>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={testForm}
                  disabled={!form.s3_bucket}
                >
                  Test connection
                </Button>
                <Button size="sm" onClick={submit} disabled={loading}>
                  {editingKey ? "Save changes" : (
                    <>
                      <Plus className="h-4 w-4 mr-1" /> Add instance
                    </>
                  )}
                </Button>
              </div>
            </div>
          </Card>
        </TabsContent>

        {/* ── Guide ──────────────────────────────────────────────────── */}
        <TabsContent value="guide" className="mt-3 space-y-3">
          <Card className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <HelpCircle className="h-4 w-4 text-muted-foreground" />
              <div className="text-sm font-semibold">Connection guide</div>
            </div>
            <div className="grid gap-2 text-xs text-muted-foreground">
              <div className="font-medium text-foreground">Path-style vs virtual-host</div>
              <div>
                <code>https://bucket.s3.amazonaws.com/key</code> is virtual-host style — works with AWS.
                <br />
                <code>http://endpoint:8333/bucket/key</code> is path-style — required for SeaweedFS, MinIO, and most self-hosted gateways.
              </div>
              <div className="font-medium text-foreground mt-2">Region</div>
              <div>
                AWS picks the correct region from the URL. Self-hosted gateways usually accept any region — <code>us-east-1</code> is a safe default. Cloudflare R2 wants the literal string <code>auto</code>.
              </div>
              <div className="font-medium text-foreground mt-2">Public base URL</div>
              <div>
                Optional. If your bucket is exposed via a CDN or static URL, set this so embeddr returns the public URL instead of generating a presigned GET each time.
              </div>
              <div className="font-medium text-foreground mt-2">Default backend</div>
              <div>
                Off = local stays default, S3 only used when an upload pins a specific provider. On = uploads land in S3 by default. Recommended off until you've used <strong>Test connection</strong> and confirmed everything works.
              </div>
            </div>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Reset/Save row only applies to the non-action config keys
          (active_instance, default_instance) — the form above already
          dispatches to register/update/remove actions. */}
      <div className="flex items-center justify-end gap-2">
        <Button variant="outline" size="sm" onClick={onReset} disabled={!dirty}>
          Reset
        </Button>
        <Button size="sm" onClick={onSave} disabled={saving || !dirty}>
          {saving ? "Saving…" : "Save config"}
        </Button>
      </div>
    </div>
  );
};

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({
  label,
  children,
}) => (
  <div className="space-y-1">
    <label className="text-[11px] font-medium">{label}</label>
    {children}
  </div>
);
