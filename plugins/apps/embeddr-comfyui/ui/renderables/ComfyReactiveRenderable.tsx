import React, { useEffect, useRef, useState } from "react";
import {
  resolveReactiveConfig,
  matchReactiveMessage,
  extractReactiveArtifactId,
  extractReactivePreview,
  publishReactiveArtifactState,
} from "@embeddr/react-ui/lib/reactive";
import { Spinner } from "@embeddr/react-ui/ui";
import { type RenderableProps } from "@embeddr/react-ui/lib/renderables";
import { ArtifactMediaPreview } from "../components/ArtifactMediaPreview";
import { resolvePluginApiBase } from "../lib/utils";

function stripApiVersion(backendUrl: string) {
  const base = resolvePluginApiBase(backendUrl || "");
  return base.replace(/\/api(?:\/v\d+)?\/?$/, "").replace(/\/$/, "");
}

function isAbsolute(url: string) {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url);
}

function resolveRelative(url: string, backendUrl: string) {
  if (!url) return url;
  if (isAbsolute(url)) return url;

  const base = stripApiVersion(backendUrl);
  const path = url.startsWith("/") ? url : `/${url}`;
  return `${base}${path}`;
}

function looksLikeUuid(s: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    (s || "").trim(),
  );
}

function comfyLastArtifactStorageKey(item: any, backendUrl: string) {
  const stableItemId =
    String(item?.id || "").trim() ||
    String(item?.url || "").trim() ||
    String(item?.type || "comfy_latest").trim();
  const base = stripApiVersion(backendUrl || "");
  return `embeddr:comfy:last-artifact:${base}:${stableItemId}`;
}

function comfyLatestOutputStorageKey(backendUrl: string) {
  const base = stripApiVersion(backendUrl || "");
  return `embeddr:comfy:latest-output-artifact:${base}`;
}

function readPersistedArtifactId(item: any, backendUrl: string): string | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const key = comfyLastArtifactStorageKey(item, backendUrl);
    const value = String(window.localStorage.getItem(key) || "").trim();
    return looksLikeUuid(value) ? value : null;
  } catch {
    return null;
  }
}

function persistArtifactId(
  item: any,
  backendUrl: string,
  artifactId?: string | null,
) {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    const key = comfyLastArtifactStorageKey(item, backendUrl);
    const value = String(artifactId || "").trim();

    const latestKey = comfyLatestOutputStorageKey(backendUrl);

    if (!value || !looksLikeUuid(value)) {
      window.localStorage.removeItem(key);
      if (window.localStorage.getItem(latestKey) === value) {
        window.localStorage.removeItem(latestKey);
      }
      publishReactiveArtifactState({
        uri: "embeddr://reactive/latest?channel=comfyui",
        artifactId: null,
        scope: backendUrl,
      });
      publishReactiveArtifactState({
        uri: "embeddr://comfy/latest",
        artifactId: null,
        scope: backendUrl,
      });
      return;
    }

    window.localStorage.setItem(key, value);
    window.localStorage.setItem(latestKey, value);
    publishReactiveArtifactState({
      uri: "embeddr://reactive/latest?channel=comfyui",
      artifactId: value,
      scope: backendUrl,
    });
    publishReactiveArtifactState({
      uri: "embeddr://comfy/latest",
      artifactId: value,
      scope: backendUrl,
    });
  } catch {
    // no-op
  }
}

const ComfyReactiveRenderable: React.FC<RenderableProps> = ({ api, item }) => {
  const reactive =
    item?.reactive ||
    resolveReactiveConfig({
      type: item?.type,
      url: item?.url,
      artifactType: item?.type,
    });

  const [artifactId, setArtifactId] = useState<string | null>(
    item?.artifactId
      ? String(item.artifactId)
      : readPersistedArtifactId(item, api?.utils?.backendUrl || ""),
  );
  const [comfyProcessing, setComfyProcessing] = useState(false);
  const lastComfyActivityRef = useRef<number>(0);
  const comfyPromptIdRef = useRef<string | null>(null);

  const backendUrl = api?.utils?.backendUrl || "";
  const backendBaseUrl = stripApiVersion(backendUrl);
  const comfyLogoUrl = resolveRelative(
    "/plugins/embeddr-comfyui/assets/logo.svg",
    backendBaseUrl,
  );

  const StatusBadge = comfyProcessing ? (
    <div
      className="flex items-center gap-1.5 text-[10px] text-muted-foreground"
      title="ComfyUI"
    >
      <div className="relative">
        {comfyLogoUrl ? (
          <img src={comfyLogoUrl} alt="ComfyUI" className="h-4 w-4 rounded" />
        ) : (
          <div className="flex h-4 w-4 items-center justify-center rounded bg-muted text-[9px] font-bold">
            C
          </div>
        )}
        <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-primary animate-pulse" />
      </div>
      <span className="font-medium">ComfyUI</span>
    </div>
  ) : null;

  useEffect(() => {
    const explicit = item?.artifactId ? String(item.artifactId) : "";
    if (looksLikeUuid(explicit)) {
      setArtifactId(explicit);
      return;
    }

    const persisted = readPersistedArtifactId(item, backendUrl);
    if (persisted) {
      setArtifactId(persisted);
    }
  }, [item?.artifactId, item?.id, item?.url, item?.type, backendUrl]);

  useEffect(() => {
    persistArtifactId(item, backendUrl, artifactId);
  }, [item, backendUrl, artifactId]);

  useEffect(() => {
    if (!reactive) return;
    const events = api?.events;
    if (!events?.on) return;

    const extractQueueRemaining = (msg: any) => {
      const data = msg?.data || {};
      return (
        data?.status?.exec_info?.queue_remaining ??
        data?.queue_status?.remaining ??
        data?.exec_info?.queue_remaining ??
        data?.queue_remaining ??
        null
      );
    };

    const hasComfyIds = (msg: any) => {
      const data = msg?.data || {};
      return Boolean(
        data?.prompt_id ||
          data?.promptId ||
          data?.execution_id ||
          data?.executionId ||
          data?.node,
      );
    };

    const getComfyPromptId = (msg: any) => {
      const data = msg?.data || {};
      return (
        data?.prompt_id ||
        data?.promptId ||
        data?.execution_id ||
        data?.executionId ||
        null
      );
    };

    const handleMessage = (msg: any) => {
      const msgType = String(msg?.type || "");
      const source = String(msg?.source || "");
      const isComfy =
        matchReactiveMessage(msg, reactive) ||
        msgType.startsWith("comfy.") ||
        source === "comfyui";
      if (!isComfy) return;
      const now = Date.now();
      if (reactive?.processingTypes?.includes(msg.type)) {
        if (hasComfyIds(msg)) {
          setComfyProcessing(true);
          lastComfyActivityRef.current = now;
          const nextPrompt = getComfyPromptId(msg);
          if (nextPrompt) comfyPromptIdRef.current = String(nextPrompt);
        }
      } else if (reactive?.errorTypes?.includes(msg.type)) {
        setComfyProcessing(false);
        comfyPromptIdRef.current = null;
      }

      if (
        msgType === "status" ||
        msgType === "status_response" ||
        msgType === "comfy.status" ||
        msgType === "comfy.status_response"
      ) {
        const remaining = extractQueueRemaining(msg);
        if (typeof remaining === "number" && remaining <= 0) {
          const idleMs = now - lastComfyActivityRef.current;
          if (!comfyPromptIdRef.current || idleMs > 3000) {
            setComfyProcessing(false);
            comfyPromptIdRef.current = null;
          }
        }
      }

      if (
        (msgType === "progress" || msgType === "comfy.progress_state") &&
        hasComfyIds(msg)
      ) {
        setComfyProcessing(true);
        lastComfyActivityRef.current = now;
        const nextPrompt = getComfyPromptId(msg);
        if (nextPrompt) comfyPromptIdRef.current = String(nextPrompt);
      }

      // Artifact created — update the display artifact but don't kill processing.
      // The queue may have more items; let execution_complete handle it.
      const nextId = extractReactiveArtifactId(msg, reactive);
      if (
        nextId &&
        looksLikeUuid(String(nextId)) &&
        (msgType === "artifact_created" ||
          msgType === "artifact.created" ||
          msgType === "comfy.artifact_created")
      ) {
        const normalizedId = String(nextId);
        setArtifactId(normalizedId);
        persistArtifactId(item, backendUrl, normalizedId);
        lastComfyActivityRef.current = now;
      }

      // Only true completion events end the processing state
      if (reactive?.doneTypes?.includes(msgType)) {
        setComfyProcessing(false);
        comfyPromptIdRef.current = null;
      }

      // Previews indicate ACTIVE generation — keep processing state alive
      if (
        msgType === "preview" ||
        msgType === "comfy.preview" ||
        msgType === "artifact.preview"
      ) {
        lastComfyActivityRef.current = now;
        if (!comfyProcessing) {
          setComfyProcessing(true);
        }
      }

      // Previews are ignored for final-only display. extractReactivePreview
      // remains available but we don't render in-flight previews here.
      extractReactivePreview(msg, reactive);
    };

    const unsub = events.on("websocket:message", handleMessage);
    return () => {
      if (typeof unsub === "function") return unsub();
      events.off?.("websocket:message", handleMessage);
    };
  }, [api, reactive, item, backendUrl]);

  useEffect(() => {
    if (!comfyProcessing) return;
    const timer = setInterval(() => {
      const now = Date.now();
      const idleMs = now - lastComfyActivityRef.current;
      if (idleMs > 4000) {
        setComfyProcessing(false);
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [comfyProcessing]);

  const hasArtifact = artifactId && looksLikeUuid(artifactId);

  // `absolute inset-0` escapes the parent flex-center sizing so the badge's
  // `top-3 right-3` anchors to the media frame's corner rather than the
  // intrinsic image bounds. Media content is centered by an inner flex box.
  return (
    <div className="absolute inset-0">
      <div className="absolute inset-0 flex items-center justify-center">
        {hasArtifact ? (
          <ArtifactMediaPreview
            api={api}
            artifactId={artifactId}
            backendUrl={backendUrl}
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          <Spinner className="h-4 w-4 text-muted-foreground" />
        )}
      </div>
      {StatusBadge && (
        <div
          className="absolute rounded-full bg-background/80 px-2 py-1 shadow"
          style={{ top: 12, right: 12 }}
        >
          {StatusBadge}
        </div>
      )}
    </div>
  );
};

const ComfyThumbnail: React.FC<RenderableProps> = ({ api, item }) => {
  const backendUrl = api?.utils?.backendUrl || "";
  const backendBaseUrl = stripApiVersion(backendUrl);
  const comfyLogoUrl = resolveRelative(
    "/plugins/embeddr-comfyui/assets/logo.svg",
    backendBaseUrl,
  );

  return (
    <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-amber-500/10 text-amber-500/80">
      {comfyLogoUrl ? (
        <img src={comfyLogoUrl} alt="Comfy" className="h-8 w-8 rounded" />
      ) : (
        <div className="flex h-8 w-8 items-center justify-center rounded bg-amber-500/20 text-xs font-semibold">
          C
        </div>
      )}
      <span className="text-xs font-medium">Comfy</span>
      <span className="sr-only">{item?.title || "ComfyUI Latest"}</span>
    </div>
  );
};

export { ComfyReactiveRenderable, ComfyThumbnail };
export default ComfyReactiveRenderable;
