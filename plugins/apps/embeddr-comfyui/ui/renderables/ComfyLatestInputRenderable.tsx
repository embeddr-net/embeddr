import React, { useEffect, useMemo, useState } from "react";
import { Spinner } from "@embeddr/react-ui/ui";
import {
  registerRenderable,
  type RenderableProps,
} from "@embeddr/react-ui/lib/renderables";
import {
  readReactiveArtifactState,
  subscribeReactiveArtifactState,
} from "@embeddr/react-ui/lib/reactive";
import { ArtifactMediaPreview } from "../components/ArtifactMediaPreview";

const looksLikeUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    (value || "").trim(),
  );

const normalizeApiItems = (value: any): any[] => {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.items)) return value.items;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.parents)) return value.parents;
  return [];
};

const getParentId = (entry: any): string | null => {
  if (!entry || typeof entry !== "object") return null;
  const candidates = [
    entry.parent_id,
    entry.parentId,
    entry.artifact_id,
    entry.artifactId,
    entry.id,
    entry?.artifact?.id,
    entry?.artifact?.artifact_id,
  ];
  for (const candidate of candidates) {
    const value = String(candidate || "").trim();
    if (looksLikeUuid(value)) return value;
  }
  return null;
};

const safeLotusInvoke = async (api: any, candidates: string[], input: any) => {
  for (const capId of candidates) {
    try {
      return await api.lotus.invoke(capId, input);
    } catch {
      // try next cap id
    }
  }
  return null;
};

const pickComfyParent = (parents: any[]): string | null => {
  const sorted = [...parents].sort((a, b) => {
    const aKind = String(
      a?.metadata?.kind || a?.relationship_metadata?.kind || "",
    );
    const bKind = String(
      b?.metadata?.kind || b?.relationship_metadata?.kind || "",
    );
    if (aKind === "comfy_input_artifact" && bKind !== "comfy_input_artifact") {
      return -1;
    }
    if (bKind === "comfy_input_artifact" && aKind !== "comfy_input_artifact") {
      return 1;
    }
    return 0;
  });

  for (const entry of sorted) {
    const parentId = getParentId(entry);
    if (parentId) return parentId;
  }

  return null;
};

const parseReactiveLineageSource = (item: any): string => {
  const url = String(item?.url || "").trim();
  if (!url.startsWith("embeddr://reactive/lineage-parent")) {
    return "embeddr://reactive/latest?channel=comfyui";
  }

  try {
    const parsed = new URL(url);
    const source = parsed.searchParams.get("source") || "";
    return source
      ? decodeURIComponent(source)
      : "embeddr://reactive/latest?channel=comfyui";
  } catch {
    const query = url.split("?")[1] || "";
    const params = new URLSearchParams(query);
    const source = params.get("source") || "";
    return source
      ? decodeURIComponent(source)
      : "embeddr://reactive/latest?channel=comfyui";
  }
};

const ComfyLatestInputRenderable: React.FC<RenderableProps> = ({
  api,
  item,
}) => {
  const backendUrl = api?.utils?.backendUrl || "";
  const [outputArtifactId, setOutputArtifactId] = useState<string | null>(null);
  const [parentArtifactId, setParentArtifactId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const sourceUri = parseReactiveLineageSource(item);
    const refresh = () => {
      const state = readReactiveArtifactState({
        uri: sourceUri,
        scope: backendUrl,
      });
      setOutputArtifactId(state?.artifactId || null);
    };

    refresh();
    const unsub = subscribeReactiveArtifactState(
      {
        uri: sourceUri,
        scope: backendUrl,
      },
      (next) => setOutputArtifactId(next?.artifactId || null),
    );

    return () => {
      if (typeof unsub === "function") unsub();
    };
  }, [backendUrl, item]);

  useEffect(() => {
    let alive = true;

    const resolveParent = async () => {
      if (!outputArtifactId) {
        if (alive) setParentArtifactId(null);
        return;
      }

      setLoading(true);
      try {
        const lineageResult = await safeLotusInvoke(
          api,
          ["embeddr-core.artifact.lineage", "artifact.lineage"],
          {
            artifact_id: outputArtifactId,
            direction: "parents",
            depth: 1,
          },
        );

        const parents = normalizeApiItems(
          lineageResult?.parents || lineageResult?.data || lineageResult,
        );
        const picked = pickComfyParent(parents);
        if (alive) setParentArtifactId(picked);
      } catch {
        if (alive) setParentArtifactId(null);
      } finally {
        if (alive) setLoading(false);
      }
    };

    void resolveParent();

    return () => {
      alive = false;
    };
  }, [api, outputArtifactId]);

  const resolvedLabel = useMemo(
    () => String(item?.title || item?.inputLabel || "Comfy Parent Input"),
    [item],
  );

  if (loading && !parentArtifactId) {
    return (
      <div className="flex h-full w-full items-center justify-center text-muted-foreground">
        <Spinner className="h-4 w-4" />
      </div>
    );
  }

  if (parentArtifactId && looksLikeUuid(parentArtifactId)) {
    return (
      <div className="relative flex h-full w-full items-center justify-center">
        <ArtifactMediaPreview
          api={api}
          artifactId={parentArtifactId}
          backendUrl={backendUrl}
          className="max-h-full max-w-full object-contain"
        />
        <div className="absolute left-2 top-2 rounded bg-background/80 px-2 py-1 text-[10px] text-muted-foreground">
          {resolvedLabel}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-muted-foreground">
      <Spinner className="h-4 w-4" />
      <span className="text-xs">No parent input resolved yet</span>
      {outputArtifactId && (
        <span className="max-w-[90%] truncate text-[10px]">
          Output: {outputArtifactId}
        </span>
      )}
    </div>
  );
};

const ComfyLatestInputThumbnail: React.FC<RenderableProps> = ({ item }) => (
  <div className="flex h-full w-full items-center justify-center bg-muted/30 text-xs text-muted-foreground">
    {String(item?.title || "Parent Input")}
  </div>
);

registerRenderable({
  id: "embeddr-comfyui.latest-input",
  priority: 56,
  match: {
    predicate: (item) =>
      String(item?.type || "") === "comfy_latest_input" ||
      String(item?.url || "").startsWith("embeddr://reactive/lineage-parent") ||
      String(item?.url || "").startsWith("embeddr://comfy/latest-input"),
  },
  render: ComfyLatestInputRenderable,
  renderThumbnail: ComfyLatestInputThumbnail,
});

export default ComfyLatestInputRenderable;
