import { createLogger } from "./logger";

// Declare process for environments where @types/node isn't available
declare const process: { env: Record<string, string | undefined> } | undefined;

// Environment-agnostic URL resolution.
// Works in: Vite (import.meta.env), Node (process.env), and plain browser (window.location).
function resolveBackendUrl(): string {
  // 1. Vite environment variables — read import.meta.env via a local cast so this
  // file compiles without `vite/client` types and without conflicting with consumers
  // that DO have them.
  try {
    const meta = import.meta as unknown as {
      env?: Record<string, string | undefined>;
    };
    if (meta.env) {
      const env = meta.env;
      if (env.VITE_EMBEDDR_BACKEND_URL) return env.VITE_EMBEDDR_BACKEND_URL;
      if (env.VITE_BACKEND_URL) return env.VITE_BACKEND_URL;
    }
  } catch {
    // Not in a Vite environment — continue
  }

  // 2. Node.js environment variables
  try {
    if (typeof process !== "undefined" && process?.env) {
      if (process.env.EMBEDDR_BACKEND_URL) return process.env.EMBEDDR_BACKEND_URL;
      if (process.env.EMBEDDR_URL) return process.env.EMBEDDR_URL;
    }
  } catch {
    // Not in Node — continue
  }

  // 3. Browser: infer from current origin
  if (typeof window !== "undefined") {
    return `${window.location.origin}/api`;
  }

  // 4. Fallback
  return "http://localhost:8003/api";
}

const RAW_URL = resolveBackendUrl();

// Normalize URL: remove trailing slash
const cleanUrl = RAW_URL.replace(/\/$/, "");
const apiSuffixPattern = /\/api(\/v\d+)?$/;
const hasApiSuffix = apiSuffixPattern.test(cleanUrl);

export const BACKEND_URL = hasApiSuffix ? `${cleanUrl}` : `${cleanUrl}/api`;
export const BASE_URL = hasApiSuffix ? cleanUrl.replace(apiSuffixPattern, "") : cleanUrl;

const logger = createLogger("EmbeddrClient");
logger.debug("API Configuration", {
  RAW_URL,
  BASE_URL,
  BACKEND_URL,
});
