import { useMemo } from "react";
import { Badge } from "@embeddr/react-ui/ui";
import { Card } from "@embeddr/react-ui/ui";
import { Wrench, MessageSquare, Clock, Hash } from "lucide-react";
import { ToolCallList } from "../components/ToolCallList";

interface LLMDebugPanelProps {
  history: Array<any>;
}

export function LLMDebugPanel({ history }: LLMDebugPanelProps) {
  const stats = useMemo(() => {
    let totalMessages = history.length;
    let userMessages = 0;
    let assistantMessages = 0;
    let toolCalls = 0;
    const toolNames = new Set<string>();

    history.forEach((msg) => {
      if (msg?.role === "user") userMessages++;
      if (msg?.role === "assistant") assistantMessages++;
      if (msg?.tool_calls && Array.isArray(msg.tool_calls)) {
        toolCalls += msg.tool_calls.length;
        msg.tool_calls.forEach((tc: any) => {
          const name = tc.function?.name;
          if (name) toolNames.add(name);
        });
      }
    });

    return { totalMessages, userMessages, assistantMessages, toolCalls, uniqueTools: toolNames.size };
  }, [history]);

  return (
    <div className="flex flex-1 min-h-0 gap-3">
      {/* Tool calls */}
      <div className="flex-1 flex flex-col min-h-0">
        <div className="flex items-center gap-3 mb-3 shrink-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Wrench className="w-3.5 h-3.5" />
            Tool Calls
          </div>
          {stats.toolCalls > 0 && (
            <Badge variant="outline" className="text-[10px]">
              {stats.toolCalls} call{stats.toolCalls !== 1 ? "s" : ""}
            </Badge>
          )}
          {stats.uniqueTools > 0 && (
            <Badge variant="secondary" className="text-[10px]">
              {stats.uniqueTools} tool{stats.uniqueTools !== 1 ? "s" : ""}
            </Badge>
          )}
        </div>
        <div className="flex-1 min-h-0">
          <ToolCallList history={history} />
        </div>
      </div>

      {/* Stats sidebar */}
      <div className="w-48 shrink-0 space-y-2">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">
          Session Stats
        </div>
        <Card className="p-3 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <MessageSquare className="w-3 h-3" /> Messages
            </span>
            <span className="font-mono font-medium">{stats.totalMessages}</span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <Hash className="w-3 h-3" /> User
            </span>
            <span className="font-mono font-medium">{stats.userMessages}</span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <Hash className="w-3 h-3" /> Assistant
            </span>
            <span className="font-mono font-medium">{stats.assistantMessages}</span>
          </div>
          <div className="border-t border-border/40 pt-2 flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <Wrench className="w-3 h-3" /> Tool calls
            </span>
            <span className="font-mono font-medium">{stats.toolCalls}</span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <Clock className="w-3 h-3" /> Unique tools
            </span>
            <span className="font-mono font-medium">{stats.uniqueTools}</span>
          </div>
        </Card>

        {stats.totalMessages === 0 && (
          <div className="text-[10px] text-muted-foreground/60 text-center pt-2">
            Start a conversation to see tool usage and message stats here.
          </div>
        )}
      </div>
    </div>
  );
}
