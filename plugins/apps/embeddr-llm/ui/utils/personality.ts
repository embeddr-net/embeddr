export interface PromptPersonality {
  label: string;
  icon: string;
  color: string | null;
}

export function normalizeAccentColor(value?: string | null): string | null {
  if (!value) return null;
  const color = String(value).trim();
  if (!color) return null;

  const isHex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color);
  const isFn = /^(rgb|rgba|hsl|hsla|oklch)\(/i.test(color);
  if (!isHex && !isFn) return null;
  return color;
}

export function resolvePromptPersonality(promptArtifact?: any): PromptPersonality {
  const metadata = promptArtifact?.metadata_json || promptArtifact || {};

  const label =
    metadata.title || metadata.name || metadata.personality_name || "System Prompt";

  const icon =
    metadata.personality_icon ||
    metadata.icon ||
    metadata.emoji ||
    "🧠";

  const color = normalizeAccentColor(
    metadata.personality_color || metadata.accent_color || metadata.color,
  );

  return {
    label: String(label),
    icon: String(icon),
    color,
  };
}
