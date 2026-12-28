import { stripFrontmatter } from "../schema/frontmatter";

const SRT_TIMESTAMP_RE =
  /^\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}/;

/**
 * Normalize raw prose, Markdown notes, .srt subtitles, or .ass/.ssa subtitles
 * into clean Japanese dialogue/body text ready for tokenization.
 */
export function extractCleanStudyText(raw: string, filename?: string): string {
  const ext = filename?.toLowerCase().split(".").pop() ?? "";
  const trimmed = raw.replace(/^\uFEFF/, "");

  if (ext === "ass" || ext === "ssa" || /^\[Script Info\]/m.test(trimmed)) {
    return parseAssSubtitles(trimmed);
  }

  if (ext === "srt" || SRT_TIMESTAMP_RE.test(trimmed.split(/\r?\n/).slice(0, 12).join("\n"))) {
    return parseSrtSubtitles(trimmed);
  }

  // Strip YAML frontmatter and Obsidian markdown syntax
  const withoutFm = stripFrontmatter(trimmed);
  return withoutFm
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, "$1")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~#>]+/g, " ")
    .trim();
}

export function parseSrtSubtitles(raw: string): string {
  const lines = raw.split(/\r?\n/);
  const out: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^\d+$/.test(line)) continue;
    if (SRT_TIMESTAMP_RE.test(line)) continue;

    const cleaned = line
      .replace(/<[^>]+>/g, "")
      .replace(/\{[^}]+\}/g, "")
      .replace(/^[（(][^）)]{1,12}[）)]\s*/g, "")
      .trim();

    if (cleaned) out.push(cleaned);
  }

  return out.join("\n");
}

export function parseAssSubtitles(raw: string): string {
  const lines = raw.split(/\r?\n/);
  const out: string[] = [];

  for (const rawLine of lines) {
    if (!rawLine.startsWith("Dialogue:")) continue;
    // Standard ASS Dialogue has 9 comma-separated metadata fields before Text
    const parts = rawLine.slice("Dialogue:".length).split(",");
    if (parts.length < 10) continue;
    const text = parts
      .slice(9)
      .join(",")
      .replace(/\{[^}]*\}/g, "")
      .replace(/\\N|\\n/g, " ")
      .replace(/\\h/g, " ")
      .trim();
    if (text) out.push(text);
  }

  return out.join("\n");
}
