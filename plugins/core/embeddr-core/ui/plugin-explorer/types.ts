/**
 * Plugin Explorer — shared types for the plugin manager UI.
 */

/* ── Source discriminator ── */
export type PluginSource = "installed" | "registry" | "both";

/* ── Tier classification ── */
export type PluginTier = "production" | "active" | "experimental" | "unknown";

/* ── Status ── */
export type PluginStatus = "loaded" | "available" | "error" | "disabled";

/* ── Canonical plugin model merging installed + registry data ── */
export interface PluginEntry {
  id: string;
  name: string;
  displayName?: string;
  version: string;
  author?: string;
  authorUrl?: string;
  description?: string;
  license?: string;
  repositoryUrl?: string;
  homepageUrl?: string;
  logoUrl?: string | null;
  iconUrl?: string | null;
  bannerUrl?: string | null;

  /* classification */
  tags: string[];
  tier: PluginTier;
  source: PluginSource;
  status: PluginStatus;
  category?: string; // core, editor, service, zen-effect, etc.

  /* stats */
  panelCount: number;
  pageCount: number;
  actionCount: number;
  widgetCount: number;
  dockCount: number;
  hasFrontend: boolean;
  hasConfig: boolean;

  /* detail data */
  intents?: string[];
  panels?: PanelInfo[];
  pages?: PageInfo[];
  actions?: ActionInfo[];
  frontendActions?: ActionInfo[];
  widgets?: any[];
  docks?: any[];
  configRenderers?: any[];
  frontendComponents?: any[];
  lotusCapabilities?: any[];

  /* registry extras */
  screenshots?: string[];
  updatedAt?: string;
  stars?: number;

  /* raw data for inspection */
  _raw?: Record<string, any>;
}

export interface PanelInfo {
  id: string;
  name: string;
  label: string;
  icon?: string;
  component?: string;
}

export interface PageInfo {
  id?: string;
  name: string;
  label?: string;
  route?: string;
  icon?: string;
  component?: string;
}

export interface ActionInfo {
  name: string;
  label?: string;
  description?: string;
  component?: string;
  location?: string;
  icon?: string;
}

/* ── Filter state ── */
export interface PluginFilters {
  search: string;
  authors: string[];
  tags: string[];
  status: PluginStatus | "all";
  source: PluginSource | "all";
  tier: PluginTier | "all";
  category: string | "all";
  hasFrontend: boolean | null;
}

export const DEFAULT_FILTERS: PluginFilters = {
  search: "",
  authors: [],
  tags: [],
  status: "all",
  source: "all",
  tier: "all",
  category: "all",
  hasFrontend: null,
};

/* ── Sort options ── */
export type SortField =
  | "name"
  | "author"
  | "version"
  | "status"
  | "panelCount"
  | "actionCount"
  | "tier"
  | "category";

export type SortDirection = "asc" | "desc";

export interface SortConfig {
  field: SortField;
  direction: SortDirection;
}

/* ── Registry org info ── */
export interface OrgInfo {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  logo_url?: string | null;
  banner_url?: string | null;
  website?: string | null;
  verified: boolean;
  created_at: number;
}

/* ── Nelumbo registry status ── */
export interface RegistryStatus {
  enabled: boolean;
  base_url?: string | null;
  ok: boolean;
  error?: string | null;
  plugins: number;
  themes: number;
}

/* ── Connection mode ── */
export type RegistryConnectionMode = "nelumbo" | "direct" | "none";

/* ── Default ports ── */
export const DEFAULT_NELUMBO_PORT = 8898;
export const DEFAULT_REGISTRY_PORT = 8899;
