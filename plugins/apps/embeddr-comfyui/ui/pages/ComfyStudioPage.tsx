import React from "react";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import { ComfyControlPanel } from "../panels/ControlPanel";

export const ComfyUIStudioPage: React.FC<{
  api: EmbeddrAPI;
  pluginId?: string;
}> = ({ api, pluginId = "embeddr-comfyui" }) => {
  return (
    <div className="h-full w-full bg-background">
      <ComfyControlPanel api={api} pluginId={pluginId} />
    </div>
  );
};
