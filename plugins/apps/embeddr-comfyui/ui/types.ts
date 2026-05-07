/**
 * Shared ComfyUI types used across all panels and components.
 *
 * Import from "../types" (panels) or "./types" (components)
 * instead of re-declaring these per file.
 */

/* ------------------------------------------------------------------ */
/*  Domain types                                                       */
/* ------------------------------------------------------------------ */

export interface ComfyWorkflow {
  id: string;
  name: string;
  description?: string;
  meta?: {
    exposed_inputs?: ExposedInput[];
    exposed_outputs?: any[];
    transports?: TransportToggles;
    [key: string]: any;
  };
}

export type ComfyBackendType = "local" | "cloud";

export interface ComfyEndpoint {
  id: string;
  name?: string;
  url?: string;
  active?: boolean;
  backend_type?: ComfyBackendType;
  api_key?: string;
  use_workflows?: boolean;
  workflow_dir?: string;
}

export interface ExposedInput {
  node: string;
  port: string;
  label?: string;
  type?: string;
  description?: string;
  group?: string;
  options_source?: string;
  accepts?: string[];
  multiline?: boolean;
  exposure?: number;
}

/* ------------------------------------------------------------------ */
/*  Exposure bitmask constants                                         */
/* ------------------------------------------------------------------ */

/** Quick Runner / Zen UI */
export const EXPOSURE_ZEN = 1;
/** Panel UI */
export const EXPOSURE_PANEL = 2;
/** MCP / AI tool calling */
export const EXPOSURE_MCP = 4;

/* ------------------------------------------------------------------ */
/*  Transport system                                                   */
/* ------------------------------------------------------------------ */

export interface TransportDef {
  key: TransportKey;
  label: string;
  description: string;
  icon: string;
}

export const TRANSPORTS: readonly TransportDef[] = [
  {
    key: "zen",
    label: "Quick Runner",
    description: "Simplified Zen quick-run UI",
    icon: "⚡",
  },
  {
    key: "panel",
    label: "Panel UI",
    description: "Full workflow panel interface",
    icon: "🖥",
  },
  {
    key: "mcp",
    label: "MCP / AI",
    description: "AI tool calling & MCP clients",
    icon: "🤖",
  },
  {
    key: "api",
    label: "REST API",
    description: "External API access",
    icon: "🔌",
  },
] as const;

export type TransportKey = "zen" | "panel" | "mcp" | "api";
export type TransportToggles = Partial<Record<TransportKey, boolean>>;

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

/**
 * Normalise exposed inputs from the various shapes the backend
 * may return (flat, nested under `interface`, or `graph.interface`).
 */
export function normalizeExposedInputs(meta: any): ExposedInput[] {
  if (!meta) return [];
  if (Array.isArray(meta.exposed_inputs)) return meta.exposed_inputs;
  if (Array.isArray(meta.interface?.exposed_inputs))
    return meta.interface.exposed_inputs;
  if (Array.isArray(meta.graph?.interface?.exposed_inputs))
    return meta.graph.interface.exposed_inputs;
  return [];
}
