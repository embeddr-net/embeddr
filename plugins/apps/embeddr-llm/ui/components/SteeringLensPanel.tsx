import { useState, useEffect, useCallback } from "react";
import { Button } from "@embeddr/react-ui/ui";
import { Badge } from "@embeddr/react-ui/ui";
import { Card } from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import { Switch } from "@embeddr/react-ui/ui";
import { Slider } from "@embeddr/react-ui/ui";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@embeddr/react-ui/ui";
import {
  Sparkles,
  Loader2,
  RefreshCw,
  Layers,
  Zap,
  Info,
  AlertTriangle,
  Plus,
  Trash2,
  Server,
} from "lucide-react";
import { EmbeddrAPI } from "@embeddr/react-ui/types";
import { llmClient, type SteeringLensInfo } from "../client";

interface SteeringLensPanelProps {
  api: EmbeddrAPI;
  /** Whether the active provider is a local_steered provider */
  isLocalSteered?: boolean;
  /** Navigate to the providers tab to set up a local_steered provider */
  onNavigateToProviders?: () => void;
}

export function SteeringLensPanel({
  api,
  isLocalSteered,
  onNavigateToProviders,
}: SteeringLensPanelProps) {
  const [lenses, setLenses] = useState<SteeringLensInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updating, setUpdating] = useState<Record<string, boolean>>({});

  const client = llmClient(api);

  const fetchLenses = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await client.listLenses();
      setLenses(res?.data ?? []);
      if (res?.info) {
        setError(res.info);
      }
    } catch (err: any) {
      setError(err?.message ?? "Failed to load lenses");
      setLenses([]);
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    fetchLenses();
  }, [fetchLenses]);

  const handleToggle = useCallback(
    async (lensName: string, enabled: boolean) => {
      setUpdating((prev) => ({ ...prev, [lensName]: true }));
      try {
        await client.toggleLens(lensName, enabled);
        setLenses((prev) =>
          prev.map((l) => (l.name === lensName ? { ...l, enabled } : l)),
        );
      } catch (err: any) {
        console.error("Failed to toggle lens:", err);
      } finally {
        setUpdating((prev) => ({ ...prev, [lensName]: false }));
      }
    },
    [api],
  );

  const handleStrengthChange = useCallback(
    async (lensName: string, strength: number) => {
      // Optimistic update
      setLenses((prev) =>
        prev.map((l) => (l.name === lensName ? { ...l, strength } : l)),
      );
    },
    [],
  );

  const handleStrengthCommit = useCallback(
    async (lensName: string, strength: number) => {
      setUpdating((prev) => ({ ...prev, [lensName]: true }));
      try {
        await client.setLensStrength(lensName, strength);
      } catch (err: any) {
        console.error("Failed to set lens strength:", err);
        // Revert on error
        fetchLenses();
      } finally {
        setUpdating((prev) => ({ ...prev, [lensName]: false }));
      }
    },
    [api, fetchLenses],
  );

  const handleRemove = useCallback(
    async (lensName: string) => {
      setUpdating((prev) => ({ ...prev, [lensName]: true }));
      try {
        await client.removeLens(lensName);
        setLenses((prev) => prev.filter((l) => l.name !== lensName));
      } catch (err: any) {
        console.error("Failed to remove lens:", err);
      } finally {
        setUpdating((prev) => ({ ...prev, [lensName]: false }));
      }
    },
    [api],
  );

  const handleProjectionChange = useCallback(
    async (lensName: string, projection: string) => {
      // Optimistic update
      setLenses((prev) =>
        prev.map((l) => (l.name === lensName ? { ...l, projection } : l)),
      );
      setUpdating((prev) => ({ ...prev, [lensName]: true }));
      try {
        await client.setLensProjection(lensName, projection);
      } catch (err: any) {
        console.error("Failed to set lens projection:", err);
        fetchLenses();
      } finally {
        setUpdating((prev) => ({ ...prev, [lensName]: false }));
      }
    },
    [api, fetchLenses],
  );

  // ── Add Lens state ──
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [addForm, setAddForm] = useState({
    name: "",
    tensors_path: "",
    metadata_path: "",
    sae_decoder_path: "",
    strength: 10,
    method: "signal",
    projection: "orthogonal",
  });
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const handleAddLens = useCallback(async () => {
    if (!addForm.name || !addForm.tensors_path || !addForm.metadata_path)
      return;
    setAdding(true);
    setAddError(null);
    try {
      const res = await client.addLens({
        name: addForm.name,
        tensors_path: addForm.tensors_path,
        metadata_path: addForm.metadata_path,
        sae_decoder_path: addForm.sae_decoder_path || undefined,
        strength: addForm.strength,
        method: addForm.method,
        projection: addForm.projection,
      });
      // Check if the backend reported an error
      if (res && (res as any).ok === false) {
        const errMsg = (res as any).error ?? "Failed to add lens";
        setAddError(errMsg);
        console.error("Backend error adding lens:", errMsg);
        return;
      }
      setShowAddDialog(false);
      setAddForm({
        name: "",
        tensors_path: "",
        metadata_path: "",
        sae_decoder_path: "",
        strength: 10,
        method: "signal",
        projection: "orthogonal",
      });
      setAddError(null);
      fetchLenses();
    } catch (err: any) {
      const errMsg = err?.message ?? "Failed to add lens";
      setAddError(errMsg);
      console.error("Failed to add lens:", err);
    } finally {
      setAdding(false);
    }
  }, [api, addForm, fetchLenses]);

  // Not a local provider — show setup guidance
  if (isLocalSteered === false) {
    return (
      <div className="p-4 space-y-4">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-muted-foreground" />
          <div className="text-sm font-semibold">Personality Steering</div>
        </div>
        <Card className="p-4 space-y-3">
          <div className="flex items-start gap-3 text-sm text-muted-foreground">
            <Info className="w-4 h-4 mt-0.5 shrink-0" />
            <div className="space-y-2">
              <p>
                Personality steering requires a <strong>Local Steered</strong>{" "}
                provider to be set as the active provider.
              </p>
              <p className="text-xs">
                This loads a HuggingFace model locally and applies
                activation-level concept lenses to shape the model's personality
                and tone during generation.
              </p>
            </div>
          </div>
          <div className="space-y-2">
            <div className="text-xs font-medium">How to set up:</div>
            <ol className="text-xs text-muted-foreground space-y-1 list-decimal list-inside">
              <li>
                Go to <strong>Providers</strong> and click{" "}
                <strong>Add Provider</strong>
              </li>
              <li>
                Select <strong>Local Steered (Personality)</strong> from the
                list
              </li>
              <li>
                Set the <strong>HuggingFace Model ID</strong> (e.g.
                Qwen/Qwen2.5-3B-Instruct)
              </li>
              <li>
                Save and click <strong>Set Active</strong>
              </li>
              <li>Come back here to add concept lenses</li>
            </ol>
          </div>
          {onNavigateToProviders && (
            <Button
              variant="outline"
              size="sm"
              onClick={onNavigateToProviders}
              className="w-full"
            >
              <Server className="w-3.5 h-3.5 mr-2" />
              Go to Providers
            </Button>
          )}
        </Card>
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-primary" />
          <div className="text-sm font-semibold">Personality Steering</div>
          {lenses.length > 0 && (
            <Badge variant="outline" className="text-[10px]">
              {lenses.filter((l) => l.enabled).length}/{lenses.length} active
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 w-7 p-0"
            onClick={() => {
              setShowAddDialog(true);
              setAddError(null);
            }}
            title="Add lens"
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 w-7 p-0"
            onClick={fetchLenses}
            disabled={loading}
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
          </Button>
        </div>
      </div>

      {/* Error */}
      {error && !lenses.length && (
        <div className="flex items-start gap-2 text-xs text-muted-foreground bg-muted/50 rounded-md p-3">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-yellow-500" />
          <span>{error}</span>
        </div>
      )}

      {/* No lenses */}
      {!loading && lenses.length === 0 && !error && (
        <Card className="p-4 border-dashed">
          <div className="text-center space-y-2">
            <Sparkles className="w-8 h-8 mx-auto text-muted-foreground/40" />
            <p className="text-sm text-muted-foreground">
              No concept lenses loaded
            </p>
            <p className="text-xs text-muted-foreground/70">
              Train and export lenses from the SAE notebook, then configure them
              in the provider settings.
            </p>
          </div>
        </Card>
      )}

      {/* Lens Cards */}
      {lenses.map((lens) => (
        <LensCard
          key={lens.name}
          lens={lens}
          isUpdating={updating[lens.name] ?? false}
          onToggle={handleToggle}
          onStrengthChange={handleStrengthChange}
          onStrengthCommit={handleStrengthCommit}
          onRemove={handleRemove}
          onProjectionChange={handleProjectionChange}
        />
      ))}

      {/* Info footer */}
      {lenses.length > 0 && (
        <div className="text-[10px] text-muted-foreground/60 flex items-center gap-1.5 pt-1">
          <Layers className="w-3 h-3" />
          Steering modifies hidden activations during generation to influence
          response personality and tone.
        </div>
      )}

      {/* Add Lens Dialog */}
      {showAddDialog && (
        <Card className="p-4 space-y-3 border-primary/30">
          <div className="flex items-center justify-between">
            <div className="text-sm font-semibold flex items-center gap-2">
              <Plus className="w-4 h-4" /> Add Concept Lens
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 w-6 p-0"
              onClick={() => setShowAddDialog(false)}
            >
              ×
            </Button>
          </div>
          <div className="space-y-2">
            <div>
              <label className="text-xs text-muted-foreground">Name</label>
              <input
                className="w-full mt-1 px-2 py-1.5 text-sm rounded-md border border-border bg-background"
                placeholder="enchanting"
                value={addForm.name}
                onChange={(e) =>
                  setAddForm((f) => ({ ...f, name: e.target.value }))
                }
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground">
                Tensors path
              </label>
              <input
                className="w-full mt-1 px-2 py-1.5 text-xs rounded-md border border-border bg-background font-mono"
                placeholder="/path/to/enchanting_tensors.pt"
                value={addForm.tensors_path}
                onChange={(e) =>
                  setAddForm((f) => ({ ...f, tensors_path: e.target.value }))
                }
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground">
                Metadata path
              </label>
              <input
                className="w-full mt-1 px-2 py-1.5 text-xs rounded-md border border-border bg-background font-mono"
                placeholder="/path/to/enchanting_metadata.json"
                value={addForm.metadata_path}
                onChange={(e) =>
                  setAddForm((f) => ({ ...f, metadata_path: e.target.value }))
                }
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground">
                SAE decoder path (optional)
              </label>
              <input
                className="w-full mt-1 px-2 py-1.5 text-xs rounded-md border border-border bg-background font-mono"
                placeholder="/path/to/enchanting_sae_decoder.pt"
                value={addForm.sae_decoder_path}
                onChange={(e) =>
                  setAddForm((f) => ({
                    ...f,
                    sae_decoder_path: e.target.value,
                  }))
                }
              />
            </div>
            <div className="flex gap-2">
              <div className="flex-1">
                <label className="text-xs text-muted-foreground">Method</label>
                <select
                  className="w-full mt-1 px-2 py-1.5 text-sm rounded-md border border-border bg-background"
                  value={addForm.method}
                  onChange={(e) =>
                    setAddForm((f) => ({ ...f, method: e.target.value }))
                  }
                >
                  <option value="signal">Signal</option>
                  <option value="centroid">Centroid</option>
                  <option value="features">Features</option>
                  <option value="contrastive">Contrastive</option>
                </select>
              </div>
              <div className="flex-1">
                <label className="text-xs text-muted-foreground">
                  Strength
                </label>
                <input
                  type="number"
                  className="w-full mt-1 px-2 py-1.5 text-sm rounded-md border border-border bg-background"
                  value={addForm.strength}
                  min={0}
                  max={25}
                  step={0.5}
                  onChange={(e) =>
                    setAddForm((f) => ({
                      ...f,
                      strength: parseFloat(e.target.value) || 0,
                    }))
                  }
                />
              </div>
            </div>
            <div className="flex gap-2">
              <div className="flex-1">
                <label className="text-xs text-muted-foreground">
                  Projection
                </label>
                <select
                  className="w-full mt-1 px-2 py-1.5 text-sm rounded-md border border-border bg-background"
                  value={addForm.projection}
                  onChange={(e) =>
                    setAddForm((f) => ({ ...f, projection: e.target.value }))
                  }
                >
                  <option value="none">Direct (classic)</option>
                  <option value="orthogonal">
                    Orthogonal (preserves content)
                  </option>
                  <option value="oblique">Oblique (compromise)</option>
                </select>
              </div>
            </div>
          </div>
          {addError && (
            <div className="flex items-start gap-2 p-2 rounded-md bg-destructive/10 border border-destructive/30 text-destructive text-xs">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>{addError}</span>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowAddDialog(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleAddLens}
              disabled={
                adding ||
                !addForm.name ||
                !addForm.tensors_path ||
                !addForm.metadata_path
              }
            >
              {adding ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
              ) : (
                <Plus className="h-3.5 w-3.5 mr-1" />
              )}
              Add Lens
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

// ── Individual Lens Card ──────────────────────────────────

interface LensCardProps {
  lens: SteeringLensInfo;
  isUpdating: boolean;
  onToggle: (name: string, enabled: boolean) => void;
  onStrengthChange: (name: string, strength: number) => void;
  onStrengthCommit: (name: string, strength: number) => void;
  onRemove: (name: string) => void;
  onProjectionChange: (name: string, projection: string) => void;
}

function LensCard({
  lens,
  isUpdating,
  onToggle,
  onStrengthChange,
  onStrengthCommit,
  onRemove,
  onProjectionChange,
}: LensCardProps) {
  const strengthLabel = getStrengthLabel(lens.strength);

  return (
    <Card
      className={`p-3 space-y-3 transition-all ${
        lens.enabled
          ? "border-primary/30 bg-primary/5"
          : "opacity-60 border-border/40"
      }`}
    >
      {/* Top row: name + toggle */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div
            className={`w-2 h-2 rounded-full ${
              lens.enabled
                ? "bg-green-500 animate-pulse"
                : "bg-muted-foreground/30"
            }`}
          />
          <span className="text-sm font-medium capitalize">{lens.name}</span>
          <Badge variant="outline" className="text-[9px] px-1.5 font-mono">
            L{lens.target_layer}
          </Badge>
          <Badge
            variant={lens.method === "signal" ? "default" : "secondary"}
            className="text-[9px] px-1.5"
          >
            {lens.method}
          </Badge>
        </div>
        <div className="flex items-center gap-2">
          {isUpdating && (
            <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                onClick={() => onRemove(lens.name)}
                disabled={isUpdating}
              >
                <Trash2 className="h-3 w-3" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="left" className="text-xs">
              Remove lens
            </TooltipContent>
          </Tooltip>
          <Switch
            checked={lens.enabled}
            onCheckedChange={(checked) => onToggle(lens.name, checked)}
            disabled={isUpdating}
          />
        </div>
      </div>

      {/* Strength slider */}
      {lens.enabled && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Zap className="w-3 h-3 text-muted-foreground" />
              <span className="text-xs text-muted-foreground">Strength</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-mono font-medium">
                {lens.strength.toFixed(1)}
              </span>
              <Tooltip>
                <TooltipTrigger>
                  <Badge
                    variant="outline"
                    className={`text-[9px] px-1.5 ${strengthLabel.color}`}
                  >
                    {strengthLabel.label}
                  </Badge>
                </TooltipTrigger>
                <TooltipContent side="left" className="text-xs max-w-[200px]">
                  {strengthLabel.description}
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
          <Slider
            value={[lens.strength]}
            onValueChange={([v]) => onStrengthChange(lens.name, v)}
            onValueCommit={([v]) => onStrengthCommit(lens.name, v)}
            min={0}
            max={25}
            step={0.5}
            disabled={isUpdating}
            className="cursor-pointer"
          />
          <div className="flex justify-between text-[9px] text-muted-foreground/50 px-0.5">
            <span>0</span>
            <span>5</span>
            <span>10</span>
            <span>15</span>
            <span>20</span>
            <span>25</span>
          </div>

          {/* Projection mode */}
          <div className="flex items-center justify-between pt-1">
            <div className="flex items-center gap-1.5">
              <Layers className="w-3 h-3 text-muted-foreground" />
              <span className="text-xs text-muted-foreground">Projection</span>
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                <select
                  className="text-[10px] px-1.5 py-0.5 rounded border border-border bg-background text-foreground cursor-pointer"
                  value={lens.projection ?? "none"}
                  onChange={(e) =>
                    onProjectionChange(lens.name, e.target.value)
                  }
                  disabled={isUpdating}
                >
                  <option value="none">Direct</option>
                  <option value="orthogonal">Orthogonal</option>
                  <option value="oblique">Oblique</option>
                </select>
              </TooltipTrigger>
              <TooltipContent side="left" className="text-xs max-w-[220px]">
                <strong>Direct:</strong> Full steering vector addition.
                <br />
                <strong>Orthogonal:</strong> Removes parallel component —
                changes style while preserving content direction. Best for high
                strengths.
                <br />
                <strong>Oblique:</strong> Half parallel removal — a compromise.
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      )}
    </Card>
  );
}

// ── Strength labels ──

function getStrengthLabel(strength: number): {
  label: string;
  color: string;
  description: string;
} {
  if (strength === 0)
    return {
      label: "Off",
      color: "text-muted-foreground",
      description: "No steering applied.",
    };
  if (strength <= 3)
    return {
      label: "Whisper",
      color: "text-blue-400",
      description: "Very light nudge. Barely perceptible personality shift.",
    };
  if (strength <= 7)
    return {
      label: "Subtle",
      color: "text-blue-500",
      description: "Gentle influence. Noticeable with side-by-side comparison.",
    };
  if (strength <= 12)
    return {
      label: "Moderate",
      color: "text-green-500",
      description:
        "Clear personality shift. Responses feel distinctly different.",
    };
  if (strength <= 18)
    return {
      label: "Strong",
      color: "text-orange-500",
      description:
        "Strong influence. Tested sweet-spot range (10-20) from notebook experiments.",
    };
  return {
    label: "Intense",
    color: "text-red-500",
    description:
      "Beyond tested range. May reduce coherence in long generations.",
  };
}
