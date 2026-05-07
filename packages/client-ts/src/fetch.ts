import type { ErrorResponse } from "./embeddr-api-types";

export type AuthTokenProvider = () => string | null | undefined;

type FetchConfig = {
  getToken?: AuthTokenProvider;
  headerName?: string;
  credentials?: RequestCredentials;
};

export type FetchWithAuthOptions = {
  getToken?: AuthTokenProvider;
  headerName?: string;
  credentials?: RequestCredentials;
};

/**
 * Typed API error thrown when the server returns a non-ok response.
 *
 * The `errorCode` field comes from the server's ErrorResponse envelope,
 * making it safe to switch on programmatically:
 *
 * ```ts
 * try { ... } catch (e) {
 *   if (e instanceof EmbeddrApiError && e.isUnauthenticated) {
 *     redirectToLogin();
 *   }
 * }
 * ```
 */
export class EmbeddrApiError extends Error {
  status: number;
  errorCode: string;
  details: Record<string, any> | null;

  constructor(status: number, body: ErrorResponse) {
    super(body.message || `API error ${status}`);
    this.name = "EmbeddrApiError";
    this.status = status;
    this.errorCode = body.error_code || "unknown";
    this.details = body.details ?? null;
  }

  /** True when the server says credentials are missing or invalid (401). */
  get isUnauthenticated(): boolean {
    return (
      this.status === 401 ||
      this.errorCode === "unauthenticated" ||
      this.errorCode === "invalid_credentials"
    );
  }

  /** True when the user is authenticated but lacks a specific permission (403). */
  get isForbidden(): boolean {
    return this.status === 403 || this.errorCode === "permission_denied";
  }

  /** True when the requested resource doesn't exist (404). */
  get isNotFound(): boolean {
    return this.status === 404 || this.errorCode.endsWith("_not_found");
  }
}

/**
 * Parse an error response body into an EmbeddrApiError.
 * Falls back gracefully if the body isn't a valid ErrorResponse JSON.
 */
export async function parseApiError(res: Response): Promise<EmbeddrApiError> {
  let body: ErrorResponse;
  try {
    const json = await res.json();
    body = {
      ok: false,
      error_code: json.error_code ?? "unknown",
      message: json.message ?? json.detail ?? res.statusText,
      details: json.details ?? null,
    };
  } catch {
    body = {
      ok: false,
      error_code: "unknown",
      message: res.statusText || `HTTP ${res.status}`,
      details: null,
    };
  }
  return new EmbeddrApiError(res.status, body);
}

const fetchConfig: FetchConfig = {
  getToken: undefined,
  headerName: "X-API-Key",
  credentials: "include",
};

export const setAuthTokenProvider = (provider: AuthTokenProvider) => {
  fetchConfig.getToken = provider;
};

export const setAuthHeaderName = (headerName: string) => {
  fetchConfig.headerName = headerName;
};

export const setFetchCredentials = (credentials: RequestCredentials) => {
  fetchConfig.credentials = credentials;
};

export const fetchWithAuth = async (url: string, options: RequestInit = {}) => {
  const token = fetchConfig.getToken?.();
  const headers = new Headers(options.headers || {});
  if (token && fetchConfig.headerName) {
    headers.set(fetchConfig.headerName, token);
  }
  return fetch(url, {
    ...options,
    headers,
    credentials: options.credentials ?? fetchConfig.credentials,
  });
};

export const createFetchWithAuth = (options: FetchWithAuthOptions = {}) => {
  const headerName = options.headerName ?? "X-API-Key";
  const credentials = options.credentials ?? "include";
  return async (url: string, init: RequestInit = {}) => {
    const token = options.getToken?.();
    const headers = new Headers(init.headers || {});
    if (token && headerName) {
      headers.set(headerName, token);
    }
    return fetch(url, {
      ...init,
      headers,
      credentials: init.credentials ?? credentials,
    });
  };
};
