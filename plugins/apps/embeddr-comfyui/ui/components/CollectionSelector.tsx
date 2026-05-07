import React, { useEffect, useState } from "react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import { Input } from "@embeddr/react-ui/ui";
import { Button } from "@embeddr/react-ui/ui";
import { Folder, Search, Plus } from "lucide-react";

export interface Collection {
  id: string;
  label: string;
  file_count?: number;
  created_at?: string;
}

interface CollectionSelectorProps {
  collections: Collection[];
  loading: boolean;
  onSelect: (collection: Collection) => void;
  fetchCollections: () => void;
  createCollection: (label: string) => Promise<boolean>;
  creating: boolean;
  selectedId?: string;
}

export function CollectionSelector({
  collections,
  loading,
  onSelect,
  fetchCollections,
  createCollection,
  creating,
  selectedId,
}: CollectionSelectorProps) {
  const [search, setSearch] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [newLabel, setNewLabel] = useState("");

  useEffect(() => {
    fetchCollections();
  }, []);

  const handleCreate = async () => {
    if (!newLabel.trim()) return;
    const success = await createCollection(newLabel);
    if (success) {
      setNewLabel("");
      setShowCreate(false);
    }
  };

  const filtered = collections.filter((c) =>
    (c.label || "").toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="flex flex-col h-full gap-4 pt-2">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search collections..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8"
          />
        </div>
        <Button
          variant={showCreate ? "secondary" : "default"}
          onClick={() => setShowCreate(!showCreate)}
          size="sm"
        >
          <Plus className="h-4 w-4 mr-2" />
          New
        </Button>
      </div>

      {showCreate && (
        <Card className="p-4 bg-muted/50 border-dashed">
          <h4 className="text-sm font-medium mb-2">Create New Collection</h4>
          <div className="flex gap-2">
            <Input
              placeholder="Collection Name"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
            />
            <Button onClick={handleCreate} disabled={creating} size="sm">
              {creating ? "..." : "Create"}
            </Button>
          </div>
        </Card>
      )}

      <div className="max-h-[200px] overflow-y-auto border rounded-md p-1">
        {loading && collections.length === 0 ? (
          <div className="flex items-center justify-center h-20 text-muted-foreground text-sm">
            Scanning...
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-4 text-muted-foreground text-sm">
            <div>No collections found</div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-1">
            {filtered.map((collection) => (
              <div
                key={collection.id}
                className={`cursor-pointer hover:bg-muted/50 p-2 rounded-md flex items-center gap-3 transition-colors ${
                  selectedId === collection.id
                    ? "bg-primary/10 border-primary/20 border"
                    : ""
                }`}
                onClick={() => onSelect(collection)}
              >
                <Folder
                  className={`h-4 w-4 ${
                    selectedId === collection.id
                      ? "text-primary"
                      : "text-muted-foreground"
                  }`}
                />
                <div className="flex-1 overflow-hidden">
                  <div className="font-medium text-sm truncate">
                    {collection.label}
                  </div>
                </div>
                <div className="text-xs text-muted-foreground">
                  {collection.file_count ?? 0}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
