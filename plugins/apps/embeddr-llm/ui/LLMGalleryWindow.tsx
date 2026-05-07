import { Card } from "@embeddr/react-ui/ui";
import { ScrollArea } from "@embeddr/react-ui/ui";
import { EmbeddrAPI } from "@embeddr/react-ui/types";
import { EmbeddrImage } from "@embeddr/react-ui/components/embeddr";

type Props = {
  api: EmbeddrAPI;
  items: string[];
  pluginId?: string;
};

function resolveItemUrl(api: EmbeddrAPI, item: string) {
  const isUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      item,
    );

  if (isUuid) {
    const base = api.utils.backendUrl.replace(/\/$/, "");
    const apiBase = /\/api\/v\d+$/.test(base)
      ? base.replace(/\/api\/v\d+$/, "/api")
      : /\/api$/.test(base)
        ? base
        : `${base}/api`;
    return `${apiBase}/artifacts/${item}/content`;
  }

  if (item.startsWith("/") && api.utils.backendUrl) {
    return `${api.utils.backendUrl}${item}`;
  }

  return item;
}

export default function LLMGalleryWindow({ api, items }: Props) {
  return (
    <div className="flex flex-col h-full w-full min-h-0 p-2">
      <ScrollArea className="flex-1 min-h-0">
        <div className="grid grid-cols-2 gap-2">
          {items.map((item, idx) => {
            const url = resolveItemUrl(api, item);

            console.log(item);
            return (
              <Card
                key={`${item}-${idx}`}
                className="overflow-hidden aspect-square relative group"
              >
                <EmbeddrImage
                  id={item}
                  artifactType="image"
                  src={url}
                  backendUrl={api.utils.backendUrl}
                  className="w-full h-full object-cover"
                  onError={(e) => (e.currentTarget.style.display = "none")}
                />
                <div className="absolute bottom-0 left-0 right-0 bg-black/60 text-white text-[10px] p-1 truncate opacity-0 group-hover:opacity-100 transition-opacity">
                  {item}
                </div>
              </Card>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}
