import { Button } from "@embeddr/react-ui/ui";
import { Badge } from "@embeddr/react-ui/ui";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@embeddr/react-ui/ui";
import {
  Check,
  Copy,
  Loader2,
  Wrench,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { useEffect, useMemo, useState, memo } from "react";
import { MarkdownMessage } from "./MarkdownMessage";
import { RenderableHost } from "./RenderableHost";

type ChatMessageKind =
  | "user"
  | "assistant"
  | "system"
  | "tool"
  | "error"
  | "thought";

export const ChatMessage = memo(
  ({
    api,
    msg,
    showToolCalls = false,
    showThoughts = false,
    backendUrl = "",
    onArtifactClick,
    onInvokeRenderableAction,
    aliasMap,
  }: {
    api?: any;
    msg: any;
    showToolCalls?: boolean;
    showThoughts?: boolean;
    backendUrl?: string;
    onArtifactClick?: (id: string) => void;
    onInvokeRenderableAction?: (action: any) => Promise<void>;
    aliasMap?: Record<string, string>;
  }) => {
    const [copied, setCopied] = useState(false);
    const [detailsOpen, setDetailsOpen] = useState(false);
    const [thoughtOpen, setThoughtOpen] = useState(false);

    const uiKind = (msg?._uiKind ||
      msg?.role ||
      "assistant") as ChatMessageKind;
    const hasToolCalls =
      Array.isArray(msg?.tool_calls) && msg.tool_calls.length > 0;
    const toolOutputs = msg?._resolvedToolOutputs || {};
    const renderableOutputs = hasToolCalls
      ? msg.tool_calls
          .map((tc: any) => toolOutputs?.[tc.id])
          .filter((out: any) => Boolean(out?._renderable))
      : [];
    const runningCount = hasToolCalls
      ? msg.tool_calls.filter((tc: any) => !toolOutputs[tc.id]).length
      : 0;
    const toolCallLabel = `${msg.tool_calls?.length || 0} tool call${
      msg.tool_calls?.length === 1 ? "" : "s"
    }${runningCount ? ` · ${runningCount} running` : " · done"}`;
    const hasThought = Boolean(
      (msg?._thought && String(msg._thought).trim()) || msg?._hasOpenThink,
    );
    const hasContent = Boolean(msg?.content && String(msg.content).trim());

    useEffect(() => {
      if (showThoughts && hasThought && msg.isLoading) {
        setThoughtOpen(true);
      }
    }, [showThoughts, hasThought, msg.isLoading]);

    const onCopy = () => {
      if (!msg.content) return;
      navigator.clipboard.writeText(msg.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    };

    const renderToolCalls = () => {
      if (!hasToolCalls) return null;

      return (
        <div className="space-y-2 min-w-0">
          {msg.tool_calls.map((tc: any, idx: number) => {
            const output = toolOutputs?.[tc.id];

            return (
              <div
                key={idx}
                className="bg-background/20 border border-border/30 rounded text-xs font-mono flex flex-col w-full overflow-hidden min-w-0"
              >
                <div className="flex items-center gap-2 bg-black/5 px-2 py-1 border-b border-white/5 min-w-0">
                  <Wrench className="w-3 h-3 opacity-40 shrink-0" />
                  <span className="text-foreground/80 font-medium truncate text-[11px]">
                    {tc.function?.name || "Unknown Tool"}
                  </span>
                  <span className="ml-auto opacity-40 text-[10px] shrink-0 flex items-center gap-1">
                    {output ? (
                      <Check className="w-2.5 h-2.5 text-green-500/70" />
                    ) : (
                      <Loader2 className="w-2.5 h-2.5 animate-spin" />
                    )}
                    {output ? "done" : "running"}
                  </span>
                </div>

                <div className="px-2 py-1.5 opacity-70 whitespace-pre-wrap text-[11px] leading-relaxed border-b border-dashed border-white/5 min-w-0 wrap-anywhere">
                  <div className="select-text">{tc.function?.arguments}</div>
                </div>

                {output && (
                  <div className="px-2 py-1.5 bg-secondary/5 font-mono text-[11px] whitespace-pre-wrap text-muted-foreground min-w-0 wrap-anywhere">
                    <div className="select-text">{output.content}</div>
                    {output?._renderable ? (
                      <RenderableHost
                        renderable={output._renderable}
                        onInvokeAction={onInvokeRenderableAction}
                      />
                    ) : null}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      );
    };

    const renderThoughtTrace = () => {
      if (!showThoughts || !hasThought) return null;

      return (
        <Collapsible
          open={thoughtOpen}
          onOpenChange={setThoughtOpen}
          className="mb-3"
        >
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className={`w-full rounded border text-left transition-colors ${
                msg.isLoading
                  ? "border-amber-500/25 bg-amber-500/5 hover:bg-amber-500/10"
                  : "border-border/30 bg-muted/15 hover:bg-muted/25"
              }`}
            >
              <div className="flex items-center gap-2 px-2.5 py-1.5 text-xs min-w-0">
                <span className="text-[10px] text-muted-foreground/70 uppercase tracking-wide shrink-0">
                  Thought
                </span>
                {msg.isLoading && (
                  <span className="inline-flex h-1.5 w-1.5 rounded-full bg-amber-500/80 animate-pulse shrink-0" />
                )}
                <span className="flex-1" />
                {thoughtOpen ? (
                  <ChevronUp className="w-3 h-3 shrink-0 opacity-50" />
                ) : (
                  <ChevronDown className="w-3 h-3 shrink-0 opacity-50" />
                )}
              </div>
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-2">
            <div
              className={`rounded-md border overflow-hidden ${
                msg.isLoading
                  ? "border-amber-500/25 bg-amber-500/5"
                  : "border-border/40 bg-muted/20"
              }`}
            >
              {msg.isLoading && (
                <div className="h-1 w-full bg-gradient-to-r from-transparent via-amber-400/40 to-transparent animate-pulse" />
              )}
              <div className="p-3 text-xs leading-relaxed">
                {msg?._thought ? (
                  <MarkdownMessage
                    api={api}
                    content={msg._thought}
                    backendUrl={backendUrl}
                    onArtifactClick={onArtifactClick}
                    aliasMap={aliasMap}
                  />
                ) : msg.isLoading ? (
                  <div className="text-muted-foreground italic">Thinking...</div>
                ) : null}
              </div>
            </div>
          </CollapsibleContent>
        </Collapsible>
      );
    };

    if (msg.role === "tool") return null;

    const isToolOnly = !msg.content && hasToolCalls;

    const roleBadge = useMemo(() => {
      switch (uiKind) {
        case "user":
          return <Badge variant="secondary">User</Badge>;
        case "assistant":
          return <Badge variant="secondary">Assistant</Badge>;
        case "thought":
          return <Badge variant="outline">Thought</Badge>;
        case "system":
          return <Badge variant="outline">System</Badge>;
        case "error":
          return <Badge variant="destructive">Error</Badge>;
        default:
          return <Badge variant="secondary">{uiKind}</Badge>;
      }
    }, [uiKind]);

    return (
      <div
        className={`group relative px-3 py-2.5 max-w-full text-sm min-w-0 overflow-hidden rounded-lg ${
          uiKind === "user"
            ? "bg-primary/5 ml-6 border border-primary/10"
            : uiKind === "error"
              ? "bg-destructive/5 border border-destructive/20"
              : uiKind === "thought"
                ? "bg-muted/30 border border-border/30"
                : "bg-card/60 border border-border/30"
        }`}
        style={{
          contentVisibility: "auto",
          containIntrinsicSize: "240px",
        }}
      >
        <div className="flex items-center gap-1.5 mb-1.5 select-none min-w-0">
          {roleBadge}
          {msg.isLoading && <Loader2 className="w-3 h-3 animate-spin ml-0.5" />}
          {hasToolCalls && (
            <Badge
              variant={runningCount ? "secondary" : "outline"}
              className="text-[10px] py-0"
            >
              {runningCount ? (
                <Loader2 className="w-3 h-3 animate-spin inline mr-1" />
              ) : (
                <Wrench className="w-3 h-3 inline mr-1" />
              )}
              {toolCallLabel}
            </Badge>
          )}
        </div>

        <div className="leading-relaxed wrap-anywhere min-w-0 max-w-full overflow-hidden">
          {renderThoughtTrace()}

          {isToolOnly ? (
            <div className="text-xs text-muted-foreground">
              Running tool calls...
            </div>
          ) : msg.isLoading && !hasContent && !hasThought ? (
            <div className="text-xs text-muted-foreground flex items-center gap-2">
              <Loader2 className="w-3 h-3 animate-spin" />
              Waiting for model response...
            </div>
          ) : (
            <>
              {hasContent ? (
                <MarkdownMessage
                  api={api}
                  content={msg.content}
                  backendUrl={backendUrl}
                  onArtifactClick={onArtifactClick}
                  aliasMap={aliasMap}
                />
              ) : msg.isLoading && hasThought ? (
                <div className="text-xs text-muted-foreground flex items-center gap-2">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Thinking...
                </div>
              ) : null}
            </>
          )}

          {renderableOutputs.length > 0 && !showToolCalls ? (
            <div className="mt-2 space-y-2">
              {renderableOutputs.map((out: any, idx: number) => (
                <RenderableHost
                  key={out?.tool_call_id || out?.id || `renderable-${idx}`}
                  renderable={out._renderable}
                  onInvokeAction={onInvokeRenderableAction}
                />
              ))}
            </div>
          ) : null}

          {showToolCalls && renderToolCalls()}
        </div>

        {hasToolCalls && !showToolCalls && (
          <details
            className="mt-3 border-t border-border/30 pt-3 text-[11px]"
            open={detailsOpen}
            onToggle={(e) =>
              setDetailsOpen((e.target as HTMLDetailsElement).open)
            }
          >
            <summary className="cursor-pointer flex items-center gap-2 text-[10px] uppercase tracking-widest opacity-60">
              {detailsOpen ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
              Details
            </summary>
            {hasToolCalls && <div className="mt-3">{renderToolCalls()}</div>}
          </details>
        )}

        {(msg.role === "assistant" || msg.role === "user") &&
          !msg.isLoading &&
          msg.content && (
            <Button
              variant="ghost"
              size="icon"
              className="absolute top-2 right-2 h-6 w-6 opacity-0 group-hover:opacity-100 transition-opacity bg-background/50 hover:bg-background"
              onClick={onCopy}
              title="Copy text"
            >
              {copied ? (
                <Check className="w-3 h-3 text-green-500" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
            </Button>
          )}

        {msg.meta && !msg.isLoading && msg.role === "assistant" && (
          <div className="mt-1.5 pt-1.5 border-t border-border/30 text-[9px] font-mono opacity-40 min-w-0">
            {msg.meta.id?.slice(0, 8)}
          </div>
        )}
      </div>
    );
  },
);
