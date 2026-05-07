import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { Button } from "@embeddr/react-ui/ui";
import { Card } from "@embeddr/react-ui/ui";
import { Switch } from "@embeddr/react-ui/ui";
import { Badge } from "@embeddr/react-ui/ui";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@embeddr/react-ui/ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import { Textarea } from "@embeddr/react-ui/ui";
import {
  Loader2,
  Send,
  Square,
  MessageSquarePlus,
  Minimize2,
  ArrowDown,
  Wand2,
  Target,
  ChevronDown,
  Eye,
  Wrench,
} from "lucide-react";
import { ChatMessage } from "../components/ChatMessage";
import type { LLMContextPreview } from "../client";
import type { LLMNudgeInput, LLMNudgeMode } from "../types";
import { resolvePromptPersonality } from "../utils/personality";
import { EmbeddrDnDTypes } from "@embeddr/react-ui/lib/dnd";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function extractArtifactIdFromDrop(event: React.DragEvent): string | null {
  const types = [
    EmbeddrDnDTypes.ARTIFACT_ID,
    EmbeddrDnDTypes.IMAGE_ID, // legacy
    EmbeddrDnDTypes.ARTIFACT,
  ];
  for (const type of types) {
    const raw = event.dataTransfer.getData(type);
    if (!raw) continue;
    const trimmed = raw.trim();
    if (UUID_RE.test(trimmed)) return trimmed;
    // ARTIFACT payload is a JSON blob; try to parse.
    try {
      const parsed = JSON.parse(trimmed);
      const candidate = String(
        parsed?.id || parsed?.artifactId || parsed?.artifact_id || "",
      ).trim();
      if (UUID_RE.test(candidate)) return candidate;
    } catch {
      // not JSON — ignore
    }
  }
  // Fallback: plain text matching UUID shape
  const plain = event.dataTransfer.getData("text/plain").trim();
  if (UUID_RE.test(plain)) return plain;
  return null;
}

const TURN_OPTIONS = [2, 4, 6, 8, 10, 12, 16, 24, 40];
const STEER_PRESETS = [
  "Be more concise.",
  "Try a different approach.",
  "Fewer tools, more reasoning.",
  "Summarize progress first.",
];
const HISTORY_RENDER_DEFAULT = 160;
const HISTORY_RENDER_STEP = 120;

interface LLMChatPanelProps {
  processedHistory: Array<any>;
  activeChatId?: string | null;
  initialScrollTop?: number;
  onPersistScrollTop?: (scrollTop: number) => void;
  prompt: string;
  setPrompt: (value: string) => void;
  isLoading: boolean;
  onRun: () => void;
  onCancel?: () => void;
  onNudge?: (input: LLMNudgeInput) => void;
  showThoughts: boolean;
  setShowThoughts: (value: boolean) => void;
  showToolCallsInline: boolean;
  setShowToolCallsInline: (value: boolean) => void;
  agentLoopEnabled: boolean;
  setAgentLoopEnabled: (value: boolean) => void;
  agentGoal: string;
  setAgentGoal: (value: string) => void;
  goalPlacement: string;
  setGoalPlacement: (value: string) => void;
  keepRecentMessages: number;
  setKeepRecentMessages: (value: number) => void;
  maxTurns: number;
  setMaxTurns: (value: number) => void;
  unlimitedTurns: boolean;
  setUnlimitedTurns: (value: boolean) => void;
  unlimitedTurnsAvailable: boolean;
  systemPrompts: Array<any>;
  selectedSystemPromptId: string;
  setSelectedSystemPromptId: (value: string) => void;
  selectedSystemPromptLabel?: string;
  onManageSystemPrompts?: () => void;
  personalityLabel?: string;
  personalityIcon?: string;
  personalityColor?: string | null;
  executionStatus?: string;
  activeExecutionId?: string | null;
  backendUrl?: string;
  onArtifactClick?: (artifactId: string) => void;
  onInvokeRenderableAction?: (action: any) => Promise<void>;
  /** @N -> UUID map for the active conversation so `@1` style references
   * in messages still render as artifact cards. */
  aliasMap?: Record<string, string>;
  contextPreview?: LLMContextPreview | null;
  isContextPreviewLoading?: boolean;
  isCompactingContext?: boolean;
  onCompactContext?: () => void;
  api?: any;
}

export function LLMChatPanel({
  api,
  processedHistory,
  activeChatId,
  initialScrollTop = 0,
  onPersistScrollTop,
  prompt,
  setPrompt,
  isLoading,
  onRun,
  onCancel,
  onNudge,
  showThoughts,
  setShowThoughts,
  showToolCallsInline,
  setShowToolCallsInline,
  agentLoopEnabled,
  setAgentLoopEnabled,
  agentGoal,
  setAgentGoal,
  goalPlacement,
  setGoalPlacement,
  keepRecentMessages,
  setKeepRecentMessages,
  maxTurns,
  setMaxTurns,
  unlimitedTurns,
  setUnlimitedTurns,
  unlimitedTurnsAvailable,
  systemPrompts,
  selectedSystemPromptId,
  setSelectedSystemPromptId,
  onManageSystemPrompts,
  personalityColor = null,
  executionStatus = "",
  activeExecutionId = null,
  backendUrl = "",
  onArtifactClick,
  onInvokeRenderableAction,
  aliasMap,
  contextPreview = null,
  isContextPreviewLoading = false,
  isCompactingContext = false,
  onCompactContext,
}: LLMChatPanelProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [nudgeText, setNudgeText] = useState("");
  const [nudgeMode, setNudgeMode] = useState<LLMNudgeMode>("steer");
  const [followStream, setFollowStream] = useState(true);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [renderedHistoryCount, setRenderedHistoryCount] = useState(
    HISTORY_RENDER_DEFAULT,
  );
  const [goalExpanded, setGoalExpanded] = useState(false);
  const canReplaceGoal = agentLoopEnabled || Boolean(agentGoal.trim());
  const previousHistoryLengthRef = useRef(0);

  const getScrollViewport = () => {
    const root = scrollContainerRef.current;
    if (!root) return null;
    return root.querySelector(
      "[data-radix-scroll-area-viewport]",
    ) as HTMLDivElement | null;
  };

  const getDistanceFromBottom = useCallback((node: HTMLDivElement) => {
    return node.scrollHeight - (node.scrollTop + node.clientHeight);
  }, []);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const node = getScrollViewport();
    if (!node) return;
    node.scrollTo({
      top: node.scrollHeight,
      behavior,
    });
  }, []);

  const hiddenHistoryCount = Math.max(
    0,
    processedHistory.length - renderedHistoryCount,
  );
  const displayHistory = useMemo(
    () =>
      hiddenHistoryCount > 0
        ? processedHistory.slice(-renderedHistoryCount)
        : processedHistory,
    [hiddenHistoryCount, processedHistory, renderedHistoryCount],
  );

  useEffect(() => {
    const node = getScrollViewport();
    if (!node) return;
    node.scrollTop = Math.max(0, initialScrollTop || 0);
  }, [activeChatId, initialScrollTop]);

  useEffect(() => {
    previousHistoryLengthRef.current = processedHistory.length;
    setRenderedHistoryCount(
      processedHistory.length <= HISTORY_RENDER_DEFAULT
        ? processedHistory.length
        : HISTORY_RENDER_DEFAULT,
    );
  }, [activeChatId]);

  useEffect(() => {
    const nextLength = processedHistory.length;
    const previousLength = previousHistoryLengthRef.current;
    previousHistoryLengthRef.current = nextLength;

    setRenderedHistoryCount((current) => {
      if (nextLength <= HISTORY_RENDER_DEFAULT) {
        return nextLength;
      }
      const minimum = HISTORY_RENDER_DEFAULT;
      const clampedCurrent = Math.min(nextLength, Math.max(current, minimum));
      const delta = Math.max(0, nextLength - previousLength);
      if (delta > 0 && (!followStream || !isNearBottom)) {
        return Math.min(nextLength, clampedCurrent + delta);
      }
      return clampedCurrent;
    });
  }, [followStream, isNearBottom, processedHistory.length]);

  useEffect(() => {
    const node = getScrollViewport();
    if (!node) return;

    const handleScroll = () => {
      onPersistScrollTop?.(node.scrollTop);
      const nearBottom = getDistanceFromBottom(node) < 120;
      setIsNearBottom(nearBottom);
      if (followStream && !nearBottom) {
        setFollowStream(false);
      }
    };
    setIsNearBottom(getDistanceFromBottom(node) < 120);
    node.addEventListener("scroll", handleScroll, { passive: true });
    return () => node.removeEventListener("scroll", handleScroll);
  }, [followStream, getDistanceFromBottom, onPersistScrollTop]);

  const streamAnchor = useMemo(() => {
    const last = displayHistory[displayHistory.length - 1];
    return [
      displayHistory.length,
      last?.id || "",
      typeof last?.content === "string" ? last.content.length : 0,
      typeof last?._thought === "string" ? last._thought.length : 0,
      Array.isArray(last?.tool_calls) ? last.tool_calls.length : 0,
      isLoading ? 1 : 0,
    ].join(":");
  }, [displayHistory, isLoading]);

  useEffect(() => {
    if (!isLoading || !followStream) return;
    const frame = window.requestAnimationFrame(() => {
      scrollToBottom("auto");
    });
    return () => window.cancelAnimationFrame(frame);
  }, [followStream, isLoading, scrollToBottom, streamAnchor]);

  useEffect(() => {
    if (!activeExecutionId) return;
    setFollowStream(true);
    const frame = window.requestAnimationFrame(() => {
      scrollToBottom("auto");
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeExecutionId, scrollToBottom]);

  useEffect(() => {
    if (!canReplaceGoal && nudgeMode === "goal_replace") {
      setNudgeMode("steer");
    }
  }, [canReplaceGoal, nudgeMode]);

  const contextFillPercent = contextPreview?.request_fill_percent || 0;
  const contextLimitTokens = contextPreview?.context_limit_tokens || 0;
  const requestTokens = contextPreview?.request_total_tokens_estimate || 0;
  const compactableMessages = contextPreview?.compactable_message_count || 0;
  const compactableTokens = contextPreview?.compactable_tokens_estimate || 0;
  const canCompact =
    !!onCompactContext &&
    !isLoading &&
    !isCompactingContext &&
    !!activeChatId &&
    compactableMessages > 0;
  const contextToneClass =
    contextFillPercent >= 90
      ? "bg-red-500/70"
      : contextFillPercent >= 75
        ? "bg-amber-500/70"
        : "bg-emerald-500/70";

  return (
    <Card
      className="h-full w-full flex flex-col min-h-0 bg-background/40 border border-border/40 shadow-none overflow-hidden"
      style={
        personalityColor
          ? {
              borderColor: personalityColor,
              boxShadow: `inset 0 0 0 1px ${personalityColor}33`,
            }
          : undefined
      }
    >
      {personalityColor ? (
        <div
          className="h-0.5 w-full"
          style={{ backgroundColor: personalityColor }}
          aria-hidden="true"
        />
      ) : null}

      {/* ── Header ─────────────────────────────────────────── */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border/40 shrink-0">
        <Select
          value={selectedSystemPromptId || "none"}
          onValueChange={(value) =>
            setSelectedSystemPromptId(value === "none" ? "" : value)
          }
          disabled={isLoading}
        >
          <SelectTrigger className="h-7 w-[180px] max-w-[40vw] bg-background/70 text-xs border-border/40">
            <SelectValue placeholder="No expert" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No expert</SelectItem>
            {systemPrompts.map((prompt) => {
              const personality = resolvePromptPersonality(prompt);
              return (
                <SelectItem key={prompt.id} value={prompt.id}>
                  <span className="flex items-center gap-2 min-w-0">
                    <span aria-hidden="true">{personality.icon}</span>
                    <span className="truncate">
                      {prompt.title ||
                        prompt.metadata_json?.title ||
                        prompt.metadata_json?.name ||
                        prompt.id}
                    </span>
                    {personality.color && (
                      <span
                        className="h-2 w-2 rounded-full border border-border/60 shrink-0"
                        style={{ backgroundColor: personality.color }}
                        aria-hidden="true"
                      />
                    )}
                  </span>
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
        {onManageSystemPrompts && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0 shrink-0"
            onClick={onManageSystemPrompts}
            title="Manage experts"
            aria-label="Manage experts"
          >
            <Wand2 className="w-3.5 h-3.5" />
          </Button>
        )}

        <div className="flex-1" />

        {/* Status indicators */}
        <div className="flex items-center gap-1.5">
          {agentLoopEnabled && agentGoal.trim() && (
            <Badge variant="secondary" className="gap-1 text-[10px] py-0 px-1.5">
              <Target className="w-2.5 h-2.5" />
              Loop
            </Badge>
          )}
          {isLoading && (
            <Badge variant="secondary" className="gap-1 text-[10px] py-0 px-1.5">
              <Loader2 className="w-2.5 h-2.5 animate-spin" />
            </Badge>
          )}
        </div>

        {/* Toggle buttons */}
        <div className="flex items-center border-l border-border/30 pl-2 ml-0.5 gap-0.5">
          <Button
            variant={followStream ? "secondary" : "ghost"}
            size="sm"
            className="h-6 w-6 p-0"
            onClick={() => {
              setFollowStream((v) => !v);
              if (!followStream) scrollToBottom("smooth");
            }}
            title={followStream ? "Auto-scroll on" : "Auto-scroll off"}
          >
            <ArrowDown className="w-3 h-3" />
          </Button>
          <Button
            variant={showThoughts ? "secondary" : "ghost"}
            size="sm"
            className="h-6 w-6 p-0"
            onClick={() => setShowThoughts(!showThoughts)}
            title={showThoughts ? "Thoughts visible" : "Thoughts hidden"}
          >
            <Eye className="w-3 h-3" />
          </Button>
          <Button
            variant={showToolCallsInline ? "secondary" : "ghost"}
            size="sm"
            className="h-6 w-6 p-0"
            onClick={() => setShowToolCallsInline(!showToolCallsInline)}
            title={showToolCallsInline ? "Tools inline" : "Tools collapsed"}
          >
            <Wrench className="w-3 h-3" />
          </Button>
        </div>
      </div>

      {/* ── Status bar (loading) ───────────────────────────── */}
      {isLoading && (
        <div className="px-3 py-1 border-b border-border/30 bg-muted/20 text-[11px] text-muted-foreground flex items-center gap-2 min-w-0 shrink-0">
          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
          <span className="truncate flex-1">
            {executionStatus || "Generating..."}
          </span>
          {activeExecutionId && (
            <span className="font-mono text-[9px] opacity-50 shrink-0">
              {activeExecutionId.slice(0, 8)}
            </span>
          )}
        </div>
      )}

      {/* ── Context bar (compact single-line) ──────────────── */}
      {(contextPreview || isContextPreviewLoading) && (
        <div className="px-3 py-1 border-b border-border/30 bg-muted/10 shrink-0">
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground min-w-0">
            <span
              className={`inline-flex h-2 w-2 rounded-full shrink-0 ${contextToneClass}`}
              aria-hidden="true"
            />
            {isContextPreviewLoading && (
              <Loader2 className="w-2.5 h-2.5 animate-spin shrink-0" />
            )}
            <span className="tabular-nums shrink-0">
              {requestTokens}
              {contextLimitTokens > 0 ? ` / ${contextLimitTokens}` : ""}
            </span>
            {contextLimitTokens > 0 && (
              <span className="text-[10px] opacity-60 shrink-0">
                {Math.round(contextFillPercent)}%
              </span>
            )}
            {contextPreview?.compaction_applied && (
              <Badge variant="outline" className="text-[9px] py-0 px-1">
                auto-fit
              </Badge>
            )}
            <div className="flex-1 min-w-8">
              <div className="h-1 rounded-full bg-muted/40 overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${contextToneClass}`}
                  style={{ width: `${Math.max(2, contextFillPercent)}%` }}
                />
              </div>
            </div>
            {onCompactContext && compactableMessages > 0 && (
              <Button
                size="sm"
                variant={
                  contextPreview?.compaction_recommended ? "default" : "ghost"
                }
                onClick={onCompactContext}
                disabled={!canCompact}
                className="h-5 px-1.5 text-[10px] gap-1 shrink-0"
                title={`Compact ${compactableMessages} message(s) · ~${compactableTokens} tokens reclaimable`}
              >
                {isCompactingContext ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Minimize2 className="w-3 h-3" />
                )}
                {compactableMessages}
              </Button>
            )}
          </div>
        </div>
      )}

      {/* ── Chat history ───────────────────────────────────── */}
      <div className="relative flex-1 min-h-0">
        <ScrollArea ref={scrollContainerRef} className="flex-1 min-h-0 h-full">
          <div className="p-4 flex flex-col gap-3">
            {hiddenHistoryCount > 0 && (
              <div className="rounded-md border border-border/40 bg-muted/15 p-2 text-xs text-muted-foreground flex items-center justify-between gap-2">
                <span>
                  Showing latest {displayHistory.length} of{" "}
                  {processedHistory.length}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 text-[10px] px-2"
                    onClick={() =>
                      setRenderedHistoryCount((current) =>
                        Math.min(
                          processedHistory.length,
                          current + HISTORY_RENDER_STEP,
                        ),
                      )
                    }
                  >
                    Load older
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 text-[10px] px-2"
                    onClick={() =>
                      setRenderedHistoryCount(processedHistory.length)
                    }
                  >
                    All
                  </Button>
                </div>
              </div>
            )}
            {displayHistory.length === 0 ? (
              <div className="text-muted-foreground text-sm rounded-md border border-dashed border-border/50 p-4 bg-muted/20">
                Start a new conversation.
              </div>
            ) : (
              displayHistory.map((msg, i) => (
                <ChatMessage
                  key={msg.id || i}
                  api={api}
                  msg={msg}
                  showToolCalls={showToolCallsInline}
                  showThoughts={showThoughts}
                  backendUrl={backendUrl}
                  onArtifactClick={onArtifactClick}
                  onInvokeRenderableAction={onInvokeRenderableAction}
                  aliasMap={aliasMap}
                />
              ))
            )}
          </div>
        </ScrollArea>
        {isLoading && !followStream && !isNearBottom && (
          <div className="absolute bottom-3 right-3 z-10">
            <Button
              size="sm"
              variant="secondary"
              className="rounded-full shadow-sm h-7 text-xs gap-1"
              onClick={() => {
                setFollowStream(true);
                scrollToBottom("smooth");
              }}
            >
              <ArrowDown className="w-3 h-3" />
              Follow
            </Button>
          </div>
        )}
      </div>

      {/* ── Bottom input area ──────────────────────────────── */}
      <div className="px-3 pb-3 pt-2 border-t border-border/50 flex flex-col gap-1.5 shrink-0">
        {/* Nudge bar — compact inline input during loading */}
        {isLoading && onNudge && (
          <>
            <div className="flex items-center gap-1.5 rounded-md bg-muted/20 border border-border/30 p-1.5">
              <div className="inline-flex rounded border border-border/40 bg-background/70 overflow-hidden shrink-0">
                <button
                  type="button"
                  className={`px-2 py-1 text-[10px] transition-colors ${
                    nudgeMode === "steer"
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:bg-muted/50"
                  }`}
                  onClick={() => setNudgeMode("steer")}
                >
                  Steer
                </button>
                {canReplaceGoal && (
                  <button
                    type="button"
                    className={`px-2 py-1 text-[10px] border-l border-border/40 transition-colors ${
                      nudgeMode === "goal_replace"
                        ? "bg-accent text-accent-foreground"
                        : "text-muted-foreground hover:bg-muted/50"
                    }`}
                    onClick={() => setNudgeMode("goal_replace")}
                  >
                    Goal
                  </button>
                )}
              </div>
              <input
                type="text"
                value={nudgeText}
                onChange={(e) => setNudgeText(e.target.value)}
                placeholder={
                  nudgeMode === "goal_replace"
                    ? "New goal..."
                    : "Steer this turn..."
                }
                className="flex-1 min-w-0 bg-transparent text-xs outline-none placeholder:text-muted-foreground/50 px-1"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const text = nudgeText.trim();
                    if (!text) return;
                    onNudge({
                      message: text,
                      mode: nudgeMode,
                      goal:
                        nudgeMode === "goal_replace" ? text : undefined,
                    });
                    setNudgeText("");
                  }
                }}
              />
              <Button
                size="sm"
                variant="ghost"
                className="h-6 w-6 p-0 shrink-0"
                onClick={() => {
                  const text = nudgeText.trim();
                  if (!text) return;
                  onNudge({
                    message: text,
                    mode: nudgeMode,
                    goal: nudgeMode === "goal_replace" ? text : undefined,
                  });
                  setNudgeText("");
                }}
                disabled={!nudgeText.trim()}
                title={
                  nudgeMode === "goal_replace"
                    ? "Replace the active goal"
                    : "Inject steering message"
                }
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
              </Button>
            </div>
            {nudgeMode === "steer" && (
              <div className="flex flex-wrap gap-1 px-0.5">
                {STEER_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="text-[10px] text-muted-foreground hover:text-foreground px-1.5 py-0.5 rounded border border-border/30 bg-background/50 hover:bg-muted/50 transition-colors"
                    onClick={() =>
                      onNudge({ message: preset, mode: "steer" })
                    }
                  >
                    {preset}
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {/* Goal loop — collapsible bar */}
        <Collapsible open={goalExpanded} onOpenChange={setGoalExpanded}>
          <div className="rounded-md border border-border/30 bg-muted/10 overflow-hidden">
            <div className="flex items-center gap-2 px-2.5 py-1.5">
              {/* Switch is separate from trigger so they don't conflict */}
              <div onClick={(e) => e.stopPropagation()}>
                <Switch
                  checked={agentLoopEnabled}
                  onCheckedChange={(checked) => {
                    setAgentLoopEnabled(checked);
                    if (checked) setGoalExpanded(true);
                  }}
                  disabled={isLoading}
                />
              </div>
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="flex-1 flex items-center gap-2 min-w-0 text-left rounded px-1 -mx-1 py-0.5 hover:bg-muted/20 transition-colors"
                >
                  <span className="text-xs font-medium text-foreground/80 shrink-0">
                    Goal loop
                  </span>
                  {agentLoopEnabled &&
                    agentGoal.trim() &&
                    !goalExpanded && (
                      <span className="text-[11px] text-muted-foreground truncate flex-1">
                        {agentGoal}
                      </span>
                    )}
                  {agentLoopEnabled && !goalExpanded && (
                    <span className="text-[10px] text-muted-foreground tabular-nums shrink-0">
                      {unlimitedTurns ? "\u221E" : maxTurns} turns
                    </span>
                  )}
                  <ChevronDown
                    className={`w-3 h-3 text-muted-foreground/50 shrink-0 transition-transform duration-200 ${
                      goalExpanded ? "rotate-180" : ""
                    }`}
                  />
                </button>
              </CollapsibleTrigger>
            </div>
            <CollapsibleContent>
              <div className="px-2.5 pb-2.5 space-y-2 border-t border-border/20">
                <Textarea
                  value={agentGoal}
                  onChange={(e) => setAgentGoal(e.target.value)}
                  placeholder="e.g. show the user images of bunnies"
                  className="min-h-14 max-h-24 resize-y text-xs mt-2"
                  disabled={isLoading || !agentLoopEnabled}
                />
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-muted-foreground">
                  <label className="flex items-center gap-1.5">
                    <span>Inject</span>
                    <Select
                      value={goalPlacement}
                      onValueChange={setGoalPlacement}
                      disabled={isLoading || !agentLoopEnabled}
                    >
                      <SelectTrigger className="h-6 w-[80px] bg-background/70 text-[11px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="append">Append</SelectItem>
                        <SelectItem value="prepend">Prepend</SelectItem>
                      </SelectContent>
                    </Select>
                  </label>
                  <label className="flex items-center gap-1.5">
                    <span>Keep</span>
                    <input
                      type="number"
                      min={4}
                      max={100}
                      step={1}
                      value={keepRecentMessages}
                      onChange={(e) =>
                        setKeepRecentMessages(
                          Math.max(
                            4,
                            Math.min(100, Number(e.target.value || 12)),
                          ),
                        )
                      }
                      disabled={isLoading || !agentLoopEnabled}
                      className="h-6 w-14 rounded border border-input bg-background px-1.5 text-[11px] text-foreground"
                    />
                    <span>msgs</span>
                  </label>
                  <label className="flex items-center gap-1.5">
                    <Select
                      value={String(maxTurns)}
                      onValueChange={(v) => setMaxTurns(Number(v))}
                      disabled={
                        isLoading ||
                        !agentLoopEnabled ||
                        (unlimitedTurnsAvailable && unlimitedTurns)
                      }
                    >
                      <SelectTrigger className="h-6 w-[80px] bg-background/70 text-[11px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TURN_OPTIONS.map((t) => (
                          <SelectItem key={t} value={String(t)}>
                            {t} turns
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </label>
                  <label className="flex items-center gap-1.5">
                    <Switch
                      checked={
                        unlimitedTurnsAvailable ? unlimitedTurns : false
                      }
                      onCheckedChange={setUnlimitedTurns}
                      disabled={
                        isLoading ||
                        !unlimitedTurnsAvailable ||
                        !agentLoopEnabled
                      }
                    />
                    <span>
                      Unlimited
                      {!unlimitedTurnsAvailable ? " (local only)" : ""}
                    </span>
                  </label>
                </div>
              </div>
            </CollapsibleContent>
          </div>
        </Collapsible>

        {/* Main input */}
        <div className="flex gap-2">
          <Textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              isLoading
                ? "AI is working... use nudge bar above to steer"
                : agentLoopEnabled
                  ? "Kickoff instruction (optional)..."
                  : "Ask Embeddr... (drop an artifact to reference it)"
            }
            className="min-h-10 max-h-32 resize-y"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (!isLoading) {
                  onRun();
                }
              }
            }}
            onDragOver={(e) => {
              // Accept artifact drops. Server-side UUIDAliasMap encodes the
              // raw UUID into an @N token when the message is added to
              // context, so the LLM sees a compact, stable reference.
              if (
                e.dataTransfer.types.includes(EmbeddrDnDTypes.ARTIFACT_ID) ||
                e.dataTransfer.types.includes(EmbeddrDnDTypes.IMAGE_ID) ||
                e.dataTransfer.types.includes(EmbeddrDnDTypes.ARTIFACT)
              ) {
                e.preventDefault();
                e.dataTransfer.dropEffect = "copy";
              }
            }}
            onDrop={(e) => {
              const artifactId = extractArtifactIdFromDrop(e);
              if (!artifactId) return;
              e.preventDefault();
              const target = e.currentTarget as HTMLTextAreaElement;
              const start = target.selectionStart ?? prompt.length;
              const end = target.selectionEnd ?? prompt.length;
              const before = prompt.slice(0, start);
              const after = prompt.slice(end);
              // Pad with spaces so the UUID doesn't collide with adjacent
              // tokens; the server will rewrite it to @N on ingest.
              const padBefore = before && !before.endsWith(" ") ? " " : "";
              const padAfter = after && !after.startsWith(" ") ? " " : "";
              const inserted = `${padBefore}${artifactId}${padAfter}`;
              setPrompt(before + inserted + after);
              // Restore caret just past the inserted id
              requestAnimationFrame(() => {
                const pos = (before + inserted).length;
                try {
                  target.focus();
                  target.setSelectionRange(pos, pos);
                } catch {
                  // no-op
                }
              });
            }}
            disabled={isLoading}
          />
          {isLoading && onCancel ? (
            <Button
              onClick={onCancel}
              variant="destructive"
              className="self-end"
              title="Stop generation"
            >
              <Square className="w-4 h-4" />
            </Button>
          ) : (
            <Button onClick={onRun} disabled={isLoading} className="self-end">
              <Send className="w-4 h-4" />
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
