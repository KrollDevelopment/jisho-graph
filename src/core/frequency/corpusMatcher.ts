import type {
  FrequencyEntry,
  FrequencyMatch,
  JishoNote,
  MasteryTier,
} from "../types";
import type { VaultIndex } from "../index/vaultIndex";
import { isTrackDue } from "../srs/fsrsEngine";
import {
  computeHighLeverageKanji,
  evaluateKanjiKnowledge,
  type KanjiLeverageItem,
} from "../index/graphAnalyzer";

export interface CorpusBandStat {
  label: string;
  limit: number;
  known: number;
  total: number;
  pct: number;
}

export interface CorpusAnalysis {
  matches: FrequencyMatch[];
  knownCount: number;
  missingCount: number;
  freeWinCount: number;
  tierCounts: Record<MasteryTier, number>;
  bands: CorpusBandStat[];
  highLeverageKanji: KanjiLeverageItem[];
}

export function classifyNoteMasteryTier(
  note: JishoNote | undefined,
  now: Date = new Date(),
): MasteryTier {
  if (!note) return "missing";
  if (note.status === "to_learn") return "to_learn";

  const recDue = isTrackDue(note.rec, now);
  const prodDue = isTrackDue(note.prod, now);
  if (recDue || prodDue) return "overdue";

  const recStab = note.rec?.stability ?? 0;
  const prodStab = note.prod?.stability ?? 0;

  if (note.status === "known" || (recStab >= 14 && prodStab >= 14)) {
    return "mastered";
  }

  if (
    (recStab >= 7 || note.status === "familiar") &&
    prodStab < 7
  ) {
    return "rec_only";
  }

  return "learning";
}

/**
 * Lightweight corpus-to-vault matching (without band aggregation or kanji leverage ranking).
 * Ideal for high-frequency interactive views such as the Knowledge Health Map.
 */
export function matchCorpusEntries(
  entries: FrequencyEntry[],
  index: VaultIndex,
  now: Date = new Date(),
): FrequencyMatch[] {
  const matches: FrequencyMatch[] = [];
  for (const entry of entries) {
    const matched = index.findWordMatch(entry.word, entry.kana, {
      allowKanjiFallback: entry.word.length === 1,
    });
    const kanjiInfo = evaluateKanjiKnowledge(entry.word, index);
    const tier = classifyNoteMasteryTier(matched?.note, now);

    matches.push({
      entry,
      known: Boolean(matched),
      note: matched?.note,
      matchType: matched?.matchType,
      tier,
      isFreeWin: !matched && kanjiInfo.isFreeWin,
      knownKanjiCount: kanjiInfo.knownKanjiCount,
      totalKanjiCount: kanjiInfo.totalKanjiCount,
    });
  }
  return matches;
}

export function analyzeCorpusAgainstVault(
  entries: FrequencyEntry[],
  index: VaultIndex,
  now: Date = new Date(),
): CorpusAnalysis {
  const tierCounts: Record<MasteryTier, number> = {
    missing: 0,
    to_learn: 0,
    learning: 0,
    rec_only: 0,
    mastered: 0,
    overdue: 0,
  };

  const matches = matchCorpusEntries(entries, index, now);
  const missingEntries: FrequencyEntry[] = [];
  let knownCount = 0;
  let freeWinCount = 0;

  for (const m of matches) {
    tierCounts[m.tier]++;
    if (m.known) {
      knownCount++;
    } else {
      missingEntries.push(m.entry);
      if (m.isFreeWin) freeWinCount++;
    }
  }

  const bandLimits = [100, 250, 500, 1000].filter(
    (lim) => lim <= entries.length || (lim === 1000 && entries.length > 500),
  );
  const bands: CorpusBandStat[] = bandLimits.map((limit) => {
    const slice = matches.slice(0, limit);
    const known = slice.filter((m) => m.known).length;
    const total = slice.length;
    return {
      label: `Top ${total}`,
      limit: total,
      known,
      total,
      pct: total > 0 ? Math.round((known / total) * 1000) / 10 : 0,
    };
  });

  const highLeverageKanji = computeHighLeverageKanji(missingEntries, index, 20);

  return {
    matches,
    knownCount,
    missingCount: entries.length - knownCount,
    freeWinCount,
    tierCounts,
    bands,
    highLeverageKanji,
  };
}
