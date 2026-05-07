import { resolvePluginApiBase } from "./utils";

const INPUT_LINK_EVENT = "embeddr:comfy:input-link:update";
const INPUT_LINK_STORAGE_PREFIX = "embeddr:comfy:input-link:";

type InputLinkPayload = {
  artifactId: string | null;
  inputValue?: string;
  workflowId?: string;
  workflowName?: string;
  inputKey?: string;
  inputLabel?: string;
  updatedAt: string;
};

export function looksLikeUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    (value || "").trim(),
  );
}

function normalizeId(value: unknown): string {
  return String(value || "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9:_-]/g, "_");
}

export function buildComfyInputLinkId(params: {
  pluginId?: string;
  panelId?: string;
  workflowId?: string;
  inputKey: string;
}) {
  const pluginId = normalizeId(params.pluginId || "embeddr-comfyui");
  const panelId = normalizeId(params.panelId || "default");
  const workflowId = normalizeId(params.workflowId || "__default__");
  const inputKey = normalizeId(params.inputKey || "input");
  return `${pluginId}:${panelId}:${workflowId}:${inputKey}`;
}

export function buildComfyInputLinkUrl(linkId: string) {
  return `embeddr://comfy/input-link/${encodeURIComponent(linkId)}`;
}

export function parseComfyInputLinkId(item: any): string | null {
  const explicit = String(item?.inputLinkId || item?.linkId || "").trim();
  if (explicit) return explicit;

  const url = String(item?.url || "").trim();
  const prefix = "embeddr://comfy/input-link/";
  if (!url.startsWith(prefix)) return null;

  const encoded = url.slice(prefix.length);
  if (!encoded) return null;

  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded;
  }
}

function getStorageKey(linkId: string) {
  return `${INPUT_LINK_STORAGE_PREFIX}${linkId}`;
}

export function readComfyInputLink(linkId: string): InputLinkPayload | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const raw = window.localStorage.getItem(getStorageKey(linkId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return {
      artifactId: parsed.artifactId ? String(parsed.artifactId) : null,
      inputValue:
        parsed.inputValue !== undefined && parsed.inputValue !== null
          ? String(parsed.inputValue)
          : undefined,
      workflowId:
        parsed.workflowId !== undefined && parsed.workflowId !== null
          ? String(parsed.workflowId)
          : undefined,
      workflowName:
        parsed.workflowName !== undefined && parsed.workflowName !== null
          ? String(parsed.workflowName)
          : undefined,
      inputKey:
        parsed.inputKey !== undefined && parsed.inputKey !== null
          ? String(parsed.inputKey)
          : undefined,
      inputLabel:
        parsed.inputLabel !== undefined && parsed.inputLabel !== null
          ? String(parsed.inputLabel)
          : undefined,
      updatedAt: String(parsed.updatedAt || new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

export function writeComfyInputLink(
  linkId: string,
  payload: Omit<InputLinkPayload, "updatedAt">,
) {
  const normalized: InputLinkPayload = {
    artifactId: payload.artifactId ? String(payload.artifactId) : null,
    inputValue:
      payload.inputValue !== undefined && payload.inputValue !== null
        ? String(payload.inputValue)
        : undefined,
    workflowId:
      payload.workflowId !== undefined && payload.workflowId !== null
        ? String(payload.workflowId)
        : undefined,
    workflowName:
      payload.workflowName !== undefined && payload.workflowName !== null
        ? String(payload.workflowName)
        : undefined,
    inputKey:
      payload.inputKey !== undefined && payload.inputKey !== null
        ? String(payload.inputKey)
        : undefined,
    inputLabel:
      payload.inputLabel !== undefined && payload.inputLabel !== null
        ? String(payload.inputLabel)
        : undefined,
    updatedAt: new Date().toISOString(),
  };

  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(
        getStorageKey(linkId),
        JSON.stringify(normalized),
      );
    }
  } catch {
    // no-op
  }

  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(INPUT_LINK_EVENT, {
          detail: { linkId, payload: normalized },
        }),
      );
    }
  } catch {
    // no-op
  }

  return normalized;
}

export function subscribeComfyInputLink(
  linkId: string,
  onUpdate: (next: InputLinkPayload | null) => void,
) {
  if (typeof window === "undefined") return () => undefined;

  const onStorage = (event: StorageEvent) => {
    if (event.key !== getStorageKey(linkId)) return;
    onUpdate(readComfyInputLink(linkId));
  };

  const onCustom = (event: Event) => {
    const custom = event as CustomEvent;
    const detail = custom.detail || {};
    if (detail.linkId !== linkId) return;
    onUpdate(
      (detail.payload as InputLinkPayload) || readComfyInputLink(linkId),
    );
  };

  window.addEventListener("storage", onStorage);
  window.addEventListener(INPUT_LINK_EVENT, onCustom as EventListener);

  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(INPUT_LINK_EVENT, onCustom as EventListener);
  };
}

export function resolveArtifactContentUrl(
  artifactId: string,
  backendUrl: string,
) {
  const base = resolvePluginApiBase(backendUrl || "")
    .replace(/\/api(?:\/v\d+)?\/?$/, "")
    .replace(/\/$/, "");
  return `${base}/api/artifacts/${artifactId}/content`;
}

export function makeComfyInputLinkArtifact(params: {
  linkId: string;
  backendUrl?: string;
  pluginId?: string;
  workflowId?: string;
  workflowName?: string;
  inputKey?: string;
  inputLabel?: string;
  artifactId?: string;
}) {
  const linkUrl = buildComfyInputLinkUrl(params.linkId);
  return {
    id: `comfy_input_link:${params.linkId}`,
    type: "comfy_input_link",
    title:
      params.inputLabel ||
      params.inputKey ||
      params.workflowName ||
      "Comfy Input Link",
    url: linkUrl,
    inputLinkId: params.linkId,
    pluginId: params.pluginId || "embeddr-comfyui",
    workflowId: params.workflowId,
    workflowName: params.workflowName,
    inputKey: params.inputKey,
    inputLabel: params.inputLabel,
    artifactId: params.artifactId,
    backendUrl: params.backendUrl,
  };
}
