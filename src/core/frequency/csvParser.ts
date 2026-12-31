import type { FrequencyDatasetConfig, FrequencyEntry, JlptLevel } from "../types";

export function normalizeJlptLevel(raw: string | undefined): JlptLevel | undefined {
  if (!raw) return undefined;
  const upper = raw.trim().toUpperCase();
  if (!upper) return undefined;
  const tagMatch = upper.match(/(?:^|[\s,;|/])JLPT[_-]?N?([1-5])(?=$|[\s,;|/])/);
  if (tagMatch?.[1]) {
    return `N${tagMatch[1]}` as JlptLevel;
  }
  const levelMatch = upper.match(/(?:^|[\s,;|/])N([1-5])(?=$|[\s,;|/])/);
  if (levelMatch?.[1]) {
    return `N${levelMatch[1]}` as JlptLevel;
  }
  const bareDigit = upper.match(/^([1-5])$/);
  if (bareDigit?.[1]) {
    return `N${bareDigit[1]}` as JlptLevel;
  }
  return undefined;
}

/**
 * Zero-dependency RFC-4180 CSV parser supporting quoted fields,
 * embedded commas/newlines, and escaped double quotes ("").
 */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (clean[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

export function parseFrequencyCsv(
  csvText: string,
  config: FrequencyDatasetConfig,
): FrequencyEntry[] {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return [];

  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  const colIndex = (name?: string): number => {
    if (!name) return -1;
    return header.indexOf(name.trim().toLowerCase());
  };

  const rankIdx = colIndex(config.rankCol);
  const wordIdx = colIndex(config.wordCol);
  const kanaIdx = colIndex(config.kanaCol);
  const meaningIdx = colIndex(config.meaningCol);
  const jlptIdx = colIndex(config.jlptCol);
  const furiganaIdx = colIndex(config.furiganaCol);
  const sentJpIdx = colIndex(config.sentenceJpCol);
  const sentEnIdx = colIndex(config.sentenceEnCol);
  const explIdx = colIndex(config.explanationCol);

  if (wordIdx === -1) return [];

  const entries: FrequencyEntry[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]!;
    const word = (r[wordIdx] ?? "").trim();
    if (!word) continue;

    const rawRank = rankIdx >= 0 ? Number.parseInt((r[rankIdx] ?? "").trim(), 10) : i;
    const rank = Number.isFinite(rawRank) ? rawRank : i;
    const jlpt = jlptIdx >= 0 ? normalizeJlptLevel(r[jlptIdx]) : undefined;

    entries.push({
      rank,
      word,
      kana: kanaIdx >= 0 ? (r[kanaIdx] ?? "").trim() : "",
      meaning: meaningIdx >= 0 ? (r[meaningIdx] ?? "").trim() : "",
      jlpt,
      furigana: furiganaIdx >= 0 ? (r[furiganaIdx] ?? "").trim() || undefined : undefined,
      sentenceJp: sentJpIdx >= 0 ? (r[sentJpIdx] ?? "").trim() || undefined : undefined,
      sentenceEn: sentEnIdx >= 0 ? (r[sentEnIdx] ?? "").trim() || undefined : undefined,
      explanation: explIdx >= 0 ? (r[explIdx] ?? "").trim() || undefined : undefined,
    });
  }

  entries.sort((a, b) => a.rank - b.rank);
  if (config.limit && config.limit > 0) {
    return entries.slice(0, config.limit);
  }
  return entries;
}

/**
 * Build a lookup map from word/kana -> FrequencyEntry where exact `word`
 * entries always take priority over earlier entries' `kana` readings.
 */
export function buildFrequencyEntryMap(
  entries: readonly FrequencyEntry[],
): Map<string, FrequencyEntry> {
  const map = new Map<string, FrequencyEntry>();
  for (const e of entries) {
    if (!map.has(e.word)) map.set(e.word, e);
  }
  for (const e of entries) {
    if (e.kana && !map.has(e.kana)) map.set(e.kana, e);
  }
  return map;
}

/**
 * Build a lookup map from word/kana -> frequency rank where exact `word`
 * entries always take priority over earlier entries' `kana` readings.
 */
export function buildFrequencyRankMap(
  entries: readonly FrequencyEntry[],
): Map<string, number> {
  const map = new Map<string, number>();
  for (const e of entries) {
    if (!map.has(e.word)) map.set(e.word, e.rank);
  }
  for (const e of entries) {
    if (e.kana && !map.has(e.kana)) map.set(e.kana, e.rank);
  }
  return map;
}
