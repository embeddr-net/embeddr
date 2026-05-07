import { Badge } from "@embeddr/react-ui/ui";
import { Card } from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import { Check, Loader2, Wrench } from "lucide-react";
import { useMemo } from "react";

interface ToolCallListProps {
  history: Array<any>;
}

export function ToolCallList({ history }: ToolCallListProps) {
  const toolCalls = useMemo(() => {
    const calls: Array<{
      id: string;
      name: string;
      args?: string;
      output?: string;
      status: "running" | "completed";
    }> = [];

    history.forEach((msg) => {
      if (!msg?.tool_calls || !Array.isArray(msg.tool_calls)) return;
      msg.tool_calls.forEach((tc: any) => {
        const output = msg._resolvedToolOutputs?.[tc.id];
        calls.push({
          id: tc.id,
          name: tc.function?.name || "Unknown Tool",
          args: tc.function?.arguments,
          output: output?.content,
          status: output ? "completed" : "running",
        });
      });
    });

    return calls;
  }, [history]);

  if (!toolCalls.length) {
    return (
      <Card className="p-4 text-xs text-muted-foreground">
        No tool calls yet.
      </Card>
    );
  }

  return (
    <ScrollArea className="flex-1 min-h-0 w-full h-full">
      <div className="space-y-3">
        {toolCalls.map((tc) => (
          <Card key={tc.id} className="p-3 space-y-2">
            <div className="flex items-center gap-2 text-xs">
              <Wrench className="h-3 w-3 opacity-70" />
              <span className="font-semibold truncate">{tc.name}</span>
              <Badge variant="secondary" className="ml-auto text-[10px]">
                {tc.status === "completed" ? (
                  <span className="flex items-center gap-1">
                    <Check className="h-3 w-3 text-green-500" /> Completed
                  </span>
                ) : (
                  <span className="flex items-center gap-1">
                    <Loader2 className="h-3 w-3 animate-spin" /> Running
                  </span>
                )}
              </Badge>
            </div>
            {tc.args && (
              <div className="text-[11px] whitespace-pre-wrap break-words [overflow-wrap:anywhere] border border-border/40 rounded-md p-2 bg-muted/20">
                <div className="uppercase text-[9px] opacity-60 mb-1">
                  input
                </div>
                {tc.args}
              </div>
            )}
            {tc.output && (
              <div className="text-[11px] whitespace-pre-wrap break-words [overflow-wrap:anywhere] border border-border/40 rounded-md p-2 bg-muted/10">
                <div className="uppercase text-[9px] opacity-60 mb-1">
                  result
                </div>
                {tc.output}
              </div>
            )}
          </Card>
        ))}
      </div>
    </ScrollArea>
  );
}
