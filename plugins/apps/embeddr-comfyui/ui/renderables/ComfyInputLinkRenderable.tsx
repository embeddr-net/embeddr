import React, { useEffect, useMemo, useState } from "react";
import { Spinner } from "@embeddr/react-ui/ui";
import {
  registerRenderable,
  type RenderableProps,
} from "@embeddr/react-ui/lib/renderables";
import { ArtifactMediaPreview } from "../components/ArtifactMediaPreview";
import {
  parseComfyInputLinkId,
  readComfyInputLink,
  subscribeComfyInputLink,
  looksLikeUuid,
} from "../lib/inputLinkState";

const ComfyInputLinkRenderable: React.FC<RenderableProps> = ({ api, item }) => {
  const [linkState, setLinkState] = useState<any>(null);

  const linkId = useMemo(() => parseComfyInputLinkId(item), [item]);

  useEffect(() => {
    if (!linkId) {
      setLinkState(null);
      return;
    }

    setLinkState(readComfyInputLink(linkId));
    const unsub = subscribeComfyInputLink(linkId, (next) => setLinkState(next));
    return () => {
      if (typeof unsub === "function") unsub();
    };
  }, [linkId]);

  const artifactId = String(linkState?.artifactId || "").trim();
  const backendUrl =
    (api as any)?.utils?.backendUrl || String(item?.backendUrl || "");
  const label =
    String(
      item?.inputLabel || linkState?.inputLabel || item?.title || "Input Link",
    ).trim() || "Input Link";

  if (!linkId) {
    return (
      <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
        Invalid Comfy input link
      </div>
    );
  }

  if (artifactId && looksLikeUuid(artifactId)) {
    return (
      <div className="relative flex h-full w-full items-center justify-center">
        <ArtifactMediaPreview
          api={api}
          artifactId={artifactId}
          backendUrl={backendUrl}
          className="max-h-full max-w-full object-contain"
        />
        <div className="absolute left-2 top-2 rounded bg-background/80 px-2 py-1 text-[10px] text-muted-foreground">
          {label}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-muted-foreground">
      <Spinner className="h-4 w-4" />
      <span className="text-xs">Drop an image on the linked Comfy input</span>
      <span className="text-[10px]">{label}</span>
    </div>
  );
};

const ComfyInputLinkThumbnail: React.FC<RenderableProps> = ({ item }) => (
  <div className="flex h-full w-full items-center justify-center bg-primary/10 text-xs text-primary/70">
    {String(item?.inputLabel || item?.title || "Input Link")}
  </div>
);

registerRenderable({
  id: "embeddr-comfyui.input-link",
  priority: 55,
  match: {
    predicate: (item) =>
      String(item?.type || "") === "comfy_input_link" ||
      String(item?.url || "").startsWith("embeddr://comfy/input-link/"),
  },
  render: ComfyInputLinkRenderable,
  renderThumbnail: ComfyInputLinkThumbnail,
});

export default ComfyInputLinkRenderable;
