/**
 * PluginFilters — left sidebar for filtering the plugin table.
 *
 * Compact, collapsible sections for: search, authors, tags, status,
 * source, tier, category, frontend toggle.
 */
import React, { useState } from "react";
import {
  Button,
  Badge,
  Input,
  ScrollArea,
} from "@embeddr/react-ui/ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@embeddr/react-ui/ui";
import { Separator } from "@embeddr/react-ui/ui";
import {
  Search,
  X,
  Filter,
  RotateCcw,
  ChevronDown,
  ChevronRight,
  Monitor,
  Box,
  Tag,
  User,
  Layers,
  Shield,
  Radio,
} from "lucide-react";
import type { PluginFilters as Filters } from "./types";
import { DEFAULT_FILTERS } from "./types";

interface PluginFilterSidebarProps {
  filters: Filters;
  onChange: (f: Filters) => void;
  facets: {
    authors: string[];
    tags: string[];
    categories: string[];
  };
  totalCount: number;
  filteredCount: number;
}

/* ── Collapsible section ── */
const Section: React.FC<{
  label: string;
  icon: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}> = ({ label, icon, defaultOpen = true, children }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <button
        className="flex items-center gap-1.5 w-full text-[10px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground transition-colors py-1"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? (
          <ChevronDown className="w-3 h-3" />
        ) : (
          <ChevronRight className="w-3 h-3" />
        )}
        {icon}
        {label}
      </button>
      {open && <div className="mt-1 space-y-1">{children}</div>}
    </div>
  );
};

/* ── Tag chip (selectable) ── */
const FilterChip: React.FC<{
  label: string;
  active: boolean;
  onClick: () => void;
  count?: number;
}> = ({ label, active, onClick, count }) => (
  <button
    onClick={onClick}
    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] transition-colors border ${
      active
        ? "bg-primary text-primary-foreground border-primary"
        : "bg-muted/30 text-muted-foreground border-border/50 hover:bg-muted/60"
    }`}
  >
    <span className="truncate max-w-[80px]">{label}</span>
    {count !== undefined && (
      <span className="opacity-60 text-[9px]">{count}</span>
    )}
  </button>
);

export const PluginFilterSidebar: React.FC<PluginFilterSidebarProps> = ({
  filters,
  onChange,
  facets,
  totalCount,
  filteredCount,
}) => {
  const isDefault =
    JSON.stringify(filters) === JSON.stringify(DEFAULT_FILTERS);

  const update = (partial: Partial<Filters>) =>
    onChange({ ...filters, ...partial });

  const toggleArrayItem = (
    key: "authors" | "tags",
    value: string,
  ) => {
    const arr = filters[key];
    const next = arr.includes(value)
      ? arr.filter((v) => v !== value)
      : [...arr, value];
    update({ [key]: next });
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="px-3 py-2 border-b border-border shrink-0">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <Filter className="w-3 h-3" />
            Filters
          </div>
          <div className="flex items-center gap-1">
            <span className="text-[10px] text-muted-foreground">
              {filteredCount}/{totalCount}
            </span>
            {!isDefault && (
              <Button
                variant="ghost"
                size="sm"
                className="h-5 w-5 p-0"
                onClick={() => onChange({ ...DEFAULT_FILTERS })}
                title="Reset filters"
              >
                <RotateCcw className="w-3 h-3" />
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Search */}
      <div className="px-3 py-2 border-b border-border/50 shrink-0">
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
          <Input
            value={filters.search}
            onChange={(e) => update({ search: e.target.value })}
            placeholder="Search plugins..."
            className="h-7 pl-6 text-xs"
          />
          {filters.search && (
            <button
              onClick={() => update({ search: "" })}
              className="absolute right-2 top-1/2 -translate-y-1/2"
            >
              <X className="w-3 h-3 text-muted-foreground hover:text-foreground" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable filter sections */}
      <ScrollArea className="flex-1 min-h-0" type="always">
        <div className="px-3 py-2 space-y-3">
          {/* Status */}
          <Section
            label="Status"
            icon={<Radio className="w-3 h-3" />}
          >
            <div className="flex flex-wrap gap-1">
              {(["all", "loaded", "available", "error"] as const).map((s) => (
                <FilterChip
                  key={s}
                  label={s === "all" ? "All" : s.charAt(0).toUpperCase() + s.slice(1)}
                  active={filters.status === s}
                  onClick={() =>
                    update({ status: s as any })
                  }
                />
              ))}
            </div>
          </Section>

          {/* Source */}
          <Section
            label="Source"
            icon={<Monitor className="w-3 h-3" />}
          >
            <div className="flex flex-wrap gap-1">
              {(["all", "installed", "registry"] as const).map((s) => (
                <FilterChip
                  key={s}
                  label={s === "all" ? "All" : s.charAt(0).toUpperCase() + s.slice(1)}
                  active={filters.source === s}
                  onClick={() => update({ source: s as any })}
                />
              ))}
            </div>
          </Section>

          {/* Tier */}
          <Section
            label="Tier"
            icon={<Shield className="w-3 h-3" />}
          >
            <div className="flex flex-wrap gap-1">
              {(
                ["all", "production", "active", "experimental"] as const
              ).map((t) => (
                <FilterChip
                  key={t}
                  label={
                    t === "all"
                      ? "All"
                      : t.charAt(0).toUpperCase() + t.slice(1)
                  }
                  active={filters.tier === t}
                  onClick={() => update({ tier: t as any })}
                />
              ))}
            </div>
          </Section>

          {/* Category */}
          {facets.categories.length > 0 && (
            <Section
              label="Category"
              icon={<Layers className="w-3 h-3" />}
            >
              <div className="flex flex-wrap gap-1">
                <FilterChip
                  label="All"
                  active={filters.category === "all"}
                  onClick={() => update({ category: "all" })}
                />
                {facets.categories.map((c) => (
                  <FilterChip
                    key={c}
                    label={c}
                    active={filters.category === c}
                    onClick={() => update({ category: c })}
                  />
                ))}
              </div>
            </Section>
          )}

          <Separator className="my-1" />

          {/* Authors */}
          {facets.authors.length > 0 && (
            <Section
              label="Authors"
              icon={<User className="w-3 h-3" />}
              defaultOpen={false}
            >
              <div className="flex flex-wrap gap-1 max-h-[120px] overflow-y-auto">
                {facets.authors.map((a) => (
                  <FilterChip
                    key={a}
                    label={a}
                    active={filters.authors.includes(a)}
                    onClick={() => toggleArrayItem("authors", a)}
                  />
                ))}
              </div>
            </Section>
          )}

          {/* Tags */}
          {facets.tags.length > 0 && (
            <Section
              label="Tags"
              icon={<Tag className="w-3 h-3" />}
              defaultOpen={false}
            >
              <div className="flex flex-wrap gap-1 max-h-[140px] overflow-y-auto">
                {facets.tags.map((t) => (
                  <FilterChip
                    key={t}
                    label={t}
                    active={filters.tags.includes(t)}
                    onClick={() => toggleArrayItem("tags", t)}
                  />
                ))}
              </div>
            </Section>
          )}

          <Separator className="my-1" />

          {/* Frontend toggle */}
          <Section
            label="Features"
            icon={<Box className="w-3 h-3" />}
            defaultOpen={false}
          >
            <div className="flex flex-wrap gap-1">
              <FilterChip
                label="Any"
                active={filters.hasFrontend === null}
                onClick={() => update({ hasFrontend: null })}
              />
              <FilterChip
                label="Has UI"
                active={filters.hasFrontend === true}
                onClick={() => update({ hasFrontend: true })}
              />
              <FilterChip
                label="Backend only"
                active={filters.hasFrontend === false}
                onClick={() => update({ hasFrontend: false })}
              />
            </div>
          </Section>
        </div>
      </ScrollArea>
    </div>
  );
};
