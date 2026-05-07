import { useEffect, useCallback, useRef, useState } from "react";
import { Button, Separator } from "@embeddr/react-ui/ui";
import { Badge } from "@embeddr/react-ui/ui";
import { Card } from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "@embeddr/react-ui/ui";
import { EmbeddrAPI } from "@embeddr/react-ui/types";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@embeddr/react-ui/ui";
import {
  BrainCircuit,
  Plus,
  Settings2,
  PanelLeft,
  PanelRight,
  Activity,
  Layers,
  Server,
  Bot,
  Wrench,
  Wand2,
  MessageSquare,
  Sparkles,
} from "lucide-react";
import { usePluginDrop } from "@embeddr/react-ui/hooks";
import { ChatSidebar } from "../components/ChatSidebar";
import { ProviderSettings } from "../components/ProviderSettings";
import { SteeringLensPanel } from "../components/SteeringLensPanel";
import { useLLMChat } from "../hooks/useLLMChat";
import { LLMChatPanel } from "./LLMChatPanel";
import { LLMDebugPanel } from "./LLMDebugPanel";
import { LLMSettingsPanel } from "./LLMSettingsPanel";
import LLMContextPanel from "./LLMContextPanel";
import { LLMSystemPromptsPage } from "../LLMSystemPromptsPage";

interface LLMPanelProps {
  api: EmbeddrAPI;
  id?: string;
  pluginId?: string;
  defaultPosition?: { x: number; y: number };
  className?: string;
  defaultSize?: { width: number; height: number };
  onClose?: () => void;
  [key: string]: any;
}

const AnyResizablePanelGroup = ResizablePanelGroup as any;
const AnyResizablePanel = ResizablePanel as any;

export default function LLMPluginPanel({
  api,
  pluginId,
  className,
}: LLMPanelProps) {
  const chat = useLLMChat(api, pluginId);

  // Per-conversation UUID alias map. The backend assigns `@N` aliases to
  // UUIDs in tool results so the LLM doesn't have to tokenize full UUIDs.
  // We fetch the map so the chat UI can still render clickable artifact
  // cards for those aliases (and bare UUIDs from legacy messages).
  const [aliasMap, setAliasMap] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!chat.chatId) {
      setAliasMap({});
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const art = await api.artifacts.get(chat.chatId);
        if (cancelled) return;
        const raw = (art as any)?.metadata_json?.alias_map?.reverse;
        setAliasMap(
          raw && typeof raw === "object" ? (raw as Record<string, string>) : {},
        );
      } catch {
        if (!cancelled) setAliasMap({});
      }
    })();
    return () => {
      cancelled = true;
    };
    // Re-fetch when the chat changes, when history grows (new tool calls
    // may have added aliases), and when a new turn finishes loading.
  }, [chat.chatId, chat.history?.length, chat.isLoading, api]);

  const terminalHistoryRef = useRef<{ key: string; count: number }>({
    key: "",
    count: 0,
  });
  const executionEventCursorRef = useRef<{
    executionId: string | null;
    offset: number;
  }>({
    executionId: null,
    offset: 0,
  });
  const lastRealtimeStreamAtRef = useRef(0);
  const pendingStreamPayloadRef = useRef<any>(null);
  const streamFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const pendingExecutionStatusRef = useRef<string | null>(null);
  const statusFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const lastExecutionStatusRef = useRef("");

  const { isDragOver, handleDragOver, handleDrop, handleDragLeave } =
    usePluginDrop({
      onArtifact: (artifact: any) => {
        chat.setPrompt((prev: string) => {
          const sep = prev && !prev.endsWith(" ") ? " " : "";
          return `${prev}${sep}@[artifact:${artifact.id}]`;
        });
      },
      onUrl: (url: string) => {
        chat.setPrompt((prev: string) => {
          const sep = prev && !prev.endsWith(" ") ? " " : "";
          return `${prev}${sep}${url}`;
        });
      },
    });

  // ── Artifact click handler for embedded references ─────
  const handleArtifactClick = useCallback(
    (artifactId: string) => {
      const pid = pluginId || "embeddr-llm";
      api.windows.spawn(
        `${pid}-llm-artifact`,
        `Artifact ${artifactId.slice(0, 8)}`,
        { artifactId, pluginId: pid },
      );
    },
    [api, pluginId],
  );

  const handleRenderableActionInvoke = useCallback(
    async (action: any) => {
      const invoke = action?.invoke;
      if (!invoke || invoke.type !== "lotus" || !invoke.cap_id) {
        throw new Error("Unsupported renderable action invoke descriptor");
      }

      const out = await api.lotus.invoke(invoke.cap_id, invoke.inputs || {});
      if (out && typeof out === "object" && out.ok === false) {
        throw new Error(String(out.error || out.message || "Action failed"));
      }

      if (chat.chatId) {
        const data = await chat.client.getChatHistory(chat.chatId);
        if (Array.isArray(data?.messages)) {
          chat.setHistory([...data.messages]);
        }
      }
    },
    [api, chat],
  );

  // Display events removed: the canonical media frame is now opened by
  // embeddr-core's `display_media_frame` action, which emits
  // `ui.display_media_frame` and is handled by the zen-shell event bridge.
  // The old listeners spawned dedicated llm-artifact / llm-gallery windows
  // with fixed IDs, causing every new display call to clobber the previous
  // window (and producing a flickering "constant refresh" effect).

  // ── Live chat sync during execution ───────────────────────
  const mergeRemoteHistoryWithLoading = useCallback(
    (remoteMsgs: any[], prev: any[]) => {
      const uiRemote = Array.isArray(remoteMsgs) ? [...remoteMsgs] : [];
      const loadingMsg = prev.find(
        (msg) => msg.isLoading && msg.role === "assistant",
      );
      if (!loadingMsg) {
        return uiRemote;
      }

      const last = uiRemote[uiRemote.length - 1];
      const hasTerminalAssistant =
        !!last &&
        last.role === "assistant" &&
        !last.tool_calls &&
        !last.isLoading;
      if (hasTerminalAssistant) {
        return uiRemote;
      }

      if (
        loadingMsg.id &&
        uiRemote.some((msg) => msg.id && msg.id === loadingMsg.id)
      ) {
        return uiRemote;
      }

      // The streamed assistant placeholder is not persisted yet. Keep it
      // visible instead of replacing the whole UI with stale history.
      if (uiRemote.length < prev.length) {
        return [...uiRemote, loadingMsg];
      }

      for (let index = uiRemote.length - 1; index >= 0; index -= 1) {
        const candidate = uiRemote[index];
        if (candidate?.role !== "assistant") {
          continue;
        }

        uiRemote[index] = {
          ...candidate,
          content:
            (typeof candidate.content === "string" && candidate.content) ||
            loadingMsg.content ||
            "",
          _thought: candidate._thought || loadingMsg._thought || "",
          _hasOpenThink:
            Boolean(candidate._hasOpenThink) ||
            Boolean(loadingMsg._hasOpenThink),
          tool_calls:
            (Array.isArray(candidate.tool_calls) && candidate.tool_calls.length
              ? candidate.tool_calls
              : loadingMsg.tool_calls) || undefined,
          isLoading: true,
          meta: candidate.meta || loadingMsg.meta,
        };
        return uiRemote;
      }

      return [...uiRemote, loadingMsg];
    },
    [],
  );

  useEffect(() => {
    let interval: any;
    if (chat.isLoading && chat.chatId) {
      interval = setInterval(() => {
        chat.client
          .getChatHistory(chat.chatId!)
          .then((data) => {
            if (data.messages && Array.isArray(data.messages)) {
              const remoteMsgs = data.messages;
              const last = remoteMsgs[remoteMsgs.length - 1];
              const hasTerminalAssistant =
                !!last &&
                last.role === "assistant" &&
                !last.tool_calls &&
                !last.isLoading;

              chat.setHistory((prev) => {
                if (hasTerminalAssistant) return [...remoteMsgs];
                return mergeRemoteHistoryWithLoading(remoteMsgs, prev);
              });

              if (hasTerminalAssistant) {
                const terminalKey = `${last.id || ""}:${last.created_at || ""}:${last.content || ""}`;
                if (terminalHistoryRef.current.key === terminalKey) {
                  terminalHistoryRef.current.count += 1;
                } else {
                  terminalHistoryRef.current = { key: terminalKey, count: 1 };
                }

                if (terminalHistoryRef.current.count >= 2) {
                  if (chat.activeExecutionId) {
                    api.executions
                      .get(chat.activeExecutionId)
                      .then((job) => {
                        if (job.status === "completed") {
                          chat.setIsLoading(false);
                          chat.setExecutionStatus("Completed");
                          chat.setActiveExecutionId(null);
                        } else if (job.status === "failed") {
                          const errorMsg =
                            job.error ||
                            job.message ||
                            job.progress_message ||
                            "Unknown error";
                          chat.setHistory((prev) =>
                            prev.map((msg) =>
                              msg.isLoading
                                ? {
                                    ...msg,
                                    role: "error",
                                    content: `Failed: ${errorMsg}`,
                                    isLoading: false,
                                  }
                                : msg,
                            ),
                          );
                          chat.setIsLoading(false);
                          chat.setExecutionStatus(`Failed: ${errorMsg}`);
                          chat.setActiveExecutionId(null);
                        }
                      })
                      .catch(() => {
                        chat.setIsLoading(false);
                        chat.setExecutionStatus("Completed");
                        chat.setActiveExecutionId(null);
                      });
                  } else {
                    chat.setIsLoading(false);
                    chat.setExecutionStatus("Completed");
                    chat.setActiveExecutionId(null);
                  }
                }
              } else {
                terminalHistoryRef.current = { key: "", count: 0 };
              }
            }
          })
          .catch(console.error);
      }, 2000);
    }
    if (!chat.isLoading) {
      terminalHistoryRef.current = { key: "", count: 0 };
    }
    return () => clearInterval(interval);
  }, [
    chat.isLoading,
    chat.chatId,
    chat.client,
    chat.activeExecutionId,
    api.executions,
    mergeRemoteHistoryWithLoading,
  ]);

  // ── Sync history on execution events ──────────────────────
  useEffect(() => {
    if (!chat.chatId || !chat.isLoading) return;
    if (!chat.executionEvents.length) return;

    const lastEvent = chat.executionEvents[chat.executionEvents.length - 1];
    const eventType = String(lastEvent?.event_type || "");
    if (
      eventType === "tool.call.result" ||
      eventType === "tool.call.error" ||
      eventType === "llm.nudge.injected" ||
      eventType === "llm.goal.updated" ||
      eventType.startsWith("llm.message") ||
      eventType === "llm.turn.complete"
    ) {
      chat.client
        .getChatHistory(chat.chatId)
        .then((data) => {
          if (data.messages && Array.isArray(data.messages)) {
            chat.setHistory((prev) =>
              mergeRemoteHistoryWithLoading(data.messages, prev),
            );
          }
        })
        .catch(() => undefined);
    }
  }, [
    chat.executionEvents,
    chat.chatId,
    chat.isLoading,
    chat.client,
    mergeRemoteHistoryWithLoading,
  ]);

  // ── Resolve execution completion/failure (used by WS + bootstrap) ──
  const resolveCompletion = useCallback(
    async (jobOrData?: any) => {
      let job = jobOrData;
      // If we only got event data, fetch the full job for outputs
      if (!job?.outputs && chat.activeExecutionId) {
        try {
          job = await api.executions.get(chat.activeExecutionId);
        } catch {
          /* fallthrough with partial data */
        }
      }

      const resultText =
        job?.outputs?.response_text || JSON.stringify(job?.outputs);
      if (job?.outputs?.chat_id) {
        chat.setChatId(job.outputs.chat_id);
      }
      if (
        job?.progress_message &&
        job.progress_message.startsWith("chat_id:")
      ) {
        chat.setChatId(job.progress_message.split(":")[1]);
      }

      // Fetch final chat history
      if (chat.chatId || job?.outputs?.chat_id) {
        const cid = chat.chatId || job?.outputs?.chat_id;
        try {
          const data = await chat.client.getChatHistory(cid);
          if (data.messages && Array.isArray(data.messages)) {
            chat.setHistory([...data.messages]);
          }
        } catch {
          // fallback: update the loading message inline
          chat.setHistory((prev) =>
            prev.map((msg) =>
              msg.isLoading
                ? { ...msg, content: resultText, isLoading: false, meta: job }
                : msg,
            ),
          );
        }
      } else {
        // No chatId – update inline
        chat.setHistory((prev) =>
          prev.map((msg) =>
            msg.isLoading
              ? { ...msg, content: resultText, isLoading: false, meta: job }
              : msg,
          ),
        );
      }

      chat.setIsLoading(false);
      chat.setActiveExecutionId(null);
    },
    [api, chat],
  );

  const resolveFailure = useCallback(
    (jobOrData?: any) => {
      const errorMsg =
        jobOrData?.error ||
        jobOrData?.message ||
        jobOrData?.progress_message ||
        "Unknown error";
      chat.setHistory((prev) =>
        prev.map((msg) =>
          msg.isLoading
            ? {
                ...msg,
                role: "error",
                content: `Failed: ${errorMsg}`,
                isLoading: false,
              }
            : msg,
        ),
      );
      chat.setIsLoading(false);
      chat.setActiveExecutionId(null);
    },
    [chat],
  );

  const resolveCancellation = useCallback(
    (jobOrData?: any) => {
      chat.setHistory((prev) =>
        prev.map((msg) =>
          msg.isLoading
            ? {
                ...msg,
                content: "Stopped by user.",
                isLoading: false,
              }
            : msg,
        ),
      );
      chat.setIsLoading(false);
      chat.setActiveExecutionId(null);
    },
    [chat],
  );

  const applyStreamDelta = useCallback(
    (payload?: any) => {
      if (!payload || typeof payload !== "object") return;

      const content =
        typeof payload.content === "string" ? payload.content : "";
      const thought =
        typeof payload.thought === "string" ? payload.thought : "";
      const toolCalls = Array.isArray(payload.tool_calls)
        ? payload.tool_calls
        : undefined;

      chat.setHistory((prev) => {
        let updated = false;
        const next = prev.map((msg) => {
          const isActiveLoadingAssistant =
            msg.isLoading &&
            msg.role === "assistant" &&
            (!chat.activeExecutionId ||
              msg.id === chat.activeExecutionId ||
              msg.meta?.id === chat.activeExecutionId);

          if (!isActiveLoadingAssistant) {
            return msg;
          }

          updated = true;
          return {
            ...msg,
            content,
            _thought: thought || msg._thought || "",
            tool_calls: toolCalls ?? msg.tool_calls,
          };
        });

        if (updated) {
          return next;
        }

        return [
          ...prev,
          {
            role: "assistant",
            content,
            _thought: thought,
            tool_calls: toolCalls,
            isLoading: true,
            id: chat.activeExecutionId || `stream-${Date.now()}`,
          },
        ];
      });

    },
    [chat],
  );

  const normalizeExecutionStatusText = useCallback((value?: string | null) => {
    const raw = String(value || "")
      .replace(/<think>[\s\S]*?<\/think>/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!raw || raw.startsWith("chat_id:")) {
      return "";
    }

    const lower = raw.toLowerCase();
    if (lower.startsWith("turn ") && lower.includes("thinking")) {
      return "Thinking...";
    }
    if (lower.startsWith("calling:")) {
      return "Running tool...";
    }
    if (lower === "no_tool_calls") {
      return "Response ready";
    }
    if (lower === "tool_calls_executed") {
      return "Tool step complete";
    }
    if (/[<>]/.test(raw) || raw.length > 96) {
      return "";
    }
    return raw;
  }, []);

  const flushExecutionStatus = useCallback(() => {
    if (statusFlushTimerRef.current) {
      clearTimeout(statusFlushTimerRef.current);
      statusFlushTimerRef.current = null;
    }
    const next = normalizeExecutionStatusText(pendingExecutionStatusRef.current);
    pendingExecutionStatusRef.current = null;
    if (!next || next === lastExecutionStatusRef.current) {
      return;
    }
    lastExecutionStatusRef.current = next;
    chat.setExecutionStatus(next);
  }, [chat, normalizeExecutionStatusText]);

  const scheduleExecutionStatus = useCallback(
    (status?: string | null, immediate = false) => {
      const next = normalizeExecutionStatusText(status);
      if (!next) {
        return;
      }

      pendingExecutionStatusRef.current = next;
      if (
        immediate ||
        next === "Completed" ||
        next === "Canceled" ||
        next.startsWith("Failed:")
      ) {
        flushExecutionStatus();
        return;
      }

      if (statusFlushTimerRef.current) {
        return;
      }

      statusFlushTimerRef.current = setTimeout(() => {
        flushExecutionStatus();
      }, 160);
    },
    [flushExecutionStatus, normalizeExecutionStatusText],
  );

  const deriveExecutionStatus = useCallback(
    (eventType: string, payload: any, message: string) => {
      switch (eventType) {
        case "llm.chat.started":
        case "llm.turn.start":
        case "llm.stream.started":
          return "Thinking...";
        case "llm.stream.delta":
          if (Array.isArray(payload?.tool_calls) && payload.tool_calls.length > 0) {
            return `Calling ${payload.tool_calls.length} tool${
              payload.tool_calls.length === 1 ? "" : "s"
            }...`;
          }
          if (typeof payload?.content === "string" && payload.content.trim()) {
            return "Writing reply...";
          }
          if (typeof payload?.thought === "string" && payload.thought.trim()) {
            return "Thinking...";
          }
          return "";
        case "llm.stream.completed":
          return "Finalizing response...";
        case "llm.goal_loop.continue":
          return "Continuing goal loop...";
        case "llm.goal_loop.complete":
          return "Goal complete";
        case "llm.goal.updated":
          return "Goal updated";
        case "tool.call.start":
          return "Running tool...";
        case "tool.call.result":
          return "Tool finished";
        case "tool.call.error":
          return "Tool failed";
        case "llm.turn.complete":
          return normalizeExecutionStatusText(message);
        case "execution.completed":
          return "Completed";
        case "execution.failed":
          return `Failed: ${
            normalizeExecutionStatusText(message) || "Unknown error"
          }`;
        case "execution.canceled":
          return "Canceled";
        case "execution.started":
        case "execution.updated":
        case "execution.waiting":
        case "execution.resumed":
          return normalizeExecutionStatusText(message);
        default:
          return "";
      }
    },
    [normalizeExecutionStatusText],
  );

  const flushBufferedStream = useCallback(() => {
    if (streamFlushTimerRef.current) {
      clearTimeout(streamFlushTimerRef.current);
      streamFlushTimerRef.current = null;
    }
    const payload = pendingStreamPayloadRef.current;
    pendingStreamPayloadRef.current = null;
    if (payload) {
      applyStreamDelta(payload);
    }
  }, [applyStreamDelta]);

  const scheduleStreamDelta = useCallback(
    (payload?: any, immediate = false) => {
      if (!payload || typeof payload !== "object") {
        return;
      }

      pendingStreamPayloadRef.current = payload;
      if (immediate) {
        flushBufferedStream();
        return;
      }

      if (streamFlushTimerRef.current) {
        return;
      }

      streamFlushTimerRef.current = setTimeout(() => {
        flushBufferedStream();
      }, 120);
    },
    [flushBufferedStream],
  );

  useEffect(() => {
    return () => {
      if (streamFlushTimerRef.current) {
        clearTimeout(streamFlushTimerRef.current);
      }
      if (statusFlushTimerRef.current) {
        clearTimeout(statusFlushTimerRef.current);
      }
      streamFlushTimerRef.current = null;
      statusFlushTimerRef.current = null;
      pendingStreamPayloadRef.current = null;
      pendingExecutionStatusRef.current = null;
    };
  }, []);

  const handleExecutionEvent = useCallback(
    (
      eventType: string,
      detail: any,
      source: "realtime" | "replay" = "realtime",
    ) => {
      const data = detail?.data || detail?.payload || detail;
      const executionId =
        data?.execution_id || data?.id || data?.execution?.id || "";

      if (
        chat.activeExecutionId &&
        executionId &&
        executionId !== chat.activeExecutionId
      ) {
        return;
      }

      const normalizedType = String(data?.event_type || eventType).replace(
        ":",
        ".",
      );
      const message =
        data?.message || data?.progress_message || data?.status || "";
      const payload = data?.payload || data;
      const eventKey = JSON.stringify({
        executionId: executionId || chat.activeExecutionId || "",
        eventType: normalizedType,
        message,
        payload:
          payload && typeof payload === "object"
            ? {
                turn: payload.turn,
                model: payload.model,
                chat_id: payload.chat_id,
                content: payload.content,
                thought: payload.thought,
                finish_reason: payload.finish_reason,
                tool_calls: payload.tool_calls,
              }
            : payload,
      });

      if (
        source === "realtime" &&
        (normalizedType.startsWith("llm.stream.") ||
          normalizedType === "llm.chat.started" ||
          normalizedType === "execution.completed" ||
          normalizedType === "execution.failed" ||
          normalizedType === "execution.canceled")
      ) {
        lastRealtimeStreamAtRef.current = Date.now();
      }

      const eventObj = {
        id:
          data?.id ||
          `${executionId || chat.activeExecutionId || "unknown"}:${normalizedType}:${message}`,
        execution_id: executionId || chat.activeExecutionId || "",
        event_type: normalizedType,
        message,
        payload,
        created_at: data?.created_at || new Date().toISOString(),
        _eventKey: eventKey,
      };

      chat.setExecutionEvents((prev) => {
        if (prev.some((evt) => evt._eventKey === eventKey)) {
          return prev;
        }
        return [...prev.slice(-199), eventObj];
      });

      if (normalizedType === "llm.chat.started") {
        const chatFromPayload =
          eventObj.payload?.chat_id ||
          eventObj.message?.replace("chat_id:", "");
        if (chatFromPayload) {
          chat.setChatId(chatFromPayload);
        }
      }

      if (normalizedType === "llm.goal.updated") {
        const nextGoal = String(eventObj.payload?.goal || eventObj.message || "").trim();
        if (nextGoal) {
          chat.setAgentLoopEnabled(true);
          chat.setAgentGoal(nextGoal);
        }
      }

      if (normalizedType === "llm.stream.delta") {
        scheduleStreamDelta(
          eventObj.payload,
          Boolean(eventObj.payload?.tool_calls) ||
            Boolean(eventObj.payload?.finish_reason),
        );
      } else if (normalizedType === "llm.stream.completed") {
        flushBufferedStream();
      }

      const nextStatus = deriveExecutionStatus(
        normalizedType,
        eventObj.payload,
        eventObj.message,
      );
      if (nextStatus) {
        scheduleExecutionStatus(
          nextStatus,
          normalizedType === "llm.stream.completed" ||
            normalizedType === "execution.completed" ||
            normalizedType === "execution.failed" ||
            normalizedType === "execution.canceled",
        );
      }

      if (normalizedType === "execution.completed" && chat.isLoading) {
        flushBufferedStream();
        resolveCompletion(data);
      } else if (normalizedType === "execution.failed" && chat.isLoading) {
        flushBufferedStream();
        resolveFailure(data);
      } else if (normalizedType === "execution.canceled" && chat.isLoading) {
        flushBufferedStream();
        resolveCancellation(data);
      }
    },
    [
      chat,
      deriveExecutionStatus,
      flushBufferedStream,
      resolveCompletion,
      resolveFailure,
      resolveCancellation,
      scheduleExecutionStatus,
      scheduleStreamDelta,
    ],
  );

  // ── Execution event replay / polling fallback ────────────
  useEffect(() => {
    if (!chat.activeExecutionId) return;
    let cancelled = false;
    lastExecutionStatusRef.current = "";
    pendingExecutionStatusRef.current = null;
    if (statusFlushTimerRef.current) {
      clearTimeout(statusFlushTimerRef.current);
      statusFlushTimerRef.current = null;
    }
    executionEventCursorRef.current = {
      executionId: chat.activeExecutionId,
      offset: 0,
    };
    lastRealtimeStreamAtRef.current = 0;

    const bootstrap = async () => {
      try {
        const res = await chat.client.getExecutionEvents(
          chat.activeExecutionId,
          200,
          0,
        );
        const events = Array.isArray(res?.data) ? res.data : [];
        if (!cancelled) {
          executionEventCursorRef.current = {
            executionId: chat.activeExecutionId,
            offset: events.length,
          };
          events.forEach((event) => {
            handleExecutionEvent("execution.event", event, "replay");
          });
        }
      } catch {
        /* ignore */
      }
      try {
        const job = await api.executions.get(chat.activeExecutionId!);
        const message = job.message || job.progress_message || "";
        if (!cancelled && message) {
          scheduleExecutionStatus(
            deriveExecutionStatus(`execution.${job.status || "updated"}`, job, message),
          );
        }
        if (!cancelled && job.status === "completed") {
          resolveCompletion(job);
        } else if (!cancelled && job.status === "failed") {
          resolveFailure(job);
        } else if (!cancelled && job.status === "canceled") {
          resolveCancellation(job);
        }
      } catch {
        /* ignore */
      }
    };

    const pollPersistedEvents = async () => {
      if (
        !chat.activeExecutionId ||
        executionEventCursorRef.current.executionId !== chat.activeExecutionId
      ) {
        executionEventCursorRef.current = {
          executionId: chat.activeExecutionId,
          offset: 0,
        };
      }

      const quietForMs = Date.now() - lastRealtimeStreamAtRef.current;
      if (lastRealtimeStreamAtRef.current > 0 && quietForMs < 900) {
        return;
      }

      try {
        const res = await chat.client.getExecutionEvents(
          chat.activeExecutionId,
          200,
          executionEventCursorRef.current.offset,
        );
        const events = Array.isArray(res?.data) ? res.data : [];
        if (cancelled || !events.length) {
          return;
        }
        executionEventCursorRef.current = {
          executionId: chat.activeExecutionId,
          offset: executionEventCursorRef.current.offset + events.length,
        };
        events.forEach((event) => {
          handleExecutionEvent("execution.event", event, "replay");
        });
      } catch {
        /* ignore */
      }
    };

    bootstrap();
    const interval = setInterval(() => {
      pollPersistedEvents().catch(() => undefined);
    }, 350);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [
    chat.activeExecutionId,
    chat.client,
    api,
    deriveExecutionStatus,
    handleExecutionEvent,
    resolveCompletion,
    resolveFailure,
    resolveCancellation,
    scheduleExecutionStatus,
  ]);

  useEffect(() => {
    if (chat.activeExecutionId) {
      return;
    }
    executionEventCursorRef.current = {
      executionId: null,
      offset: 0,
    };
    lastRealtimeStreamAtRef.current = 0;
    if (streamFlushTimerRef.current) {
      clearTimeout(streamFlushTimerRef.current);
    }
    if (statusFlushTimerRef.current) {
      clearTimeout(statusFlushTimerRef.current);
    }
    streamFlushTimerRef.current = null;
    statusFlushTimerRef.current = null;
    pendingStreamPayloadRef.current = null;
    pendingExecutionStatusRef.current = null;
    lastExecutionStatusRef.current = "";
  }, [chat.activeExecutionId]);

  // ── Execution event bus subscription ──────────────────────
  useEffect(() => {
    const eventsApi: any = api.events;
    if (!eventsApi?.on) return;

    const subscribedTypes = [
      "execution.created",
      "execution.started",
      "execution.updated",
      "execution.completed",
      "execution.failed",
      "execution.waiting",
      "execution.resumed",
      "execution.event",
      "execution:created",
      "execution:started",
      "execution:updated",
      "execution:completed",
      "execution:failed",
      "execution:waiting",
      "execution:resumed",
      "execution:event",
      "execution.canceled",
      "execution:canceled",
      // Petal events (from ctx.emit)
      "llm.chat.started",
      "llm.chat.completed",
      "llm.stream.delta",
      "llm.stream.completed",
      "llm.message.user",
      "llm.message.assistant",
      "llm.turn.start",
      "llm.goal_loop.complete",
      "tool.call.start",
      "tool.call.result",
      "tool.call.error",
    ];

    const handlers: Array<() => void> = [];

    subscribedTypes.forEach((type) => {
      const handler = (event: any) =>
        handleExecutionEvent(type, event?.detail || event, "realtime");
      const unsub = eventsApi.on(type, handler);
      if (typeof unsub === "function") {
        handlers.push(unsub);
      } else if (eventsApi.off) {
        handlers.push(() => eventsApi.off(type, handler));
      }
    });

    return () => {
      handlers.forEach((fn) => fn());
    };
  }, [api, handleExecutionEvent]);

  // ── Provider name for status badge ────────────────────────
  const activeProviderName = chat.providers.find(
    (p) => p.id === chat.activeProviderId,
  )?.name;

  const handleRefreshProviders = useCallback(() => {
    chat.refreshProviders();
  }, [chat.refreshProviders]);

  const renderMainTabs = () => (
    <div className="h-full w-full flex flex-col min-w-0 min-h-0">
      <div className="flex items-center gap-2 px-4 py-2 border-b border-border/40 shrink-0">
        <div className="flex items-center gap-2 text-sm font-semibold">
          {(() => {
            switch (chat.viewMode) {
              case "chat":
                return (
                  <>
                    <MessageSquare className="h-4 w-4 text-primary" />
                    Chat
                  </>
                );
              case "debug":
                return (
                  <>
                    <Wrench className="h-4 w-4 text-primary" />
                    Tools
                  </>
                );
              case "context":
                return (
                  <>
                    <Layers className="h-4 w-4 text-primary" />
                    Context
                  </>
                );
              case "activity":
                return (
                  <>
                    <Activity className="h-4 w-4 text-primary" />
                    Activity
                  </>
                );
              case "settings":
                return (
                  <>
                    <Settings2 className="h-4 w-4 text-primary" />
                    Settings
                  </>
                );
              case "providers":
                return (
                  <>
                    <Server className="h-4 w-4 text-primary" />
                    Providers
                  </>
                );
              case "systemPrompts":
                return (
                  <>
                    <Wand2 className="h-4 w-4 text-primary" />
                    System Prompts
                  </>
                );
              case "steering":
                return (
                  <>
                    <Sparkles className="h-4 w-4 text-primary" />
                    Steering
                  </>
                );
              default:
                return (
                  <>
                    <BrainCircuit className="h-4 w-4 text-primary" />
                    LLM
                  </>
                );
            }
          })()}
        </div>
        <div className="flex-1" />
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="outline" className="text-[10px] gap-1">
            <Bot className="w-3 h-3" />
            {chat.chatId ? `Chat ${chat.chatId.slice(0, 8)}` : "No chat"}
          </Badge>
          {chat.selectedSystemPromptId && (
            <Badge
              variant="secondary"
              className="text-[10px] gap-1"
              style={
                chat.selectedSystemPromptPersonality.color
                  ? {
                      borderColor: chat.selectedSystemPromptPersonality.color,
                      boxShadow: `inset 0 0 0 1px ${chat.selectedSystemPromptPersonality.color}44`,
                    }
                  : undefined
              }
            >
              <span aria-hidden="true">
                {chat.selectedSystemPromptPersonality.icon}
              </span>
              {chat.selectedSystemPromptPersonality.label}
            </Badge>
          )}
          {activeProviderName && (
            <Badge variant="secondary" className="text-[10px]">
              {activeProviderName}
            </Badge>
          )}
          <Badge variant="secondary" className="text-[10px]">
            {chat.selectedModel || "default"}
          </Badge>
          {chat.effectiveUnlimitedTurns && (
            <Badge variant="outline" className="text-[10px]">
              Unlimited turns
            </Badge>
          )}
        </div>
        {chat.executionStatus && (
          <Badge variant="outline" className="text-[10px] max-w-64 truncate">
            {chat.executionStatus}
          </Badge>
        )}
      </div>

      <div className="flex-1 min-h-0 p-2">
        {chat.viewMode === "chat" && (
          <div className="h-full min-h-0 flex flex-col">
            <LLMChatPanel
              api={api}
              processedHistory={chat.processedHistory}
              activeChatId={chat.chatId}
              initialScrollTop={chat.getChatScrollPosition(chat.chatId)}
              onPersistScrollTop={(value) =>
                chat.updateChatScrollPosition(chat.chatId, value)
              }
              prompt={chat.prompt}
              setPrompt={chat.setPrompt}
              isLoading={chat.isLoading}
              executionStatus={chat.executionStatus}
              activeExecutionId={chat.activeExecutionId}
              onRun={chat.handleRun}
              onCancel={chat.handleCancel}
              onNudge={chat.handleNudge}
              showThoughts={chat.showThoughts}
              setShowThoughts={chat.setShowThoughts}
              showToolCallsInline={chat.showToolCallsInline}
              setShowToolCallsInline={chat.setShowToolCallsInline}
              agentLoopEnabled={chat.agentLoopEnabled}
              setAgentLoopEnabled={chat.setAgentLoopEnabled}
              agentGoal={chat.agentGoal}
              setAgentGoal={chat.setAgentGoal}
              goalPlacement={chat.goalPlacement}
              setGoalPlacement={chat.setGoalPlacement}
              keepRecentMessages={chat.keepRecentMessages}
              setKeepRecentMessages={chat.setKeepRecentMessages}
              maxTurns={chat.maxTurns}
              setMaxTurns={chat.setMaxTurns}
              unlimitedTurns={chat.unlimitedTurns}
              setUnlimitedTurns={chat.setUnlimitedTurns}
              unlimitedTurnsAvailable={chat.unlimitedTurnsAvailable}
              systemPrompts={chat.systemPrompts}
              selectedSystemPromptId={chat.selectedSystemPromptId}
              setSelectedSystemPromptId={chat.setSelectedSystemPromptId}
              selectedSystemPromptLabel={chat.selectedSystemPromptLabel}
              onManageSystemPrompts={chat.handleManageSystemPrompts}
              personalityLabel={chat.selectedSystemPromptPersonality.label}
              personalityIcon={chat.selectedSystemPromptPersonality.icon}
              personalityColor={chat.selectedSystemPromptPersonality.color}
              backendUrl={api.utils.backendUrl}
              onArtifactClick={handleArtifactClick}
              onInvokeRenderableAction={handleRenderableActionInvoke}
              aliasMap={aliasMap}
              contextPreview={chat.activeContextPreview}
              isContextPreviewLoading={chat.isContextPreviewLoading}
              isCompactingContext={chat.isCompactingContext}
              onCompactContext={chat.handleCompactContext}
            />
          </div>
        )}

        {chat.viewMode === "debug" && (
          <div className="h-full min-h-0 flex flex-col">
            <LLMDebugPanel history={chat.processedHistory} />
          </div>
        )}

        {chat.viewMode === "context" && (
          <div className="h-full min-h-0 flex flex-col">
            <LLMContextPanel
              snapshot={chat.latestContextSnapshot}
              buffers={chat.latestContextBuffers}
            />
          </div>
        )}

        {chat.viewMode === "activity" && (
          <div className="h-full min-h-0 flex flex-col">
            <LLMContextPanel
              snapshot={{
                title: "Execution Events",
                messages: chat.executionEvents,
                total: chat.executionEvents.length,
              }}
              buffers={null}
              mode="events"
            />
          </div>
        )}

        {chat.viewMode === "settings" && (
          <div className="h-full min-h-0 flex flex-col">
            <LLMSettingsPanel
              models={chat.models}
              selectedModel={chat.selectedModel}
              setSelectedModel={chat.setSelectedModel}
              contextMode={chat.contextMode}
              setContextMode={chat.setContextMode}
              maxTurns={chat.maxTurns}
              setMaxTurns={chat.setMaxTurns}
              unlimitedTurns={chat.unlimitedTurns}
              setUnlimitedTurns={chat.setUnlimitedTurns}
              unlimitedTurnsAvailable={chat.unlimitedTurnsAvailable}
              selectedSystemPromptId={chat.selectedSystemPromptId}
              setSelectedSystemPromptId={chat.setSelectedSystemPromptId}
              systemPrompts={chat.systemPrompts}
              selectedSystemPromptLabel={chat.selectedSystemPromptLabel}
              onManageSystemPrompts={chat.handleManageSystemPrompts}
              providers={chat.providers}
              activeProviderId={chat.activeProviderId}
              selectedProviderId={chat.selectedProviderId}
              setSelectedProviderId={chat.setSelectedProviderId}
            />
          </div>
        )}

        {chat.viewMode === "providers" && (
          <div className="h-full min-h-0 flex flex-col">
            <ScrollArea className="flex-1 min-h-0 h-full">
              <div className="p-2">
                <ProviderSettings
                  api={api}
                  onProviderChange={handleRefreshProviders}
                />
              </div>
            </ScrollArea>
          </div>
        )}

        {chat.viewMode === "systemPrompts" && (
          <div className="h-full min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-hidden">
              <LLMSystemPromptsPage api={api} pluginId={pluginId} />
            </div>
          </div>
        )}

        {chat.viewMode === "steering" && (
          <div className="h-full min-h-0 flex flex-col">
            <ScrollArea className="flex-1 min-h-0 h-full">
              <div className="p-2">
                <SteeringLensPanel
                  api={api}
                  isLocalSteered={
                    chat.providers.find((p) => p.id === chat.activeProviderId)
                      ?.kind === "local_steered"
                  }
                  onNavigateToProviders={() => chat.setViewMode("providers")}
                />
              </div>
            </ScrollArea>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div
      className={[
        "flex h-full w-full overflow-hidden bg-background text-foreground",
        className ?? "",
      ].join(" ")}
    >
      <TooltipProvider delayDuration={200}>
        <div className="flex flex-col items-center w-10 shrink-0 border-r border-border/40 bg-muted/30 py-2 gap-0.5">
          <div className="flex items-center justify-center h-8 w-8 mb-1">
            <Bot className="h-4 w-4 text-primary" />
          </div>
          <Separator className="w-5 mb-1" />

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant={chat.isSidebarOpen ? "secondary" : "ghost"}
                size="sm"
                className={`h-8 w-8 p-0 ${chat.isSidebarOpen ? "bg-accent" : ""}`}
                onClick={() => chat.setIsSidebarOpen((v) => !v)}
                aria-label={
                  chat.isSidebarOpen
                    ? "Hide conversations"
                    : "Show conversations"
                }
              >
                {chat.isSidebarOpen ? (
                  <PanelLeft
                    className={`h-4 w-4 ${chat.isSidebarOpen ? "text-accent-foreground" : "text-muted-foreground"}`}
                  />
                ) : (
                  <PanelRight
                    className={`h-4 w-4 ${chat.isSidebarOpen ? "text-accent-foreground" : "text-muted-foreground"}`}
                  />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right" className="text-xs">
              {chat.isSidebarOpen ? "Hide conversations" : "Show conversations"}
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                onClick={chat.handleNewChat}
                aria-label="Start new chat"
              >
                <Plus className="h-4 w-4 text-muted-foreground" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right" className="text-xs">
              New chat
            </TooltipContent>
          </Tooltip>

          <Separator className="w-5 my-1" />

          {[
            { id: "chat", label: "Chat", icon: MessageSquare },
            { id: "debug", label: "Tools", icon: Wrench },
            { id: "context", label: "Context", icon: Layers },
            { id: "activity", label: "Activity", icon: Activity },
            { id: "settings", label: "Settings", icon: Settings2 },
            { id: "providers", label: "Providers", icon: Server },
            { id: "systemPrompts", label: "System Prompts", icon: Wand2 },
            { id: "steering", label: "Steering", icon: Sparkles },
          ].map((item) => {
            const Icon = item.icon;
            const isActive = chat.viewMode === item.id;
            return (
              <Tooltip key={item.id}>
                <TooltipTrigger asChild>
                  <Button
                    variant={isActive ? "secondary" : "ghost"}
                    size="sm"
                    className={`h-8 w-8 p-0 ${isActive ? "bg-accent" : ""}`}
                    onClick={() => chat.setViewMode(item.id as any)}
                    aria-label={item.label}
                  >
                    <Icon
                      className={`h-4 w-4 ${isActive ? "text-accent-foreground" : "text-muted-foreground"}`}
                    />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right" className="text-xs">
                  {item.label}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      </TooltipProvider>

      <div
        className={`flex-1 flex flex-col w-full h-full overflow-hidden relative transition-colors ${
          isDragOver ? "bg-primary/10 ring-2 ring-primary inset-0" : ""
        }`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {isDragOver && (
          <div className="absolute inset-0 flex items-center justify-center bg-background/80 z-50 pointer-events-none rounded-lg">
            <div className="text-xl font-bold text-primary animate-pulse border-2 border-primary border-dashed p-8 rounded-xl bg-background/50 backdrop-blur">
              Drop Item to Reference
            </div>
          </div>
        )}

        <div className="flex-1 min-h-0 flex">
          {chat.isSidebarOpen ? (
            <AnyResizablePanelGroup
              direction="horizontal"
              className="h-full w-full min-h-0 min-w-0"
              onLayout={(sizes: number[]) => {
                if (sizes.length >= 2) {
                  chat.setLeftPanelSize(`${Math.round(sizes[0])}%`);
                }
              }}
            >
              <AnyResizablePanel
                defaultSize={chat.leftPanelSize}
                minSize="18%"
                maxSize="36%"
                className="min-h-0 min-w-0 border-r border-border/40"
              >
                <ChatSidebar
                  historySearch={chat.historySearch}
                  onHistorySearchChange={chat.setHistorySearch}
                  onRefreshHistory={chat.refreshHistory}
                  newGroupName={chat.newGroupName}
                  onNewGroupNameChange={chat.setNewGroupName}
                  onCreateGroup={chat.handleCreateGroup}
                  chatGroups={chat.chatGroups}
                  filteredHistory={chat.filteredHistory}
                  onLoadChat={chat.loadChat}
                  onDropOnGroup={chat.handleDropOnGroup}
                  onRemoveFromGroups={chat.handleRemoveFromGroups}
                  onManageSystemPrompts={chat.handleManageSystemPrompts}
                  executionEvents={chat.executionEvents}
                  isLoading={chat.isLoading}
                  activeExecutionId={chat.activeExecutionId}
                  executionStatus={chat.executionStatus}
                  onToggleThoughts={chat.setShowThoughts}
                  showThoughts={chat.showThoughts}
                  contextSnapshot={chat.latestContextSnapshot}
                  contextBuffers={chat.latestContextBuffers}
                />
              </AnyResizablePanel>

              <ResizableHandle />

              <AnyResizablePanel
                defaultSize="100%"
                minSize="42%"
                className="min-h-0 min-w-0"
              >
                {renderMainTabs()}
              </AnyResizablePanel>
            </AnyResizablePanelGroup>
          ) : (
            <div className="flex-1 min-h-0">{renderMainTabs()}</div>
          )}
        </div>
      </div>
    </div>
  );
}
