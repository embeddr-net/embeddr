import { Card } from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import { Badge } from "@embeddr/react-ui/ui";
import { Layers, Zap, MessageSquare, Bot, User, Wrench, Info } from "lucide-react";

interface LLMContextPanelProps {
  snapshot: any;
  buffers: any;
  mode?: "context" | "events";
}

const EVENT_COLORS: Record<string, string> = {
  "execution.started": "text-blue-400",
  "execution.updated": "text-sky-400",
  "execution.completed": "text-green-400",
  "execution.failed": "text-red-400",
  "artifact.created": "text-purple-400",
  "artifact.preview": "text-violet-400",
};

const ROLE_CONFIG: Record<string, { icon: any; color: string; label: string }> = {
  system: { icon: Info, color: "text-amber-400", label: "System" },
  user: { icon: User, color: "text-blue-400", label: "User" },
  assistant: { icon: Bot, color: "text-green-400", label: "Assistant" },
  tool: { icon: Wrench, color: "text-purple-400", label: "Tool" },
};

export default function LLMContextPanel({
  snapshot,
  buffers,
  mode = "context",
}: LLMContextPanelProps) {
  // ── Activity / Events mode ──
  if (mode === "events") {
    const events = snapshot?.messages || [];
    return (
      <div className="flex-1 min-h-0 flex flex-col">
        <div className="flex items-center gap-3 mb-3 shrink-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Zap className="w-3.5 h-3.5" />
            {snapshot?.title || "Activity"}
          </div>
          <Badge variant="outline" className="text-[10px]">
            {snapshot?.total || 0}
          </Badge>
        </div>

        <ScrollArea className="flex-1 min-h-0">
          <div className="space-y-1.5">
            {events.map((event: any, idx: number) => {
              const typeColor = EVENT_COLORS[event.event_type] || "text-muted-foreground";
              return (
                <div
                  key={event.id || idx}
                  className="flex items-start gap-2.5 rounded-md border border-border/30 px-3 py-2 text-xs hover:bg-muted/20 transition-colors"
                >
                  <div className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${typeColor.replace("text-", "bg-")}`} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`font-medium ${typeColor}`}>
                        {event.event_type}
                      </span>
                      <span className="text-[10px] text-muted-foreground/60 shrink-0 font-mono">
                        {new Date(event.created_at).toLocaleTimeString()}
                      </span>
                    </div>
                    {event.message && (
                      <div className="text-[11px] text-muted-foreground mt-0.5 truncate">
                        {event.message}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {events.length === 0 && (
              <div className="flex flex-col items-center justify-center py-12 text-muted-foreground/50">
                <Zap className="w-8 h-8 mb-2" />
                <div className="text-sm">No activity yet</div>
                <div className="text-[11px]">Events will appear here during execution</div>
              </div>
            )}
          </div>
        </ScrollArea>
      </div>
    );
  }

  // ── Context mode ──
  const buffersList = buffers?.buffers || {};
  const compiled = snapshot?.messages || [];
  const usage = snapshot?.usage || buffers?.usage || {};
  const contextLimit = snapshot?.context_limit_tokens || 0;
  const approxTokens = usage?.approx_tokens || 0;
  const fillPercent = contextLimit
    ? Math.min(100, Math.round((approxTokens / contextLimit) * 100))
    : 0;
  const fillColor = fillPercent > 85 ? "bg-red-500/70" : fillPercent > 65 ? "bg-amber-500/60" : "bg-primary/60";

  return (
    <div className="flex-1 min-h-0 grid grid-cols-2 gap-3">
      {/* Buffers + usage */}
      <div className="flex flex-col min-h-0 gap-3">
        {/* Token usage card */}
        <Card className="p-3 shrink-0">
          <div className="flex items-center justify-between text-[11px] mb-1.5">
            <span className="flex items-center gap-1.5 font-medium text-muted-foreground">
              <Layers className="w-3 h-3" />
              Context Usage
            </span>
            <span className="font-mono text-muted-foreground/70">
              {contextLimit
                ? `${approxTokens.toLocaleString()} / ${contextLimit.toLocaleString()}`
                : `${approxTokens.toLocaleString()} tokens`}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-muted/40 overflow-hidden">
            <div
              className={`h-full ${fillColor} transition-all`}
              style={{ width: `${fillPercent}%` }}
            />
          </div>
          {fillPercent > 0 && (
            <div className="text-[10px] text-muted-foreground/50 mt-1 text-right">
              {fillPercent}% used
            </div>
          )}
        </Card>

        {/* Buffers list */}
        <Card className="p-3 flex-1 min-h-0 flex flex-col">
          <div className="flex items-center justify-between mb-2 shrink-0">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Buffers
            </span>
            <Badge variant="outline" className="text-[10px]">
              {Object.keys(buffersList).length}
            </Badge>
          </div>
          <ScrollArea className="flex-1 min-h-0">
            <div className="space-y-2">
              {Object.entries(buffersList).map(([key, value]: [string, any]) => (
                <div key={key} className="rounded-md border border-border/30 px-3 py-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium capitalize">{key}</span>
                    <Badge variant="secondary" className="text-[9px]">
                      {value.count}
                    </Badge>
                  </div>
                  {value.preview && (
                    <div className="text-[10px] text-muted-foreground/70 mt-1 truncate">
                      {value.preview}
                    </div>
                  )}
                </div>
              ))}
              {Object.keys(buffersList).length === 0 && (
                <div className="text-[11px] text-muted-foreground/50 text-center py-4">
                  No buffers captured yet
                </div>
              )}
            </div>
          </ScrollArea>
        </Card>
      </div>

      {/* Compiled context — structured message view */}
      <Card className="p-3 min-h-0 flex flex-col">
        <div className="flex items-center justify-between mb-2 shrink-0">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Compiled Context
          </span>
          <Badge variant="outline" className="text-[10px]">
            {compiled.length} msg{compiled.length !== 1 ? "s" : ""}
          </Badge>
        </div>
        <ScrollArea className="flex-1 min-h-0">
          {compiled.length > 0 ? (
            <div className="space-y-1.5">
              {compiled.map((msg: any, idx: number) => {
                const role = msg.role || "system";
                const config = ROLE_CONFIG[role] || ROLE_CONFIG.system;
                const Icon = config.icon;
                const content = typeof msg.content === "string"
                  ? msg.content
                  : msg.content
                    ? JSON.stringify(msg.content, null, 2)
                    : "";
                const preview = content.length > 200 ? content.slice(0, 200) + "..." : content;

                return (
                  <div
                    key={idx}
                    className="rounded-md border border-border/20 px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <Icon className={`w-3 h-3 ${config.color}`} />
                      <span className={`font-medium ${config.color}`}>{config.label}</span>
                      {msg.name && (
                        <span className="text-muted-foreground/50 font-mono">({msg.name})</span>
                      )}
                    </div>
                    <div className="text-muted-foreground whitespace-pre-wrap break-words leading-relaxed">
                      {preview || <span className="italic text-muted-foreground/40">empty</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-12 text-muted-foreground/50">
              <MessageSquare className="w-8 h-8 mb-2" />
              <div className="text-sm">No compiled context yet</div>
              <div className="text-[11px]">Send a message to see the compiled context</div>
            </div>
          )}
        </ScrollArea>
      </Card>
    </div>
  );
}
