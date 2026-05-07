import React, { useState } from "react";
import { Button, Separator } from "@embeddr/react-ui/ui";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@embeddr/react-ui/ui";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "@embeddr/react-ui/ui";
import type { EmbeddrAPI } from "@embeddr/react-ui/types";
import {
  Activity,
  Code,
  ListTree,
  Package,
  PanelLeft,
  PanelRight,
  Play,
  Sliders,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { IntrospectionPanel } from "../components/IntrospectionPanel";
import { ParserDebugger } from "../components/ParserDebugger";
import { WorkflowList } from "../components/WorkflowList";
import { ComfyUIWorkflowInspectorPanel } from "./WorkflowInspectorPanel";

/* ------------------------------------------------------------------ */
/*  Resizable panel wrappers — accept string sizes like "24%"         */
/* ------------------------------------------------------------------ */

const AnyResizablePanelGroup = ResizablePanelGroup as any;
const AnyResizablePanel = ResizablePanel as any;

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface ComfyControlPanelProps {
  api: EmbeddrAPI;
  pluginId: string;
  id?: string;
  defaultPosition?: { x: number; y: number };
  defaultSize?: { width: number; height: number };
  onClose?: () => void;
  [key: string]: any;
}

type ViewMode =
  | "workflows"
  | "inputs"
  | "inventory"
  | "parser";

interface ViewItem {
  id: ViewMode;
  label: string;
  icon: LucideIcon;
}

/* ------------------------------------------------------------------ */
/*  View definitions                                                   */
/* ------------------------------------------------------------------ */

const VIEW_ITEMS: ViewItem[] = [
  { id: "workflows", label: "Workflows", icon: ListTree },
  { id: "inputs", label: "Inputs", icon: Sliders },
  { id: "inventory", label: "Inventory", icon: Package },
  { id: "parser", label: "Parser", icon: Code },
];

/* ------------------------------------------------------------------ */
/*  Workflow sidebar (left panel)                                      */
/* ------------------------------------------------------------------ */

const WorkflowSidebar: React.FC<{
  api: EmbeddrAPI;
  pluginId: string;
}> = ({ api, pluginId }) => (
  <div className="h-full flex flex-col bg-background/70">
    <div className="px-3 pt-3 pb-2 shrink-0">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        Workflows
      </h2>
    </div>
    <div className="flex-1 min-h-0 px-1">
      <WorkflowList api={api} pluginId={pluginId} />
    </div>
  </div>
);

/* ------------------------------------------------------------------ */
/*  Main component                                                     */
/* ------------------------------------------------------------------ */

export const ComfyControlPanel: React.FC<ComfyControlPanelProps> = ({
  api,
  pluginId,
  id,
  onClose,
  ...rest
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>("workflows");
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [leftPanelSize, setLeftPanelSize] = useState("26%");

  const handleSpawnWindow = (key: string, title: string) => {
    api.windows?.spawn?.(`${pluginId}-comfy-${key}`, title, { pluginId });
  };

  /* ---------------------------------------------------------------- */
  /*  Main content renderer                                            */
  /* ---------------------------------------------------------------- */

  const renderMainContent = () => {
    switch (viewMode) {
      case "workflows":
        return (
          <div className="h-full p-3">
            <WorkflowList api={api} pluginId={pluginId} />
          </div>
        );
      case "inputs":
        return (
          <ComfyUIWorkflowInspectorPanel
            api={api}
            pluginId={pluginId}
            embedded
          />
        );
      case "inventory":
        return (
          <div className="h-full p-3">
            <IntrospectionPanel api={api} pluginId={pluginId} />
          </div>
        );
      case "parser":
        return (
          <div className="h-full p-3">
            <ParserDebugger api={api} pluginId={pluginId} />
          </div>
        );
      default:
        return null;
    }
  };

  /* ---------------------------------------------------------------- */
  /*  Layout                                                           */
  /* ---------------------------------------------------------------- */

  return (
    <div
      id={id || rest.id || pluginId || "embeddr-comfy-panel"}
      className="flex h-full w-full overflow-hidden bg-background text-foreground"
      {...rest}
    >
      <TooltipProvider delayDuration={200}>
        {/* ── Icon sidebar ── */}
        <div className="flex flex-col items-center w-10 shrink-0 border-r border-border/40 bg-muted/30 py-2 gap-0.5">
          {/* Logo / brand */}
          <div className="flex items-center justify-center h-8 w-8 mb-1">
            <Workflow className="h-4 w-4 text-primary" />
          </div>

          <Separator className="w-5 mb-1" />

          {/* Sidebar toggle */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant={isSidebarOpen ? "secondary" : "ghost"}
                size="sm"
                className={`h-8 w-8 p-0 ${isSidebarOpen ? "bg-accent" : ""}`}
                onClick={() => setIsSidebarOpen((v) => !v)}
                aria-label={
                  isSidebarOpen ? "Hide workflow list" : "Show workflow list"
                }
              >
                {isSidebarOpen ? (
                  <PanelLeft
                    className={`h-4 w-4 ${isSidebarOpen ? "text-accent-foreground" : "text-muted-foreground"}`}
                  />
                ) : (
                  <PanelRight
                    className={`h-4 w-4 ${isSidebarOpen ? "text-accent-foreground" : "text-muted-foreground"}`}
                  />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right" className="text-xs">
              {isSidebarOpen ? "Hide workflow list" : "Show workflow list"}
            </TooltipContent>
          </Tooltip>

          <Separator className="w-5 my-1" />

          {/* View mode buttons */}
          {VIEW_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = viewMode === item.id;
            return (
              <Tooltip key={item.id}>
                <TooltipTrigger asChild>
                  <Button
                    variant={isActive ? "secondary" : "ghost"}
                    size="sm"
                    className={`h-8 w-8 p-0 ${isActive ? "bg-accent" : ""}`}
                    onClick={() => setViewMode(item.id)}
                    aria-label={item.label}
                  >
                    <Icon
                      className={`h-4 w-4 ${isActive ? "text-accent-foreground" : "text-muted-foreground"}`}
                    />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right" className="text-xs">
                  {item.label}
                </TooltipContent>
              </Tooltip>
            );
          })}

          <Separator className="w-5 my-1" />

          {/* Quick spawn buttons */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                onClick={() =>
                  handleSpawnWindow("quick-runner", "Comfy Quick Runner")
                }
                aria-label="Quick Runner"
              >
                <Play className="h-4 w-4 text-muted-foreground" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right" className="text-xs">
              Open Quick Runner
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                onClick={() =>
                  handleSpawnWindow(
                    "latest-generation",
                    "Comfy Latest Generation",
                  )
                }
                aria-label="Latest Generation"
              >
                <Activity className="h-4 w-4 text-muted-foreground" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right" className="text-xs">
              Open Latest Generation
            </TooltipContent>
          </Tooltip>
        </div>
      </TooltipProvider>

      {/* ── Main area (sidebar + content) ── */}
      <div className="flex-1 flex min-h-0 min-w-0">
        {isSidebarOpen ? (
          <AnyResizablePanelGroup
            direction="horizontal"
            className="h-full w-full min-h-0 min-w-0"
            onLayout={(sizes: number[]) => {
              if (sizes.length >= 2) {
                setLeftPanelSize(`${Math.round(sizes[0])}%`);
              }
            }}
          >
            <AnyResizablePanel
              defaultSize={leftPanelSize}
              minSize="18%"
              maxSize="36%"
              className="min-h-0 min-w-0 border-r border-border/40"
            >
              <WorkflowSidebar api={api} pluginId={pluginId} />
            </AnyResizablePanel>

            <ResizableHandle />

            <AnyResizablePanel
              defaultSize="100%"
              minSize="42%"
              className="min-h-0 min-w-0"
            >
              <div className="h-full flex flex-col min-h-0">
                {renderMainContent()}
              </div>
            </AnyResizablePanel>
          </AnyResizablePanelGroup>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col">
            {renderMainContent()}
          </div>
        )}
      </div>
    </div>
  );
};
