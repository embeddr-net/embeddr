import { EmbeddrAPI } from "@embeddr/react-ui/types";

// --- Types ---

export interface LLMProviderConfig {
  id: string;
  name: string;
  kind: string;
  base_url: string;
  api_key: string;
  default_model: string;
  enabled: boolean;
  supports_tools: boolean;
  supports_streaming: boolean;
  max_context_tokens: number;
  extra_headers: Record<string, string>;
  extra_params: Record<string, unknown>;
}

export interface ProvidersResponse {
  data: LLMProviderConfig[];
  active_provider_id: string | null;
}

export interface SteeringLensInfo {
  name: string;
  enabled: boolean;
  strength: number;
  method: string;
  target_layer: number;
  projection: string;
  warmup_steps: number;
  decay_rate: number;
  decay_floor: number;
  max_norm_ratio: number;
  extra_layers: number[] | null;
}

export interface LLMContextPreview {
  model: string;
  usage: {
    total_messages?: number;
    total_chars?: number;
    approx_tokens?: number;
  };
  buffers?: Record<string, unknown>;
  context_limit_tokens: number;
  raw_message_count: number;
  request_message_count: number;
  raw_messages_tokens_estimate: number;
  request_messages_tokens_estimate: number;
  raw_tools_count: number;
  request_tools_count: number;
  raw_tools_tokens_estimate: number;
  request_tools_tokens_estimate: number;
  requested_completion_tokens: number;
  effective_completion_tokens: number;
  request_total_tokens_estimate: number;
  request_fill_percent: number;
  headroom_tokens: number;
  compaction_applied: boolean;
  compactable_message_count: number;
  compactable_tokens_estimate: number;
  compaction_recommended: boolean;
}

const PLUGIN = "embeddr-llm";
const cap = (name: string) => `${PLUGIN}.${name}`;

// --- Client ---

export const llmClient = (api: EmbeddrAPI) => ({
  // ── Conversations ─────────────────────────────────────────
  listChats: (limit = 50) =>
    api.lotus.invoke(cap("list_conversations"), { limit }),

  getChatHistory: (id: string) =>
    api.lotus.invoke(cap("get_chat_history"), { chat_id: id }),

  previewContext: (payload: {
    prompt?: string;
    chat_id?: string | null;
    goal?: string;
    autonomous_loop?: boolean;
    goal_placement?: string;
    context_mode?: string;
    model?: string;
    provider_id?: string;
    system_prompt_artifact_id?: string;
    params?: Record<string, unknown>;
    keep_recent_messages?: number;
    preserve_recent_messages?: number;
  }) =>
    api.lotus.invoke(cap("preview_context"), payload),

  compactChat: (
    chatId: string,
    payload: {
      provider_id?: string;
      model?: string;
      context_mode?: string;
      system_prompt_artifact_id?: string;
      params?: Record<string, unknown>;
      preserve_recent_messages?: number;
      max_summary_tokens?: number;
    },
  ) =>
    api.lotus.invoke(cap("compact_chat"), { chat_id: chatId, ...payload }),

  // ── Execution Events (no-op in petal model — events arrive via WebSocket)
  getExecutionEvents: (_executionId: string, _limit = 200, _offset = 0) =>
    Promise.resolve({ data: [] }),

  // ── Models (aggregated from all providers) ────────────────
  listModels: () =>
    api.lotus.invoke(cap("list_models")),

  // ── Providers ─────────────────────────────────────────────
  listProviders: () =>
    api.lotus.invoke(cap("list_providers")),

  addProvider: (provider: Partial<LLMProviderConfig>) =>
    api.lotus.invoke(cap("add_provider"), provider),

  updateProvider: (providerId: string, provider: Partial<LLMProviderConfig>) =>
    api.lotus.invoke(cap("update_provider"), { ...provider, id: providerId }),

  deleteProvider: (providerId: string) =>
    api.lotus.invoke(cap("remove_provider"), { provider_id: providerId }),

  setActiveProvider: (providerId: string) =>
    api.lotus.invoke(cap("set_active_provider"), { provider_id: providerId }),

  listProviderModels: (providerId: string) =>
    api.lotus.invoke(cap("list_provider_models"), { provider_id: providerId }),

  checkProviderHealth: (providerId: string) =>
    api.lotus.invoke(cap("check_provider_health"), { provider_id: providerId }),

  // ── Steering / Concept Lenses ─────────────────────────────
  listLenses: () =>
    api.lotus.invoke(cap("list_lenses")),

  setLensStrength: (lensName: string, strength: number) =>
    api.lotus.invoke(cap("set_lens_strength"), { lens_name: lensName, strength }),

  toggleLens: (lensName: string, enabled: boolean) =>
    api.lotus.invoke(cap("toggle_lens"), { lens_name: lensName, enabled }),

  addLens: (config: {
    name: string;
    tensors_path: string;
    metadata_path: string;
    sae_decoder_path?: string;
    strength?: number;
    method?: string;
    projection?: string;
    warmup_steps?: number;
    decay_rate?: number;
    decay_floor?: number;
    max_norm_ratio?: number;
    extra_layers?: number[];
  }) =>
    api.lotus.invoke(cap("add_lens"), config),

  setLensProjection: (lensName: string, projection: string) =>
    api.lotus.invoke(cap("set_lens_projection"), { lens_name: lensName, projection }),

  removeLens: (lensName: string) =>
    api.lotus.invoke(cap("remove_lens"), { lens_name: lensName }),

  // ── Experts / System Prompts ──────────────────────────────
  listExperts: (limit = 200) =>
    api.lotus.invoke(cap("list_system_prompts"), { limit }),

  getExpert: (id: string) =>
    api.lotus.invoke(cap("get_system_prompt"), { id }),

  saveExpert: (payload: {
    id?: string;
    title: string;
    description?: string;
    system_prompt: string;
    enabled_tools?: string[];
    enabled_plugins?: string[];
    personality_icon?: string;
    personality_color?: string;
  }) =>
    api.lotus.invoke(cap("save_system_prompt"), payload),

  deleteExpert: (id: string) =>
    api.lotus.invoke(cap("delete_system_prompt"), { id }),
});

export interface ExpertData {
  id: string;
  title: string;
  description: string;
  system_prompt: string;
  enabled_tools: string[];
  enabled_plugins: string[];
  personality_icon: string;
  personality_color: string;
  created_at?: string;
  updated_at?: string;
}
