import type { FrequencyDatasetConfig, FrequencyEntry } from "../types";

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

    entries.push({
      rank,
      word,
      kana: kanaIdx >= 0 ? (r[kanaIdx] ?? "").trim() : "",
      meaning: meaningIdx >= 0 ? (r[meaningIdx] ?? "").trim() : "",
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
