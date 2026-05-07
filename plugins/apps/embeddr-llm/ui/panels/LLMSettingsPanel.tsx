import { Button } from "@embeddr/react-ui/ui";
import { Badge } from "@embeddr/react-ui/ui";
import { Card } from "@embeddr/react-ui/ui";
import { Switch } from "@embeddr/react-ui/ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import { Server, Wand2, BrainCircuit, Sliders } from "lucide-react";
import type { LLMProviderConfig } from "../client";
import { resolvePromptPersonality } from "../utils/personality";

interface LLMSettingsPanelProps {
  models: Array<{ id: string; provider_id?: string; provider_name?: string }>;
  selectedModel: string;
  setSelectedModel: (value: string) => void;
  contextMode: string;
  setContextMode: (value: string) => void;
  maxTurns: number;
  setMaxTurns: (value: number) => void;
  unlimitedTurns: boolean;
  setUnlimitedTurns: (value: boolean) => void;
  unlimitedTurnsAvailable: boolean;
  selectedSystemPromptId: string;
  setSelectedSystemPromptId: (value: string) => void;
  systemPrompts: Array<any>;
  selectedSystemPromptLabel: string;
  onManageSystemPrompts: () => void;
  // Provider props
  providers: LLMProviderConfig[];
  activeProviderId: string | null;
  selectedProviderId: string;
  setSelectedProviderId: (value: string) => void;
}

export function LLMSettingsPanel({
  models,
  selectedModel,
  setSelectedModel,
  contextMode,
  setContextMode,
  maxTurns,
  setMaxTurns,
  unlimitedTurns,
  setUnlimitedTurns,
  unlimitedTurnsAvailable,
  selectedSystemPromptId,
  setSelectedSystemPromptId,
  systemPrompts,
  selectedSystemPromptLabel,
  onManageSystemPrompts,
  providers,
  activeProviderId,
  selectedProviderId,
  setSelectedProviderId,
}: LLMSettingsPanelProps) {
  const providerModels = selectedProviderId
    ? models.filter(
        (m) => !m.provider_id || m.provider_id === selectedProviderId,
      )
    : models;

  const activeProvider = providers.find((p) => p.id === activeProviderId);

  return (
    <ScrollArea className="flex-1 min-h-0">
      <div className="p-4 space-y-3">
        {/* Provider + Model */}
        <Card className="p-4 space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Server className="w-3.5 h-3.5" />
            Provider & Model
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-[11px] font-medium text-muted-foreground">Provider</label>
              <Select
                value={selectedProviderId || "active"}
                onValueChange={(v) =>
                  setSelectedProviderId(v === "active" ? "" : v)
                }
              >
                <SelectTrigger className="h-8">
                  <SelectValue placeholder="Use active provider" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">
                    Active{activeProvider ? ` — ${activeProvider.name}` : ""}
                  </SelectItem>
                  {providers
                    .filter((p) => p.enabled && p.id)
                    .map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        <span className="flex items-center gap-2">
                          {p.name}
                          {p.id === activeProviderId && (
                            <Badge className="text-[9px] px-1" variant="default">
                              Active
                            </Badge>
                          )}
                        </span>
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-medium text-muted-foreground">Model</label>
              <Select value={selectedModel} onValueChange={setSelectedModel}>
                <SelectTrigger className="h-8">
                  <SelectValue placeholder="Select Model" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">Default</SelectItem>
                  {providerModels.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      <span className="truncate">{m.id}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {activeProvider && (
            <div className="text-[10px] text-muted-foreground/70 truncate">
              {activeProvider.name} · {activeProvider.kind} · {activeProvider.base_url || "default endpoint"}
            </div>
          )}
        </Card>

        {/* Execution */}
        <Card className="p-4 space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Sliders className="w-3.5 h-3.5" />
            Execution
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-[11px] font-medium text-muted-foreground">Context Mode</label>
              <Select value={contextMode} onValueChange={setContextMode}>
                <SelectTrigger className="h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="standard">Standard</SelectItem>
                  <SelectItem value="research">Research</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-medium text-muted-foreground">Max Turns</label>
              <Select
                value={String(maxTurns)}
                onValueChange={(value) => setMaxTurns(Number(value))}
                disabled={unlimitedTurnsAvailable && unlimitedTurns}
              >
                <SelectTrigger className="h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[2, 4, 6, 8, 10, 12, 16, 24, 40].map((turn) => (
                    <SelectItem key={turn} value={String(turn)}>
                      {turn} turns
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-md border border-border/40 px-3 py-2">
            <div>
              <div className="text-xs font-medium">Unlimited turns</div>
              <div className="text-[10px] text-muted-foreground">
                {unlimitedTurnsAvailable
                  ? "Run loops until manually stopped"
                  : "Requires a local provider"}
              </div>
            </div>
            <Switch
              checked={unlimitedTurnsAvailable ? unlimitedTurns : false}
              onCheckedChange={setUnlimitedTurns}
              disabled={!unlimitedTurnsAvailable}
            />
          </div>
        </Card>

        {/* System Prompt */}
        <Card className="p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <BrainCircuit className="w-3.5 h-3.5" />
            Personality
          </div>

          <Select
            value={selectedSystemPromptId || "none"}
            onValueChange={(value) =>
              setSelectedSystemPromptId(value === "none" ? "" : value)
            }
          >
            <SelectTrigger className="h-8">
              <SelectValue
                placeholder={selectedSystemPromptLabel || "No system prompt"}
              />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">None</SelectItem>
              {systemPrompts.map((p) => {
                const personality = resolvePromptPersonality(p);
                return (
                  <SelectItem key={p.id} value={p.id}>
                    <span className="flex items-center gap-2">
                      <span aria-hidden="true">{personality.icon}</span>
                      {p.title || p.metadata_json?.title || p.metadata_json?.name || p.id}
                      {personality.color && (
                        <span
                          className="h-2 w-2 rounded-full"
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

          <Button
            variant="outline"
            size="sm"
            className="w-full"
            onClick={onManageSystemPrompts}
          >
            <Wand2 className="w-3.5 h-3.5 mr-1.5" />
            Manage System Prompts
          </Button>
        </Card>
      </div>
    </ScrollArea>
  );
}
