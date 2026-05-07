import React, { useEffect, useMemo, useState } from "react";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import { resolveComfyEndpoint, toBrowserReachableUrl } from "../lib/utils";

export const ComfyUINodeGraphPanel: React.FC<{
  api: EmbeddrAPI;
  onClose: () => void;
  id?: string;
  pluginId?: string;
  defaultPosition?: { x: number; y: number };
  className?: string;
  defaultSize?: { width: number; height: number };
  isActive?: boolean;
  [key: string]: any;
}> = ({
  api,
  onClose,
  id,
  pluginId,
  className,
  defaultPosition,
  defaultSize,
  isActive,
  ...rest
}) => {
  // We can default to localhost:8188 or try to infer from current URL if proxied?
  // But ComfyUI usually runs on 8188.
  // The user can likely configure this if it's dynamic, but for now fixed is fine.

  // Note: If X-Frame-Options is DENY on the Comfy server, this will fail.
  // By default ComfyUI allows it.

  const [endpointUrl, setEndpointUrl] = useState<string | null>(null);
  // Self-managed focus state — iframes eat mouse events, so we use a
  // click-to-focus / mouse-leave-to-blur pattern instead of relying on
  // an external `isActive` prop (which isn't passed through the shell).
  const [iframeFocused, setIframeFocused] = useState(false);

  useEffect(() => {
    let active = true;
    const resolveEndpoint = async () => {
      try {
        const url = await resolveComfyEndpoint(api);
        if (active && url) setEndpointUrl(url);
      } catch (error) {
        if (!active) return;
        setEndpointUrl(null);
      }
    };
    resolveEndpoint();
    return () => {
      active = false;
    };
  }, [api]);

  const comfyUrl = useMemo(() => {
    if (endpointUrl) return toBrowserReachableUrl(endpointUrl);

    // Use current window hostname but port 8188 as fallback.
    const isBrowser = typeof window !== "undefined";
    const hostname = isBrowser ? window.location.hostname : "127.0.0.1";
    const protocol = isBrowser ? window.location.protocol : "http:";
    const comfyPort = "8188";
    return `${protocol}//${hostname}:${comfyPort}`;
  }, [endpointUrl]);

  const panelId = id || rest.id || pluginId || "embeddr-comfy-iframe";

  useEffect(() => {
    if (!isActive) {
      setIframeFocused(false);
    }
  }, [isActive]);

  useEffect(() => {
    setIframeFocused(false);
  }, [comfyUrl]);

  return (
    <div
      className={[
        "flex flex-col h-full w-full overflow-hidden min-h-0",
        "bg-background/95 backdrop-blur",
        className ?? "",
      ].join(" ")}
    >
      <div
        className="flex-1 min-h-0 relative"
        onMouseLeave={() => setIframeFocused(false)}
      >
        {/* Click-to-focus overlay: shown when the iframe is not focused.
            Prevents the iframe from stealing mouse events (drag, scroll)
            until the user explicitly clicks into it. */}
        {!iframeFocused && (
          <button
            type="button"
            className="absolute inset-0 z-10 cursor-pointer bg-transparent"
            onClick={() => setIframeFocused(true)}
            aria-label="Click to focus ComfyUI"
            title="Click to interact with ComfyUI"
          />
        )}
        <iframe
          src={comfyUrl}
          className="w-full h-full border-0"
          style={{ pointerEvents: iframeFocused ? "auto" : "none" }}
          allow="clipboard-write" // Important for Comfy nodes copy/paste
          title="ComfyUI"
        />
      </div>
    </div>
  );
};
