export * from "./config";
export * from "./logger";
export * from "./fetch";
export * from "./url";
export * from "./theme-packs";
export * from "./embeddr-client";
export * from "./websocket";
export * from "./security";
export * from "./system";
export * from "./oauth";
export { EmbeddrApiClient, createEmbeddrApi } from "./embeddr-api-client";
export type { EmbeddrApiClientOptions } from "./embeddr-api-client";

// Canonical types — re-exported from embeddr-api-types.
// Types that also exist in security.ts / system.ts are excluded here
// to avoid ambiguity. Import directly from "./embeddr-api-types" if needed.
export type {
  // Response envelopes
  PaginatedResponse,
  OkResponse,
  ErrorResponse,
  ErrorCode,
  // Artifacts
  Artifact,
  ArtifactCreateRequest,
  ArtifactUpdateRequest,
  ArtifactEmbedding,
  ArtifactAnnotation,
  ArtifactFeatureRef,
  LineageResponse,
  // Relations & Graph
  ArtifactRelation,
  RelationCreateRequest,
  RelationCreateInput,
  RelationUpdateRequest,
  RelationTypeInfo,
  GraphNode,
  GraphEdge,
  GraphQueryResponse,
  GraphQueryRequest,
  GraphQueryFilters,
  // Executions
  ArtifactExecution,
  ExecutionCreateRequest,
  ArtifactExecutionEvent,
  // Lotus
  LotusCapability,
  LotusQueryResponse,
  LotusResult,
  LotusDispatchResponse,
  // Collections
  CollectionResponse,
  ScannerTypeInfo,
  // Plugins
  PluginInfo,
  PluginAction,
  PluginPanel,
  PluginDock,
  PluginPage,
  PluginWidget,
  PluginFrontendAction,
  // System
  SystemInfo,
  // Workers
  WorkerInfo,
  // Workflows
  WorkflowRunRequest,
} from "./embeddr-api-types";
