import React from "react";
import { Badge, Button, Card } from "@embeddr/react-ui/ui";

type RenderableAction = {
  id?: string;
  label?: string;
  variant?: "default" | "secondary" | "destructive" | "outline" | "ghost";
  invoke?: {
    type?: string;
    cap_id?: string;
    inputs?: Record<string, any>;
  };
};

type RenderableDescriptor = {
  id?: string;
  kind?: string;
  version?: string;
  state?: string;
  title?: string;
  description?: string;
  fields?: Array<{ label?: string; value?: string }>;
  actions?: RenderableAction[];
};

export function RenderableHost({
  renderable,
  onInvokeAction,
}: {
  renderable: RenderableDescriptor;
  onInvokeAction?: (action: RenderableAction) => Promise<void>;
}) {
  const [busyAction, setBusyAction] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string>("");
  const [resolvedMessage, setResolvedMessage] = React.useState<string>("");
  const [hidden, setHidden] = React.useState<boolean>(false);

  const actions = Array.isArray(renderable?.actions) ? renderable.actions : [];
  const fields = Array.isArray(renderable?.fields) ? renderable.fields : [];

  if (hidden) return null;

  return (
    <Card className="mt-2 border border-border/60 bg-muted/20 p-3">
      <div className="mb-2 flex items-center gap-2">
        <Badge variant="outline">{renderable?.kind || "renderable"}</Badge>
        {renderable?.state ? <Badge variant="secondary">{renderable.state}</Badge> : null}
      </div>
      <div className="text-sm font-medium">{renderable?.title || "Action required"}</div>
      {renderable?.description ? (
        <div className="mt-1 text-xs text-muted-foreground">{renderable.description}</div>
      ) : null}

      {fields.length > 0 ? (
        <div className="mt-2 grid grid-cols-1 gap-1.5 text-xs">
          {fields.map((field, idx) => {
            const label = String(field?.label || "").trim();
            const value = String(field?.value || "").trim();
            if (!label || !value) return null;
            return (
              <div key={`${label}-${idx}`} className="flex gap-2">
                <span className="text-muted-foreground min-w-24">{label}:</span>
                <span className="font-medium break-all">{value}</span>
              </div>
            );
          })}
        </div>
      ) : null}

      {error ? <div className="mt-2 text-xs text-red-500">{error}</div> : null}
      {resolvedMessage ? <div className="mt-2 text-xs text-emerald-600">{resolvedMessage}</div> : null}

      {actions.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {actions.map((action, idx) => {
            const key = action.id || `action-${idx}`;
            return (
              <Button
                key={key}
                size="sm"
                variant={action.variant || "secondary"}
                disabled={!!busyAction || !onInvokeAction}
                onClick={async () => {
                  if (!onInvokeAction) return;
                  setError("");
                  setResolvedMessage("");
                  setBusyAction(key);
                  try {
                    await onInvokeAction(action);
                    const message = action.id === "reject" ? "Rejected" : "Approved";
                    setResolvedMessage(`${message}. Updating…`);
                    window.setTimeout(() => setHidden(true), 900);
                  } catch (e: any) {
                    setError(String(e?.message || e || "Failed to run action"));
                  } finally {
                    setBusyAction(null);
                  }
                }}
              >
                {busyAction === key ? "Running..." : action.label || action.id || "Run"}
              </Button>
            );
          })}
        </div>
      ) : null}
    </Card>
  );
}
