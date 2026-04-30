/**
 * Security & RBAC API types and client for @embeddr/client-typescript.
 *
 * Maps to the /api/security endpoints on the embeddr server.
 * Designed for both UI shells (nelumbo, sprout) and headless clients.
 */

// ---------------------------------------------------------------------------
// Response types
// ---------------------------------------------------------------------------

export type AuthMode = "open" | "single" | "multi" | "db";

export type SecurityOverview = {
  auth_mode: AuthMode;
  auth_enabled: boolean;
  users: number;
  roles: number;
  api_keys: number;
  current_user?: SecurityOverviewUser | null;
};

export type SecurityOverviewUser = {
  id: string;
  username: string;
  display_name: string;
  avatar_url?: string | null;
  is_admin: boolean;
};

export type AuthSessionInfo = {
  auth_mode: AuthMode;
  auth_enabled: boolean;
  operator?: SessionOperatorInfo | null;
  user?: SessionUserInfo | null;
  client_key?: SessionClientKeyInfo | null;
  permissions: Array<string>;
};

export type SessionOperatorInfo = {
  id: string;
  name: string;
  display_name?: string | null;
  avatar_url?: string | null;
  is_root: boolean;
};

export type SessionUserInfo = {
  id: string;
  username: string;
  display_name?: string | null;
  avatar_url?: string | null;
  is_admin: boolean;
};

export type SessionClientKeyInfo = {
  id: string;
  name: string;
  key_prefix?: string | null;
  scopes: Array<string>;
  permissions: Array<string>;
  is_active: boolean;
  expires_at?: string | null;
  last_used_at?: string | null;
};

export type OperatorSummary = {
  id: string;
  name: string;
  display_name?: string | null;
  avatar_url?: string | null;
  is_root: boolean;
  is_active: boolean;
  created_at?: string | null;
  user_count: number;
  active_user_count: number;
  api_key_count: number;
  last_activity_at?: string | null;
};

export type SecurityRole = {
  id: string;
  name: string;
  description?: string | null;
  is_system: boolean;
  permissions: Array<string>;
};

export type SecurityUser = {
  id: string;
  username: string;
  display_name?: string | null;
  avatar_url?: string | null;
  is_admin: boolean;
  is_active?: boolean;
  roles: Array<string>;
  role_ids: Array<string>;
  operator_id?: string | null;
};

export type ApiKeySummary = {
  id: string;
  user_id: string;
  operator_id?: string | null;
  owner_username?: string | null;
  owner_display_name?: string | null;
  owner_avatar_url?: string | null;
  name: string;
  key_prefix: string;
  scopes: Array<string>;
  permissions: Array<string>;
  is_active: boolean;
  last_used_at?: string | null;
  expires_at?: string | null;
  created_at?: string | null;
};

export type UserProfile = {
  id: string;
  username: string;
  display_name?: string | null;
  avatar_url?: string | null;
};

// ---------------------------------------------------------------------------
// Request types
// ---------------------------------------------------------------------------

export type BootstrapRequest = {
  username?: string;
  display_name?: string;
};

export type BootstrapResponse = {
  root_api_key: string;
  user_api_key?: string | null;
  operator_name: string;
  user_operator_name?: string | null;
  username: string;
};

export type LoginRequest = {
  username: string;
  password: string;
};

export type LoginResponse = {
  ok: boolean;
  key: string;
  key_prefix: string;
  user: {
    id: string;
    username: string;
    display_name?: string | null;
  };
};

export type RoleCreateRequest = {
  name: string;
  description?: string | null;
  permissions?: Array<string>;
};

export type RoleUpdateRequest = {
  description?: string | null;
  permissions?: Array<string> | null;
};

export type UserCreateRequest = {
  username: string;
  display_name?: string | null;
  is_admin?: boolean;
  role_ids?: Array<string>;
  password?: string | null;
};

export type UserUpdateRequest = {
  display_name?: string | null;
  avatar_url?: string | null;
  is_admin?: boolean | null;
  role_ids?: Array<string> | null;
  password?: string | null;
};

export type ApiKeyCreateRequest = {
  user_id: string;
  name: string;
  scopes?: Array<string>;
  permissions?: Array<string>;
};

export type ApiKeySelfCreateRequest = {
  name: string;
  scopes?: Array<string>;
  permissions?: Array<string>;
};

export type ApiKeyCreateResponse = {
  id: string;
  name: string;
  key: string;
  key_prefix: string;
  created_at: string;
};

export type PermissionsResponse = {
  permissions: Array<string>;
  presets: {
    admin: Array<string>;
    editor: Array<string>;
    viewer: Array<string>;
  };
};

export type ProfileUpdateRequest = {
  display_name?: string | null;
  avatar_url?: string | null;
};

export type OperatorProfileUpdateRequest = {
  display_name?: string | null;
  avatar_url?: string | null;
};

// ---------------------------------------------------------------------------
// Client factory
// ---------------------------------------------------------------------------

type SecurityClientConfig = {
  apiBase: string;
  apiKey?: string;
};

async function securityFetch<T>(
  { apiBase, apiKey }: SecurityClientConfig,
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set("Content-Type", "application/json");
  if (apiKey) {
    headers.set("X-API-Key", apiKey);
  }
  const res = await fetch(`${apiBase}/security${path}`, {
    ...options,
    headers,
    credentials: options.credentials ?? "include",
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `Security request failed: ${res.status}`);
  }
  return res.json() as Promise<T>;
}

/**
 * Creates a security/RBAC client bound to a specific server + API key.
 *
 * Usage:
 * ```ts
 * import { createSecurityClient } from "@embeddr/client-typescript";
 * const security = createSecurityClient({ apiBase: "http://localhost:8003/api", apiKey: "em_..." });
 * const session = await security.whoami();
 * ```
 */
export function createSecurityClient(config: SecurityClientConfig) {
  const fetch = <T>(path: string, options?: RequestInit) => securityFetch<T>(config, path, options);

  return {
    // ── Public / Self-service ──────────────────────────────────────────

    /** Check auth status and server info. No auth required in open mode. */
    overview: () => fetch<SecurityOverview>("/overview"),

    /** Full session info: who am I, what operator, what permissions? */
    whoami: () => fetch<AuthSessionInfo>("/whoami"),

    /** Get own user profile. Requires authenticated session. */
    profile: () => fetch<UserProfile>("/profile"),

    /** Update own profile (display_name, avatar_url). */
    updateProfile: (payload: ProfileUpdateRequest) =>
      fetch<UserProfile>("/profile", {
        method: "PUT",
        body: JSON.stringify(payload),
      }),

    /** Get current operator info. */
    operator: () => fetch<SessionOperatorInfo>("/operator"),

    /** Update current operator profile. */
    updateOperator: (payload: OperatorProfileUpdateRequest) =>
      fetch<SessionOperatorInfo>("/operator", {
        method: "PUT",
        body: JSON.stringify({ ...payload, confirm: true }),
      }),

    /** Create an API key for yourself. */
    createSelfKey: (payload: ApiKeySelfCreateRequest) =>
      fetch<ApiKeyCreateResponse>("/keys/self", {
        method: "POST",
        body: JSON.stringify({ ...payload, confirm: true }),
      }),

    /** Login with username/password. Returns API key + sets cookie. */
    login: (payload: LoginRequest) =>
      fetch<LoginResponse>("/login", {
        method: "POST",
        body: JSON.stringify(payload),
      }),

    /** Logout: revokes current session key and clears auth cookie. */
    logout: () =>
      fetch<{ ok: boolean; message: string }>("/logout", {
        method: "POST",
      }),

    // ── Bootstrap (first-run only) ────────────────────────────────────

    /** Bootstrap the first admin user + root API key. Only works once. */
    bootstrap: (payload: BootstrapRequest = {}) =>
      fetch<BootstrapResponse>("/bootstrap", {
        method: "POST",
        body: JSON.stringify({ ...payload, confirm: true }),
      }),

    // ── Admin: Operators ──────────────────────────────────────────────

    /** List all operators. Admin only. */
    listOperators: () => fetch<{ items: Array<OperatorSummary> }>("/operators"),

    // ── Admin: Roles ──────────────────────────────────────────────────

    /** List all roles. Admin only. */
    listRoles: () => fetch<{ items: Array<SecurityRole> }>("/roles"),

    /** Create a new role. Admin only. */
    createRole: (payload: RoleCreateRequest) =>
      fetch<SecurityRole>("/roles", {
        method: "POST",
        body: JSON.stringify({ ...payload, confirm: true }),
      }),

    /** Update a role. Admin only. */
    updateRole: (roleId: string, payload: RoleUpdateRequest) =>
      fetch<SecurityRole>(`/roles/${roleId}`, {
        method: "PUT",
        body: JSON.stringify({ ...payload, confirm: true }),
      }),

    /** Delete a role. Admin only. Cannot delete system roles. */
    deleteRole: (roleId: string) =>
      fetch<{ ok: boolean }>(`/roles/${roleId}?confirm=true`, {
        method: "DELETE",
      }),

    // ── Admin: Users ──────────────────────────────────────────────────

    /** List all users. Admin only. */
    listUsers: () => fetch<{ items: Array<SecurityUser> }>("/users"),

    /** Create a new user. Admin only. */
    createUser: (payload: UserCreateRequest) =>
      fetch<SecurityUser>("/users", {
        method: "POST",
        body: JSON.stringify({ ...payload, confirm: true }),
      }),

    /** Update a user. Admin only. */
    updateUser: (userId: string, payload: UserUpdateRequest) =>
      fetch<{ id: string; username: string }>(`/users/${userId}`, {
        method: "PUT",
        body: JSON.stringify({ ...payload, confirm: true }),
      }),

    /** Activate or deactivate a user. Admin only. */
    toggleUserActive: (userId: string, active: boolean) =>
      fetch<{ id: string; username: string; is_active: boolean }>(
        `/users/${userId}/activate?active=${active}&confirm=true`,
        { method: "PATCH" },
      ),

    // ── Admin: API Keys ───────────────────────────────────────────────

    /** List all API keys. Admin only. */
    listKeys: () => fetch<{ items: Array<ApiKeySummary> }>("/keys"),

    /** Create an API key for any user. Admin only. */
    createKey: (payload: ApiKeyCreateRequest) =>
      fetch<ApiKeyCreateResponse>("/keys", {
        method: "POST",
        body: JSON.stringify({ ...payload, confirm: true }),
      }),

    /** Enable or disable an API key. Admin only. */
    setKeyDisabled: (keyId: string, disabled: boolean) =>
      fetch<{ ok: boolean }>(`/keys/${keyId}`, {
        method: "PATCH",
        body: JSON.stringify({ disabled, confirm: true }),
      }),

    /** Permanently delete an API key. Admin only. */
    deleteKey: (keyId: string) =>
      fetch<{ ok: boolean }>(`/keys/${keyId}?confirm=true`, {
        method: "DELETE",
      }),

    // ── Permissions catalogue ─────────────────────────────────────────

    /** List all defined permission constants and preset role templates. */
    listPermissions: () => fetch<PermissionsResponse>("/permissions"),
  };
}

export type SecurityClient = ReturnType<typeof createSecurityClient>;
