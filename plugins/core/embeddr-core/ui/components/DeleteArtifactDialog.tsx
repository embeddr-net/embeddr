/**
 * DeleteArtifactDialog — confirmation dialog that fetches and displays
 * the "delete impact" (counts of related data) before allowing deletion.
 */
import React from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import { Spinner, Badge, Button } from "@embeddr/react-ui/ui";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@embeddr/react-ui/ui";
import {
  AlertTriangle,
  Braces,
  MessageSquare,
  Puzzle,
  Link2,
  GitBranch,
  Image,
  Tag,
  FolderOpen,
  HardDrive,
} from "lucide-react";
import { fetchDeleteImpact, type DeleteImpact } from "../artifact-api";

/* ── label config for each impact category ── */
const IMPACT_ITEMS: Array<{
  key: keyof DeleteImpact["counts"];
  label: string;
  icon: React.ElementType;
}> = [
  { key: "embeddings", label: "Embeddings", icon: Braces },
  { key: "features", label: "Features", icon: Puzzle },
  { key: "annotations", label: "Annotations", icon: MessageSquare },
  { key: "relations", label: "Relation links", icon: Link2 },
  { key: "lineage", label: "Lineage entries", icon: GitBranch },
  { key: "previews", label: "Previews", icon: Image },
  { key: "blobs", label: "Blobs", icon: HardDrive },
  { key: "tags", label: "Tags", icon: Tag },
  { key: "collections", label: "Collection memberships", icon: FolderOpen },
];

interface DeleteArtifactDialogProps {
  api: EmbeddrAPI;
  artifactId: string;
  typeName?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void;
}

export const DeleteArtifactDialog: React.FC<DeleteArtifactDialogProps> = ({
  api,
  artifactId,
  typeName,
  open,
  onOpenChange,
  onDeleted,
}) => {
  const backendUrl = api.utils.backendUrl;
  const apiKey = api.utils.getApiKey?.() ?? null;

  /* ── fetch impact counts ── */
  const impactQ = useQuery({
    queryKey: ["artifact-delete-impact", artifactId],
    queryFn: () => fetchDeleteImpact(backendUrl, artifactId, apiKey),
    enabled: open && !!artifactId,
    staleTime: 10_000,
    cacheTime: 0,
  });

  const counts = impactQ.data?.counts;
  const totalRelated = counts
    ? Object.values(counts).reduce((sum, n) => sum + n, 0)
    : 0;

  /* ── delete mutation ── */
  const deleteMut = useMutation({
    mutationFn: () => api.artifacts.delete(artifactId),
    onSuccess: () => {
      api.toast.success("Artifact deleted");
      onOpenChange(false);
      onDeleted?.();
    },
    onError: (err: any) => {
      api.toast.error(err?.message || "Failed to delete artifact");
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="w-5 h-5" />
            Delete Artifact
          </DialogTitle>
          <DialogDescription className="text-sm">
            This action is <strong>irreversible</strong>. The artifact and all
            directly attached data will be permanently removed.
          </DialogDescription>
        </DialogHeader>

        {/* ── artifact identity ── */}
        <div className="space-y-1 text-xs border rounded-md p-3 bg-muted/30">
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground w-12 shrink-0">ID</span>
            <code className="font-mono truncate">{artifactId}</code>
          </div>
          {typeName && (
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground w-12 shrink-0">Type</span>
              <Badge variant="outline" className="text-[10px]">
                {typeName}
              </Badge>
            </div>
          )}
        </div>

        {/* ── impact summary ── */}
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase text-muted-foreground">
            Data that will be deleted
          </h4>

          {impactQ.isLoading ? (
            <div className="flex items-center justify-center py-4">
              <Spinner className="w-4 h-4" />
              <span className="ml-2 text-xs text-muted-foreground">
                Checking related data…
              </span>
            </div>
          ) : impactQ.error ? (
            <p className="text-xs text-destructive">
              Failed to fetch impact data. You can still delete, but related
              data counts are unknown.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              {IMPACT_ITEMS.map(({ key, label, icon: Icon }) => {
                const count = counts?.[key] ?? 0;
                if (count === 0) return null;
                return (
                  <div
                    key={key}
                    className="flex items-center gap-2 text-xs rounded-md border border-border px-2 py-1.5 bg-destructive/5"
                  >
                    <Icon className="w-3.5 h-3.5 text-destructive/70 shrink-0" />
                    <span className="flex-1">{label}</span>
                    <Badge
                      variant="destructive"
                      className="text-[10px] font-mono"
                    >
                      {count}
                    </Badge>
                  </div>
                );
              })}
              {totalRelated === 0 && (
                <p className="col-span-2 text-xs text-muted-foreground py-1">
                  No related data found — only the artifact record itself.
                </p>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={deleteMut.isLoading}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => deleteMut.mutate()}
            disabled={deleteMut.isLoading}
          >
            {deleteMut.isLoading ? "Deleting…" : "Delete permanently"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
