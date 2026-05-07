import { Card } from "@embeddr/react-ui/ui";
import { EmbeddrAPI } from "@embeddr/react-ui/types";
import { EmbeddrImage } from "@embeddr/react-ui/components/embeddr";

type Props = {
  api: EmbeddrAPI;
  artifactId: string;
  pluginId?: string;
};

export default function LLMArtifactWindow({ api, artifactId }: Props) {
  // backendUrl may end with /api or /api/vN; normalize to canonical /api.
  const apiBase = api.utils.backendUrl.replace(/\/$/, "");
  const src = /\/api\/v\d+$/.test(apiBase)
    ? `${apiBase.replace(/\/api\/v\d+$/, "/api")}/artifacts/${artifactId}/content`
    : /\/api$/.test(apiBase)
      ? `${apiBase}/artifacts/${artifactId}/content`
      : `${apiBase}/api/artifacts/${artifactId}/content`;

  return (
    <div className="flex flex-col h-full w-full min-h-0 p-2">
      <Card className="flex-1 min-h-0 overflow-hidden flex items-center justify-center bg-black/5">
        <EmbeddrImage
          id={artifactId}
          backendUrl={api.utils.backendUrl}
          artifactType="image"
          src={src}
          className="w-full h-full object-contain"
          onError={(e) => (e.currentTarget.style.display = "none")}
        />
      </Card>

      <div className="mt-2 text-xs opacity-60 font-mono truncate">
        {artifactId}
      </div>
    </div>
  );
}
