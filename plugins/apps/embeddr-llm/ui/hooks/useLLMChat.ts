import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { EmbeddrAPI } from "@embeddr/react-ui/types";
import {
  llmClient,
  type LLMProviderConfig,
  type LLMContextPreview,
} from "../client";
import type { LLMNudgeInput } from "../types";
import { resolvePromptPersonality } from "../utils/personality";

function isLikelyLocalProvider(provider?: LLMProviderConfig | null) {
  if (!provider) return false;
  const kind = String(provider.kind || "").trim().toLowerCase();
  if (kind === "local_steered") return true;

  const rawBaseUrl = String(provider.base_url || "").trim();
  if (!rawBaseUrl) return false;
  try {
    const parsed = new URL(
      rawBaseUrl.startsWith("http") ? rawBaseUrl : `http://${rawBaseUrl}`,
    );
    const host = parsed.hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "::1"
    );
  } catch {
    return false;
  }
}

const THINK_OPEN_RE = /<think>/i;
const THINK_CLOSE_RE = /<\/think>/i;

function splitThoughtAndContent(rawContent: string) {
  const content = String(rawContent || "");
  const openMatch = THINK_OPEN_RE.exec(content);
  if (!openMatch) {
    return {
      content: content.trim(),
      thought: "",
      hasOpenThink: false,
    };
  }

  const openIndex = openMatch.index;
  const thoughtStart = openIndex + openMatch[0].length;
  const closeMatch = THINK_CLOSE_RE.exec(content.slice(thoughtStart));

  if (!closeMatch) {
    return {
      content: content.slice(0, openIndex).trim(),
      thought: content.slice(thoughtStart).trim(),
      hasOpenThink: true,
    };
  }

  const closeIndex = thoughtStart + closeMatch.index;
  const before = content.slice(0, openIndex).trim();
  const after = content
    .slice(closeIndex + closeMatch[0].length)
    .trim();

  return {
    content: [before, after].filter(Boolean).join("\n\n"),
    thought: content.slice(thoughtStart, closeIndex).trim(),
    hasOpenThink: false,
  };
}

function getHistoryCacheKey(msg: any, index: number) {
  return String(msg?.id || msg?.tool_call_id || `${msg?.role || "msg"}:${index}`);
}

function buildHistoryMessageSignature(msg: any) {
  const content =
    typeof msg?.content === "string"
      ? msg.content
      : msg?.content == null
        ? ""
        : JSON.stringify(msg.content);
  const toolCalls = Array.isArray(msg?.tool_calls)
    ? msg.tool_calls
        .map(
          (tc: any) =>
            `${tc?.id || ""}:${tc?.function?.name || ""}:${tc?.function?.arguments || ""}`,
        )
        .join("|")
    : "";

  return [
    msg?.role || "",
    msg?.id || "",
    msg?.tool_call_id || "",
    msg?.name || "",
    msg?.isLoading ? "1" : "0",
    content,
    toolCalls,
  ].join("\u001f");
}

/**
 * Central state hook for the LLM chat panel.
 * Extracts all chat, provider, execution, and settings state from LLMPluginPanel.
 */
export function useLLMChat(api: EmbeddrAPI, _pluginId?: string) {
  const client = useMemo(() => llmClient(api), [api]);
  const storedActiveExecutionId =
    (api.settings.getPlugin(
      "embeddr-llm",
      "activeExecutionId",
      "",
    ) as string) || "";

  // ── Chat state ────────────────────────────────────────────
  const [prompt, setPrompt] = useState("");
  const [isLoading, setIsLoading] = useState(Boolean(storedActiveExecutionId));
  const [history, setHistory] = useState<any[]>([]);
  const [chatId, setChatId] = useState<string | null>(() => {
    const stored = api.settings.getPlugin(
      "embeddr-llm",
      "activeChatId",
      "",
    ) as string;
    return stored || null;
  });
  const [chatHistoryList, setChatHistoryList] = useState<any[]>([]);
  const [historySearch, setHistorySearch] = useState("");
  const toolMessageCacheRef = useRef(
    new Map<string, { signature: string; value: any }>(),
  );
  const processedMessageCacheRef = useRef(
    new Map<string, { signature: string; value: any }>(),
  );

  // ── Provider state ────────────────────────────────────────
  const [providers, setProviders] = useState<LLMProviderConfig[]>([]);
  const [activeProviderId, setActiveProviderId] = useState<string | null>(null);
  const [selectedProviderId, setSelectedProviderId] = useState(
    () =>
      api.settings.getPlugin("embeddr-llm", "selectedProviderId", "") as string,
  );

  // ── Model state ───────────────────────────────────────────
  const [models, setModels] = useState<any[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>(
    () =>
      api.settings.getPlugin(
        "embeddr-llm",
        "selectedModel",
        "default",
      ) as string,
  );

  // ── Settings state ────────────────────────────────────────
  const [contextMode, setContextMode] = useState<string>(
    () =>
      api.settings.getPlugin(
        "embeddr-llm",
        "contextMode",
        "standard",
      ) as string,
  );
  const [maxTurns, setMaxTurns] = useState<number>(
    () => api.settings.getPlugin("embeddr-llm", "maxTurns", 6) as number,
  );
  const [unlimitedTurns, setUnlimitedTurns] = useState<boolean>(
    () =>
      api.settings.getPlugin("embeddr-llm", "unlimitedTurns", false) as boolean,
  );
  const [agentLoopEnabled, setAgentLoopEnabled] = useState<boolean>(
    () =>
      api.settings.getPlugin("embeddr-llm", "agentLoopEnabled", false) as boolean,
  );
  const [agentGoal, setAgentGoal] = useState<string>(
    () => (api.settings.getPlugin("embeddr-llm", "agentGoal", "") as string) || "",
  );
  const [goalPlacement, setGoalPlacement] = useState<string>(
    () =>
      (api.settings.getPlugin("embeddr-llm", "goalPlacement", "append") as string) ||
      "append",
  );
  const [keepRecentMessages, setKeepRecentMessages] = useState<number>(
    () =>
      (api.settings.getPlugin("embeddr-llm", "keepRecentMessages", 12) as number) ||
      12,
  );
  const [systemPrompts, setSystemPrompts] = useState<any[]>([]);
  const [selectedSystemPromptId, setSelectedSystemPromptId] = useState(
    () =>
      api.settings.getPlugin(
        "embeddr-llm",
        "selectedSystemPromptId",
        "",
      ) as string,
  );

  // ── UI state ──────────────────────────────────────────────
  const [viewMode, setViewMode] = useState<
    | "chat"
    | "debug"
    | "settings"
    | "context"
    | "activity"
    | "providers"
    | "systemPrompts"
    | "steering"
  >(
    () =>
      (api.settings.getPlugin("embeddr-llm", "viewMode", "chat") as
        | "chat"
        | "debug"
        | "settings"
        | "context"
        | "activity"
        | "providers"
        | "systemPrompts"
        | "steering") || "chat",
  );
  const [isSidebarOpen, setIsSidebarOpen] = useState(
    () =>
      api.settings.getPlugin("embeddr-llm", "isSidebarOpen", true) as boolean,
  );
  const [rightPanelTab, setRightPanelTab] = useState<
    "debug" | "context" | "activity" | "settings" | "providers"
  >(
    () =>
      (api.settings.getPlugin("embeddr-llm", "rightPanelTab", "debug") as
        | "debug"
        | "context"
        | "activity"
        | "settings"
        | "providers") || "debug",
  );
  const [leftPanelSize, setLeftPanelSize] = useState<string>(
    () =>
      (api.settings.getPlugin(
        "embeddr-llm",
        "leftPanelSize",
        "24%",
      ) as string) || "24%",
  );
  const [rightPanelSize, setRightPanelSize] = useState<string>(
    () =>
      (api.settings.getPlugin(
        "embeddr-llm",
        "rightPanelSize",
        "30%",
      ) as string) || "30%",
  );
  const [chatScrollByChat, setChatScrollByChat] = useState<
    Record<string, number>
  >(() => {
    const stored = api.settings.getPlugin(
      "embeddr-llm",
      "chatScrollByChat",
      {},
    ) as Record<string, number>;
    return stored && typeof stored === "object" ? stored : {};
  });
  const [showThoughts, setShowThoughts] = useState(
    () =>
      api.settings.getPlugin("embeddr-llm", "showThoughts", false) as boolean,
  );
  const [showToolCallsInline, setShowToolCallsInline] = useState(
    () =>
      api.settings.getPlugin(
        "embeddr-llm",
        "showToolCallsInline",
        false,
      ) as boolean,
  );

  // ── Execution state ───────────────────────────────────────
  const [activeExecutionId, setActiveExecutionId] = useState<string | null>(
    storedActiveExecutionId || null,
  );
  const [executionEvents, setExecutionEvents] = useState<any[]>([]);
  const [executionStatus, setExecutionStatus] = useState<string>("");
  const [contextPreview, setContextPreview] = useState<LLMContextPreview | null>(
    null,
  );
  const [isContextPreviewLoading, setIsContextPreviewLoading] = useState(false);
  const [isCompactingContext, setIsCompactingContext] = useState(false);

  // ── Chat groups ───────────────────────────────────────────
  const [chatGroups, setChatGroups] = useState<
    Array<{ id: string; name: string; chatIds: string[] }>
  >([]);
  const [newGroupName, setNewGroupName] = useState("");
  const [restoredChat, setRestoredChat] = useState(false);

  // ── Initial data loading ──────────────────────────────────

  const refreshHistory = useCallback(() => {
    if (!isSidebarOpen) return;
    client
      .listChats(50)
      .then((data) => {
        if (data?.data) setChatHistoryList(data.data);
      })
      .catch((e) => console.error(e));
  }, [client, isSidebarOpen]);

  const refreshProviders = useCallback(async () => {
    try {
      const res = await client.listProviders();
      setProviders(res.data || []);
      setActiveProviderId(res.active_provider_id || null);
    } catch (e) {
      console.error("Failed to load providers", e);
    }
  }, [client]);

  const refreshModels = useCallback(async () => {
    try {
      const data = await client.listModels();
      if (data.data && Array.isArray(data.data)) {
        setModels(data.data);
        // Only auto-select if current selection is "default" or not found in list
        if (data.data.length > 0) {
          const currentValid = data.data.some(
            (m: any) => m.id === selectedModel,
          );
          if (!currentValid || selectedModel === "default") {
            setSelectedModel(data.data[0].id);
          }
        }
      }
    } catch (e) {
      console.error("Failed to fetch models", e);
    }
  }, [client, selectedModel]);

  useEffect(() => {
    refreshHistory();
  }, [refreshHistory]);

  useEffect(() => {
    refreshProviders();
  }, [refreshProviders]);

  useEffect(() => {
    refreshModels();
  }, [refreshModels]);

  useEffect(() => {
    const stored = api.settings.getPlugin("embeddr-llm", "chatGroups", []);
    if (Array.isArray(stored)) setChatGroups(stored);
  }, [api]);

  useEffect(() => {
    // Load experts via the canonical backend action so the shape is
    // stable and matches what external harnesses (MCP, Pi) will receive.
    api.lotus
      .invoke("embeddr-llm.list_system_prompts", { limit: 200 })
      .then((resp: any) => {
        const items = Array.isArray(resp?.data) ? resp.data : [];
        setSystemPrompts(items);
      })
      .catch(() => {});
  }, [api]);

  const refreshContextPreview = useCallback(async () => {
    if (!selectedProviderId && !activeProviderId && providers.length === 0) {
      setContextPreview(null);
      return;
    }
    const hasGoalLoop = agentLoopEnabled && agentGoal.trim().length > 0;
    if (!chatId && !history.length && !prompt.trim() && !hasGoalLoop) {
      setContextPreview(null);
      return;
    }

    setIsContextPreviewLoading(true);
    try {
      const res = await client.previewContext({
        prompt,
        chat_id: chatId,
        goal: agentLoopEnabled ? agentGoal : undefined,
        autonomous_loop: agentLoopEnabled,
        goal_placement: goalPlacement,
        context_mode: contextMode,
        model: selectedModel === "default" ? undefined : selectedModel,
        provider_id: selectedProviderId || activeProviderId || undefined,
        system_prompt_artifact_id: selectedSystemPromptId || undefined,
        params: { max_tokens: 1024, temperature: 0.7 },
        keep_recent_messages:
          agentLoopEnabled && keepRecentMessages > 0
            ? keepRecentMessages
            : undefined,
        preserve_recent_messages: 8,
      });
      if (res?.ok && res.preview) {
        setContextPreview(res.preview);
      }
    } catch (e) {
      console.error("Failed to preview context", e);
    } finally {
      setIsContextPreviewLoading(false);
    }
  }, [
    activeProviderId,
    chatId,
    client,
    contextMode,
    goalPlacement,
    history.length,
    agentGoal,
    agentLoopEnabled,
    prompt,
    providers.length,
    keepRecentMessages,
    selectedModel,
    selectedProviderId,
    selectedSystemPromptId,
  ]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      refreshContextPreview();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [refreshContextPreview]);

  // ── Persist settings to localStorage ──────────────────────
  useEffect(() => {
    if (selectedModel && selectedModel !== "default") {
      api.settings.setPlugin("embeddr-llm", "selectedModel", selectedModel);
    }
  }, [selectedModel, api]);

  useEffect(() => {
    api.settings.setPlugin(
      "embeddr-llm",
      "selectedProviderId",
      selectedProviderId,
    );
  }, [selectedProviderId, api]);

  useEffect(() => {
    api.settings.setPlugin("embeddr-llm", "contextMode", contextMode);
  }, [contextMode, api]);

  useEffect(() => {
    api.settings.setPlugin("embeddr-llm", "maxTurns", maxTurns);
  }, [maxTurns, api]);

  useEffect(() => {
    api.settings.setPlugin("embeddr-llm", "unlimitedTurns", unlimitedTurns);
  }, [unlimitedTurns, api]);

  useEffect(() => {
    api.settings.setPlugin(
      "embeddr-llm",
      "agentLoopEnabled",
      agentLoopEnabled,
    );
  }, [agentLoopEnabled, api]);

  useEffect(() => {
    api.settings.setPlugin("embeddr-llm", "agentGoal", agentGoal);
  }, [agentGoal, api]);

  useEffect(() => {
    api.settings.setPlugin("embeddr-llm", "goalPlacement", goalPlacement);
  }, [goalPlacement, api]);

  useEffect(() => {
    api.settings.setPlugin(
      "embeddr-llm",
      "keepRecentMessages",
      keepRecentMessages,
    );
  }, [keepRecentMessages, api]);

  useEffect(() => {
    api.settings.setPlugin(
      "embeddr-llm",
      "selectedSystemPromptId",
      selectedSystemPromptId,
    );
  }, [selectedSystemPromptId, api]);

  useEffect(() => {
    api.settings.setPlugin("embeddr-llm", "showThoughts", showThoughts);
  }, [showThoughts, api]);

  useEffect(() => {
    api.settings.setPlugin(
      "embeddr-llm",
      "showToolCallsInline",
      showToolCallsInline,
    );
  }, [showToolCallsInline, api]);

  useEffect(() => {
    api.settings.setPlugin("embeddr-llm", "viewMode", viewMode);
  }, [viewMode, api]);

  useEffect(() => {
    api.settings.setPlugin("embeddr-llm", "isSidebarOpen", isSidebarOpen);
  }, [isSidebarOpen, api]);

  useEffect(() => {
    api.settings.setPlugin("embeddr-llm", "rightPanelTab", rightPanelTab);
  }, [rightPanelTab, api]);

  useEffect(() => {
    api.settings.setPlugin("embeddr-llm", "leftPanelSize", leftPanelSize);
  }, [leftPanelSize, api]);

  useEffect(() => {
    api.settings.setPlugin("embeddr-llm", "rightPanelSize", rightPanelSize);
  }, [rightPanelSize, api]);

  useEffect(() => {
    api.settings.setPlugin("embeddr-llm", "activeChatId", chatId || "");
  }, [chatId, api]);

  useEffect(() => {
    api.settings.setPlugin(
      "embeddr-llm",
      "activeExecutionId",
      activeExecutionId || "",
    );
  }, [activeExecutionId, api]);

  useEffect(() => {
    api.settings.setPlugin("embeddr-llm", "chatScrollByChat", chatScrollByChat);
  }, [chatScrollByChat, api]);

  // ── Actions ───────────────────────────────────────────────

  const persistGroups = useCallback(
    (groups: Array<{ id: string; name: string; chatIds: string[] }>) => {
      setChatGroups(groups);
      api.settings.setPlugin("embeddr-llm", "chatGroups", groups);
    },
    [api],
  );

  const handleNewChat = useCallback(() => {
    setChatId(null);
    setHistory([]);
    setViewMode("chat");
    setActiveExecutionId(null);
    setExecutionEvents([]);
    setExecutionStatus("");
  }, []);

  const handleCreateGroup = useCallback(() => {
    const name = newGroupName.trim();
    if (!name) return;
    const group = { id: `group-${Date.now()}`, name, chatIds: [] };
    persistGroups([...chatGroups, group]);
    setNewGroupName("");
  }, [newGroupName, chatGroups, persistGroups]);

  const handleDropOnGroup = useCallback(
    (groupId: string, chatIdToAdd: string) => {
      const updated = chatGroups.map((g) => {
        const without = g.chatIds.filter((id) => id !== chatIdToAdd);
        if (g.id === groupId) {
          return { ...g, chatIds: [...without, chatIdToAdd] };
        }
        return { ...g, chatIds: without };
      });
      persistGroups(updated);
    },
    [chatGroups, persistGroups],
  );

  const handleRemoveFromGroups = useCallback(
    (chatIdToRemove: string) => {
      const updated = chatGroups.map((g) => ({
        ...g,
        chatIds: g.chatIds.filter((id) => id !== chatIdToRemove),
      }));
      persistGroups(updated);
    },
    [chatGroups, persistGroups],
  );

  const loadChat = useCallback(
    (id: string) => {
      setChatId(id);
      setIsLoading(true);
      setViewMode("chat");

      client
        .getChatHistory(id)
        .then((data) => {
          if (data.messages && Array.isArray(data.messages)) {
            setHistory([...data.messages]);
          }
        })
        .catch((e) => {
          console.error(e);
          setHistory([{ role: "error", content: "Failed to load history" }]);
        })
        .finally(() => setIsLoading(false));
    },
    [client],
  );

  useEffect(() => {
    if (restoredChat) return;
    if (!chatId) {
      setRestoredChat(true);
      return;
    }
    if (history.length > 0) {
      setRestoredChat(true);
      return;
    }
    loadChat(chatId);
    setRestoredChat(true);
  }, [restoredChat, chatId, history.length, loadChat]);

  const selectedModelMeta = useMemo(() => {
    if (!selectedModel || selectedModel === "default") return null;
    return models.find((model: any) => model.id === selectedModel) || null;
  }, [models, selectedModel]);

  const effectiveProvider = useMemo(() => {
    const providerId =
      selectedProviderId ||
      selectedModelMeta?.provider_id ||
      activeProviderId ||
      null;
    if (!providerId) return null;
    return providers.find((provider) => provider.id === providerId) || null;
  }, [activeProviderId, providers, selectedModelMeta, selectedProviderId]);

  const unlimitedTurnsAvailable = useMemo(() => {
    const ownedBy = String(selectedModelMeta?.owned_by || "")
      .trim()
      .toLowerCase();
    return isLikelyLocalProvider(effectiveProvider) || ownedBy === "local";
  }, [effectiveProvider, selectedModelMeta]);

  const effectiveUnlimitedTurns =
    Boolean(unlimitedTurns) && Boolean(unlimitedTurnsAvailable);

  const handleRun = useCallback(async () => {
    const hasPrompt = prompt.trim().length > 0;
    const hasGoal = agentLoopEnabled && agentGoal.trim().length > 0;
    if (!hasPrompt && !hasGoal) return;

    setIsLoading(true);
    const currentPrompt = hasPrompt
      ? prompt.trim()
      : "Begin working toward the configured goal.";
    setHistory((prev) => [...prev, { role: "user", content: currentPrompt }]);

    setPrompt("");

    try {
      // Add a loading placeholder — streaming deltas from ctx.emit()
      // events will update this message via applyStreamDelta in LLMPluginPanel.
      setHistory((prev) => [
        ...prev,
        { role: "assistant", content: "", isLoading: true },
      ]);

      // Invoke through Lotus — blocks until petal completes.
      // While this awaits, the browser event loop processes WebSocket
      // events (llm.stream.delta) which update the placeholder above.
      const result = await api.lotus.invoke("embeddr-llm.respond", {
        prompt: currentPrompt,
        chat_id: chatId,
        goal: hasGoal ? agentGoal.trim() : undefined,
        autonomous_loop: hasGoal,
        goal_placement: goalPlacement,
        keep_recent_messages:
          hasGoal && keepRecentMessages > 0 ? keepRecentMessages : undefined,
        context_mode: contextMode,
        model: selectedModel,
        provider_id: selectedProviderId || undefined,
        system_prompt_artifact_id: selectedSystemPromptId || undefined,
        max_turns: effectiveUnlimitedTurns ? null : maxTurns,
        spaces: ["visual", "default"],
        params: { max_tokens: 4096, temperature: 0.7 },
      });

      // Update chat_id if new conversation was created
      const resultChatId = result?.chat_id || chatId;
      if (resultChatId && resultChatId !== chatId) {
        setChatId(resultChatId);
      }

      // Load full conversation from server — replaces streamed placeholder
      // with the persisted artifact-backed messages (includes thought, tool_calls, etc.)
      if (resultChatId) {
        try {
          const data = await client.getChatHistory(resultChatId);
          if (data?.messages && Array.isArray(data.messages)) {
            setHistory([...data.messages]);
          }
        } catch {
          // Fallback: keep streamed content, just clear loading state
          setHistory((prev) =>
            prev.map((msg) =>
              msg.isLoading ? { ...msg, isLoading: false } : msg,
            ),
          );
        }
      } else {
        // No chat_id — clear loading state on placeholder
        setHistory((prev) =>
          prev.map((msg) =>
            msg.isLoading ? { ...msg, isLoading: false } : msg,
          ),
        );
      }

      setIsLoading(false);
      setActiveExecutionId("");
    } catch (e: any) {
      // Clear any loading placeholder
      setHistory((prev) => [
        ...prev.filter((msg) => !msg.isLoading),
        { role: "error", content: e.message },
      ]);
      setIsLoading(false);
    }
  }, [
    prompt,
    chatId,
    goalPlacement,
    contextMode,
    agentGoal,
    agentLoopEnabled,
    keepRecentMessages,
    selectedModel,
    selectedProviderId,
    selectedSystemPromptId,
    maxTurns,
    effectiveUnlimitedTurns,
    api,
  ]);

  const handleManageSystemPrompts = useCallback(() => {
    setViewMode("systemPrompts");
  }, []);

  const handleCancel = useCallback(async () => {
    if (!activeExecutionId) return;
    try {
      await (api.executions as any).cancel?.(activeExecutionId);
      setHistory((prev) =>
        prev.map((msg) =>
          msg.id === activeExecutionId
            ? { ...msg, content: "Stopped by user.", isLoading: false }
            : msg,
        ),
      );
      setIsLoading(false);
      setActiveExecutionId(null);
    } catch (e: any) {
      console.error("Failed to cancel execution:", e);
    }
  }, [activeExecutionId, api]);

  const handleNudge = useCallback(
    async (input: string | LLMNudgeInput) => {
      if (!activeExecutionId) return;
      const request =
        typeof input === "string"
          ? { message: input }
          : {
              message: String(input?.message || ""),
              mode: input?.mode || "steer",
              goal: input?.goal,
            };
      const message = String(request.message || "").trim();
      const nextGoal = String(request.goal || message).trim();
      if (!message && !(request.mode === "goal_replace" && nextGoal)) return;
      try {
        await (api.executions as any).nudge?.(activeExecutionId, {
          message,
          mode: request.mode,
          goal: request.mode === "goal_replace" ? nextGoal : undefined,
        });
        if (request.mode === "goal_replace" && nextGoal) {
          setAgentLoopEnabled(true);
          setAgentGoal(nextGoal);
        }
        setHistory((prev) => [
          ...prev,
          {
            role: "user",
            content:
              request.mode === "goal_replace"
                ? `[Goal Update]: ${nextGoal}`
                : `[Nudge]: ${message}`,
            isNudge: request.mode !== "goal_replace",
            isGoalUpdate: request.mode === "goal_replace",
          },
        ]);
      } catch (e: any) {
        console.error("Failed to nudge execution:", e);
      }
    },
    [activeExecutionId, api, setAgentGoal, setAgentLoopEnabled],
  );

  const handleCompactContext = useCallback(async () => {
    if (!chatId) {
      api.toast.error("Open or create a chat before compacting context.");
      return;
    }

    setIsCompactingContext(true);
    try {
      const result = await client.compactChat(chatId, {
        provider_id: selectedProviderId || activeProviderId || undefined,
        model: selectedModel === "default" ? undefined : selectedModel,
        context_mode: contextMode,
        system_prompt_artifact_id: selectedSystemPromptId || undefined,
        params: { max_tokens: 1024, temperature: 0.2 },
        preserve_recent_messages: 8,
        max_summary_tokens: 384,
      });
      if (!result?.ok) {
        api.toast.error(result?.error || result?.message || "Compaction failed");
        return;
      }

      const data = await client.getChatHistory(chatId);
      if (data.messages && Array.isArray(data.messages)) {
        setHistory([...data.messages]);
      }
      await refreshContextPreview();
      api.toast.success(
        `Compacted ${result.compacted_message_count || 0} message(s) into a context pack.`,
      );
    } catch (e: any) {
      api.toast.error(e?.message || "Compaction failed");
    } finally {
      setIsCompactingContext(false);
    }
  }, [
    activeProviderId,
    api,
    chatId,
    client,
    contextMode,
    refreshContextPreview,
    selectedModel,
    selectedProviderId,
    selectedSystemPromptId,
  ]);

  const updateChatScrollPosition = useCallback(
    (targetChatId: string | null | undefined, scrollTop: number) => {
      if (!targetChatId) return;
      const normalized = Math.max(0, Math.round(scrollTop || 0));
      setChatScrollByChat((prev) => {
        if (prev[targetChatId] === normalized) return prev;
        return { ...prev, [targetChatId]: normalized };
      });
    },
    [],
  );

  const getChatScrollPosition = useCallback(
    (targetChatId: string | null | undefined) => {
      if (!targetChatId) return 0;
      return chatScrollByChat[targetChatId] || 0;
    },
    [chatScrollByChat],
  );

  // ── Derived values ────────────────────────────────────────

  const filteredHistory = useMemo(() => {
    return chatHistoryList.filter((c) => {
      if (!historySearch) return true;
      const text = `${c.name || ""} ${c.id || ""}`.toLowerCase();
      return text.includes(historySearch.toLowerCase());
    });
  }, [chatHistoryList, historySearch]);

  const selectedSystemPromptLabel = useMemo(() => {
    if (!selectedSystemPromptId) return "None";
    const match = systemPrompts.find((p) => p.id === selectedSystemPromptId);
    return (
      // canonical flat shape (ExpertData) first, legacy raw-artifact fallback
      match?.title ||
      match?.metadata_json?.title ||
      match?.metadata_json?.name ||
      "System Prompt"
    );
  }, [selectedSystemPromptId, systemPrompts]);

  const selectedSystemPromptPersonality = useMemo(() => {
    if (!selectedSystemPromptId) {
      return {
        id: "",
        label: "None",
        icon: "🧠",
        color: null as string | null,
      };
    }

    const match = systemPrompts.find((p) => p.id === selectedSystemPromptId);
    const personality = resolvePromptPersonality(match);
    return {
      id: selectedSystemPromptId,
      label: personality.label,
      icon: personality.icon,
      color: personality.color,
    };
  }, [selectedSystemPromptId, systemPrompts]);

  const processedHistory = useMemo(() => {
    const parseToolContent = (content: any): Record<string, any> | null => {
      if (typeof content !== "string") return null;
      const text = content.trim();
      if (!text || (!text.startsWith("{") && !text.startsWith("[")))
        return null;
      try {
        const parsed = JSON.parse(text);
        return parsed && typeof parsed === "object" ? parsed : null;
      } catch {
        return null;
      }
    };

    const nextToolOutputs: Record<string, any> = {};
    const nextToolOutputSignatures: Record<string, string> = {};
    const seenToolKeys = new Set<string>();

    history.forEach((msg, index) => {
      if (msg.role !== "tool" || !msg.tool_call_id) return;

      const cacheKey = `tool:${getHistoryCacheKey(msg, index)}`;
      const signature = buildHistoryMessageSignature(msg);
      const cached = toolMessageCacheRef.current.get(cacheKey);
      if (cached?.signature === signature) {
        nextToolOutputs[msg.tool_call_id] = cached.value;
        nextToolOutputSignatures[msg.tool_call_id] = signature;
        seenToolKeys.add(cacheKey);
        return;
      }

      const parsed = parseToolContent(msg.content);
      const renderable =
        (parsed && (parsed.renderable || parsed?.wait_payload?.renderable)) ||
        null;
      const value = {
        ...msg,
        _parsed: parsed,
        _renderable: renderable,
      };
      toolMessageCacheRef.current.set(cacheKey, { signature, value });
      nextToolOutputs[msg.tool_call_id] = value;
      nextToolOutputSignatures[msg.tool_call_id] = signature;
      seenToolKeys.add(cacheKey);
    });

    for (const key of Array.from(toolMessageCacheRef.current.keys())) {
      if (!seenToolKeys.has(key)) {
        toolMessageCacheRef.current.delete(key);
      }
    }

    const seenMessageKeys = new Set<string>();
    const nextHistory: any[] = [];

    history.forEach((msg, index) => {
      if (msg.role === "tool") return;

      const id = msg.id || `${msg.role || "msg"}-${index}`;
      const cacheKey = `msg:${getHistoryCacheKey(msg, index)}`;
      const toolOutputSignature =
        msg.role === "assistant" && Array.isArray(msg.tool_calls)
          ? msg.tool_calls
              .map((tc: any) => `${tc?.id || ""}:${nextToolOutputSignatures[tc?.id] || "pending"}`)
              .join("|")
          : "";
      const signature = `${buildHistoryMessageSignature(msg)}\u001e${toolOutputSignature}`;
      const cached = processedMessageCacheRef.current.get(cacheKey);
      if (cached?.signature === signature) {
        nextHistory.push(cached.value);
        seenMessageKeys.add(cacheKey);
        return;
      }

      const nextMessage: any = {
        ...msg,
        id,
        _uiKind: msg.role || "assistant",
      };

      if (msg.role === "assistant" && typeof msg.content === "string") {
        const parsed = splitThoughtAndContent(msg.content);
        if (parsed.hasOpenThink || parsed.thought) {
          nextMessage.content = parsed.content;
          nextMessage._thought = parsed.thought;
          nextMessage._hasOpenThink = parsed.hasOpenThink;
        }
      }

      if (msg.role === "assistant" && Array.isArray(msg.tool_calls)) {
        const outputs: Record<string, any> = {};
        msg.tool_calls.forEach((tc: any) => {
          if (nextToolOutputs[tc.id]) {
            outputs[tc.id] = nextToolOutputs[tc.id];
          }
        });
        nextMessage._resolvedToolOutputs = outputs;
      }

      processedMessageCacheRef.current.set(cacheKey, {
        signature,
        value: nextMessage,
      });
      nextHistory.push(nextMessage);
      seenMessageKeys.add(cacheKey);
    });

    for (const key of Array.from(processedMessageCacheRef.current.keys())) {
      if (!seenMessageKeys.has(key)) {
        processedMessageCacheRef.current.delete(key);
      }
    }

    return nextHistory;
  }, [history]);

  const latestContextSnapshot = useMemo(() => {
    const snapshot = [...executionEvents]
      .reverse()
      .find((e) => e.event_type === "llm.context.compiled");
    return snapshot?.payload || null;
  }, [executionEvents]);

  const latestContextBuffers = useMemo(() => {
    const snapshot = [...executionEvents]
      .reverse()
      .find((e) => e.event_type === "llm.context.buffers");
    return snapshot?.payload || null;
  }, [executionEvents]);

  const activeContextPreview = useMemo(() => {
    if (contextPreview) return contextPreview;
    if (!latestContextSnapshot) return null;

    const usage = latestContextSnapshot.usage || {};
    const contextLimit = latestContextSnapshot.context_limit_tokens || 0;
    const approxTokens = usage.approx_tokens || 0;
    return {
      model: selectedModel,
      usage,
      context_limit_tokens: contextLimit,
      raw_message_count: latestContextSnapshot.total || 0,
      request_message_count: latestContextSnapshot.total || 0,
      raw_messages_tokens_estimate: approxTokens,
      request_messages_tokens_estimate: approxTokens,
      raw_tools_count: 0,
      request_tools_count: 0,
      raw_tools_tokens_estimate: 0,
      request_tools_tokens_estimate: 0,
      requested_completion_tokens: 0,
      effective_completion_tokens: 0,
      request_total_tokens_estimate: approxTokens,
      request_fill_percent: contextLimit
        ? Math.min(100, Math.round((approxTokens / contextLimit) * 100))
        : 0,
      headroom_tokens: contextLimit ? Math.max(0, contextLimit - approxTokens) : 0,
      compaction_applied: false,
      compactable_message_count: 0,
      compactable_tokens_estimate: 0,
      compaction_recommended: false,
    } satisfies LLMContextPreview;
  }, [contextPreview, latestContextSnapshot, selectedModel]);

  return {
    // Chat
    prompt,
    setPrompt,
    isLoading,
    setIsLoading,
    history,
    setHistory,
    chatId,
    setChatId,
    chatHistoryList,
    historySearch,
    setHistorySearch,
    processedHistory,

    // Provider
    providers,
    activeProviderId,
    selectedProviderId,
    setSelectedProviderId,
    refreshProviders,

    // Model
    models,
    selectedModel,
    setSelectedModel,
    refreshModels,

    // Settings
    contextMode,
    setContextMode,
    maxTurns,
    setMaxTurns,
    unlimitedTurns,
    setUnlimitedTurns,
    unlimitedTurnsAvailable,
    effectiveUnlimitedTurns,
    agentLoopEnabled,
    setAgentLoopEnabled,
    agentGoal,
    setAgentGoal,
    goalPlacement,
    setGoalPlacement,
    keepRecentMessages,
    setKeepRecentMessages,
    systemPrompts,
    selectedSystemPromptId,
    setSelectedSystemPromptId,
    selectedSystemPromptLabel,
    selectedSystemPromptPersonality,

    // UI
    viewMode,
    setViewMode,
    isSidebarOpen,
    setIsSidebarOpen,
    rightPanelTab,
    setRightPanelTab,
    leftPanelSize,
    setLeftPanelSize,
    rightPanelSize,
    setRightPanelSize,
    showThoughts,
    setShowThoughts,
    showToolCallsInline,
    setShowToolCallsInline,
    chatScrollByChat,
    getChatScrollPosition,
    updateChatScrollPosition,

    // Execution
    activeExecutionId,
    setActiveExecutionId,
    executionEvents,
    setExecutionEvents,
    executionStatus,
    setExecutionStatus,
    latestContextSnapshot,
    latestContextBuffers,
    activeContextPreview,
    isContextPreviewLoading,
    isCompactingContext,

    // Groups
    chatGroups,
    newGroupName,
    setNewGroupName,
    handleCreateGroup,
    handleDropOnGroup,
    handleRemoveFromGroups,
    filteredHistory,

    // Actions
    handleNewChat,
    handleRun,
    handleCancel,
    handleNudge,
    handleCompactContext,
    handleManageSystemPrompts,
    loadChat,
    refreshHistory,
    refreshContextPreview,

    // Client
    client,
  };
}
