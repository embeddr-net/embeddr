import { Fragment, useMemo } from "react";
import { ArtifactEmbed } from "./ArtifactEmbed";

/**
 * Matches:
 *   1. Explicit artifact refs: @[artifact:<uuid>]
 *   2. Legacy alias refs:      @[artifact:@N]  (old messages before
 *                               encoding stripped the wrapper)
 *   3. Bare UUIDs:              xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
 *   4. Alias refs:              @N (resolved via the conversation's
 *                               alias map, if supplied)
 */
const BARE_UUID_RE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const ALIAS_RE = /^@(\d+)$/;

type InlineToken =
  | { type: "text"; value: string }
  | { type: "code"; value: string }
  | { type: "bold"; value: string }
  | { type: "italic"; value: string }
  | { type: "link"; label: string; href: string }
  | { type: "artifact_ref"; artifactId: string };

function tokenizeInline(
  text: string,
  aliasMap?: Record<string, string>,
): InlineToken[] {
  // Match: @[artifact:id], @[artifact:@N] (legacy), @N alias, bare UUIDs,
  // markdown links, code, bold, italic.
  // NB: the `@N` alternative comes before the generic UUID pattern so that
  // short references like `@1` are classified as aliases first.
  const pattern =
    /(@\[artifact:(?:[a-f0-9-]{8,}|@\d+)\]|@\d+\b|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\[[^\]]+\]\((https?:\/\/[^\s)]+)\)|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/gi;
  const tokens: InlineToken[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    const full = match[0];
    const matchStart = match.index;

    if (matchStart > lastIndex) {
      tokens.push({
        type: "text",
        value: text.slice(lastIndex, matchStart),
      });
    }

    // Explicit artifact reference: @[artifact:<id>] or @[artifact:@N]
    const artifactMatch = full.match(/@\[artifact:([a-f0-9-]{8,})\]/i);
    const artifactAliasMatch = !artifactMatch && full.match(/@\[artifact:(@\d+)\]/i);
    if (artifactMatch) {
      tokens.push({ type: "artifact_ref", artifactId: artifactMatch[1] });
    } else if (artifactAliasMatch) {
      // Legacy @[artifact:@N] — resolve alias, render as artifact card
      const resolved = aliasMap?.[artifactAliasMatch[1]];
      if (resolved) {
        tokens.push({ type: "artifact_ref", artifactId: resolved });
      } else {
        tokens.push({ type: "text", value: full });
      }
    } else if (ALIAS_RE.test(full)) {
      // @N alias — resolve via the conversation alias map. If it resolves
      // to a UUID, render as an artifact card; otherwise render as plain
      // text so stray `@1` references in prose don't vanish.
      const resolved = aliasMap?.[full];
      if (resolved) {
        tokens.push({ type: "artifact_ref", artifactId: resolved });
      } else {
        tokens.push({ type: "text", value: full });
      }
    } else if (full.startsWith("`") && full.endsWith("`")) {
      // Check if the code content is a bare UUID — render as artifact embed instead
      const codeContent = full.slice(1, -1).trim();
      if (BARE_UUID_RE.test(codeContent) && codeContent.match(BARE_UUID_RE)?.[0] === codeContent) {
        tokens.push({ type: "artifact_ref", artifactId: codeContent });
      } else {
        tokens.push({ type: "code", value: codeContent });
      }
    } else if (BARE_UUID_RE.test(full)) {
      // Bare UUID — try to resolve as artifact (component handles 404 gracefully)
      tokens.push({ type: "artifact_ref", artifactId: full });
    } else if (full.startsWith("**") && full.endsWith("**")) {
      tokens.push({ type: "bold", value: full.slice(2, -2) });
    } else if (full.startsWith("*") && full.endsWith("*")) {
      tokens.push({ type: "italic", value: full.slice(1, -1) });
    } else if (full.startsWith("[")) {
      const linkMatch = full.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        tokens.push({
          type: "link",
          label: linkMatch[1],
          href: linkMatch[2],
        });
      } else {
        tokens.push({ type: "text", value: full });
      }
    } else {
      tokens.push({ type: "text", value: full });
    }

    lastIndex = matchStart + full.length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: "text", value: text.slice(lastIndex) });
  }

  return tokens;
}

function renderInline(
  text: string,
  api?: any,
  backendUrl?: string,
  onArtifactClick?: (id: string) => void,
  aliasMap?: Record<string, string>,
) {
  return tokenizeInline(text, aliasMap).map((token, index) => {
    if (token.type === "artifact_ref") {
      return (
        <ArtifactEmbed
          key={`artifact-${index}`}
          artifactId={token.artifactId}
          api={api}
          backendUrl={backendUrl || ""}
          onClick={onArtifactClick}
        />
      );
    }
    if (token.type === "code") {
      return (
        <code
          key={`code-${index}`}
          className="px-1 py-0.5 rounded bg-muted/70 border border-border/40 text-[0.92em] font-mono whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
        >
          {token.value}
        </code>
      );
    }
    if (token.type === "bold") {
      return (
        <strong key={`bold-${index}`} className="font-semibold">
          {token.value}
        </strong>
      );
    }
    if (token.type === "italic") {
      return (
        <em key={`italic-${index}`} className="italic">
          {token.value}
        </em>
      );
    }
    if (token.type === "link") {
      return (
        <a
          key={`link-${index}`}
          href={token.href}
          target="_blank"
          rel="noreferrer noopener"
          className="underline decoration-dotted underline-offset-2 hover:opacity-80"
        >
          {token.label}
        </a>
      );
    }
    return <Fragment key={`text-${index}`}>{token.value}</Fragment>;
  });
}

export function MarkdownMessage({
  api,
  content,
  backendUrl,
  onArtifactClick,
  aliasMap,
}: {
  api?: any;
  content?: string | null;
  backendUrl?: string;
  onArtifactClick?: (id: string) => void;
  /** Per-conversation `@N` -> UUID map. When present, `@N` references in
   * the message are rendered as artifact cards (like bare UUIDs). */
  aliasMap?: Record<string, string>;
}) {
  const value = typeof content === "string" ? content : "";

  if (!value.trim()) {
    return null;
  }

  const blocks = useMemo(() => {
    const lines = value.split(/\r?\n/);
    const nextBlocks: Array<
      { type: "code"; value: string } | { type: "line"; value: string }
    > = [];

    let inCode = false;
    let codeBuffer: string[] = [];

    lines.forEach((line) => {
      if (line.trim().startsWith("```")) {
        if (inCode) {
          nextBlocks.push({ type: "code", value: codeBuffer.join("\n") });
          codeBuffer = [];
          inCode = false;
        } else {
          inCode = true;
        }
        return;
      }

      if (inCode) {
        codeBuffer.push(line);
        return;
      }

      nextBlocks.push({ type: "line", value: line });
    });

    if (codeBuffer.length) {
      nextBlocks.push({ type: "code", value: codeBuffer.join("\n") });
    }

    return nextBlocks;
  }, [value]);

  return (
    <div className="space-y-2 select-text min-w-0 max-w-full">
      {blocks.map((block, index) => {
        if (block.type === "code") {
          return (
            <pre
              key={`code-block-${index}`}
              className="rounded-md border border-border/50 bg-muted/30 p-3 overflow-x-hidden whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-xs font-mono leading-relaxed max-w-full min-w-0"
            >
              <code className="block whitespace-pre-wrap break-words [overflow-wrap:anywhere] min-w-0">
                {block.value}
              </code>
            </pre>
          );
        }

        const text = block.value;
        const headingMatch = text.match(/^(#{1,6})\s+(.*)$/);
        if (headingMatch) {
          const level = headingMatch[1].length;
          const headingText = headingMatch[2];
          const headingClass =
            level <= 2
              ? "text-base font-semibold"
              : level <= 4
                ? "text-sm font-semibold"
                : "text-sm font-medium";

          return (
            <div key={`heading-${index}`} className={headingClass}>
              {renderInline(headingText, api, backendUrl, onArtifactClick, aliasMap)}
            </div>
          );
        }

        const bulletMatch = text.match(/^\s*[-*]\s+(.*)$/);
        if (bulletMatch) {
          return (
            <div key={`bullet-${index}`} className="flex items-start gap-2 min-w-0 max-w-full">
              <span className="opacity-70">•</span>
              <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                {renderInline(bulletMatch[1], api, backendUrl, onArtifactClick, aliasMap)}
              </span>
            </div>
          );
        }

        const numberMatch = text.match(/^\s*(\d+)\.\s+(.*)$/);
        if (numberMatch) {
          return (
            <div key={`number-${index}`} className="flex items-start gap-2 min-w-0 max-w-full">
              <span className="opacity-70">{numberMatch[1]}.</span>
              <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                {renderInline(numberMatch[2], api, backendUrl, onArtifactClick, aliasMap)}
              </span>
            </div>
          );
        }

        if (!text.trim()) {
          return <div key={`space-${index}`} className="h-2" />;
        }

        return (
          <div
            key={`line-${index}`}
            className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] min-w-0 max-w-full"
          >
            {renderInline(text, api, backendUrl, onArtifactClick, aliasMap)}
          </div>
        );
      })}
    </div>
  );
}
