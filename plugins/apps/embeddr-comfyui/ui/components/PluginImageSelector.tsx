import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from "@embeddr/react-ui/ui";
import { Button } from "@embeddr/react-ui/ui";
import { Input } from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import { Image as ImageIcon, Search, Check, Loader2, Eye, X } from "lucide-react";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";

interface PluginImageSelectorProps {
  api: EmbeddrAPI;
  value: string;
  onChange: (val: string) => void;
  label?: string;
}

interface ArtifactItem {
  id: string;
  type_name: string;
  base_type_name?: string;
  created_at?: string;
  metadata_json?: Record<string, any>;
}

type SearchDefaults = {
  text_provider?: string;
  similar_provider?: string;
};

type SimilarTarget = {
  id: string;
  label?: string;
};

const normalizeArtifactItems = (items: Array<any>): ArtifactItem[] =>
  items
    .filter((item) => item && item.id !== undefined && item.id !== null)
    .map((item) => ({
      ...item,
      id: String(item.id),
    }));

export const PluginImageSelector: React.FC<PluginImageSelectorProps> = ({
  api,
  value,
  onChange,
  label,
}) => {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<ArtifactItem[]>([]);
  const [query, setQuery] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [defaults, setDefaults] = useState<SearchDefaults>({
    text_provider: "search.text",
    similar_provider: "search.similar",
  });
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [selectedId, setSelectedId] = useState<string>(value || "");
  const [similarTarget, setSimilarTarget] = useState<SimilarTarget | null>(null);
  const offsetRef = useRef(0);
  const requestIdRef = useRef(0);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  const pageSize = 36;

  const loadDefaults = useCallback(async () => {
    try {
      const out = await api.lotus.invoke("embeddr-core.config.get", {
        plugin_name: "embeddr-core",
        config_id: "embeddr-core.search.config",
        scope: "global",
        scope_id: null,
        include_capability: false,
      });
      setDefaults(out?.value || {});
    } catch {
      setDefaults({});
    }
  }, [api]);

  const mode = useMemo(() => {
    if (similarTarget) return "similar" as const;
    if (activeQuery) return "search" as const;
    return "browse" as const;
  }, [activeQuery, similarTarget]);

  const mergeItems = useCallback((incoming: ArtifactItem[], reset: boolean) => {
    setItems((prev) => {
      const merged = reset ? [] : prev;
      const seen = new Set(merged.map((item) => item.id));
      const next = reset ? [] : [...merged];
      for (const item of incoming) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        next.push(item);
      }
      return next;
    });
  }, []);

  const fetchPage = useCallback(
    async (reset = false) => {
      if (!open) return;
      const listArtifacts = api.artifacts?.list;
      if (!listArtifacts) return;
      const requestId = ++requestIdRef.current;
      if (reset) {
        viewportRef.current?.scrollTo({ top: 0 });
        offsetRef.current = 0;
        setHasMore(true);
        setItems([]);
        setLoading(true);
      } else {
        setLoadingMore(true);
      }

      try {
        if (mode === "similar" && similarTarget) {
          const provider = defaults.similar_provider || "search.similar";
          const searchOut = await api.lotus.invoke(provider, {
            artifact_id: similarTarget.id,
            limit: pageSize,
            offset: offsetRef.current,
            skip: offsetRef.current,
          });
          const ids = (searchOut?.items || [])
            .map((item: any) => item?.id ?? item?.artifact_id)
            .filter((id: unknown) => id !== undefined && id !== null)
            .map((id: string | number) => String(id));
          if (!ids.length) {
            if (requestId === requestIdRef.current) {
              setHasMore(false);
              if (reset) setItems([]);
            }
            return;
          }
          const listed = await listArtifacts({
            ids,
            media_type: "image",
            limit: ids.length,
          });
          const byId = new Map(
            normalizeArtifactItems(listed.items || []).map((item) => [
              item.id,
              item,
            ]),
          );
          const ordered = ids
            .map((id) => byId.get(id))
            .filter((item): item is ArtifactItem => Boolean(item));

          if (requestId === requestIdRef.current) {
            mergeItems(ordered, reset);
            offsetRef.current += ids.length;
            const total =
              typeof searchOut?.count === "number"
                ? searchOut.count
                : typeof searchOut?.total === "number"
                  ? searchOut.total
                  : undefined;
            setHasMore(
              typeof total === "number"
                ? offsetRef.current < total
                : ids.length === pageSize,
            );
          }
          return;
        }

        if (mode === "search" && activeQuery) {
          const provider = defaults.text_provider || "search.text";
          const searchOut = await api.lotus.invoke(provider, {
            query: activeQuery,
            limit: pageSize,
            offset: offsetRef.current,
            skip: offsetRef.current,
          });
          const ids = (searchOut?.items || [])
            .map((item: any) => item?.id ?? item?.artifact_id)
            .filter((id: unknown) => id !== undefined && id !== null)
            .map((id: string | number) => String(id));
          if (!ids.length) {
            if (requestId === requestIdRef.current) {
              setHasMore(false);
              if (reset) setItems([]);
            }
            return;
          }
          const listed = await listArtifacts({
            ids,
            media_type: "image",
            limit: ids.length,
          });
          const byId = new Map(
            normalizeArtifactItems(listed.items || []).map((item) => [
              item.id,
              item,
            ]),
          );
          const ordered = ids
            .map((id) => byId.get(id))
            .filter((item): item is ArtifactItem => Boolean(item));

          if (requestId === requestIdRef.current) {
            mergeItems(ordered, reset);
            offsetRef.current += ids.length;
            const total =
              typeof searchOut?.count === "number"
                ? searchOut.count
                : typeof searchOut?.total === "number"
                  ? searchOut.total
                  : undefined;
            setHasMore(
              typeof total === "number"
                ? offsetRef.current < total
                : ids.length === pageSize,
            );
          }
          return;
        }

        const listed = await listArtifacts({
          limit: pageSize,
          offset: offsetRef.current,
          media_type: "image",
          sort: "new",
        });
        const nextItems = normalizeArtifactItems(
          Array.isArray(listed.items) ? listed.items : [],
        );
        if (requestId === requestIdRef.current) {
          mergeItems(nextItems, reset);
          offsetRef.current += nextItems.length;
          const total =
            typeof listed.count === "number" ? listed.count : undefined;
          setHasMore(
            typeof total === "number"
              ? offsetRef.current < total
              : nextItems.length === pageSize,
          );
        }
      } catch (e) {
        console.error("Failed to fetch images", e);
      } finally {
        if (requestId === requestIdRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [activeQuery, api, defaults.similar_provider, defaults.text_provider, mergeItems, mode, open, similarTarget],
  );

  useEffect(() => {
    if (open) {
      void loadDefaults();
    }
  }, [loadDefaults, open]);

  useEffect(() => {
    if (!open) return;
    void fetchPage(true);
  }, [fetchPage, open]);

  useEffect(() => {
    setSelectedId(value || "");
  }, [value]);

  useEffect(() => {
    if (!items.length) return;
    setSelectedId((current) =>
      current && items.some((item) => item.id === current)
        ? current
        : items[0].id,
    );
  }, [items]);

  useEffect(() => {
    if (!open || !sentinelRef.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry?.isIntersecting && hasMore && !loadingMore && !loading) {
          void fetchPage(false);
        }
      },
      {
        root: viewportRef.current ?? null,
        rootMargin: "240px",
        threshold: 0,
      },
    );
    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [fetchPage, hasMore, loading, loadingMore, open]);

  const handleSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setActiveQuery(query.trim());
    setSimilarTarget(null);
  };

  const clearSearch = () => {
    setQuery("");
    setActiveQuery("");
    setSimilarTarget(null);
  };

  const handleSelect = (item: ArtifactItem) => {
    onChange(item.id);
    setOpen(false);
  };

  const getThumbnailUrl = (item: ArtifactItem) => {
    return api.artifacts.getContentUrl(item.id);
  };

  const activeItem = useMemo(
    () => items.find((item) => item.id === selectedId) || null,
    [items, selectedId],
  );

  const activeLabel =
    activeItem?.metadata_json?.name ||
    activeItem?.metadata_json?.filename ||
    activeItem?.id ||
    value;

  const statusMeta = useMemo(() => {
    if (similarTarget) {
      return {
        label: `Similar to ${similarTarget.label || similarTarget.id}`,
        provider: defaults.similar_provider || "search.similar",
      };
    }
    if (activeQuery) {
      return {
        label: `Searching "${activeQuery}"`,
        provider: defaults.text_provider || "search.text",
      };
    }
    return { label: "Recent images", provider: null };
  }, [activeQuery, defaults.similar_provider, defaults.text_provider, similarTarget]);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2 w-full">
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={label || "Artifact ID..."}
          className="font-mono text-xs"
        />
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button variant="outline" size="icon" title="Choose Image">
              <ImageIcon className="w-4 h-4" />
            </Button>
          </DialogTrigger>
          <DialogContent className="flex h-[80vh] max-w-6xl flex-col overflow-hidden p-0">
            <DialogHeader className="border-b px-4 py-4">
              <DialogTitle>Select Image</DialogTitle>
              <DialogDescription>
                Choose an input image for the workflow.
              </DialogDescription>
              <form onSubmit={handleSearchSubmit} className="mt-2 flex gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Semantic search images..."
                    className="pl-8"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  {(activeQuery || similarTarget || query) && (
                    <Button
                      variant="ghost"
                      size="icon"
                      type="button"
                      className="absolute right-1 top-1 h-8 w-8"
                      onClick={clearSearch}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  )}
                </div>
                <Button variant="secondary" type="submit">
                  Search
                </Button>
                <Button variant="outline" type="button" onClick={() => void fetchPage(true)}>
                  Refresh
                </Button>
              </form>
            </DialogHeader>

            <div className="grid min-h-0 flex-1 gap-0 md:grid-cols-[minmax(0,1fr)_280px]">
              <div className="min-h-0 border-r">
                <div className="flex items-center justify-between gap-2 border-b bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
                  <span className="truncate">{statusMeta.label}</span>
                  {statusMeta.provider && (
                    <span className="shrink-0 rounded bg-muted px-2 py-0.5 text-[10px] uppercase tracking-wide">
                      {statusMeta.provider}
                    </span>
                  )}
                </div>
                <ScrollArea className="h-full" viewportRef={viewportRef}>
                  {loading && items.length === 0 ? (
                    <div className="flex h-40 items-center justify-center">
                      <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-3 p-4 sm:grid-cols-4 lg:grid-cols-5">
                      {items.map((item) => {
                        const isSelected = item.id === selectedId;
                        const isApplied = item.id === value;
                        const itemLabel =
                          item.metadata_json?.name ||
                          item.metadata_json?.filename ||
                          item.id;
                        return (
                          <div
                            key={item.id}
                            className={[
                              "group relative aspect-square cursor-pointer overflow-hidden rounded-lg border bg-muted/20",
                              isSelected
                                ? "border-primary shadow-sm"
                                : "border-border/60 hover:border-primary/50",
                            ].join(" ")}
                            onClick={() => setSelectedId(item.id)}
                            onDoubleClick={() => handleSelect(item)}
                          >
                            <img
                              src={getThumbnailUrl(item)}
                              alt={itemLabel}
                              className="h-full w-full object-contain transition-transform group-hover:scale-[1.02]"
                              loading="lazy"
                              onError={(e) => {
                                (e.target as HTMLImageElement).src =
                                  "https://placehold.co/200?text=No+Thumb";
                              }}
                            />
                            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent p-2">
                              <div className="truncate text-[11px] text-white">
                                {itemLabel}
                              </div>
                            </div>
                            <div className="absolute right-1 top-1 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                              <Button
                                variant="secondary"
                                size="icon"
                                className="h-7 w-7 bg-background/85"
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setQuery("");
                                  setActiveQuery("");
                                  setSimilarTarget({
                                    id: item.id,
                                    label: itemLabel,
                                  });
                                }}
                                title="Find similar images"
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                            {isApplied && (
                              <div className="absolute bottom-2 right-2 rounded-full bg-primary p-1 text-primary-foreground shadow">
                                <Check className="h-3.5 w-3.5" />
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {!loading && !items.length && (
                        <div className="col-span-full py-10 text-center text-sm text-muted-foreground">
                          No images found.
                        </div>
                      )}
                      {loadingMore && (
                        <div className="col-span-full py-4 text-center text-xs text-muted-foreground">
                          Loading more…
                        </div>
                      )}
                      <div ref={sentinelRef} className="col-span-full h-1" />
                    </div>
                  )}
                </ScrollArea>
              </div>

              <div className="flex min-h-0 flex-col bg-card/30">
                <div className="border-b px-4 py-3">
                  <div className="text-sm font-medium">Selection</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    Review the current image before applying it to the workflow.
                  </div>
                </div>
                <div className="flex flex-1 flex-col gap-4 p-4">
                  <div className="flex aspect-square items-center justify-center overflow-hidden rounded-lg border bg-muted/20">
                    {activeItem ? (
                      <img
                        src={getThumbnailUrl(activeItem)}
                        alt={activeLabel || activeItem.id}
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <div className="text-center text-sm text-muted-foreground">
                        Select an image to preview it here.
                      </div>
                    )}
                  </div>
                  <div className="space-y-2 text-xs">
                    <div className="font-medium text-foreground">
                      {activeLabel || "No image selected"}
                    </div>
                    <div className="rounded-md border bg-muted/20 p-2 font-mono text-[11px] text-muted-foreground">
                      {activeItem?.id || value || "No artifact selected"}
                    </div>
                    <div className="text-muted-foreground">
                      {similarTarget
                        ? "Similar-image mode uses the current item as the search anchor."
                        : activeQuery
                          ? "Semantic search is enabled for this selector."
                          : "Browse recent imported images and choose one for this input."}
                    </div>
                  </div>
                </div>
                <DialogFooter className="border-t px-4 py-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    disabled={!activeItem}
                    onClick={() => activeItem && handleSelect(activeItem)}
                  >
                    Use selected image
                  </Button>
                </DialogFooter>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>
      {value && (
        <div className="flex items-center gap-2 p-2 border rounded bg-muted/20">
          <div className="w-8 h-8 rounded overflow-hidden bg-background">
            <img
              src={api.artifacts.getContentUrl(value)}
              className="w-full h-full object-cover"
            />
          </div>
          <div className="text-xs text-muted-foreground font-mono truncate flex-1">
            {value}
          </div>
        </div>
      )}
    </div>
  );
};
