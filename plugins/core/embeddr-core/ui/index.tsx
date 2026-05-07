// Core plugin — artifact browsing, detail viewing, media playback, system dashboard, pipelines
export { ArtifactBrowser } from "./panels/ArtifactBrowser";
export { ArtifactDetail } from "./panels/ArtifactDetail";
export { default as ComparePanel } from "./panels/ComparePanel";
export { default as LightboxPanel } from "./panels/LightboxPanel";
export { default as MediaFrame } from "./panels/MediaFrame";
export { SystemPanel } from "./panels/SystemPanel";
export { SystemPanel as ControlPanel } from "./panels/SystemPanel";
export { ExplorerPage } from "./panels/ExplorerPage";
export { PipelinesPanel } from "./panels/PipelinesPanel";
// PluginExplorer — three-panel plugin manager (filter / table / detail).
// Same component serves both panel and page registrations.
export { PluginExplorer } from "./plugin-explorer";
export { PluginExplorer as PluginExplorerPage } from "./plugin-explorer";
