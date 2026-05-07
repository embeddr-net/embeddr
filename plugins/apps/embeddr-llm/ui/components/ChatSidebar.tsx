import { Card } from "@embeddr/react-ui/ui";
import { Button } from "@embeddr/react-ui/ui";
import { Input } from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import { Badge } from "@embeddr/react-ui/ui";
import { Switch } from "@embeddr/react-ui/ui";
import {
  Folder,
  FolderPlus,
  RotateCw,
  Wand2,
  Activity,
  MessageSquare,
  Clock3,
} from "lucide-react";
import { memo } from "react";

interface ChatSidebarProps {
  historySearch: string;
  onHistorySearchChange: (value: string) => void;
  onRefreshHistory: () => void;
  newGroupName: string;
  onNewGroupNameChange: (value: string) => void;
  onCreateGroup: () => void;
  chatGroups: Array<{ id: string; name: string; chatIds: string[] }>;
  filteredHistory: Array<any>;
  onLoadChat: (id: string) => void;
  onDropOnGroup: (groupId: string, chatId: string) => void;
  onRemoveFromGroups: (chatId: string) => void;
  onManageSystemPrompts: () => void;
  executionEvents: Array<any>;
  isLoading: boolean;
  activeExecutionId: string | null;
  executionStatus: string;
  onToggleThoughts: (value: boolean) => void;
  showThoughts: boolean;
  contextSnapshot: any;
  contextBuffers: any;
}

export const ChatSidebar = memo(function ChatSidebar({
  historySearch,
  onHistorySearchChange,
  onRefreshHistory,
  newGroupName,
  onNewGroupNameChange,
  onCreateGroup,
  chatGroups,
  filteredHistory,
  onLoadChat,
  onDropOnGroup,
  onRemoveFromGroups,
  onManageSystemPrompts,
  executionEvents,
  isLoading,
  activeExecutionId,
  executionStatus,
  onToggleThoughts,
  showThoughts,
  contextSnapshot,
  contextBuffers,
}: ChatSidebarProps) {
  const groupedChatIds = new Set(chatGroups.flatMap((g) => g.chatIds || []));
  const ungroupedChats = filteredHistory.filter(
    (c) => !groupedChatIds.has(c.id),
  );

  const renderChatItem = (chat: any) => (
    <Card
      key={chat.id}
      draggable
      onDragStart={(e) => e.dataTransfer.setData("text/chat-id", chat.id)}
      className="p-2 hover:bg-muted/50 cursor-pointer transition-colors border-border/40"
      onClick={() => onLoadChat(chat.id)}
    >
      <div className="font-medium text-xs truncate">{chat.name || "Untitled"}</div>
      <div className="text-[10px] text-muted-foreground flex items-center gap-1">
        <Clock3 className="w-3 h-3" />
        {new Date(chat.created_at).toLocaleString()}
      </div>
    </Card>
  );

  return (
    <Card className="h-full bg-background/70 border border-border/40 overflow-hidden flex flex-col">
      <div className="p-3 border-b border-border/40 space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Conversations
          </div>
          <Button variant="ghost" size="icon" onClick={onRefreshHistory}>
            <RotateCw className="w-4 h-4" />
          </Button>
        </div>
        <Input
          placeholder="Search chats..."
          value={historySearch}
          onChange={(e) => onHistorySearchChange(e.target.value)}
        />
        <div className="flex items-center gap-2">
          <Input
            placeholder="New group..."
            value={newGroupName}
            onChange={(e) => onNewGroupNameChange(e.target.value)}
          />
          <Button variant="ghost" size="icon" onClick={onCreateGroup}>
            <FolderPlus className="w-4 h-4" />
          </Button>
        </div>
      </div>

      <ScrollArea className="flex-1 min-h-0">
        <div className="p-3 space-y-4">
          {chatGroups.map((group) => (
            <div
              key={group.id}
              className="border border-border/40 rounded-md"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const chatIdDropped = e.dataTransfer.getData("text/chat-id");
                if (chatIdDropped) onDropOnGroup(group.id, chatIdDropped);
              }}
            >
              <div className="px-3 py-2 text-xs font-semibold flex items-center gap-2 bg-muted/30 border-b border-border/40">
                <Folder className="w-3 h-3" />
                <span className="truncate">{group.name}</span>
                <Badge variant="secondary" className="ml-auto text-[10px]">
                  {group.chatIds.length}
                </Badge>
              </div>
              <div className="p-2 space-y-2">
                {group.chatIds
                  .map((id) => filteredHistory.find((c) => c.id === id))
                  .filter(Boolean)
                  .map((c: any) => renderChatItem(c))}
                {group.chatIds.length === 0 && (
                  <div className="text-[11px] text-muted-foreground px-1">Drop chats here</div>
                )}
              </div>
            </div>
          ))}

          <div
            className="border border-dashed border-border/40 rounded-md"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const chatIdDropped = e.dataTransfer.getData("text/chat-id");
              if (chatIdDropped) onRemoveFromGroups(chatIdDropped);
            }}
          >
            <div className="px-3 py-2 text-xs font-semibold bg-muted/20 border-b border-border/40 flex items-center gap-2">
              <MessageSquare className="w-3 h-3" />
              Ungrouped
            </div>
            <div className="p-2 space-y-2">
              {ungroupedChats.map((c) => renderChatItem(c))}
              {ungroupedChats.length === 0 && (
                <div className="text-[11px] text-muted-foreground px-1">No chats</div>
              )}
            </div>
          </div>

          <div className="border border-border/40 rounded-md p-3 space-y-2 bg-muted/20">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Activity className="w-3 h-3" /> Session
            </div>
            <div className="flex items-center gap-2 text-xs">
              <Badge variant="outline">{executionEvents.length} events</Badge>
              {isLoading && <Badge variant="secondary">Running</Badge>}
            </div>
            {activeExecutionId && (
              <div className="text-[11px] text-muted-foreground">
                Active job: {activeExecutionId.slice(0, 8)}
              </div>
            )}
            {executionStatus && <div className="text-[11px]">{executionStatus}</div>}
          </div>

          <div className="border border-border/40 rounded-md p-3 space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Quick Settings
            </div>
            <div className="flex items-center justify-between text-xs">
              <span>Show thoughts</span>
              <Switch checked={showThoughts} onCheckedChange={onToggleThoughts} />
            </div>
            <div className="text-[11px] text-muted-foreground">
              {contextSnapshot?.usage?.approx_tokens
                ? `${contextSnapshot.usage.approx_tokens} tokens in context`
                : "No context usage yet"}
            </div>
            <div className="text-[11px] text-muted-foreground">
              Buffers: {Object.keys(contextBuffers?.buffers || {}).length}
            </div>
            <Button variant="outline" size="sm" className="w-full" onClick={onManageSystemPrompts}>
              <Wand2 className="w-4 h-4 mr-1" /> System Prompts
            </Button>
          </div>
        </div>
      </ScrollArea>
    </Card>
  );
});
