/**
 * PluginDetail — right-side detail panel for the selected plugin.
 *
 * Shows: identity, stats, panels, pages, actions, registry links,
 * tags, intents, raw JSON inspection.
 */
import React, { useState } from "react";
import {
  Badge,
  Button,
  ScrollArea,
} from "@embeddr/react-ui/ui";
import { Separator } from "@embeddr/react-ui/ui";
import {
  PlugZap,
  ExternalLink,
  GitBranch,
  Globe,
  Layout,
  Play,
  FileText,
  Code,
  Monitor,
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  Tag,
  Shield,
  Box,
  Layers,
  Settings,
  Puzzle,
  Terminal,
  User,
  X,
  Download,
  Loader2,
} from "lucide-react";
import type { PluginEntry, PanelInfo, PageInfo, ActionInfo, OrgInfo } from "./types";

interface PluginDetailProps {
  plugin: PluginEntry | null;
  onClose: () => void;
  logos: Record<string, string | null>;
  orgs?: OrgInfo[];
  onInstall?: (pluginIds: string[]) => Promise<any>;
}

/* ── Copy helper ── */
function useCopy() {
  const [copied, setCopied] = useState(false);
  const copy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return { copied, copy };
}

/* ── Stat row ── */
const StatRow: React.FC<{
  label: string;
  value: React.ReactNode;
  icon?: React.ReactNode;
}> = ({ label, value, icon }) => (
  <div className="flex items-center justify-between py-0.5">
    <span className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
      {icon}
      {label}
    </span>
    <span className="text-[10px] font-medium">{value}</span>
  </div>
);

/* ── Collapsible section ── */
const DetailSection: React.FC<{
  title: string;
  icon: React.ReactNode;
  count?: number;
  defaultOpen?: boolean;
  children: React.ReactNode;
}> = ({ title, icon, count, defaultOpen = false, children }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 w-full text-[10px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground transition-colors py-1"
      >
        {open ? (
          <ChevronDown className="w-3 h-3" />
        ) : (
          <ChevronRight className="w-3 h-3" />
        )}
        {icon}
        {title}
        {count !== undefined && count > 0 && (
          <Badge variant="secondary" className="text-[9px] h-3.5 px-1 ml-1">
            {count}
          </Badge>
        )}
      </button>
      {open && <div className="mt-1 space-y-1 pl-4">{children}</div>}
    </div>
  );
};

/* ── Tier badge ── */
const tierColors: Record<string, string> = {
  production: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30",
  active: "bg-blue-500/15 text-blue-600 border-blue-500/30",
  experimental: "bg-amber-500/15 text-amber-600 border-amber-500/30",
  unknown: "bg-muted text-muted-foreground border-border",
};

export const PluginDetail: React.FC<PluginDetailProps> = ({
  plugin,
  onClose,
  logos,
  orgs = [],
  onInstall,
}) => {
  const { copied, copy } = useCopy();
  const [showRaw, setShowRaw] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installMsg, setInstallMsg] = useState<string | null>(null);

  if (!plugin) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-muted-foreground">
        <PlugZap className="w-8 h-8 mb-2 opacity-30" />
        <span className="text-xs">Select a plugin to inspect</span>
      </div>
    );
  }

  const logoUrl = logos[plugin.id] || plugin.logoUrl;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="px-3 py-2 border-b border-border shrink-0">
        <div className="flex items-start gap-2">
          {logoUrl ? (
            <img
              src={logoUrl}
              alt=""
              className="h-8 w-8 rounded-md object-contain shrink-0 border border-border/50 bg-muted/20 p-0.5 mt-0.5"
            />
          ) : (
            <div className="h-8 w-8 rounded-md bg-muted/30 flex items-center justify-center shrink-0 border border-border/50 mt-0.5">
              <PlugZap className="w-4 h-4 text-muted-foreground" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold truncate">
                {plugin.displayName || plugin.id}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-5 w-5 p-0 ml-auto shrink-0"
                onClick={onClose}
              >
                <X className="w-3 h-3" />
              </Button>
            </div>
            <div className="text-[10px] text-muted-foreground flex items-center gap-1.5 mt-0.5">
              <span className="font-mono truncate">{plugin.id}</span>
              <button
                onClick={() => copy(plugin.id)}
                className="shrink-0 hover:text-foreground"
              >
                {copied ? (
                  <Check className="w-2.5 h-2.5" />
                ) : (
                  <Copy className="w-2.5 h-2.5" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Quick badges */}
        <div className="flex flex-wrap gap-1.5 mt-2">
          <Badge variant="secondary" className="text-[10px] h-4 px-1.5">
            v{plugin.version}
          </Badge>
          <span
            className={`inline-flex items-center px-1.5 rounded text-[9px] border ${
              tierColors[plugin.tier] || tierColors.unknown
            }`}
          >
            {plugin.tier}
          </span>
          {plugin.category && (
            <Badge variant="outline" className="text-[9px] h-4 px-1.5">
              {plugin.category}
            </Badge>
          )}
          {plugin.hasFrontend && (
            <Badge variant="outline" className="text-[9px] h-4 px-1.5">
              <Monitor className="w-2.5 h-2.5 mr-0.5" />
              UI
            </Badge>
          )}
          {plugin.hasConfig && (
            <Badge variant="outline" className="text-[9px] h-4 px-1.5">
              <Settings className="w-2.5 h-2.5 mr-0.5" />
              Config
            </Badge>
          )}
        </div>

        {/* Install button for available (not installed) plugins */}
        {(plugin.source === "registry" || plugin.status === "available") && onInstall && (
          <div className="mt-2 space-y-1">
            <Button
              variant="default"
              size="sm"
              className="h-7 text-[11px] w-full gap-1.5"
              disabled={installing}
              onClick={async () => {
                setInstalling(true);
                setInstallMsg(null);
                try {
                  const result = await onInstall([plugin.id]);
                  if (result?.installed?.length > 0) {
                    setInstallMsg(`Installed ${result.installed.join(", ")}`);
                  } else if (result?.skipped?.length > 0) {
                    setInstallMsg("Already installed");
                  } else if (result?.missing?.length > 0) {
                    setInstallMsg("Plugin not found in registry");
                  } else {
                    setInstallMsg("Install complete");
                  }
                } catch (err: any) {
                  setInstallMsg(err?.message || "Install failed");
                } finally {
                  setInstalling(false);
                }
              }}
            >
              {installing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              {installing ? "Installing..." : "Install Plugin"}
            </Button>
            {installMsg && (
              <div className="text-[10px] text-muted-foreground text-center">
                {installMsg}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Scrollable content */}
      <ScrollArea className="flex-1 min-h-0" type="always">
        <div className="px-3 py-2 space-y-3">
          {/* Description */}
          {plugin.description && (
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              {plugin.description}
            </p>
          )}

          {/* Author / Org card */}
          {plugin.author && (() => {
            const org = orgs.find(
              (o) =>
                o.name === plugin.author ||
                o.slug === plugin.author?.toLowerCase().replace(/\s+/g, "-"),
            );
            return (
              <div className="rounded-md border border-border/60 bg-muted/15 p-2 space-y-1.5">
                <div className="flex items-center gap-2">
                  {org?.logo_url ? (
                    <img
                      src={org.logo_url}
                      alt=""
                      className="h-5 w-5 rounded-sm object-contain shrink-0"
                    />
                  ) : (
                    <User className="w-4 h-4 text-muted-foreground shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-medium truncate">
                        {org?.name || plugin.author}
                      </span>
                      {org?.verified && (
                        <Shield className="w-3 h-3 text-blue-500 shrink-0" />
                      )}
                    </div>
                    {org?.slug && (
                      <div className="text-[9px] text-muted-foreground font-mono">
                        @{org.slug}
                      </div>
                    )}
                  </div>
                  {(plugin.authorUrl || org?.website) && (
                    <a
                      href={plugin.authorUrl || org?.website || "#"}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                    >
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                {org?.description && (
                  <p className="text-[10px] text-muted-foreground leading-relaxed">
                    {org.description}
                  </p>
                )}
              </div>
            );
          })()}

          {/* Stats grid */}
          <div className="space-y-0.5">
            <StatRow
              label="Panels"
              value={plugin.panelCount}
              icon={<Layout className="w-3 h-3" />}
            />
            <StatRow
              label="Pages"
              value={plugin.pageCount}
              icon={<FileText className="w-3 h-3" />}
            />
            <StatRow
              label="Actions"
              value={plugin.actionCount}
              icon={<Play className="w-3 h-3" />}
            />
            <StatRow
              label="Widgets"
              value={plugin.widgetCount}
              icon={<Box className="w-3 h-3" />}
            />
            <StatRow
              label="Docks"
              value={plugin.dockCount}
              icon={<Layers className="w-3 h-3" />}
            />
            {plugin.author && (
              <StatRow
                label="Author"
                value={
                  plugin.authorUrl ? (
                    <a
                      href={plugin.authorUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="hover:underline text-primary"
                    >
                      {plugin.author}
                    </a>
                  ) : (
                    plugin.author
                  )
                }
                icon={<User className="w-3 h-3" />}
              />
            )}
            {plugin.license && (
              <StatRow label="License" value={plugin.license} />
            )}
          </div>

          <Separator />

          {/* Links */}
          {(plugin.repositoryUrl || plugin.homepageUrl) && (
            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Links
              </div>
              <div className="flex flex-wrap gap-1.5">
                {plugin.repositoryUrl && (
                  <a
                    href={plugin.repositoryUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] border border-border/50 bg-muted/20 hover:bg-muted/50 transition-colors"
                  >
                    <GitBranch className="w-3 h-3" />
                    Repository
                    <ExternalLink className="w-2.5 h-2.5 opacity-50" />
                  </a>
                )}
                {plugin.homepageUrl && (
                  <a
                    href={plugin.homepageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] border border-border/50 bg-muted/20 hover:bg-muted/50 transition-colors"
                  >
                    <Globe className="w-3 h-3" />
                    Homepage
                    <ExternalLink className="w-2.5 h-2.5 opacity-50" />
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Tags */}
          {plugin.tags.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Tags
              </div>
              <div className="flex flex-wrap gap-1">
                {plugin.tags.map((t) => (
                  <Badge
                    key={t}
                    variant="outline"
                    className="text-[9px] h-4 px-1.5"
                  >
                    <Tag className="w-2 h-2 mr-0.5" />
                    {t}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {/* Intents */}
          {plugin.intents && plugin.intents.length > 0 && (
            <DetailSection
              title="Intents"
              icon={<Puzzle className="w-3 h-3" />}
              count={plugin.intents.length}
            >
              {plugin.intents.map((intent) => (
                <div
                  key={intent}
                  className="text-[10px] font-mono text-muted-foreground"
                >
                  {intent}
                </div>
              ))}
            </DetailSection>
          )}

          {/* Panels */}
          {plugin.panels && plugin.panels.length > 0 && (
            <DetailSection
              title="Panels"
              icon={<Layout className="w-3 h-3" />}
              count={plugin.panels.length}
              defaultOpen
            >
              {plugin.panels.map((panel) => (
                <div
                  key={panel.id}
                  className="flex items-center justify-between rounded border border-border/40 bg-muted/10 px-2 py-1"
                >
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium truncate">
                      {panel.label || panel.name}
                    </div>
                    <div className="text-[9px] text-muted-foreground font-mono truncate">
                      {panel.component || panel.id}
                    </div>
                  </div>
                  {panel.icon && (
                    <span className="text-[9px] text-muted-foreground shrink-0">
                      {panel.icon}
                    </span>
                  )}
                </div>
              ))}
            </DetailSection>
          )}

          {/* Pages */}
          {plugin.pages && plugin.pages.length > 0 && (
            <DetailSection
              title="Pages"
              icon={<FileText className="w-3 h-3" />}
              count={plugin.pages.length}
              defaultOpen
            >
              {plugin.pages.map((page) => (
                <div
                  key={page.name}
                  className="flex items-center justify-between rounded border border-border/40 bg-muted/10 px-2 py-1"
                >
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium truncate">
                      {page.label || page.name}
                    </div>
                    {page.route && (
                      <div className="text-[9px] text-muted-foreground font-mono truncate">
                        /{page.route}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </DetailSection>
          )}

          {/* Actions */}
          {plugin.actions && plugin.actions.length > 0 && (
            <DetailSection
              title="Backend Actions"
              icon={<Terminal className="w-3 h-3" />}
              count={plugin.actions.length}
            >
              {plugin.actions.map((action) => (
                <div
                  key={action.name}
                  className="rounded border border-border/40 bg-muted/10 px-2 py-1"
                >
                  <div className="text-[10px] font-medium truncate">
                    {action.label || action.name}
                  </div>
                  {action.description && (
                    <div className="text-[9px] text-muted-foreground truncate">
                      {action.description}
                    </div>
                  )}
                </div>
              ))}
            </DetailSection>
          )}

          {/* Frontend Actions */}
          {plugin.frontendActions && plugin.frontendActions.length > 0 && (
            <DetailSection
              title="Frontend Actions"
              icon={<Play className="w-3 h-3" />}
              count={plugin.frontendActions.length}
            >
              {plugin.frontendActions.map((action) => (
                <div
                  key={action.name}
                  className="rounded border border-border/40 bg-muted/10 px-2 py-1"
                >
                  <div className="text-[10px] font-medium truncate">
                    {action.label || action.name}
                  </div>
                  {action.description && (
                    <div className="text-[9px] text-muted-foreground truncate">
                      {action.description}
                    </div>
                  )}
                </div>
              ))}
            </DetailSection>
          )}

          {/* Screenshots (from registry) */}
          {plugin.screenshots && plugin.screenshots.length > 0 && (
            <DetailSection
              title="Screenshots"
              icon={<Monitor className="w-3 h-3" />}
              count={plugin.screenshots.length}
            >
              <div className="grid grid-cols-2 gap-1.5">
                {plugin.screenshots.map((shot, i) => (
                  <a
                    key={i}
                    href={shot}
                    target="_blank"
                    rel="noreferrer"
                    className="block overflow-hidden rounded border border-border/40"
                  >
                    <img
                      src={shot}
                      alt={`Screenshot ${i + 1}`}
                      className="w-full aspect-video object-contain bg-muted/20 p-1"
                    />
                  </a>
                ))}
              </div>
            </DetailSection>
          )}

          <Separator />

          {/* Raw JSON toggle */}
          <div>
            <button
              onClick={() => setShowRaw((v) => !v)}
              className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground transition-colors py-1"
            >
              {showRaw ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronRight className="w-3 h-3" />
              )}
              <Code className="w-3 h-3" />
              Raw Manifest
            </button>
            {showRaw && plugin._raw && (
              <pre className="mt-1 p-2 rounded bg-muted/30 border border-border/40 text-[9px] font-mono text-muted-foreground overflow-x-auto max-h-[300px]">
                {JSON.stringify(plugin._raw, null, 2)}
              </pre>
            )}
          </div>
        </div>
      </ScrollArea>
    </div>
  );
};
