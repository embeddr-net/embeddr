import React from "react";
import { EmbeddrArtifact } from "@embeddr/react-ui/components/embeddr";
import { stripApiVersion } from "@embeddr/react-ui/lib/url";

interface ResolvedArtifactImageProps {
  api: any;
  artifactId: string;
  artifactType?: string;
  variant?: "preview" | "content";
  className?: string;
  alt?: string;
  loading?: "lazy" | "eager";
}

export const ResolvedArtifactImage: React.FC<ResolvedArtifactImageProps> = ({
  api,
  artifactId,
  artifactType,
  variant = "preview",
  className,
  alt,
  loading,
}) => {
  const apiRef = React.useRef(api);
  React.useEffect(() => {
    apiRef.current = api;
  }, [api]);

  const resolver = React.useCallback(
    (input: { artifactId?: string; url?: string; hintType?: string }) => {
      const resolve = apiRef.current?.resources?.resolve;
      if (!resolve) {
        throw new Error("resolve_unavailable");
      }
      const baseUrl = apiRef.current?.utils?.backendUrl || "";
      return resolve({
        artifactId: input.artifactId,
        url: input.url,
        hintType: input.hintType,
      }).then((result: any) => {
        if (!result || !baseUrl) return result;
        const backendBase = stripApiVersion(baseUrl);
        const normalize = (value?: string) => {
          if (!value || !value.startsWith("/")) return value;
          return `${backendBase.replace(/\/+$/, "")}${value}`;
        };
        return {
          ...result,
          content_url: normalize(result.content_url),
          preview_url: normalize(result.preview_url),
          url: normalize(result.url),
        };
      });
    },
    [],
  );

  return (
    <EmbeddrArtifact
      id={artifactId}
      backendUrl={apiRef.current?.utils?.backendUrl}
      artifactType={artifactType}
      variant={variant}
      resolver={resolver}
      className={className}
      alt={alt}
      loading={loading}
    />
  );
};

export default ResolvedArtifactImage;
