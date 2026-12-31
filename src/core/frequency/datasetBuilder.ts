import type { FrequencyDatasetConfig, FrequencyEntry, JlptLevel } from "../types";
import { parseCsvRows } from "./csvParser";

export type BuiltinDatasetKind = "jlpt-all" | "opensubtitles-5k";

export interface BuiltinDatasetDescriptor {
  id: BuiltinDatasetKind;
  name: string;
  description: string;
  defaultFilename: string;
  sourceLabel: string;
  urls: Array<{ url: string; jlpt?: JlptLevel }>;
}

export const BUILTIN_REMOTE_DATASETS: BuiltinDatasetDescriptor[] = [
  {
    id: "jlpt-all",
    name: "JLPT N5–N1 Complete Vocabulary",
    description:
      "Open-source JLPT N5 through N1 vocabulary list (~8,000 words with kana readings and English meanings) from jamsinclair/open-anki-jlpt-decks.",
    defaultFilename: "jlpt_n5_n1.csv",
    sourceLabel: "github.com/jamsinclair/open-anki-jlpt-decks",
    urls: [
      {
        jlpt: "N5",
        url: "https://raw.githubusercontent.com/jamsinclair/open-anki-jlpt-decks/main/src/n5.csv",
      },
      {
        jlpt: "N4",
        url: "https://raw.githubusercontent.com/jamsinclair/open-anki-jlpt-decks/main/src/n4.csv",
      },
      {
        jlpt: "N3",
        url: "https://raw.githubusercontent.com/jamsinclair/open-anki-jlpt-decks/main/src/n3.csv",
      },
      {
        jlpt: "N2",
        url: "https://raw.githubusercontent.com/jamsinclair/open-anki-jlpt-decks/main/src/n2.csv",
      },
      {
        jlpt: "N1",
        url: "https://raw.githubusercontent.com/jamsinclair/open-anki-jlpt-decks/main/src/n1.csv",
      },
    ],
  },
  {
    id: "opensubtitles-5k",
    name: "OpenSubtitles Japanese Top 5,000",
    description:
      "High-frequency spoken Japanese vocabulary ranked from OpenSubtitles (hermitdave/FrequencyWords, CC BY-SA 4.0), enriched with readings/meanings from JLPT if installed.",
    defaultFilename: "opensubtitles_ja_5k.csv",
    sourceLabel: "github.com/hermitdave/FrequencyWords",
    urls: [
      {
        url: "https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/ja/ja_50k.txt",
      },
    ],
  },
];

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Merge raw Open Anki JLPT CSV files (n5.csv .. n1.csv) into a single normalized
 * Jisho Graph CSV with columns: rank,word,kana,meaning,jlpt.
 */
export function mergeOpenAnkiJlptCsvs(
  levelCsvs: Array<{ jlpt: JlptLevel; csvText: string }>,
): { csvText: string; count: number } {
  const seen = new Set<string>();
  const outRows: string[] = ["rank,word,kana,meaning,jlpt"];
  let rank = 0;

  for (const { jlpt, csvText } of levelCsvs) {
    const rows = parseCsvRows(csvText);
    if (rows.length < 2) continue;

    const header = rows[0]!.map((h) => h.trim().toLowerCase());
    const exprIdx = header.indexOf("expression");
    const readingIdx = header.indexOf("reading");
    const meaningIdx = header.indexOf("meaning");

    const wordCol = exprIdx >= 0 ? exprIdx : 0;
    const kanaCol = readingIdx >= 0 ? readingIdx : 1;
    const meanCol = meaningIdx >= 0 ? meaningIdx : 2;

    for (let i = 1; i < rows.length; i++) {
      const r = rows[i]!;
      const rawExpr = (r[wordCol] ?? "").trim();
      const rawReading = (r[kanaCol] ?? "").trim();
      const meaning = (r[meanCol] ?? "").trim();

      const word = rawExpr || rawReading;
      if (!word) continue;

      const dedupKey = `${word}::${rawReading}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      rank++;
      outRows.push(
        [
          String(rank),
          escapeCsvCell(word),
          escapeCsvCell(rawReading),
          escapeCsvCell(meaning),
          jlpt,
        ].join(","),
      );
    }
  }

  return { csvText: `${outRows.join("\n")}\n`, count: rank };
}

const JAPANESE_WORD_RE = /[\u3040-\u30ff\u4e00-\u9fff\u3400-\u4dbf]/;
const ONLY_PUNCT_OR_DIGIT_RE = /^[\d０-９\s\-_.,!?！？。「」、・()（）[\]「」『』〜ー]+$/;

/**
 * Merge multiple corpus entry lists into a single enrichment lookup map keyed by word.
 * Earlier lists take priority for populated fields while later lists fill in missing
 * kana, meaning, or JLPT metadata without overwriting populated values.
 */
export function mergeEnrichmentEntries(
  entryLists: FrequencyEntry[][],
): Map<string, FrequencyEntry> {
  const map = new Map<string, FrequencyEntry>();
  for (const entries of entryLists) {
    for (const e of entries) {
      const existing = map.get(e.word);
      if (!existing) {
        map.set(e.word, { ...e });
      } else {
        if (!existing.kana && e.kana) existing.kana = e.kana;
        if (!existing.meaning && e.meaning) existing.meaning = e.meaning;
        if (!existing.jlpt && e.jlpt) existing.jlpt = e.jlpt;
      }
    }
  }
  return map;
}

/**
 * Convert a space-separated OpenSubtitles FrequencyWords list ("word count")
 * into a clean Jisho Graph CSV, optionally enriching kana/meaning/JLPT from an existing map.
 */
export function convertFrequencyWordListToCsv(
  rawText: string,
  options?: {
    limit?: number;
    enrichmentMap?: Map<string, FrequencyEntry>;
  },
): { csvText: string; count: number } {
  const limit = options?.limit ?? 5000;
  const enrichment = options?.enrichmentMap;
  const seen = new Set<string>();
  const outRows: string[] = ["rank,word,kana,meaning,jlpt"];
  let rank = 0;

  for (const rawLine of rawText.split(/\r?\n/)) {
    if (rank >= limit) break;
    const line = rawLine.trim();
    if (!line) continue;
    const spaceIdx = line.search(/\s+/);
    const word = (spaceIdx > 0 ? line.slice(0, spaceIdx) : line).trim();
    if (!word) continue;
    if (!JAPANESE_WORD_RE.test(word) || ONLY_PUNCT_OR_DIGIT_RE.test(word)) continue;
    // Skip single hiragana particles/fragments to focus on lexical vocabulary
    if (word.length === 1 && /^[\u3040-\u309f]$/.test(word)) continue;
    if (seen.has(word)) continue;
    seen.add(word);

    const ref = enrichment?.get(word);
    rank++;
    outRows.push(
      [
        String(rank),
        escapeCsvCell(word),
        escapeCsvCell(ref?.kana ?? ""),
        escapeCsvCell(ref?.meaning ?? ""),
        ref?.jlpt ?? "",
      ].join(","),
    );
  }

  return { csvText: `${outRows.join("\n")}\n`, count: rank };
}

export function findPreferredJlptDataset(
  datasets: readonly FrequencyDatasetConfig[],
): FrequencyDatasetConfig | undefined {
  return (
    datasets.find((d) => d.id === "jlpt-all") ??
    datasets.find((d) => Boolean(d.jlptCol))
  );
}

export function nextCustomDatasetId(
  datasets: readonly Pick<FrequencyDatasetConfig, "id">[],
): { id: string; num: number } {
  const existing = new Set(datasets.map((d) => d.id));
  let num = 1;
  while (existing.has(`custom-${num}`)) {
    num++;
  }
  return { id: `custom-${num}`, num };
}

export function buildDatasetConfigForBuiltin(
  kind: BuiltinDatasetKind,
  vaultRelativePath: string,
): FrequencyDatasetConfig {
  if (kind === "jlpt-all") {
    return {
      id: "jlpt-all",
      name: "JLPT N5–N1 Complete",
      path: vaultRelativePath,
      rankCol: "rank",
      wordCol: "word",
      kanaCol: "kana",
      meaningCol: "meaning",
      jlptCol: "jlpt",
      limit: 10000,
    };
  }
  return {
    id: "opensubtitles-5k",
    name: "OpenSubtitles Top 5,000",
    path: vaultRelativePath,
    rankCol: "rank",
    wordCol: "word",
    kanaCol: "kana",
    meaningCol: "meaning",
    jlptCol: "jlpt",
    limit: 5000,
  };
}
