import type { FrequencyEntry, JishoNote } from "../types";
import { extractKanjiChars } from "../schema/filenameParser";
import type { VaultIndex } from "./vaultIndex";

export interface KanjiLeverageItem {
  kanji: string;
  unlockedWords: FrequencyEntry[];
  unlockedCount: number;
}

export interface AsymmetricGapItem {
  note: JishoNote;
  recStability: number;
  prodStability: number;
  gapRatio: number;
}

/**
 * Find constituent kanji of a vocab note that already have dedicated Kanji notes
 * in the vault, yet are not currently linked from the vocab note.
 */
export function findMissingKanjiLinks(
  note: JishoNote,
  index: VaultIndex,
): JishoNote[] {
  if (note.type === "kanji" || note.type === "radical") return [];
  const outgoingSet = new Set(note.outgoingLinks);
  const missing: JishoNote[] = [];

  for (const ch of note.kanjiChars) {
    const kanjiNote = index.getKanjiNote(ch);
    if (!kanjiNote) continue;
    const isLinked =
      outgoingSet.has(kanjiNote.path) ||
      note.bodyText.includes(`/${ch}|`) ||
      note.bodyText.includes(`/${ch}]]`) ||
      note.bodyText.includes(`[[${ch}]]`) ||
      note.bodyText.includes(`[[${ch}|`);
    if (!isLinked) {
      missing.push(kanjiNote);
    }
  }
  return missing;
}

/**
 * Evaluate whether a candidate Japanese word is a "Free Win":
 * it contains at least one kanji, and 100% of its kanji already exist in Vocabulary/Kanji/.
 */
export function evaluateKanjiKnowledge(
  word: string,
  index: VaultIndex,
): { knownKanjiCount: number; totalKanjiCount: number; isFreeWin: boolean } {
  const chars = extractKanjiChars(word);
  if (chars.length === 0) {
    return { knownKanjiCount: 0, totalKanjiCount: 0, isFreeWin: false };
  }
  let knownKanjiCount = 0;
  for (const ch of chars) {
    if (index.hasKanjiNote(ch)) knownKanjiCount++;
  }
  return {
    knownKanjiCount,
    totalKanjiCount: chars.length,
    isFreeWin: knownKanjiCount === chars.length,
  };
}

/**
 * Rank unlearned kanji characters by how many missing frequency-list words they unlock.
 */
export function computeHighLeverageKanji(
  missingEntries: FrequencyEntry[],
  index: VaultIndex,
  limit = 25,
): KanjiLeverageItem[] {
  const map = new Map<string, FrequencyEntry[]>();
  for (const entry of missingEntries) {
    const chars = extractKanjiChars(entry.word);
    for (const ch of chars) {
      if (index.hasKanjiNote(ch)) continue;
      const list = map.get(ch);
      if (list) list.push(entry);
      else map.set(ch, [entry]);
    }
  }

  return Array.from(map.entries())
    .map(([kanji, unlockedWords]) => ({
      kanji,
      unlockedWords,
      unlockedCount: unlockedWords.length,
    }))
    .sort((a, b) => b.unlockedCount - a.unlockedCount)
    .slice(0, limit);
}

/**
 * Surface notes with strong Recognition stability but weak or unstarted Production recall.
 */
export function computeAsymmetricGaps(
  notes: JishoNote[],
  minRecStabilityDays = 7,
): AsymmetricGapItem[] {
  const items: AsymmetricGapItem[] = [];
  for (const note of notes) {
    if (note.status === "suspended" || note.status === "to_learn") continue;
    const recStab = note.rec?.stability ?? 0;
    const prodStab = note.prod?.stability ?? 0;
    if (recStab < minRecStabilityDays) continue;
    if (prodStab < recStab * 0.5) {
      items.push({
        note,
        recStability: recStab,
        prodStability: prodStab,
        gapRatio: recStab / Math.max(prodStab, 0.5),
      });
    }
  }
  return items.sort((a, b) => b.gapRatio - a.gapRatio);
}
