import React, { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import {
  Spinner,
  Button,
  Input,
  Badge,
  ScrollArea,
} from "@embeddr/react-ui/ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@embeddr/react-ui/ui";
import { Separator } from "@embeddr/react-ui/ui";
import { PlusCircle, Plus, X, Save } from "lucide-react";

/* ───────── types ───────── */
interface CreateArtifactActionProps {
  api: EmbeddrAPI;
}

interface MetaField {
  key: string;
  value: string;
}

/* ───────── component ───────── */
export const CreateArtifactAction: React.FC<CreateArtifactActionProps> = ({
  api,
}) => {
  const [typeName, setTypeName] = useState("");
  const [customTypeName, setCustomTypeName] = useState("");
  const [uri, setUri] = useState("");
  const [metaFields, setMetaFields] = useState<MetaField[]>([]);
  const [saving, setSaving] = useState(false);

  /* ── fetch available types ── */
  const lotusTypesQ = useQuery({
    queryKey: ["create-artifact-types"],
    queryFn: () => api.lotus.list({ kind: "artifact_type", limit: 200 }),
    staleTime: 60_000,
  });

  const typeOptions = useMemo(() => {
    if (!lotusTypesQ.data?.items) return [];
    return lotusTypesQ.data.items
      .map((cap: any) => {
        if (cap.metadata?.type_name) return cap.metadata.type_name;
        const m = cap.id?.match(/\.type\.(.+)$/);
        return m ? m[1] : cap.title || "";
      })
      .filter(Boolean)
      .sort();
  }, [lotusTypesQ.data]);

  /* ── handlers ── */
  const addField = () => {
    setMetaFields((prev) => [...prev, { key: "", value: "" }]);
  };

  const removeField = (idx: number) => {
    setMetaFields((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateField = (idx: number, field: "key" | "value", val: string) => {
    setMetaFields((prev) =>
      prev.map((f, i) => (i === idx ? { ...f, [field]: val } : f)),
    );
  };

  const handleCreate = async () => {
    const finalType = typeName === "__custom__" ? customTypeName : typeName;
    if (!finalType.trim()) {
      api.toast.error("Type name is required");
      return;
    }

    // Build metadata object
    const metadata: Record<string, any> = {};
    for (const field of metaFields) {
      if (!field.key.trim()) continue;
      let val: any = field.value;
      try {
        val = JSON.parse(field.value);
      } catch {
        // keep as string
      }
      metadata[field.key.trim()] = val;
    }

    setSaving(true);
    try {
      const result = await api.artifacts.create({
        type_name: finalType.trim(),
        uri: uri.trim() || undefined,
        metadata_json: Object.keys(metadata).length > 0 ? metadata : undefined,
      });
      api.toast.success(`Created artifact: ${(result as any)?.id ?? "OK"}`);

      // Reset form
      setTypeName("");
      setCustomTypeName("");
      setUri("");
      setMetaFields([]);

      // Emit event so browser refreshes
      api.events.emit("artifact:created" as any, result as any);
    } catch (err: any) {
      api.toast.error(err?.message || "Failed to create artifact");
    } finally {
      setSaving(false);
    }
  };

  /* ── render ── */
  return (
    <div className="flex flex-col h-full p-3 gap-4">
      <div className="flex items-center gap-2">
        <PlusCircle className="w-4 h-4 text-primary" />
        <h3 className="text-sm font-semibold">Create Artifact</h3>
      </div>

      <Separator />

      <ScrollArea className="flex-1">
        <div className="space-y-4 pr-2">
          {/* Type selector */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Type</label>
            {lotusTypesQ.isLoading ? (
              <Spinner className="w-4 h-4" />
            ) : (
              <>
                <Select value={typeName} onValueChange={setTypeName}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue placeholder="Select type…" />
                  </SelectTrigger>
                  <SelectContent>
                    {typeOptions.map((t: string) => (
                      <SelectItem key={t} value={t}>
                        {t}
                      </SelectItem>
                    ))}
                    <SelectItem value="__custom__">Custom type…</SelectItem>
                  </SelectContent>
                </Select>
                {typeName === "__custom__" && (
                  <Input
                    className="h-7 text-xs mt-1"
                    placeholder="e.g. my-plugin/my-type"
                    value={customTypeName}
                    onChange={(e) => setCustomTypeName(e.target.value)}
                  />
                )}
              </>
            )}
          </div>

          {/* URI */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium">URI (optional)</label>
            <Input
              className="h-7 text-xs"
              placeholder="file:///path or https://..."
              value={uri}
              onChange={(e) => setUri(e.target.value)}
            />
          </div>

          {/* Metadata fields */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium">
                Metadata ({metaFields.length} field
                {metaFields.length !== 1 ? "s" : ""})
              </label>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 text-xs gap-1"
                onClick={addField}
              >
                <Plus className="w-3 h-3" /> Add
              </Button>
            </div>
            {metaFields.map((field, idx) => (
              <div key={idx} className="flex items-center gap-1.5">
                <Input
                  className="h-6 text-xs w-28"
                  placeholder="key"
                  value={field.key}
                  onChange={(e) => updateField(idx, "key", e.target.value)}
                />
                <Input
                  className="h-6 text-xs flex-1"
                  placeholder="value"
                  value={field.value}
                  onChange={(e) => updateField(idx, "value", e.target.value)}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 w-6 p-0 text-destructive/60 hover:text-destructive"
                  onClick={() => removeField(idx)}
                >
                  <X className="w-3 h-3" />
                </Button>
              </div>
            ))}
          </div>
        </div>
      </ScrollArea>

      <Separator />

      <Button
        className="w-full text-xs gap-1"
        disabled={
          saving ||
          !(typeName === "__custom__" ? customTypeName.trim() : typeName)
        }
        onClick={handleCreate}
      >
        <Save className="w-3.5 h-3.5" />
        {saving ? "Creating…" : "Create Artifact"}
      </Button>
    </div>
  );
};
