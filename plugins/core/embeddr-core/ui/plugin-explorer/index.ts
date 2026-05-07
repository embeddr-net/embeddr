/**
 * Plugin Explorer — barrel export.
 */
export { PluginExplorer } from "./PluginExplorer";
export { PluginFilterSidebar } from "./PluginFilters";
export { PluginTable } from "./PluginTable";
export { PluginDetail } from "./PluginDetail";
export { usePluginData, filterAndSort } from "./use-plugin-data";
export type {
  PluginEntry,
  PluginFilters,
  PluginSource,
  PluginStatus,
  PluginTier,
  SortConfig,
  SortField,
  SortDirection,
  PanelInfo,
  PageInfo,
  ActionInfo,
} from "./types";
export { DEFAULT_FILTERS } from "./types";
