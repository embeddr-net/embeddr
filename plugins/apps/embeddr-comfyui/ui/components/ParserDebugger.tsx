import React, { useMemo, useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ScrollArea,
  Textarea,
} from "@embeddr/react-ui/ui";
import { Code, RotateCcw } from "lucide-react";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import { useMeasuredElement } from "../lib/useMeasuredElement";

export const ParserDebugger: React.FC<{
  api: EmbeddrAPI;
  pluginId: string;
}> = ({ api }) => {
  const { ref, width } = useMeasuredElement<HTMLDivElement>();
  const [importJson, setImportJson] = useState("");
  const [viewWorkflow, setViewWorkflow] = useState<Record<string, any> | null>(
    null,
  );
  const [parseError, setParseError] = useState<string | null>(null);

  const summary = useMemo(() => {
    if (!viewWorkflow) return null;
    const exposedInputs = Array.isArray(viewWorkflow.exposed_inputs)
      ? viewWorkflow.exposed_inputs.length
      : 0;
    const exposedOutputs = Array.isArray(viewWorkflow.exposed_outputs)
      ? viewWorkflow.exposed_outputs.length
      : 0;
    const topLevelKeys = Object.keys(viewWorkflow).length;
    return { exposedInputs, exposedOutputs, topLevelKeys };
  }, [viewWorkflow]);

  const handleParse = async () => {
    setParseError(null);
    try {
      const graph = JSON.parse(importJson);
      const data = await api.plugin.request("parse_workflow", {
        method: "POST",
        body: JSON.stringify({ graph }),
      });
      setViewWorkflow(data);
    } catch (error: unknown) {
      console.error("Invalid JSON or Parse Error", error);
      const message =
        error instanceof Error ? error.message : "Invalid JSON or Parse Error";
      setParseError(message);
      api.toast.error(message);
    }
  };

  const handleClear = () => {
    setImportJson("");
    setViewWorkflow(null);
    setParseError(null);
  };
  const compactLayout = width > 0 && width < 780;
  const splitLayout = width > 0 && width >= 980;

  return (
    <div ref={ref} className="flex h-full min-h-0 flex-col gap-4">
      <div className="rounded-2xl border border-border bg-background p-4">
        <div
          className={`flex gap-4 ${compactLayout ? "flex-col" : "flex-row items-start justify-between"}`}
        >
          <div className="space-y-1">
            <div className="text-xs uppercase tracking-[0.16em] text-muted-foreground">
              Parser Lab
            </div>
            <h2 className="text-lg font-semibold">Workflow parser debugger</h2>
            <p className="text-sm leading-6 text-muted-foreground">
              Paste raw ComfyUI JSON and inspect exactly what Embeddr derives
              from it before it becomes workflow interface metadata.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={handleClear}>
              <RotateCcw className="mr-2 h-4 w-4" />
              Clear
            </Button>
            <Button onClick={() => void handleParse()}>
              <Code className="mr-2 h-4 w-4" />
              Parse and Inspect
            </Button>
          </div>
        </div>

        {parseError && (
          <div className="mt-4 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
            {parseError}
          </div>
        )}
      </div>

      <div
        className="grid flex-1 min-h-0 gap-4"
        style={{
          gridTemplateColumns: splitLayout
            ? "minmax(0,1.05fr) minmax(0,0.95fr)"
            : "minmax(0,1fr)",
        }}
      >
        <Card className="flex min-h-[320px] flex-col border-border bg-background shadow-sm xl:min-h-0">
          <CardHeader className="space-y-1">
            <CardTitle className="text-base">Input JSON</CardTitle>
            <CardDescription>
              Supports raw Comfy editor JSON or API graph payloads.
            </CardDescription>
          </CardHeader>
          <CardContent className="min-h-0 flex-1">
            <Textarea
              className="h-full min-h-[280px] resize-none font-mono text-xs leading-5"
              placeholder="Paste workflow JSON here..."
              value={importJson}
              onChange={(event) => setImportJson(event.target.value)}
            />
          </CardContent>
        </Card>

        <Card className="flex min-h-[320px] flex-col border-border bg-background shadow-sm xl:min-h-0">
          <CardHeader className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <CardTitle className="text-base">Parsed metadata</CardTitle>
                <CardDescription>
                  This is the normalized view Embeddr uses for exposed workflow
                  inputs and outputs.
                </CardDescription>
              </div>
              {summary && (
                <div className="flex flex-wrap gap-2">
                  <Badge variant="outline" className="rounded-full px-3 py-1">
                    {summary.exposedInputs} inputs
                  </Badge>
                  <Badge variant="outline" className="rounded-full px-3 py-1">
                    {summary.exposedOutputs} outputs
                  </Badge>
                  <Badge variant="outline" className="rounded-full px-3 py-1">
                    {summary.topLevelKeys} keys
                  </Badge>
                </div>
              )}
            </div>
          </CardHeader>
          <CardContent className="min-h-0 flex-1 pt-0">
            {viewWorkflow ? (
              <ScrollArea className="h-full rounded-xl border border-border bg-muted p-4">
                <pre className="text-xs leading-5">{JSON.stringify(viewWorkflow, null, 2)}</pre>
              </ScrollArea>
            ) : (
              <div className="flex h-full min-h-[240px] items-center justify-center rounded-xl border border-dashed border-border bg-muted px-6 text-center text-sm text-muted-foreground">
                Parse a workflow to inspect the normalized metadata here.
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
