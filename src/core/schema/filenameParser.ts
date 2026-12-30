import { toHiragana, toKatakana, toRomaji } from "wanakana";
import type {
  FolderMapping,
  JishoNoteType,
  JishoPluginSettings,
  JishoStatus,
} from "../types";

const KANJI_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/g;
const HAS_KANJI_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;
const HAS_KANA_RE = /[\u3040-\u30ff]/;
const PURE_ROMAJI_RE = /^[a-zA-Z0-9\s()',.~!?-]+$/;
const SINGLE_KANJI_RE = /^[\u4e00-\u9fff\u3400-\u4dbf]$/;

export interface ParsedFilename {
  rawBasename: string;
  parts: string[];
  jp: string[];
  kana: string;
  romaji: string;
  kanaOnly: boolean;
  isSingleKanji: boolean;
  hasDoubleMdExt: boolean;
  hasExtraWhitespace: boolean;
  hasSeparator: boolean;
}

export function extractKanjiChars(text: string): string[] {
  const matches = text.match(KANJI_CHAR_RE);
  if (!matches) return [];
  return Array.from(new Set(matches));
}

export function hasKanji(text: string): boolean {
  return HAS_KANJI_RE.test(text);
}

export function hasKana(text: string): boolean {
  return HAS_KANA_RE.test(text);
}

export function isSingleKanji(text: string): boolean {
  return SINGLE_KANJI_RE.test(text.trim());
}

export function normalizeToHiragana(text: string): string {
  return toHiragana(text.trim(), { passRomaji: true });
}

export function normalizeToKatakana(text: string): string {
  return toKatakana(text.trim(), { passRomaji: true });
}

export function romajiToKana(romaji: string): string {
  const cleaned = romaji.trim().toLowerCase();
  if (!cleaned) return "";
  return toHiragana(cleaned);
}

export function kanaToRomajiSafe(kana: string): string {
  const cleaned = kana.trim();
  if (!cleaned) return "";
  return toRomaji(cleaned);
}

/**
 * Parse Japanese note filenames following vault conventions:
 * - "dentou - 伝統"
 * - "naze - なぜ - 何故" (kana-heavy 3-part format)
 * - "noboru - 上る,登る,昇る" (multi-kanji variants)
 * - "arigatou - ありがとう" (kana-only expression)
 * - "手" (single kanji or radical)
 * - "スーツケース" (pure katakana loanword)
 */
export function parseNoteFilename(filename: string): ParsedFilename {
  const hasDoubleMdExt = /\.md\.md$/i.test(filename);
  const rawBasename = filename.replace(/(\.md)+$/i, "");
  const hasExtraWhitespace = /\s{2,}/.test(rawBasename) || rawBasename !== rawBasename.trim();
  const hasSeparator = /\s-\s/.test(rawBasename) || rawBasename.includes("-");

  if (isSingleKanji(rawBasename)) {
    return {
      rawBasename,
      parts: [rawBasename.trim()],
      jp: [rawBasename.trim()],
      kana: "",
      romaji: "",
      kanaOnly: false,
      isSingleKanji: true,
      hasDoubleMdExt,
      hasExtraWhitespace,
      hasSeparator: false,
    };
  }

  // Split on hyphen separators with space on either side (handles "kaeru - かえる- 帰る")
  const parts = /\s+-|-\s+/.test(rawBasename)
    ? rawBasename.split(/\s+-\s*|\s*-\s+/).map((p) => p.trim()).filter(Boolean)
    : rawBasename.split(/\s*-\s*/).map((p) => p.trim()).filter(Boolean);

  const kanjiParts: string[] = [];
  const kanaParts: string[] = [];
  const romajiParts: string[] = [];

  for (const part of parts) {
    if (hasKanji(part)) {
      const variants = part
        .split(/[,、/]/)
        .map((v) => v.trim())
        .filter(Boolean);
      kanjiParts.push(...variants);
    } else if (hasKana(part)) {
      kanaParts.push(part);
    } else if (PURE_ROMAJI_RE.test(part)) {
      romajiParts.push(part);
    } else {
      kanjiParts.push(part);
    }
  }

  const romaji =
    romajiParts[0] ||
    (kanaParts[0] ? kanaToRomajiSafe(kanaParts[0]) : "");

  const kana =
    kanaParts[0] ||
    (romajiParts[0] ? romajiToKana(romajiParts[0].split(/[,/]/)[0] ?? "") : "");

  const jp =
    kanjiParts.length > 0
      ? kanjiParts
      : kanaParts.length > 0
        ? kanaParts
        : [rawBasename.trim()];

  const kanaOnly =
    (parts.length === 3 && kanaParts.length > 0 && kanjiParts.length > 0) ||
    (kanjiParts.length === 0 && kanaParts.length > 0);

  return {
    rawBasename,
    parts,
    jp,
    kana,
    romaji,
    kanaOnly,
    isSingleKanji: false,
    hasDoubleMdExt,
    hasExtraWhitespace,
    hasSeparator,
  };
}

/**
 * Infer type, subtype, and default status from folder mappings (longest prefix match).
 */
export function matchFolderMapping(
  relFolder: string,
  mappings: FolderMapping[],
): FolderMapping | null {
  const normalized = relFolder.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const sorted = [...mappings].sort((a, b) => b.folder.length - a.folder.length);
  for (const mapping of sorted) {
    const target = mapping.folder.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (normalized === target || normalized.startsWith(`${target}/`)) {
      return mapping;
    }
  }
  return null;
}

/**
 * Extract the first concise meaning line from note body (stripping frontmatter and markdown formatting).
 */
export function extractFirstMeaningLine(bodyText: string): string {
  const lines = bodyText.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) continue;
    if (line.startsWith("---") || line.startsWith("```") || line.startsWith(">")) continue;
    if (/^(くん|オン|音|訓)[：:]/.test(line)) continue;
    // Strip markdown bold/italic wrappers
    const cleaned = line
      .replace(/^\*\*|\*\*$/g, "")
      .replace(/^\*|\*$/g, "")
      .replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, "$1")
      .replace(/\[\[([^\]]+)\]\]/g, "$1")
      .trim();
    if (cleaned) {
      return cleaned.length > 160 ? `${cleaned.slice(0, 157)}...` : cleaned;
    }
  }
  return "";
}

/**
 * Extract Kanji kun'yomi and on'yomi reading lists from note body format:
 *   くん：て、た
 *   オン：シュ、ズ
 */
export function extractKanjiReadings(bodyText: string): {
  kun: string[];
  on: string[];
} {
  const kun: string[] = [];
  const on: string[] = [];

  const kunMatch = bodyText.match(/(?:^|\n)\s*(?:くん|訓)[：:]\s*([^\n]+)/);
  if (kunMatch?.[1]) {
    kun.push(
      ...kunMatch[1]
        .split(/[、,，]/)
        .map((s) => s.replace(/\([^)]*\)/g, "").trim())
        .filter(Boolean),
    );
  }

  const onMatch = bodyText.match(/(?:^|\n)\s*(?:オン|音)[：:]\s*([^\n]+)/);
  if (onMatch?.[1]) {
    on.push(
      ...onMatch[1]
        .split(/[、,，]/)
        .map((s) => s.replace(/\([^)]*\)/g, "").trim())
        .filter(Boolean),
    );
  }

  return { kun, on };
}

/**
 * Refine subtype using tags or body text cues (e.g. verb -> godan-verb / ichidan-verb).
 */
export function refineSubtype(
  baseType: JishoNoteType | null,
  baseSubtype: string | null,
  jp: string,
  bodyText: string,
  tags: string[],
): string | null {
  if (baseType !== "vocab") return baseSubtype;
  const lowerTags = new Set(tags.map((t) => t.toLowerCase()));
  const lowerBody = bodyText.toLowerCase();

  if (baseSubtype === "verb") {
    if (lowerTags.has("godan") || /\bgodan\b/.test(lowerBody)) return "godan-verb";
    if (lowerTags.has("ichidan") || /\bichidan\b/.test(lowerBody)) return "ichidan-verb";
    if (lowerTags.has("suru") || /suru[\s-]verb|する verb/.test(lowerBody)) return "suru-verb";
    return "verb";
  }

  if (baseSubtype === "adjective") {
    if (lowerTags.has("na-adjective") || /な-?adjective|な形容詞/.test(lowerBody)) {
      return "na-adjective";
    }
    if (lowerTags.has("i-adjective") || /い-?adjective|い形容詞/.test(lowerBody)) {
      return "i-adjective";
    }
    if (jp.endsWith("い")) return "i-adjective";
    return "adjective";
  }

  return baseSubtype;
}

export function inferInitialStatus(
  defaultStatus: JishoStatus | undefined,
  tags: string[],
): JishoStatus {
  if (defaultStatus) return defaultStatus;
  if (tags.some((t) => t.toLowerCase() === "shitashinda")) {
    return "familiar";
  }
  return "learning";
}

/**
 * Strip characters forbidden in Obsidian / cross-platform filenames.
 */
export function sanitizeFilenameSegment(raw: string): string {
  return raw
    .replace(/[/\\:*?"<>|#^[\]]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/\.+$/g, "")
    .trim();
}

/**
 * Build a convention-compliant filename for a vocab or kanji note.
 */
export function formatConventionFilename(opts: {
  type: JishoNoteType;
  jp: string;
  kana?: string;
  romaji?: string;
  kanaOnly?: boolean;
}): string {
  const jp = sanitizeFilenameSegment(opts.jp) || "note";
  if (opts.type === "kanji" || opts.type === "radical") {
    return `${jp}.md`;
  }
  const kana = sanitizeFilenameSegment(opts.kana ?? "");
  const romaji = sanitizeFilenameSegment(
    opts.romaji ?? (kana ? kanaToRomajiSafe(kana) : ""),
  ).toLowerCase();

  if (!romaji) {
    return `${jp}.md`;
  }

  const jpHasKanji = hasKanji(jp);
  if (opts.kanaOnly && jpHasKanji && kana && kana !== jp) {
    return `${romaji} - ${kana} - ${jp}.md`;
  }
  return `${romaji} - ${jp}.md`;
}

function normalizeSubtypeForFolder(subtype: string): string {
  const lower = subtype.trim().toLowerCase();
  if (lower === "godan-verb" || lower === "ichidan-verb" || lower === "suru-verb") {
    return "verb";
  }
  if (lower === "i-adjective" || lower === "na-adjective") {
    return "adjective";
  }
  return lower;
}

/**
 * Pick the best destination subfolder for a newly created note based strictly
 * on its type and subtype (never routing into a legacy "To Learn" folder, since
 * learning state is tracked via `jg_status: to_learn`).
 */
export function resolveDefaultFolder(
  settings: Pick<JishoPluginSettings, "folderMappings">,
  type: JishoNoteType,
  subtype?: string,
): string {
  const categoryMappings = settings.folderMappings.filter(
    (m) => m.defaultStatus !== "to_learn",
  );

  if (subtype) {
    const exact = categoryMappings.find(
      (m) => m.type === type && m.subtype === subtype,
    );
    if (exact) return exact.folder;

    const normalized = normalizeSubtypeForFolder(subtype);
    const byCategory = categoryMappings.find(
      (m) => m.type === type && m.subtype === normalized,
    );
    if (byCategory) return byCategory.folder;
  }

  const byType = categoryMappings.find((m) => m.type === type);
  return byType?.folder ?? "Vocabulary/Nouns";
}
