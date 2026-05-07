/**
 * usePluginData — fetches installed plugins from the instance API
 * and merges registry data from either:
 *   1. Nelumbo bootstrap API (:8898) — provides install + proxy
 *   2. Direct registry (:8899) — read-only browse fallback
 *
 * The hook tries Nelumbo first; if it fails, it falls back to direct
 * registry access so browsing works even without the bootstrap running.
 */
import { useState, useEffect, useMemo, useCallback } from "react";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import type {
  PluginEntry,
  PluginTier,
  PluginStatus,
  PluginFilters,
  SortConfig,
  OrgInfo,
  RegistryStatus,
  RegistryConnectionMode,
  DEFAULT_FILTERS,
} from "./types";

/* ── Registry types (mirrors nelumbo-registry shape) ── */
interface RegistryItem {
  id: string;
  name: string;
  description?: string | null;
  author?: string | null;
  author_url?: string | null;
  homepage_url?: string | null;
  repository_url?: string | null;
  license?: string | null;
  screenshots?: string[] | null;
  logo_url?: string | null;
  icon_url?: string | null;
  banner_url?: string | null;
  source: string;
  tags: string[];
  version?: string | null;
  intents?: string[] | null;
  actions?: Array<Record<string, any>> | null;
  panels?: Array<Record<string, any>> | null;
  pages?: Array<Record<string, any>> | null;
  widgets?: Array<Record<string, any>> | null;
  lotus_capabilities?: Array<Record<string, any>> | null;
}

/* ── Category detection ── */
function detectCategory(id: string, tags: string[]): string {
  if (id.startsWith("embeddr-core") || tags.includes("core")) return "core";
  if (id.startsWith("embeddr-editor-")) return "editor";
  if (id.startsWith("embeddr-service-")) return "service";
  if (id.includes("-effect-")) return "zen-effect";
  if (id.startsWith("embeddr-types-")) return "types";
  if (id.startsWith("embeddr-storage-")) return "storage";
  if (id.startsWith("embeddr-transport-")) return "transport";
  if (id.startsWith("embeddr-zen-")) return "zen";
  if (id.startsWith("nynxz-")) return "community";
  return "plugin";
}

/* ── Tier detection ── */
function detectTier(id: string, tags: string[], version: string): PluginTier {
  if (tags.includes("production") || tags.includes("core")) return "production";
  if (tags.includes("experimental")) return "experimental";
  const major = parseInt(version.split(".")[0] || "0", 10);
  if (major >= 1) return "active";
  return "experimental";
}

/* ── Normalize installed plugin manifest into PluginEntry ── */
function normalizeInstalled(
  raw: Record<string, any>,
  logos: Record<string, string | null>,
): PluginEntry {
  const id = String(raw.id || raw.name || "unknown");
  const rawName =
    typeof raw.display_name === "string"
      ? raw.display_name.trim()
      : typeof raw.name === "string"
        ? raw.name.trim()
        : "";
  const tags: string[] = Array.isArray(raw.tags) ? raw.tags : [];
  const version = String(raw.version || "0.0.0");
  const panels = Array.isArray(raw.panels) ? raw.panels : [];
  const pages = Array.isArray(raw.pages) ? raw.pages : [];
  const actions = Array.isArray(raw.actions) ? raw.actions : [];
  const frontendActions = Array.isArray(raw.frontend_actions)
    ? raw.frontend_actions
    : [];
  const widgets = Array.isArray(raw.widgets) ? raw.widgets : [];
  const docks = Array.isArray(raw.docks) ? raw.docks : [];
  const configRenderers = Array.isArray(raw.config_renderers)
    ? raw.config_renderers
    : [];
  const frontendComponents = Array.isArray(raw.frontend_components)
    ? raw.frontend_components
    : [];

  return {
    id,
    name: rawName || id,
    displayName: rawName || prettifyName(id),
    version,
    tags,
    tier: detectTier(id, tags, version),
    source: "installed",
    status: "loaded" as PluginStatus,
    category: detectCategory(id, tags),
    logoUrl: logos[id] || null,
    intents: Array.isArray(raw.intents) ? raw.intents : [],
    panelCount: panels.length,
    pageCount: pages.length,
    actionCount: actions.length + frontendActions.length,
    widgetCount: widgets.length,
    dockCount: docks.length,
    hasFrontend: Boolean(raw.url || raw.css_url),
    hasConfig: configRenderers.length > 0,
    panels: panels.map((p: any) => ({
      id: p.id || p.name,
      name: p.name || p.id,
      label: p.label || p.name || p.id,
      icon: p.icon,
      component: p.component || p.exportName,
    })),
    pages: pages.map((p: any) => ({
      id: p.id || p.name,
      name: p.name || p.id,
      label: p.label || p.name,
      route: p.route,
      icon: p.icon,
      component: p.component || p.exportName,
    })),
    actions: actions.map((a: any) => ({
      name: a.name,
      label: a.label,
      description: a.description,
    })),
    frontendActions: frontendActions.map((a: any) => ({
      name: a.name,
      label: a.label,
      description: a.description,
      component: a.component,
      location: a.location,
      icon: a.icon,
    })),
    widgets,
    docks,
    configRenderers,
    frontendComponents,
    _raw: raw,
  };
}

/* ── Normalize registry item ── */
function normalizeRegistry(
  item: RegistryItem,
  installedIds: Set<string>,
): PluginEntry {
  const registryName =
    typeof item.name === "string" ? item.name.trim() : "";
  const tags = item.tags || [];
  const version = item.version || "0.0.0";
  const panels = item.panels || [];
  const pages = item.pages || [];
  const actions = item.actions || [];
  const widgets = item.widgets || [];

  return {
    id: item.id,
    name: registryName || item.id,
    displayName: registryName || prettifyName(item.id),
    version,
    author: item.author || undefined,
    authorUrl: item.author_url || undefined,
    description: item.description || undefined,
    license: item.license || undefined,
    repositoryUrl: item.repository_url || undefined,
    homepageUrl: item.homepage_url || undefined,
    logoUrl: item.logo_url || null,
    iconUrl: item.icon_url || null,
    bannerUrl: item.banner_url || null,
    tags,
    tier: detectTier(item.id, tags, version),
    source: installedIds.has(item.id) ? "both" : "registry",
    status: installedIds.has(item.id) ? "loaded" : "available",
    category: detectCategory(item.id, tags),
    panelCount: panels.length,
    pageCount: pages.length,
    actionCount: actions.length,
    widgetCount: widgets.length,
    dockCount: 0,
    hasFrontend: Boolean(item.source),
    hasConfig: false,
    screenshots: item.screenshots || undefined,
    lotusCapabilities: item.lotus_capabilities || undefined,
    _raw: item as any,
  };
}

/* ── Pretty name helper ── */
function prettifyName(id: string): string {
  return id
    .replace(/^embeddr-/, "")
    .replace(/^nynxz-/, "")
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/* ── Main hook ── */
export function usePluginData(
  api: EmbeddrAPI,
  nelumboUrl?: string,
  registryUrl?: string,
) {
  const [installedPlugins, setInstalledPlugins] = useState<PluginEntry[]>([]);
  const [registryPlugins, setRegistryPlugins] = useState<PluginEntry[]>([]);
  const [orgs, setOrgs] = useState<OrgInfo[]>([]);
  const [registryStatus, setRegistryStatus] = useState<RegistryStatus | null>(null);
  const [connectionMode, setConnectionMode] = useState<RegistryConnectionMode>("none");
  const [logos, setLogos] = useState<Record<string, string | null>>({});
  const [loading, setLoading] = useState(true);
  const [registryLoading, setRegistryLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [registryError, setRegistryError] = useState<string | null>(null);

  const netFetch = useCallback(
    async (url: string, init?: RequestInit, timeoutMs = 5000) => {
      const headers = new Headers(init?.headers || {});
      const apiKey = api?.utils?.getApiKey?.();
      if (apiKey && !headers.has("X-API-Key")) headers.set("X-API-Key", apiKey);
      if (!headers.has("Accept")) headers.set("Accept", "application/json");

      return fetch(url, {
        ...init,
        headers,
        credentials: "include",
        signal: init?.signal || AbortSignal.timeout(timeoutMs),
      });
    },
    [api],
  );

  /* ── Fetch installed plugins from instance ── */
  const loadInstalled = useCallback(async () => {
    if (!api.plugins.list) return;
    setLoading(true);
    setError(null);
    try {
      const [list, logoMap] = await Promise.all([
        api.plugins.list(),
        api.plugins.listLogos?.() || {},
      ]);
      const rawList = Array.isArray(list) ? list : [];
      const rawLogos = (logoMap as any)?.logos || logoMap || {};

      const baseUrl = String(api.utils?.backendUrl || "");
      const origin =
        baseUrl.replace(/\/api\/(v1|v2)\/?$/, "") || window.location.origin;
      const normalizeUrl = (v: string | null) => {
        if (!v) return null;
        if (v.startsWith("http")) return v;
        if (v.startsWith("/")) return `${origin}${v}`;
        return `${origin}/${v}`;
      };
      const normalizedLogos = Object.fromEntries(
        Object.entries(rawLogos).map(([k, v]) => [
          k,
          normalizeUrl(v as string | null),
        ]),
      );
      setLogos(normalizedLogos);
      setInstalledPlugins(
        rawList.map((p: any) => normalizeInstalled(p, normalizedLogos)),
      );
    } catch (err: any) {
      setError(err?.message || "Failed to load plugins");
    } finally {
      setLoading(false);
    }
  }, [api]);

  /* ── Fetch registry data via Nelumbo bootstrap API, falling back to direct registry ── */
  const loadRegistry = useCallback(async () => {
    if (!nelumboUrl && !registryUrl) return;
    setRegistryLoading(true);
    setRegistryError(null);

    // --- Attempt 1: Nelumbo bootstrap API ---
    if (nelumboUrl) {
      try {
        const statusRes = await netFetch(
          `${nelumboUrl}/nelumbo/registry/status`,
          { headers: { "Content-Type": "application/json" } },
          4000,
        );
        if (statusRes.ok) {
          const status: RegistryStatus = await statusRes.json();
          setRegistryStatus(status);
          setConnectionMode("nelumbo");

          if (!status.ok || !status.enabled) {
            if (!status.ok && status.error) {
              setRegistryError(`Registry: ${status.error}`);
            } else if (!status.enabled) {
              setRegistryError("Registry is disabled on this instance");
            }
            // Even if Nelumbo says registry is disabled, try direct access below
          } else {
            // Nelumbo is up and registry is ok — use it
            const pluginsRes = await netFetch(
              `${nelumboUrl}/nelumbo/registry/remote/plugins`,
              { headers: { "Content-Type": "application/json" } },
            );
            if (pluginsRes.ok) {
              const items: RegistryItem[] = await pluginsRes.json();
              const installedIds = new Set(installedPlugins.map((p) => p.id));
              setRegistryPlugins(
                items.map((item) => normalizeRegistry(item, installedIds)),
              );
            }

            // Fetch orgs via the registry base_url (direct)
            if (status.base_url) {
              try {
                const orgsRes = await netFetch(
                  `${status.base_url}/orgs`,
                  { headers: { "Content-Type": "application/json" } },
                  3000,
                );
                if (orgsRes.ok) {
                  const orgData: OrgInfo[] = await orgsRes.json();
                  setOrgs(Array.isArray(orgData) ? orgData : []);
                }
              } catch {
                setOrgs([]);
              }
            }
            setRegistryLoading(false);
            return; // Nelumbo path succeeded, done
          }
        }
      } catch {
        // Nelumbo bootstrap not reachable — fall through to direct
      }
    }

    // --- Attempt 2: Direct registry access ---
    if (registryUrl) {
      try {
        // Fetch plugins directly from registry
        const pluginsRes = await netFetch(
          `${registryUrl}/plugins`,
          { headers: { Accept: "application/json" } },
          5000,
        );
        if (!pluginsRes.ok) throw new Error(`Registry returned ${pluginsRes.status}`);
        const items: RegistryItem[] = await pluginsRes.json();
        const installedIds = new Set(installedPlugins.map((p) => p.id));
        setRegistryPlugins(
          items.map((item) => normalizeRegistry(item, installedIds)),
        );

        // Fetch orgs
        try {
          const orgsRes = await netFetch(
            `${registryUrl}/orgs`,
            { headers: { Accept: "application/json" } },
            3000,
          );
          if (orgsRes.ok) {
            const orgData: OrgInfo[] = await orgsRes.json();
            setOrgs(Array.isArray(orgData) ? orgData : []);
          }
        } catch {
          setOrgs([]);
        }

        // Fetch themes count for status display
        let themeCount = 0;
        try {
          const themesRes = await netFetch(
            `${registryUrl}/themes`,
            { headers: { Accept: "application/json" } },
            3000,
          );
          if (themesRes.ok) {
            const themes = await themesRes.json();
            themeCount = Array.isArray(themes) ? themes.length : 0;
          }
        } catch {}

        // Synthesize a registry status for the UI
        setRegistryStatus({
          enabled: true,
          base_url: registryUrl,
          ok: true,
          error: null,
          plugins: items.length,
          themes: themeCount,
        });
        setConnectionMode("direct");
        setRegistryError(null);
        setRegistryLoading(false);
        return; // Direct path succeeded
      } catch (err: any) {
        // Direct also failed
        const directMsg = err?.message || "Failed to connect to registry";
        setRegistryError(
          nelumboUrl
            ? `Nelumbo bootstrap unreachable, direct registry also failed: ${directMsg}`
            : directMsg,
        );
      }
    } else if (nelumboUrl) {
      // Nelumbo failed, no direct URL configured
      setRegistryError("Nelumbo bootstrap unreachable. Configure a direct registry URL or start the bootstrap service.");
    }

    setConnectionMode("none");
    setRegistryPlugins([]);
    setOrgs([]);
    setRegistryStatus(null);
    setRegistryLoading(false);
  }, [nelumboUrl, registryUrl, installedPlugins]);

  /* ── Install plugins via Nelumbo API (requires bootstrap) ── */
  const installPlugin = useCallback(async (pluginIds: string[]) => {
    if (!nelumboUrl) throw new Error("Install requires the Nelumbo bootstrap service (port 8898). Direct registry mode is read-only.");
    const res = await netFetch(`${nelumboUrl}/nelumbo/registry/plugins/install`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        plugin_ids: pluginIds,
        confirm: true,
      }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body?.detail || `Install failed: ${res.status}`);
    }
    const result = await res.json();
    // Refresh data after install
    await loadInstalled();
    await loadRegistry();
    return result as {
      ok: boolean;
      installed: string[];
      skipped: string[];
      missing: string[];
      errors: Record<string, string>;
    };
  }, [nelumboUrl, netFetch, loadInstalled, loadRegistry]);

  useEffect(() => {
    loadInstalled();
  }, [loadInstalled]);

  useEffect(() => {
    if ((nelumboUrl || registryUrl) && installedPlugins.length > 0) {
      loadRegistry();
    }
  }, [nelumboUrl, registryUrl, installedPlugins.length]);

  /* ── Merged list ── */
  const allPlugins = useMemo(() => {
    const map = new Map<string, PluginEntry>();
    // Installed first (takes priority)
    installedPlugins.forEach((p) => map.set(p.id, p));
    // Registry — only add if not installed, or merge data
    registryPlugins.forEach((rp) => {
      const existing = map.get(rp.id);
      if (existing) {
        const hasRegistrySetName =
          Boolean(rp.name) && rp.name !== rp.id;
        // Merge registry metadata into installed entry
        map.set(rp.id, {
          ...existing,
          source: "both",
          name: hasRegistrySetName ? rp.name : existing.name,
          displayName: hasRegistrySetName
            ? (rp.displayName || rp.name)
            : existing.displayName,
          author: existing.author || rp.author,
          authorUrl: existing.authorUrl || rp.authorUrl,
          description: existing.description || rp.description,
          license: existing.license || rp.license,
          repositoryUrl: existing.repositoryUrl || rp.repositoryUrl,
          homepageUrl: existing.homepageUrl || rp.homepageUrl,
          screenshots: rp.screenshots || existing.screenshots,
          bannerUrl: rp.bannerUrl || existing.bannerUrl,
          logoUrl: existing.logoUrl || rp.logoUrl,
        });
      } else {
        map.set(rp.id, rp);
      }
    });
    return Array.from(map.values());
  }, [installedPlugins, registryPlugins]);

  /* ── Derived facets for filters ── */
  const facets = useMemo(() => {
    const authors = new Set<string>();
    const tags = new Set<string>();
    const categories = new Set<string>();
    allPlugins.forEach((p) => {
      if (p.author) authors.add(p.author);
      p.tags.forEach((t) => tags.add(t));
      if (p.category) categories.add(p.category);
    });
    return {
      authors: Array.from(authors).sort(),
      tags: Array.from(tags).sort(),
      categories: Array.from(categories).sort(),
    };
  }, [allPlugins]);

  return {
    allPlugins,
    installedPlugins,
    registryPlugins,
    orgs,
    registryStatus,
    connectionMode,
    facets,
    logos,
    loading,
    registryLoading,
    error,
    registryError,
    refresh: loadInstalled,
    refreshRegistry: loadRegistry,
    installPlugin,
  };
}

/* ── Filter + sort helper ── */
export function filterAndSort(
  plugins: PluginEntry[],
  filters: PluginFilters,
  sort: SortConfig,
): PluginEntry[] {
  let result = plugins;

  // Text search
  if (filters.search) {
    const needle = filters.search.toLowerCase();
    result = result.filter(
      (p) =>
        p.id.toLowerCase().includes(needle) ||
        (p.displayName || "").toLowerCase().includes(needle) ||
        (p.description || "").toLowerCase().includes(needle) ||
        (p.author || "").toLowerCase().includes(needle) ||
        p.tags.some((t) => t.toLowerCase().includes(needle)),
    );
  }

  // Author filter
  if (filters.authors.length > 0) {
    const set = new Set(filters.authors);
    result = result.filter((p) => p.author && set.has(p.author));
  }

  // Tag filter
  if (filters.tags.length > 0) {
    const set = new Set(filters.tags);
    result = result.filter((p) => p.tags.some((t) => set.has(t)));
  }

  // Status
  if (filters.status !== "all") {
    result = result.filter((p) => p.status === filters.status);
  }

  // Source
  if (filters.source !== "all") {
    result = result.filter(
      (p) => p.source === filters.source || p.source === "both",
    );
  }

  // Tier
  if (filters.tier !== "all") {
    result = result.filter((p) => p.tier === filters.tier);
  }

  // Category
  if (filters.category !== "all") {
    result = result.filter((p) => p.category === filters.category);
  }

  // Has frontend
  if (filters.hasFrontend !== null) {
    result = result.filter((p) => p.hasFrontend === filters.hasFrontend);
  }

  // Sort
  result = [...result].sort((a, b) => {
    const dir = sort.direction === "asc" ? 1 : -1;
    const fieldA = a[sort.field];
    const fieldB = b[sort.field];
    if (typeof fieldA === "string" && typeof fieldB === "string") {
      return fieldA.localeCompare(fieldB) * dir;
    }
    if (typeof fieldA === "number" && typeof fieldB === "number") {
      return (fieldA - fieldB) * dir;
    }
    return 0;
  });

  return result;
}
