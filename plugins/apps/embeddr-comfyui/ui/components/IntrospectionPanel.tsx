import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Badge, Button, Input, ScrollArea } from "@embeddr/react-ui/ui";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import {
  Activity,
  Ban,
  Copy,
  Download,
  FileImage,
  FileText,
  Film,
  Folder,
  FolderOpen,
  Package2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Star,
  type LucideIcon,
} from "lucide-react";
import { useMeasuredElement } from "../lib/useMeasuredElement";
import type { ComfyEndpoint } from "../types";

type LibraryKind = "loras" | "checkpoints" | "samplers" | "schedulers";

interface GenericInventory {
  checkpoints: string[];
  samplers: string[];
  schedulers: string[];
}

interface LibraryItem {
  id: string;
  raw: string;
  name: string;
  basename: string;
  folder: string;
  extension: string;
  initials: string;
  kind: Exclude<LibraryKind, "loras">;
  searchText: string;
}

interface LoraCatalogItem {
  raw: string;
  path: string;
  segments: string[];
  folder_segments: string[];
  folder: string;
  file_name: string;
  stem: string;
  display_name: string;
  base_model?: string | null;
  tags: string[];
  has_metadata: boolean;
  has_preview: boolean;
  preview_media_type?: string | null;
  preview_kind?: "image" | "video" | "unknown" | null;
  preview_nsfw_level?: number | null;
  from_civitai: boolean;
  favorite: boolean;
  exclude: boolean;
  metadata_source?: string | null;
  size?: number | null;
  modified?: number | null;
  description?: string | null;
  creator_name?: string | null;
  download_count?: number | null;
  rating?: number | null;
}

interface LoraCatalogResponse {
  items: LoraCatalogItem[];
  total: number;
  metadata_count: number;
  preview_count: number;
  discovered_roots: string[];
  generated_at?: string;
}

interface LoraCatalogDetail extends LoraCatalogItem {
  notes?: string | null;
  description?: string | null;
  trained_words?: string[];
  download_url?: string | null;
  creator?: {
    username?: string | null;
    image?: string | null;
  };
  stats?: {
    downloads?: number | null;
    rating?: number | null;
    ratings?: number | null;
    thumbs_up?: number | null;
  };
  local_preview_available?: boolean;
  source_images?: Array<{
    url?: string | null;
    nsfw_level?: number | null;
    width?: number | null;
    height?: number | null;
    prompt?: string | null;
  }>;
  files?: Array<{
    name?: string | null;
    type?: string | null;
    size_kb?: number | null;
    download_url?: string | null;
  }>;
  raw_metadata?: Record<string, any>;
  metadata_file?: string | null;
  metadata_model_name?: string | null;
}

interface SharedLoraItem {
  artifact_id: string;
  type_name: string;
  name: string;
  path?: string | null;
  file_name?: string | null;
  stem?: string | null;
  base_model_name?: string | null;
  adapter_type?: string | null;
  repo_id?: string | null;
  format?: string | null;
  size_bytes?: number | null;
  source?: string | null;
  suggested_filename?: string | null;
  library_kind?: string | null;
  exists_on_disk?: boolean;
  created_at?: string | null;
  page_url?: string | null;
}

interface SharedLoraResponse {
  items: SharedLoraItem[];
}

interface FolderNode {
  path: string;
  name: string;
  children: FolderNode[];
  totalCount: number;
  directCount: number;
}

interface CategoryMeta {
  key: LibraryKind;
  label: string;
  description: string;
  mode: "assets" | "list" | "lora_explorer";
  icon: LucideIcon;
}

interface CategorySection extends CategoryMeta {
  items: LibraryItem[];
}

interface InventoryCacheEntry {
  generic: GenericInventory;
  loraCatalog: LoraCatalogResponse | null;
  loraDetails: Record<string, LoraCatalogDetail>;
  sharedLoras: SharedLoraItem[];
  fetchedAt: number;
}

const CATEGORY_META: CategoryMeta[] = [
  {
    key: "loras",
    label: "LoRAs",
    description: "Browse LoRAs by folder, search metadata, and inspect previews lazily.",
    mode: "lora_explorer",
    icon: Sparkles,
  },
  {
    key: "checkpoints",
    label: "Checkpoints",
    description: "Browse the base checkpoints exposed by the connected instance.",
    mode: "assets",
    icon: Package2,
  },
  {
    key: "samplers",
    label: "Samplers",
    description: "Runtime sampler options currently available to workflows.",
    mode: "list",
    icon: SlidersHorizontal,
  },
  {
    key: "schedulers",
    label: "Schedulers",
    description: "Scheduling strategies surfaced by ComfyUI.",
    mode: "list",
    icon: Activity,
  },
];

const EMPTY_GENERIC: GenericInventory = {
  checkpoints: [],
  samplers: [],
  schedulers: [],
};
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_SEARCH_RESULTS = 250;
const MAX_SHARED_RESULTS = 18;
const inventoryCache = new Map<string, InventoryCacheEntry>();

const normalizeLibraryItem = (
  rawValue: string,
  kind: Exclude<LibraryKind, "loras">,
): LibraryItem => {
  const raw = String(rawValue || "").trim();
  const parts = raw.split(/[\\/]/).filter(Boolean);
  const fileName = parts[parts.length - 1] || raw;
  const lastDot = fileName.lastIndexOf(".");
  const basename = lastDot > 0 ? fileName.slice(0, lastDot) : fileName;
  const extension = lastDot > 0 ? fileName.slice(lastDot + 1).toUpperCase() : "";
  const folder = parts.slice(0, -1).join(" / ");
  const name = basename.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim() || raw;
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((token) => token[0]?.toUpperCase() || "")
      .join("") ||
    raw.slice(0, 2).toUpperCase();

  return {
    id: `${kind}:${raw}`,
    raw,
    name,
    basename,
    folder,
    extension,
    initials,
    kind,
    searchText: [raw, name, basename, folder, extension, kind].join(" ").toLowerCase(),
  };
};

const sortLibraryItems = (items: LibraryItem[]) =>
  [...items].sort((a, b) => a.name.localeCompare(b.name));

const buildGenericCategories = (inventory: GenericInventory): CategorySection[] =>
  CATEGORY_META.filter((meta) => meta.key !== "loras").map((meta) => ({
    ...meta,
    items: sortLibraryItems(
      (inventory[meta.key as keyof GenericInventory] || []).map((item) =>
        normalizeLibraryItem(item, meta.key as Exclude<LibraryKind, "loras">),
      ),
    ),
  }));

const buildFolderTree = (items: LoraCatalogItem[]): FolderNode => {
  const root: FolderNode = {
    path: "",
    name: "All LoRAs",
    children: [],
    totalCount: items.length,
    directCount: items.filter((item) => !item.folder).length,
  };
  const lookup = new Map<string, FolderNode>([["", root]]);

  for (const item of items) {
    let currentPath = "";
    item.folder_segments.forEach((segment, index) => {
      currentPath = currentPath ? `${currentPath}/${segment}` : segment;
      if (!lookup.has(currentPath)) {
        const node: FolderNode = {
          path: currentPath,
          name: segment,
          children: [],
          totalCount: 0,
          directCount: 0,
        };
        const parentPath = item.folder_segments.slice(0, index).join("/");
        lookup.get(parentPath)?.children.push(node);
        lookup.set(currentPath, node);
      }
      lookup.get(currentPath)!.totalCount += 1;
    });
    lookup.get(item.folder || "")!.directCount += 1;
  }

  const sortNode = (node: FolderNode) => {
    node.children.sort((a, b) => a.name.localeCompare(b.name));
    node.children.forEach(sortNode);
  };
  sortNode(root);
  return root;
};

const collectFolderIndex = (node: FolderNode, index = new Map<string, FolderNode>()) => {
  index.set(node.path, node);
  node.children.forEach((child) => collectFolderIndex(child, index));
  return index;
};

const formatBytes = (value?: number | null) => {
  if (!value || value <= 0) return "n/a";
  const units = ["B", "KB", "MB", "GB"];
  let size = value;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return `${size >= 10 || unitIndex === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[unitIndex]}`;
};

const formatDateTime = (unixSeconds?: number | null) => {
  if (!unixSeconds) return "n/a";
  try {
    return new Date(unixSeconds * 1000).toLocaleString();
  } catch {
    return "n/a";
  }
};

const trimText = (value?: string | null, maxLength = 220) => {
  const text = String(value || "").trim();
  if (!text) return null;
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).trimEnd()}...`;
};

const normalizeLookupToken = (value?: string | null) =>
  String(value || "")
    .trim()
    .replace(/\\/g, "/")
    .toLowerCase();

const categoryCount = (
  key: LibraryKind,
  genericCategories: CategorySection[],
  loraCatalog: LoraCatalogResponse | null,
) => {
  if (key === "loras") return loraCatalog?.total ?? 0;
  return genericCategories.find((category) => category.key === key)?.items.length ?? 0;
};

export const IntrospectionPanel: React.FC<{
  api: EmbeddrAPI;
  pluginId: string;
}> = ({ api, pluginId }) => {
  const { ref, width } = useMeasuredElement<HTMLDivElement>();
  const cacheKey = pluginId || "embeddr-comfyui";
  const cached = inventoryCache.get(cacheKey);

  const [genericInventory, setGenericInventory] = useState<GenericInventory>(
    () => cached?.generic ?? EMPTY_GENERIC,
  );
  const [loraCatalog, setLoraCatalog] = useState<LoraCatalogResponse | null>(
    () => cached?.loraCatalog ?? null,
  );
  const [loraDetailCache, setLoraDetailCache] = useState<Record<string, LoraCatalogDetail>>(
    () => cached?.loraDetails ?? {},
  );
  const [sharedLoras, setSharedLoras] = useState<SharedLoraItem[]>(
    () => cached?.sharedLoras ?? [],
  );
  const [endpoints, setEndpoints] = useState<ComfyEndpoint[]>([]);
  const [loading, setLoading] = useState(!cached);
  const [installingArtifactId, setInstallingArtifactId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [activeKind, setActiveKind] = useState<LibraryKind>("loras");
  const [selectedGenericItemId, setSelectedGenericItemId] = useState<string | null>(null);
  const [selectedLoraName, setSelectedLoraName] = useState<string | null>(null);
  const [activeLoraFolder, setActiveLoraFolder] = useState("");
  const [loadingLoraDetail, setLoadingLoraDetail] = useState(false);
  const [loraPreviewUrl, setLoraPreviewUrl] = useState<string | null>(null);
  const [loraPreviewMediaType, setLoraPreviewMediaType] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const persistCache = useCallback(
    (patch: Partial<InventoryCacheEntry>) => {
      const current = inventoryCache.get(cacheKey);
      inventoryCache.set(cacheKey, {
        generic: patch.generic ?? current?.generic ?? EMPTY_GENERIC,
        loraCatalog: patch.loraCatalog ?? current?.loraCatalog ?? null,
        loraDetails: patch.loraDetails ?? current?.loraDetails ?? {},
        sharedLoras: patch.sharedLoras ?? current?.sharedLoras ?? [],
        fetchedAt: patch.fetchedAt ?? current?.fetchedAt ?? Date.now(),
      });
    },
    [cacheKey],
  );

  const fetchInventory = useCallback(async () => {
    setLoading(true);
    try {
      const [checkpoints, samplers, schedulers, catalog, shared, endpointResult] = await Promise.all([
        api.plugin.request<string[]>("introspection/checkpoints").catch(() => []),
        api.plugin.request<string[]>("introspection/samplers").catch(() => []),
        api.plugin.request<string[]>("introspection/schedulers").catch(() => []),
        api.plugin
          .request<LoraCatalogResponse>("introspection/loras/catalog")
          .catch(() => ({
            items: [],
            total: 0,
            metadata_count: 0,
            preview_count: 0,
            discovered_roots: [],
          })),
        api.plugin
          .request<SharedLoraResponse>("introspection/loras/shared")
          .catch(() => ({ items: [] })),
        api.lotus.invoke(`${pluginId}.list_endpoints`, {}).catch(() => ({ data: [] })),
      ]);

      const nextGeneric: GenericInventory = {
        checkpoints,
        samplers,
        schedulers,
      };

      setGenericInventory(nextGeneric);
      setLoraCatalog(catalog);
      setSharedLoras(shared.items || []);
      setEndpoints(Array.isArray((endpointResult as any)?.data) ? (endpointResult as any).data : []);
      persistCache({
        generic: nextGeneric,
        loraCatalog: catalog,
        loraDetails: inventoryCache.get(cacheKey)?.loraDetails ?? loraDetailCache,
        sharedLoras: shared.items || [],
        fetchedAt: Date.now(),
      });
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  }, [api.lotus, api.plugin, cacheKey, loraDetailCache, persistCache, pluginId]);

  useEffect(() => {
    const cacheEntry = inventoryCache.get(cacheKey);
    if (cacheEntry) {
      setGenericInventory(cacheEntry.generic);
      setLoraCatalog(cacheEntry.loraCatalog);
      setLoraDetailCache(cacheEntry.loraDetails);
      setSharedLoras(cacheEntry.sharedLoras || []);
    }
    if (cacheEntry && Date.now() - cacheEntry.fetchedAt < CACHE_TTL_MS) {
      return;
    }
    void fetchInventory();
  }, [cacheKey, fetchInventory]);

  const genericCategories = useMemo(
    () => buildGenericCategories(genericInventory),
    [genericInventory],
  );
  const activeCategory =
    CATEGORY_META.find((category) => category.key === activeKind) ?? CATEGORY_META[0];
  const normalizedQuery = deferredQuery.trim().toLowerCase();
  const totalInventory =
    (loraCatalog?.total ?? 0) +
    sharedLoras.length +
    genericCategories.reduce((sum, category) => sum + category.items.length, 0);

  const loraFolderTree = useMemo(
    () => buildFolderTree(loraCatalog?.items ?? []),
    [loraCatalog?.items],
  );
  const loraFolderIndex = useMemo(
    () => collectFolderIndex(loraFolderTree),
    [loraFolderTree],
  );

  useEffect(() => {
    if (activeKind !== "loras") {
      return;
    }
    if (!loraFolderIndex.has(activeLoraFolder)) {
      setActiveLoraFolder("");
    }
  }, [activeKind, activeLoraFolder, loraFolderIndex]);

  const activeGenericCategory =
    activeKind === "loras"
      ? null
      : genericCategories.find((category) => category.key === activeKind) ?? genericCategories[0];

  const visibleGenericItems = useMemo(() => {
    if (!activeGenericCategory) return [];
    return normalizedQuery
      ? activeGenericCategory.items.filter((item) => item.searchText.includes(normalizedQuery))
      : activeGenericCategory.items;
  }, [activeGenericCategory, normalizedQuery]);

  useEffect(() => {
    if (!activeGenericCategory) return;
    const preferredId = visibleGenericItems[0]?.id || activeGenericCategory.items[0]?.id || null;
    const selectedStillVisible = visibleGenericItems.some(
      (item) => item.id === selectedGenericItemId,
    );
    if (!preferredId) {
      if (selectedGenericItemId !== null) {
        setSelectedGenericItemId(null);
      }
      return;
    }
    if (!selectedGenericItemId || !selectedStillVisible) {
      setSelectedGenericItemId(preferredId);
    }
  }, [activeGenericCategory, selectedGenericItemId, visibleGenericItems]);

  const selectedGenericItem =
    visibleGenericItems.find((item) => item.id === selectedGenericItemId) ||
    activeGenericCategory?.items.find((item) => item.id === selectedGenericItemId) ||
    null;

  const loraSearchResults = useMemo(() => {
    if (!normalizedQuery || !loraCatalog) return [];
    return loraCatalog.items.filter((item) =>
      [
        item.display_name,
        item.raw,
        item.base_model,
        item.creator_name,
        item.description,
        ...(item.tags || []),
      ]
        .join(" ")
        .toLowerCase()
        .includes(normalizedQuery),
    );
  }, [loraCatalog, normalizedQuery]);

  const activeFolderNode = loraFolderIndex.get(activeLoraFolder) ?? loraFolderTree;
  const directFolderChildren = useMemo(() => {
    if (normalizedQuery) return [];
    return [...(activeFolderNode?.children ?? [])];
  }, [activeFolderNode, normalizedQuery]);
  const directLoraItems = useMemo(() => {
    if (!loraCatalog) return [];
    return loraCatalog.items.filter((item) => (item.folder || "") === activeLoraFolder);
  }, [activeLoraFolder, loraCatalog]);
  const visibleLoraItems = useMemo(() => {
    const source = normalizedQuery ? loraSearchResults : directLoraItems;
    return source.slice(0, MAX_SEARCH_RESULTS);
  }, [directLoraItems, loraSearchResults, normalizedQuery]);
  const installedLoraLookup = useMemo(() => {
    const lookup = new Set<string>();
    for (const item of loraCatalog?.items ?? []) {
      const raw = normalizeLookupToken(item.raw);
      const fileName = normalizeLookupToken(item.file_name);
      const stem = normalizeLookupToken(item.stem);
      if (raw) lookup.add(raw);
      if (fileName) lookup.add(fileName);
      if (stem) lookup.add(stem);
      if (raw.includes("/")) {
        const basename = raw.split("/").pop();
        if (basename) lookup.add(basename);
      }
    }
    return lookup;
  }, [loraCatalog?.items]);
  const visibleSharedLoras = useMemo(() => {
    const filtered = sharedLoras.filter((item) => {
      if (!normalizedQuery) return true;
      return [
        item.name,
        item.path,
        item.file_name,
        item.base_model_name,
        item.repo_id,
        item.source,
      ]
        .join(" ")
        .toLowerCase()
        .includes(normalizedQuery);
    });
    return filtered.slice(0, MAX_SHARED_RESULTS);
  }, [normalizedQuery, sharedLoras]);
  const activeEndpoint = useMemo(
    () => endpoints.find((endpoint) => endpoint.active) || endpoints[0] || null,
    [endpoints],
  );

  useEffect(() => {
    if (activeKind !== "loras") return;
    const preferredName = visibleLoraItems[0]?.raw || null;
    const selectedStillVisible = visibleLoraItems.some(
      (item) => item.raw === selectedLoraName,
    );
    if (!preferredName) {
      if (selectedLoraName !== null) {
        setSelectedLoraName(null);
      }
      return;
    }
    if (!selectedLoraName || !selectedStillVisible) {
      setSelectedLoraName(preferredName);
    }
  }, [activeKind, selectedLoraName, visibleLoraItems]);

  const selectedLoraSummary =
    visibleLoraItems.find((item) => item.raw === selectedLoraName) ||
    loraCatalog?.items.find((item) => item.raw === selectedLoraName) ||
    null;
  const selectedLoraDetail =
    (selectedLoraName ? loraDetailCache[selectedLoraName] : null) ?? null;

  useEffect(() => {
    if (activeKind !== "loras" || !selectedLoraName || loraDetailCache[selectedLoraName]) {
      return;
    }
    let cancelled = false;
    setLoadingLoraDetail(true);
    void api.plugin
      .request<LoraCatalogDetail>(
        `introspection/loras/detail?name=${encodeURIComponent(selectedLoraName)}`,
      )
      .then((detail) => {
        if (cancelled || !detail?.raw) return;
        setLoraDetailCache((prev) => {
          const next = { ...prev, [detail.raw]: detail };
          persistCache({ loraDetails: next });
          return next;
        });
      })
      .catch((error) => {
        console.error("Failed to load LoRA detail", error);
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingLoraDetail(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeKind, api.plugin, loraDetailCache, persistCache, selectedLoraName]);

  useEffect(() => {
    let cancelled = false;
    const revokePreview = () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      setLoraPreviewUrl(null);
      setLoraPreviewMediaType(null);
    };

    revokePreview();

    if (activeKind !== "loras" || !selectedLoraName || !selectedLoraSummary?.has_preview) {
      return revokePreview;
    }

    void api.plugin
      .fetch(`introspection/loras/preview?name=${encodeURIComponent(selectedLoraName)}`)
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Preview request failed with ${response.status}`);
        }
        const blob = await response.blob();
        const objectUrl = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        previewUrlRef.current = objectUrl;
        setLoraPreviewUrl(objectUrl);
        setLoraPreviewMediaType(
          blob.type ||
            response.headers.get("content-type") ||
            selectedLoraSummary?.preview_media_type ||
            null,
        );
      })
      .catch((error) => {
        console.error("Failed to load LoRA preview", error);
      });

    return () => {
      cancelled = true;
      revokePreview();
    };
  }, [
    activeKind,
    api.plugin,
    selectedLoraName,
    selectedLoraSummary?.has_preview,
    selectedLoraSummary?.preview_media_type,
  ]);

  const sidebarLayout = width > 0 && width >= 860;
  const detailAsideLayout = width > 0 && width >= 1180;
  const compactHeader = width > 0 && width < 760;

  const copySelectedName = async () => {
    const value =
      activeKind === "loras" ? selectedLoraSummary?.raw : selectedGenericItem?.raw;
    if (!value || !navigator?.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(value);
      api.toast.success("Copied item name");
    } catch (error) {
      console.error("Failed to copy item name", error);
      api.toast.error("Failed to copy item name");
    }
  };

  const installSharedArtifact = async (artifactId: string) => {
    if (!activeEndpoint?.id) {
      api.toast.error("No active ComfyUI endpoint is configured.");
      return;
    }
    setInstallingArtifactId(artifactId);
    try {
      const result = (await api.lotus.invoke(`${pluginId}.install_shared_artifact`, {
        artifact_id: artifactId,
        endpoint_id: activeEndpoint.id,
      })) as any;
      if (!result?.ok) {
        throw new Error(result?.message || result?.error || "Sync failed");
      }
      api.toast.success(
        result?.cached
          ? result?.message || "LoRA already present on the active instance."
          : result?.message || "LoRA synced to the active instance.",
      );
      await fetchInventory();
    } catch (error) {
      console.error("Failed to sync shared artifact", error);
      api.toast.error(error instanceof Error ? error.message : "Sync failed");
    } finally {
      setInstallingArtifactId(null);
    }
  };

  return (
    <div ref={ref} className="flex h-full min-h-0 flex-col gap-3">
      <div className="rounded-2xl border border-border bg-background px-3 py-3 shadow-sm">
        <div
          className={`flex gap-2 ${compactHeader ? "flex-col" : "flex-row items-center"}`}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Badge variant="outline" className="rounded-full px-2.5 py-1">
              Model Manager
            </Badge>
            <span className="text-sm font-semibold">Comfy inventory</span>
            <Badge variant="secondary" className="rounded-full px-2.5 py-1">
              {totalInventory} items
            </Badge>
            {sharedLoras.length > 0 && (
              <Badge variant="outline" className="rounded-full px-2.5 py-1">
                {sharedLoras.length} shared
              </Badge>
            )}
            {loraCatalog && loraCatalog.metadata_count > 0 && (
              <Badge variant="outline" className="rounded-full px-2.5 py-1">
                {loraCatalog.metadata_count} metadata
              </Badge>
            )}
            <span className="max-w-xl truncate text-xs text-muted-foreground">
              Live Comfy inventory plus shared Embeddr LoRAs prepared for future install or sync.
            </span>
          </div>

          <div
            className={`flex flex-1 gap-2 ${compactHeader ? "flex-col" : "ml-auto max-w-[520px] flex-row"}`}
          >
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={
                activeKind === "loras"
                  ? "Search LoRAs by name, tag, base model, or creator"
                  : `Search ${activeCategory.label.toLowerCase()}`
              }
              className="h-8"
            />
            <Button
              size="sm"
              variant="outline"
              className="h-8 rounded-xl px-3"
              onClick={() => void fetchInventory()}
              disabled={loading}
            >
              <RefreshCw
                className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
          </div>
        </div>
      </div>

      <div
        className="grid flex-1 min-h-0 gap-3"
        style={{
          gridTemplateColumns: sidebarLayout ? "210px minmax(0,1fr)" : "minmax(0,1fr)",
        }}
      >
        <div className="rounded-2xl border border-border bg-background p-2 shadow-sm">
          <div className="space-y-1">
            {CATEGORY_META.map((category) => {
              const Icon = category.icon;
              const isActive = category.key === activeKind;
              return (
                <button
                  key={category.key}
                  type="button"
                  onClick={() => setActiveKind(category.key)}
                  className={`w-full rounded-xl border px-3 py-2.5 text-left transition ${
                    isActive
                      ? "border-border bg-muted shadow-sm"
                      : "border-transparent hover:border-border hover:bg-muted"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate text-sm font-medium">
                        {category.label}
                      </span>
                    </div>
                    <Badge variant="outline" className="rounded-full px-2 py-0.5">
                      {categoryCount(category.key, genericCategories, loraCatalog)}
                    </Badge>
                  </div>
                  <div className="mt-1 text-xs leading-5 text-muted-foreground">
                    {category.description}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {activeKind === "loras" ? (
          <LoraExplorer
            loading={loading}
            width={width}
            activeCategory={activeCategory}
            catalog={loraCatalog}
            activeFolder={activeLoraFolder}
            onSelectFolder={setActiveLoraFolder}
            folderTree={loraFolderTree}
            query={normalizedQuery}
            visibleItems={visibleLoraItems}
            searchResultCount={loraSearchResults.length}
            childFolders={directFolderChildren}
            sharedItems={visibleSharedLoras}
            sharedTotal={sharedLoras.length}
            installedLookup={installedLoraLookup}
            activeEndpointName={activeEndpoint?.name || activeEndpoint?.url || null}
            installingArtifactId={installingArtifactId}
            onInstallShared={installSharedArtifact}
            selectedItem={selectedLoraSummary}
            selectedDetail={selectedLoraDetail}
            loadingDetail={loadingLoraDetail}
            previewUrl={loraPreviewUrl}
            previewMediaType={loraPreviewMediaType}
            onSelectItem={setSelectedLoraName}
            onCopy={copySelectedName}
            detailAsideLayout={detailAsideLayout}
          />
        ) : (
          <GenericInventoryPane
            loading={loading}
            activeCategory={activeGenericCategory}
            visibleItems={visibleGenericItems}
            selectedItem={selectedGenericItem}
            onSelectItem={setSelectedGenericItemId}
            onCopy={copySelectedName}
            detailAsideLayout={detailAsideLayout}
          />
        )}
      </div>
    </div>
  );
};

const LoraExplorer: React.FC<{
  loading: boolean;
  width: number;
  activeCategory: CategoryMeta;
  catalog: LoraCatalogResponse | null;
  activeFolder: string;
  onSelectFolder: (path: string) => void;
  folderTree: FolderNode;
  query: string;
  visibleItems: LoraCatalogItem[];
  searchResultCount: number;
  childFolders: FolderNode[];
  sharedItems: SharedLoraItem[];
  sharedTotal: number;
  installedLookup: Set<string>;
  activeEndpointName: string | null;
  installingArtifactId: string | null;
  onInstallShared: (artifactId: string) => void;
  selectedItem: LoraCatalogItem | null;
  selectedDetail: LoraCatalogDetail | null;
  loadingDetail: boolean;
  previewUrl: string | null;
  previewMediaType: string | null;
  onSelectItem: (raw: string) => void;
  onCopy: () => void;
  detailAsideLayout: boolean;
}> = ({
  loading,
  width,
  activeCategory,
  catalog,
  activeFolder,
  onSelectFolder,
  folderTree,
  query,
  visibleItems,
  searchResultCount,
  childFolders,
  sharedItems,
  sharedTotal,
  installedLookup,
  activeEndpointName,
  installingArtifactId,
  onInstallShared,
  selectedItem,
  selectedDetail,
  loadingDetail,
  previewUrl,
  previewMediaType,
  onSelectItem,
  onCopy,
  detailAsideLayout,
}) => {
  const explorerTreeLayout = width > 0 && width >= 1040;
  const folderSegments = activeFolder ? activeFolder.split("/").filter(Boolean) : [];
  const ActiveCategoryIcon = activeCategory.icon;

  return (
    <div
      className="grid min-h-0 gap-3"
      style={{
        gridTemplateColumns: detailAsideLayout
          ? explorerTreeLayout
            ? "220px minmax(0,1fr) 380px"
            : "minmax(0,1fr) 380px"
          : explorerTreeLayout
            ? "220px minmax(0,1fr)"
            : "minmax(0,1fr)",
      }}
    >
      {explorerTreeLayout && (
        <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-sm">
          <div className="border-b border-border/60 px-3 py-2.5">
            <div className="flex items-center gap-2">
              <Folder className="h-4 w-4 shrink-0" />
              <span className="text-sm font-medium">Folders</span>
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              Browse by folder instead of rendering the whole LoRA library at once.
            </div>
          </div>
          <ScrollArea className="h-full">
            <div className="p-2">
              <FolderTreeNode
                node={folderTree}
                activePath={activeFolder}
                onSelect={onSelectFolder}
                depth={0}
              />
            </div>
          </ScrollArea>
        </div>
      )}

      <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-sm">
        <div className="border-b border-border/60 px-3 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <ActiveCategoryIcon className="h-4 w-4 shrink-0" />
            <span className="text-sm font-medium">{activeCategory.label}</span>
            <Badge variant="outline" className="rounded-full px-2 py-0.5">
              {query ? `${visibleItems.length}/${searchResultCount}` : visibleItems.length}
            </Badge>
            {catalog && (
              <>
                <Badge variant="outline" className="rounded-full px-2 py-0.5">
                  {catalog.preview_count} previews
                </Badge>
                <Badge variant="outline" className="rounded-full px-2 py-0.5">
                  {catalog.metadata_count} sidecars
                </Badge>
              </>
            )}
          </div>

          {query ? (
            <div className="mt-2 text-xs text-muted-foreground">
              Search mode across the full library. Rendering is capped to the first{" "}
              {MAX_SEARCH_RESULTS} matches to stay responsive.
            </div>
          ) : (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <button
                type="button"
                className={`rounded-full px-2 py-0.5 transition ${
                  !activeFolder ? "bg-muted text-foreground" : "hover:bg-muted"
                }`}
                onClick={() => onSelectFolder("")}
              >
                All LoRAs
              </button>
              {folderSegments.map((segment, index) => {
                const nextPath = folderSegments.slice(0, index + 1).join("/");
                const isActive = nextPath === activeFolder;
                return (
                  <React.Fragment key={nextPath}>
                    <span>/</span>
                    <button
                      type="button"
                      className={`rounded-full px-2 py-0.5 transition ${
                        isActive ? "bg-muted text-foreground" : "hover:bg-muted"
                      }`}
                      onClick={() => onSelectFolder(nextPath)}
                    >
                      {segment}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </div>

        <ScrollArea className="h-full">
          <div className="space-y-3 p-3">
            {sharedTotal > 0 && (
              <div className="rounded-2xl border border-border bg-card p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Package2 className="h-4 w-4 shrink-0" />
                  <span className="text-sm font-medium">Embeddr shared cache</span>
                  <Badge variant="outline" className="rounded-full px-2 py-0.5">
                    {query ? `${sharedItems.length}/${sharedTotal}` : sharedTotal}
                  </Badge>
                </div>
                <div className="mt-2 text-xs leading-5 text-muted-foreground">
                  Prepared Civitai LoRAs land here first. Use <span className="font-medium text-foreground">Sync to active</span> to install the selected file onto the current ComfyUI instance and surface it in the live LoRA loader inventory.
                </div>
                {activeEndpointName && (
                  <div className="mt-2 text-xs text-muted-foreground">
                    Active endpoint: <span className="font-medium text-foreground">{activeEndpointName}</span>
                  </div>
                )}
                {sharedItems.length === 0 ? (
                  <div className="mt-3 rounded-xl border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
                    No shared LoRAs match the current search.
                  </div>
                ) : (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                    {sharedItems.map((item) => {
                      const fileName = item.file_name || item.name;
                      const installed =
                        installedLookup.has(normalizeLookupToken(item.path)) ||
                        installedLookup.has(normalizeLookupToken(fileName)) ||
                        installedLookup.has(normalizeLookupToken(item.stem));
                      return (
                        <div
                          key={item.artifact_id}
                          className="rounded-xl border border-border bg-background px-3 py-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="truncate text-sm font-medium">{item.name}</div>
                              <div className="truncate text-xs text-muted-foreground">
                                {fileName || "Unnamed file"}
                              </div>
                            </div>
                            <Badge
                              variant={installed ? "secondary" : "outline"}
                              className="rounded-full px-2 py-0.5"
                            >
                              {installed ? "installed" : "shared"}
                            </Badge>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {item.base_model_name && (
                              <Badge variant="outline" className="rounded-full px-2 py-0.5">
                                {item.base_model_name}
                              </Badge>
                            )}
                            {item.format && (
                              <Badge variant="outline" className="rounded-full px-2 py-0.5">
                                {item.format}
                              </Badge>
                            )}
                            {item.source && (
                              <Badge variant="secondary" className="rounded-full px-2 py-0.5">
                                {item.source}
                              </Badge>
                            )}
                          </div>
                          <div className="mt-2 break-all text-[11px] font-mono text-muted-foreground">
                            {item.path || item.artifact_id}
                          </div>
                          <div className="mt-3 flex gap-2">
                            <Button
                              size="sm"
                              variant={installed ? "outline" : "default"}
                              className="h-8 rounded-xl px-3"
                              onClick={() => onInstallShared(item.artifact_id)}
                              disabled={installingArtifactId === item.artifact_id}
                            >
                              {installingArtifactId === item.artifact_id ? (
                                <RefreshCw className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Download className="mr-1.5 h-3.5 w-3.5" />
                              )}
                              {installed ? "Resync to active" : "Sync to active"}
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {!query && childFolders.length > 0 && (
              <div className="rounded-2xl border border-border bg-card p-2">
                <div className="mb-2 text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
                  Subfolders
                </div>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {childFolders.map((folder) => (
                    <button
                      key={folder.path}
                      type="button"
                      onClick={() => onSelectFolder(folder.path)}
                      className="rounded-xl border border-border bg-background px-3 py-2.5 text-left transition hover:bg-muted"
                    >
                      <div className="flex items-center gap-2">
                        <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <span className="truncate text-sm font-medium">{folder.name}</span>
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        {folder.totalCount} items
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {loading && !catalog ? (
              <EmptyState message="Refreshing LoRA inventory..." />
            ) : visibleItems.length === 0 ? (
              <EmptyState
                message={
                  query
                    ? "No LoRAs match the current search."
                    : "No LoRAs found in the current folder."
                }
              />
            ) : (
              <div className="space-y-2">
                {visibleItems.map((item) => (
                  <button
                    key={item.raw}
                    type="button"
                    onClick={() => onSelectItem(item.raw)}
                    className={`flex w-full items-start gap-3 rounded-2xl border px-3 py-3 text-left transition ${
                      selectedItem?.raw === item.raw
                        ? "border-border bg-muted shadow-sm"
                        : "border-border bg-card hover:bg-muted"
                    }`}
                  >
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-border bg-background">
                      {item.has_preview ? (
                        item.preview_kind === "video" ? (
                          <Film className="h-5 w-5 text-muted-foreground" />
                        ) : (
                          <FileImage className="h-5 w-5 text-muted-foreground" />
                        )
                      ) : (
                        <span className="text-sm font-semibold">{item.display_name.slice(0, 2).toUpperCase()}</span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="truncate text-sm font-medium">
                          {item.display_name}
                        </div>
                        {item.base_model && (
                          <Badge variant="outline" className="rounded-full px-2 py-0.5">
                            {item.base_model}
                          </Badge>
                        )}
                        {item.favorite && (
                          <Star className="h-3.5 w-3.5 text-amber-500" />
                        )}
                        {item.exclude && (
                          <Ban className="h-3.5 w-3.5 text-destructive" />
                        )}
                      </div>
                      <div className="mt-1 truncate text-xs font-mono text-muted-foreground">
                        {item.raw}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {item.has_metadata && (
                          <Badge variant="secondary" className="rounded-full px-2 py-0.5">
                            metadata
                          </Badge>
                        )}
                        {item.has_preview && (
                          <Badge variant="secondary" className="rounded-full px-2 py-0.5">
                            {item.preview_kind === "video" ? "video preview" : "preview"}
                          </Badge>
                        )}
                        {item.from_civitai && (
                          <Badge variant="outline" className="rounded-full px-2 py-0.5">
                            Civitai
                          </Badge>
                        )}
                        {(item.tags || []).slice(0, 3).map((tag) => (
                          <Badge
                            key={`${item.raw}:${tag}`}
                            variant="outline"
                            className="rounded-full px-2 py-0.5"
                          >
                            {tag}
                          </Badge>
                        ))}
                      </div>
                      {trimText(item.description, 140) && (
                        <div className="mt-2 text-xs leading-5 text-muted-foreground">
                          {trimText(item.description, 140)}
                        </div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </ScrollArea>
      </div>

      {detailAsideLayout && (
        <LoraDetailPane
          selectedItem={selectedItem}
          detail={selectedDetail}
          loadingDetail={loadingDetail}
          previewUrl={previewUrl}
          previewMediaType={previewMediaType}
          discoveredRoots={catalog?.discovered_roots ?? []}
          onCopy={onCopy}
        />
      )}

      {!detailAsideLayout && (
        <LoraDetailPane
          selectedItem={selectedItem}
          detail={selectedDetail}
          loadingDetail={loadingDetail}
          previewUrl={previewUrl}
          previewMediaType={previewMediaType}
          discoveredRoots={catalog?.discovered_roots ?? []}
          onCopy={onCopy}
          compact
        />
      )}
    </div>
  );
};

const GenericInventoryPane: React.FC<{
  loading: boolean;
  activeCategory: CategorySection | null;
  visibleItems: LibraryItem[];
  selectedItem: LibraryItem | null;
  onSelectItem: (id: string) => void;
  onCopy: () => void;
  detailAsideLayout: boolean;
}> = ({
  loading,
  activeCategory,
  visibleItems,
  selectedItem,
  onSelectItem,
  onCopy,
  detailAsideLayout,
}) => {
  const ActiveCategoryIcon = activeCategory?.icon ?? Activity;

  return (
    <div
      className="grid min-h-0 gap-3"
      style={{
        gridTemplateColumns: detailAsideLayout ? "minmax(0,1fr) 280px" : "minmax(0,1fr)",
      }}
    >
      <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-sm">
        <div className="border-b border-border/60 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <ActiveCategoryIcon className="h-4 w-4 shrink-0" />
            <span className="text-sm font-medium">{activeCategory?.label}</span>
            <Badge variant="outline" className="rounded-full px-2 py-0.5">
              {visibleItems.length}
            </Badge>
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {activeCategory?.description}
          </div>
        </div>

        <ScrollArea className="h-full">
          <div className="p-3">
            {loading && visibleItems.length === 0 ? (
              <EmptyState message="Refreshing inventory..." />
            ) : visibleItems.length === 0 ? (
              <EmptyState message="No items match the current search." />
            ) : activeCategory?.mode === "assets" ? (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {visibleItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectItem(item.id)}
                    className={`overflow-hidden rounded-2xl border text-left transition ${
                      selectedItem?.id === item.id
                        ? "border-border bg-muted shadow-sm"
                        : "border-border bg-card hover:bg-muted"
                    }`}
                  >
                    <div className="border-b border-border bg-muted px-3 py-3">
                      <div className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                        {activeCategory.label}
                      </div>
                      <div className="mt-5 flex items-end justify-between gap-3">
                        <div className="text-2xl font-semibold leading-none">
                          {item.initials}
                        </div>
                        {item.extension && (
                          <Badge variant="secondary" className="rounded-full px-2 py-0.5">
                            .{item.extension.toLowerCase()}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div className="space-y-1 px-3 py-3">
                      <div className="truncate text-sm font-medium">{item.name}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {item.folder || "Root"}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <div className="space-y-2">
                {visibleItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectItem(item.id)}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
                      selectedItem?.id === item.id
                        ? "border-border bg-muted shadow-sm"
                        : "border-border bg-card hover:bg-muted"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{item.name}</div>
                      <div className="truncate text-xs font-mono text-muted-foreground">
                        {item.raw}
                      </div>
                    </div>
                    <Badge variant="outline" className="rounded-full px-2 py-0.5">
                      Installed
                    </Badge>
                  </button>
                ))}
              </div>
            )}
          </div>
        </ScrollArea>
      </div>

      <div className="flex min-h-0 flex-col rounded-2xl border border-border bg-background p-3 shadow-sm">
        {selectedItem ? (
          <>
            <div className="rounded-2xl border border-border bg-muted px-3 py-4">
              <div className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                {activeCategory?.label}
              </div>
              <div className="mt-3 text-3xl font-semibold leading-none">
                {selectedItem.initials}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Badge variant="secondary" className="rounded-full px-2.5 py-1">
                  Installed
                </Badge>
                {selectedItem.extension && (
                  <Badge variant="outline" className="rounded-full px-2.5 py-1">
                    .{selectedItem.extension.toLowerCase()}
                  </Badge>
                )}
              </div>
            </div>

            <div className="mt-3 space-y-1">
              <div className="text-sm font-semibold">{selectedItem.name}</div>
              <div className="break-all text-xs font-mono text-muted-foreground">
                {selectedItem.raw}
              </div>
            </div>

            <div className="mt-4 space-y-2 text-xs">
              <DetailRow label="Folder" value={selectedItem.folder || "Root"} />
              <DetailRow label="File" value={selectedItem.basename || selectedItem.raw} />
              <DetailRow label="Type" value={activeCategory?.label || "Item"} />
              <DetailRow label="Extension" value={selectedItem.extension || "n/a"} />
            </div>

            <div className="mt-4 flex gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-8 rounded-xl px-3"
                onClick={onCopy}
              >
                <Copy className="mr-1.5 h-3.5 w-3.5" />
                Copy name
              </Button>
            </div>
          </>
        ) : (
          <EmptyState message="Select an item to inspect it." />
        )}
      </div>
    </div>
  );
};

const LoraDetailPane: React.FC<{
  selectedItem: LoraCatalogItem | null;
  detail: LoraCatalogDetail | null;
  loadingDetail: boolean;
  previewUrl: string | null;
  previewMediaType: string | null;
  discoveredRoots: string[];
  onCopy: () => void;
  compact?: boolean;
}> = ({
  selectedItem,
  detail,
  loadingDetail,
  previewUrl,
  previewMediaType,
  discoveredRoots,
  onCopy,
  compact = false,
}) => {
  const description = detail?.description || selectedItem?.description || null;
  const stats = detail?.stats;
  const showcaseImages = (detail?.source_images || []).filter((image) => image?.url);
  const heroShowcase = showcaseImages[0] ?? null;
  const resolvedPreviewMediaType =
    previewMediaType || selectedItem?.preview_media_type || null;
  const isVideoPreview = resolvedPreviewMediaType?.startsWith("video/") ?? false;
  const heroLabel = previewUrl
    ? isVideoPreview
      ? "Local video preview"
      : "Local image preview"
    : heroShowcase?.url
      ? "Remote showcase"
      : "Preview";

  return (
    <div
      className={`flex min-h-0 flex-col rounded-2xl border border-border bg-background p-3 shadow-sm ${
        compact ? "mt-3" : ""
      }`}
    >
      {!selectedItem ? (
        <EmptyState message="Select a LoRA to inspect its metadata and preview." />
      ) : (
        <ScrollArea className="h-full">
          <div className="space-y-3 pr-2">
            <div className="overflow-hidden rounded-2xl border border-border bg-card">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2.5">
                <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
                  {isVideoPreview ? (
                    <Film className="h-3.5 w-3.5" />
                  ) : (
                    <FileImage className="h-3.5 w-3.5" />
                  )}
                  {heroLabel}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedItem.has_preview && (
                    <Badge variant="secondary" className="rounded-full px-2 py-0.5">
                      {isVideoPreview ? "video" : "sidecar"}
                    </Badge>
                  )}
                  {showcaseImages.length > 0 && (
                    <Badge variant="outline" className="rounded-full px-2 py-0.5">
                      {showcaseImages.length} showcase
                    </Badge>
                  )}
                </div>
              </div>
              {previewUrl ? (
                <div
                  className={`flex items-center justify-center bg-background ${
                    compact ? "min-h-[260px]" : "min-h-[340px]"
                  }`}
                >
                  {isVideoPreview ? (
                    <video
                      src={previewUrl}
                      controls
                      muted
                      loop
                      playsInline
                      preload="metadata"
                      className="max-h-[520px] w-full bg-background object-contain"
                    />
                  ) : (
                    <img
                      src={previewUrl}
                      alt={selectedItem.display_name}
                      className="max-h-[520px] w-full object-contain"
                    />
                  )}
                </div>
              ) : heroShowcase?.url ? (
                <div
                  className={`flex items-center justify-center bg-background ${
                    compact ? "min-h-[260px]" : "min-h-[340px]"
                  }`}
                >
                  <img
                    src={heroShowcase.url}
                    alt={`${selectedItem.display_name} showcase`}
                    loading="lazy"
                    className="max-h-[520px] w-full object-contain"
                  />
                </div>
              ) : (
                <div
                  className={`flex items-center justify-center ${
                    compact ? "min-h-[260px]" : "min-h-[340px]"
                  }`}
                >
                  <div className="text-center">
                    <FileImage className="mx-auto h-8 w-8 text-muted-foreground" />
                    <div className="mt-2 text-xs text-muted-foreground">
                      {selectedItem.has_preview ? "Loading preview..." : "No local preview"}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-1">
              <div className="text-lg font-semibold leading-tight">
                {selectedItem.display_name}
              </div>
              <div className="break-all text-xs font-mono text-muted-foreground">
                {selectedItem.raw}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {selectedItem.base_model && (
                <Badge variant="outline" className="rounded-full px-2.5 py-1">
                  {selectedItem.base_model}
                </Badge>
              )}
              {selectedItem.has_metadata && (
                <Badge variant="secondary" className="rounded-full px-2.5 py-1">
                  metadata
                </Badge>
              )}
              {selectedItem.from_civitai && (
                <Badge variant="outline" className="rounded-full px-2.5 py-1">
                  Civitai
                </Badge>
              )}
              {selectedItem.favorite && (
                <Badge variant="outline" className="rounded-full px-2.5 py-1">
                  favorite
                </Badge>
              )}
              {selectedItem.exclude && (
                <Badge variant="outline" className="rounded-full px-2.5 py-1">
                  excluded
                </Badge>
              )}
            </div>

            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-8 rounded-xl px-3"
                onClick={onCopy}
              >
                <Copy className="mr-1.5 h-3.5 w-3.5" />
                Copy name
              </Button>
              {detail?.download_url && (
                <Badge variant="outline" className="rounded-full px-2.5 py-1">
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                  download available
                </Badge>
              )}
            </div>

            <div className="space-y-2 text-xs">
              <DetailRow label="Folder" value={selectedItem.folder || "Root"} />
              <DetailRow label="File" value={selectedItem.file_name} />
              <DetailRow label="Size" value={formatBytes(selectedItem.size)} />
              <DetailRow label="Modified" value={formatDateTime(selectedItem.modified)} />
              <DetailRow
                label="Preview"
                value={
                  selectedItem.has_preview
                    ? isVideoPreview
                      ? "local video"
                      : "local image"
                    : showcaseImages.length > 0
                      ? "remote showcase"
                      : "none"
                }
              />
              <DetailRow
                label="Metadata source"
                value={selectedItem.metadata_source || "filesystem enum"}
              />
              <DetailRow label="Creator" value={selectedItem.creator_name || "n/a"} />
            </div>

            {stats && (
              <div className="grid grid-cols-2 gap-2 text-xs">
                <StatCard label="Downloads" value={String(stats.downloads ?? "n/a")} />
                <StatCard label="Rating" value={String(stats.rating ?? "n/a")} />
                <StatCard label="Ratings" value={String(stats.ratings ?? "n/a")} />
                <StatCard label="Thumbs Up" value={String(stats.thumbs_up ?? "n/a")} />
              </div>
            )}

            {description && (
              <div className="rounded-xl border border-border bg-muted px-3 py-3">
                <div className="mb-1 flex items-center gap-2 text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
                  <FileText className="h-3.5 w-3.5" />
                  Description
                </div>
                <div className="text-sm leading-6">{description}</div>
              </div>
            )}

            {detail?.trained_words && detail.trained_words.length > 0 && (
              <div className="rounded-xl border border-border bg-muted px-3 py-3">
                <div className="mb-2 text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
                  Trained Words
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {detail.trained_words.map((word) => (
                    <Badge key={word} variant="outline" className="rounded-full px-2 py-0.5">
                      {word}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {detail?.files && detail.files.length > 0 && (
              <div className="rounded-xl border border-border bg-muted px-3 py-3">
                <div className="mb-2 text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
                  Remote Files
                </div>
                <div className="space-y-2 text-xs">
                  {detail.files.map((file) => (
                    <DetailRow
                      key={`${file.name}:${file.type}`}
                      label={file.type || "File"}
                      value={file.name || "unnamed"}
                    />
                  ))}
                </div>
              </div>
            )}

            {detail?.source_images && detail.source_images.length > 0 && (
              <div className="rounded-xl border border-border bg-muted px-3 py-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
                    Showcase
                  </div>
                  <Badge variant="outline" className="rounded-full px-2 py-0.5">
                    {detail.source_images.length} remote
                  </Badge>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {detail.source_images.slice(0, compact ? 2 : 4).map((image, index) => (
                    <a
                      key={`${image.url || "showcase"}:${index}`}
                      href={image.url || undefined}
                      target="_blank"
                      rel="noreferrer"
                      className="overflow-hidden rounded-xl border border-border bg-background transition hover:bg-card"
                    >
                      <div className="flex min-h-[140px] items-center justify-center bg-card">
                        {image.url ? (
                          <img
                            src={image.url}
                            alt={`${selectedItem.display_name} showcase ${index + 1}`}
                            loading="lazy"
                            className="max-h-[220px] w-full object-contain"
                          />
                        ) : (
                          <FileImage className="h-6 w-6 text-muted-foreground" />
                        )}
                      </div>
                      <div className="space-y-1 px-3 py-2.5 text-xs">
                        <div className="flex flex-wrap gap-1.5">
                          {image.width && image.height && (
                            <Badge variant="outline" className="rounded-full px-2 py-0.5">
                              {image.width} x {image.height}
                            </Badge>
                          )}
                          {typeof image.nsfw_level === "number" && (
                            <Badge variant="outline" className="rounded-full px-2 py-0.5">
                              NSFW {image.nsfw_level}
                            </Badge>
                          )}
                        </div>
                        {trimText(image.prompt, 120) && (
                          <div className="leading-5 text-muted-foreground">
                            {trimText(image.prompt, 120)}
                          </div>
                        )}
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {discoveredRoots.length > 0 && (
              <div className="rounded-xl border border-dashed border-border bg-muted px-3 py-3">
                <div className="mb-2 text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
                  Metadata Roots
                </div>
                <div className="space-y-1 text-[11px] leading-5 text-muted-foreground">
                  {discoveredRoots.slice(0, 6).map((root) => (
                    <div key={root} className="break-all font-mono">
                      {root}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {loadingDetail && !detail && (
              <div className="rounded-xl border border-dashed border-border bg-muted px-3 py-3 text-xs text-muted-foreground">
                Loading LoRA metadata...
              </div>
            )}
          </div>
        </ScrollArea>
      )}
    </div>
  );
};

const FolderTreeNode: React.FC<{
  node: FolderNode;
  activePath: string;
  onSelect: (path: string) => void;
  depth: number;
}> = ({ node, activePath, onSelect, depth }) => {
  const isRoot = node.path === "";
  const isActive = activePath === node.path;
  const isAncestor =
    !isRoot && (activePath === node.path || activePath.startsWith(`${node.path}/`));
  const isExpanded = isRoot || isAncestor;
  const Icon = isExpanded && node.children.length > 0 ? FolderOpen : Folder;

  return (
    <div>
      <button
        type="button"
        onClick={() => onSelect(node.path)}
        className={`flex w-full items-center justify-between rounded-xl px-2 py-2 text-left text-sm transition ${
          isActive ? "bg-muted font-medium" : "hover:bg-muted"
        }`}
        style={{ paddingLeft: depth * 12 + 8 }}
      >
        <span className="flex min-w-0 items-center gap-2">
          <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{isRoot ? "All LoRAs" : node.name}</span>
        </span>
        <Badge variant="outline" className="rounded-full px-2 py-0.5">
          {node.totalCount}
        </Badge>
      </button>
      {isExpanded &&
        node.children.map((child) => (
          <FolderTreeNode
            key={child.path}
            node={child}
            activePath={activePath}
            onSelect={onSelect}
            depth={depth + 1}
          />
        ))}
    </div>
  );
};

const DetailRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex items-start justify-between gap-3 rounded-xl border border-border bg-muted px-3 py-2">
    <span className="shrink-0 text-muted-foreground">{label}</span>
    <span className="text-right font-mono text-[11px] leading-5">{value}</span>
  </div>
);

const StatCard: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="rounded-xl border border-border bg-muted px-3 py-3">
    <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
      {label}
    </div>
    <div className="mt-1 text-sm font-semibold">{value}</div>
  </div>
);

const EmptyState: React.FC<{ message: string }> = ({ message }) => (
  <div className="flex h-full min-h-[220px] items-center justify-center rounded-2xl border border-dashed border-border bg-muted px-6 text-center text-sm text-muted-foreground">
    {message}
  </div>
);
