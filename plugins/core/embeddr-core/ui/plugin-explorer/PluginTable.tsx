/**
 * PluginTable — compact tabular view of plugins.
 *
 * Columns: name+icon, version, category, tier, panels, actions, status, frontend.
 * Sortable headers. Compact rows. Click to select → detail panel.
 */
import React from "react";
import {
  Badge,
  ScrollArea,
} from "@embeddr/react-ui/ui";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@embeddr/react-ui/ui";
import {
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  PlugZap,
  Check,
  X,
  Monitor,
  Globe,
  CircleDot,
  User,
} from "lucide-react";
import type { PluginEntry, SortConfig, SortField } from "./types";

interface PluginTableProps {
  plugins: PluginEntry[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  sort: SortConfig;
  onSort: (sort: SortConfig) => void;
  logos: Record<string, string | null>;
}

/* ── Tier badge colors ── */
const tierColors: Record<string, string> = {
  production: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30",
  active: "bg-blue-500/15 text-blue-600 border-blue-500/30",
  experimental: "bg-amber-500/15 text-amber-600 border-amber-500/30",
  unknown: "bg-muted text-muted-foreground border-border",
};

/* ── Status indicator ── */
const statusColors: Record<string, string> = {
  loaded: "text-emerald-500",
  available: "text-blue-400",
  error: "text-red-500",
  disabled: "text-muted-foreground",
};

/* ── Sortable header ── */
const SortHeader: React.FC<{
  label: string;
  field: SortField;
  current: SortConfig;
  onSort: (sort: SortConfig) => void;
  className?: string;
}> = ({ label, field, current, onSort, className }) => {
  const isActive = current.field === field;
  const toggle = () => {
    if (isActive) {
      onSort({
        field,
        direction: current.direction === "asc" ? "desc" : "asc",
      });
    } else {
      onSort({ field, direction: "asc" });
    }
  };

  return (
    <TableHead className={className}>
      <button
        onClick={toggle}
        className="flex items-center gap-1 text-[10px] uppercase tracking-wider hover:text-foreground transition-colors"
      >
        {label}
        {isActive ? (
          current.direction === "asc" ? (
            <ArrowUp className="w-3 h-3" />
          ) : (
            <ArrowDown className="w-3 h-3" />
          )
        ) : (
          <ArrowUpDown className="w-2.5 h-2.5 opacity-40" />
        )}
      </button>
    </TableHead>
  );
};

export const PluginTable: React.FC<PluginTableProps> = ({
  plugins,
  selectedId,
  onSelect,
  sort,
  onSort,
  logos,
}) => {
  return (
    <div className="flex flex-col h-full">
      {/* Table header (fixed) */}
      <div className="border-b border-border bg-muted/20 shrink-0">
        <Table className="table-fixed w-full">
          <colgroup>
            <col className="w-[30%]" />
            <col className="w-[12%]" />
            <col className="w-[8%]" />
            <col className="w-[10%]" />
            <col className="w-[10%]" />
            <col className="w-[8%]" />
            <col className="w-[8%]" />
            <col className="w-[6%]" />
            <col className="w-[8%]" />
          </colgroup>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <SortHeader
                label="Plugin"
                field="name"
                current={sort}
                onSort={onSort}
                className="pl-3"
              />
              <SortHeader
                label="Author"
                field="author"
                current={sort}
                onSort={onSort}
              />
              <SortHeader
                label="Version"
                field="version"
                current={sort}
                onSort={onSort}
              />
              <SortHeader
                label="Category"
                field="category"
                current={sort}
                onSort={onSort}
              />
              <SortHeader
                label="Tier"
                field="tier"
                current={sort}
                onSort={onSort}
              />
              <SortHeader
                label="Panels"
                field="panelCount"
                current={sort}
                onSort={onSort}
                className="text-center"
              />
              <SortHeader
                label="Actions"
                field="actionCount"
                current={sort}
                onSort={onSort}
                className="text-center"
              />
              <TableHead className="text-center">
                <span className="text-[10px] uppercase tracking-wider">UI</span>
              </TableHead>
              <SortHeader
                label="Status"
                field="status"
                current={sort}
                onSort={onSort}
              />
            </TableRow>
          </TableHeader>
        </Table>
      </div>

      {/* Scrollable rows */}
      <ScrollArea className="flex-1 min-h-0" type="always">
        <Table className="table-fixed w-full">
          <colgroup>
            <col className="w-[30%]" />
            <col className="w-[12%]" />
            <col className="w-[8%]" />
            <col className="w-[10%]" />
            <col className="w-[10%]" />
            <col className="w-[8%]" />
            <col className="w-[8%]" />
            <col className="w-[6%]" />
            <col className="w-[8%]" />
          </colgroup>
          <TableBody>
            {plugins.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={9}
                  className="text-center text-xs text-muted-foreground py-8"
                >
                  No plugins match your filters.
                </TableCell>
              </TableRow>
            ) : (
              plugins.map((plugin) => {
                const isSelected = plugin.id === selectedId;
                const logoUrl = logos[plugin.id] || plugin.logoUrl;
                return (
                  <TableRow
                    key={plugin.id}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? "bg-accent/60"
                        : "hover:bg-accent/30"
                    }`}
                    onClick={() => onSelect(plugin.id)}
                  >
                    {/* Plugin name + logo */}
                    <TableCell className="py-1.5 pl-3 pr-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {logoUrl ? (
                          <img
                            src={logoUrl}
                            alt=""
                            className="h-4 w-4 rounded-sm object-contain shrink-0"
                          />
                        ) : (
                          <PlugZap className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate leading-tight">
                            {plugin.displayName || plugin.id}
                          </div>
                          <div className="text-[10px] text-muted-foreground truncate leading-tight">
                            {plugin.id}
                          </div>
                        </div>
                      </div>
                    </TableCell>

                    {/* Author */}
                    <TableCell className="py-1.5">
                      {plugin.author ? (
                        <div className="flex items-center gap-1 min-w-0">
                          <User className="w-2.5 h-2.5 text-muted-foreground shrink-0" />
                          <span className="text-[10px] text-muted-foreground truncate">
                            {plugin.author}
                          </span>
                        </div>
                      ) : (
                        <span className="text-[10px] text-muted-foreground/40">—</span>
                      )}
                    </TableCell>

                    {/* Version */}
                    <TableCell className="py-1.5">
                      <span className="text-[10px] font-mono text-muted-foreground">
                        {plugin.version}
                      </span>
                    </TableCell>

                    {/* Category */}
                    <TableCell className="py-1.5">
                      <Badge
                        variant="outline"
                        className="text-[9px] px-1.5 py-0 h-4 font-normal"
                      >
                        {plugin.category || "—"}
                      </Badge>
                    </TableCell>

                    {/* Tier */}
                    <TableCell className="py-1.5">
                      <span
                        className={`inline-flex items-center px-1.5 py-0 rounded text-[9px] border ${
                          tierColors[plugin.tier] || tierColors.unknown
                        }`}
                      >
                        {plugin.tier}
                      </span>
                    </TableCell>

                    {/* Panels count */}
                    <TableCell className="py-1.5 text-center">
                      <span className="text-[10px] text-muted-foreground">
                        {plugin.panelCount || "—"}
                      </span>
                    </TableCell>

                    {/* Actions count */}
                    <TableCell className="py-1.5 text-center">
                      <span className="text-[10px] text-muted-foreground">
                        {plugin.actionCount || "—"}
                      </span>
                    </TableCell>

                    {/* Has Frontend */}
                    <TableCell className="py-1.5 text-center">
                      {plugin.hasFrontend ? (
                        <Monitor className="w-3 h-3 text-emerald-500 inline-block" />
                      ) : (
                        <span className="text-[10px] text-muted-foreground/40">—</span>
                      )}
                    </TableCell>

                    {/* Status */}
                    <TableCell className="py-1.5">
                      <div className="flex items-center gap-1">
                        <CircleDot
                          className={`w-2.5 h-2.5 ${
                            statusColors[plugin.status] || statusColors.disabled
                          }`}
                        />
                        <span className="text-[10px] text-muted-foreground">
                          {plugin.status}
                        </span>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </ScrollArea>

      {/* Footer count */}
      <div className="px-3 py-1.5 border-t border-border bg-muted/20 shrink-0">
        <div className="flex items-center justify-between text-[10px] text-muted-foreground">
          <span>{plugins.length} plugins</span>
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <CircleDot className="w-2.5 h-2.5 text-emerald-500" />
              {plugins.filter((p) => p.status === "loaded").length} loaded
            </span>
            <span className="flex items-center gap-1">
              <Globe className="w-2.5 h-2.5 text-blue-400" />
              {plugins.filter((p) => p.source === "registry" || p.source === "both").length} registry
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
