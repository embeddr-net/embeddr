/**
 * OAuth2 Authorization Code + PKCE client for Embeddr.
 *
 * Usage:
 *   const auth = createEmbeddrOAuth({ embeddrUrl: "http://localhost:8003", clientId: "sc_xxx" })
 *   // Redirect to consent screen
 *   auth.startAuthFlow({ scopes: ["artifacts:read", "themes:read"], redirectUri: "http://myapp/callback" })
 *   // In callback handler
 *   const token = await auth.handleCallback(window.location.search)
 */

export interface EmbeddrOAuthConfig {
  /** Base URL of the Embeddr instance (e.g. "http://localhost:8003") */
  embeddrUrl: string;
  /** The service client ID (e.g. "embeddr:sisyphus" for first-party, "sc_xxx" for third-party) */
  clientId: string;
  /** The service client secret (scs_...) — only needed for token exchange */
  clientSecret?: string;
  /** Auth salt — for first-party apps, the secret is derived from this instead of clientSecret */
  authSalt?: string;
}

export interface AuthFlowOptions {
  /** Scopes to request (e.g. ["artifacts:read", "themes:read"]) */
  scopes: string[];
  /** Where Embeddr redirects after consent */
  redirectUri: string;
  /** Optional state param for CSRF protection */
  state?: string;
}

export interface EmbeddrAuthDiscovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  consent_endpoint: string;
  service_client_registration_endpoint: string;
  scopes_supported: string[];
  grant_types_supported: string[];
  code_challenge_methods_supported: string[];
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  scope: string;
}

// ── PKCE helpers ──────────────────────────────────────────────────────

function generateRandomString(length: number): string {
  const array = new Uint8Array(length);
  crypto.getRandomValues(array);
  return Array.from(array, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256(plain: string): Promise<ArrayBuffer> {
  const encoder = new TextEncoder();
  return crypto.subtle.digest("SHA-256", encoder.encode(plain));
}

function base64UrlEncode(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let str = "";
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function generatePKCE(): Promise<{
  codeVerifier: string;
  codeChallenge: string;
}> {
  const codeVerifier = generateRandomString(32);
  const hash = await sha256(codeVerifier);
  const codeChallenge = base64UrlEncode(hash);
  return { codeVerifier, codeChallenge };
}

// ── Storage keys ──────────────────────────────────────────────────────

const STORAGE_PREFIX = "embeddr_oauth_";
const VERIFIER_KEY = `${STORAGE_PREFIX}code_verifier`;
const STATE_KEY = `${STORAGE_PREFIX}state`;
const TOKEN_KEY = `${STORAGE_PREFIX}access_token`;
const EXPIRES_KEY = `${STORAGE_PREFIX}expires_at`;

// ── First-party secret derivation ─────────────────────────────────────

async function deriveFirstPartySecret(
  authSalt: string,
  clientId: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(authSalt),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`first-party-secret:${clientId}`),
  );
  return `scs_${base64UrlEncode(sig)}`;
}

// ── Main client ───────────────────────────────────────────────────────

export function createEmbeddrOAuth(config: EmbeddrOAuthConfig) {
  const { embeddrUrl, clientId, authSalt } = config;
  let clientSecret = config.clientSecret;

  /** Fetch the discovery document from /.well-known/embeddr-auth */
  async function discover(): Promise<EmbeddrAuthDiscovery> {
    const res = await fetch(`${embeddrUrl}/.well-known/embeddr-auth`);
    if (!res.ok) throw new Error(`Discovery failed: ${res.status}`);
    return res.json();
  }

  /**
   * Start the OAuth2 authorization code flow with PKCE.
   * Generates a code_verifier, stores it in sessionStorage, and redirects
   * the user to the Embeddr consent screen.
   */
  async function startAuthFlow(options: AuthFlowOptions): Promise<void> {
    const { codeVerifier, codeChallenge } = await generatePKCE();
    const state = options.state ?? generateRandomString(16);

    // Store PKCE verifier and state for the callback
    sessionStorage.setItem(VERIFIER_KEY, codeVerifier);
    sessionStorage.setItem(STATE_KEY, state);

    const params = new URLSearchParams({
      client_id: clientId,
      scope: options.scopes.join(" "),
      redirect_uri: options.redirectUri,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    });

    // Redirect to Embeddr's frontend authorize page
    window.location.href = `${embeddrUrl}/authorize?${params.toString()}`;
  }

  /**
   * Handle the OAuth2 callback. Call this on your callback page.
   * Extracts the authorization code from the URL, exchanges it for a token,
   * and stores the token.
   */
  async function handleCallback(
    searchParams?: string,
  ): Promise<TokenResponse> {
    const params = new URLSearchParams(
      searchParams ?? window.location.search,
    );

    const error = params.get("error");
    if (error) {
      throw new Error(`Authorization denied: ${error}`);
    }

    const code = params.get("code");
    if (!code) {
      throw new Error("No authorization code in callback URL");
    }

    const returnedState = params.get("state");
    const savedState = sessionStorage.getItem(STATE_KEY);
    if (savedState && returnedState !== savedState) {
      throw new Error("State mismatch — possible CSRF attack");
    }

    const codeVerifier = sessionStorage.getItem(VERIFIER_KEY);
    if (!codeVerifier) {
      throw new Error("No PKCE code_verifier found — was the flow started?");
    }

    // Derive secret from auth salt for first-party apps (if provided)
    if (!clientSecret && authSalt) {
      clientSecret = await deriveFirstPartySecret(authSalt, clientId);
    }

    // Exchange code for token — public clients only need PKCE, no secret
    const discovery = await discover();
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: window.location.origin + window.location.pathname,
      code_verifier: codeVerifier,
      client_id: clientId,
    });
    if (clientSecret) {
      body.set("client_secret", clientSecret);
    }

    const res = await fetch(discovery.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `Token exchange failed: ${res.status}`);
    }

    const token: TokenResponse = await res.json();

    // Store token
    localStorage.setItem(TOKEN_KEY, token.access_token);
    localStorage.setItem(
      EXPIRES_KEY,
      String(Date.now() + token.expires_in * 1000),
    );

    // Clean up PKCE state
    sessionStorage.removeItem(VERIFIER_KEY);
    sessionStorage.removeItem(STATE_KEY);

    return token;
  }

  /** Get the stored access token, or null if expired/missing */
  function getToken(): string | null {
    const token = localStorage.getItem(TOKEN_KEY);
    const expiresAt = localStorage.getItem(EXPIRES_KEY);
    if (!token || !expiresAt) return null;
    if (Date.now() > Number(expiresAt)) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(EXPIRES_KEY);
      return null;
    }
    return token;
  }

  /** Check if the user has a valid (non-expired) token */
  function isAuthenticated(): boolean {
    return getToken() !== null;
  }

  /** Clear the stored token (logout) */
  function clearToken(): void {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(EXPIRES_KEY);
    sessionStorage.removeItem(VERIFIER_KEY);
    sessionStorage.removeItem(STATE_KEY);
  }

  /**
   * Create a fetch wrapper that auto-injects the Embeddr access token.
   * Use this to make authenticated API calls to Embeddr.
   */
  function createAuthFetch() {
    return async (url: string, init: RequestInit = {}): Promise<Response> => {
      const token = getToken();
      const headers = new Headers(init.headers || {});
      if (token) {
        headers.set("X-API-Key", token);
      }
      return fetch(url, { ...init, headers });
    };
  }

  return {
    discover,
    startAuthFlow,
    handleCallback,
    getToken,
    isAuthenticated,
    clearToken,
    createAuthFetch,
  };
}
