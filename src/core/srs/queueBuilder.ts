import type {
  CardDirection,
  JishoNote,
  JishoNoteType,
  SrsSettings,
  StudyQueueItem,
} from "../types";
import { isTrackDue, parseDueDate } from "./fsrsEngine";
import { computeAsymmetricGaps } from "../index/graphAnalyzer";

export type StudyMode = "mixed" | "rec_only" | "prod_only" | "asymmetric_gap";

export interface StudyDeckFilter {
  mode: StudyMode;
  types?: JishoNoteType[];
  folderPrefix?: string;
  /** Restrict queue to notes connected to a specific topic / Memory Structure note */
  linkedPaths?: Set<string>;
  maxFreqRank?: number;
  includeNew?: boolean;
  /** Allow studying already-reviewed cards that are not yet due (e.g., on-demand single-note review) */
  includeNotDue?: boolean;
  dailyNewLimit?: number;
  dailyReviewLimit?: number;
}

export interface StudyCounts {
  dueRec: number;
  dueProd: number;
  newRec: number;
  newProd: number;
  studiedCount: number;
  asymmetricGapCount: number;
  totalEligible: number;
}

const DEFAULT_STUDY_TYPES = new Set<JishoNoteType>([
  "vocab",
  "kanji",
  "grammar",
  "kana",
  "phrase",
]);

function isEligibleNote(note: JishoNote, filter: StudyDeckFilter): boolean {
  if (!note.type) return false;
  if (note.status === "suspended") return false;
  if (!note.primaryJp) return false;
  // Require at least a meaning (or kanji readings) so cards aren't empty stubs
  if (!note.meaning && note.kun.length === 0 && note.on.length === 0) return false;

  const allowedTypes = filter.types ? new Set(filter.types) : DEFAULT_STUDY_TYPES;
  if (!allowedTypes.has(note.type)) return false;

  if (filter.folderPrefix) {
    const norm = filter.folderPrefix.replace(/\/+$/, "");
    if (!note.folder.startsWith(norm)) return false;
  }

  if (filter.linkedPaths && !filter.linkedPaths.has(note.path)) {
    return false;
  }

  if (
    filter.maxFreqRank !== undefined &&
    (note.freqRank === undefined || note.freqRank > filter.maxFreqRank)
  ) {
    return false;
  }

  return true;
}

export function computeStudyCounts(
  notes: JishoNote[],
  settings: SrsSettings,
  now: Date = new Date(),
): StudyCounts {
  let dueRec = 0;
  let dueProd = 0;
  let newRec = 0;
  let newProd = 0;
  let studiedCount = 0;
  let totalEligible = 0;

  const eligible = notes.filter((n) => isEligibleNote(n, { mode: "mixed" }));
  totalEligible = eligible.length;

  for (const note of eligible) {
    const hasRec = (note.rec?.reps ?? 0) > 0;
    const hasProd = (note.prod?.reps ?? 0) > 0;
    if (hasRec || hasProd) studiedCount++;

    if (!hasRec) newRec++;
    else if (isTrackDue(note.rec, now)) dueRec++;

    if (!hasProd) newProd++;
    else if (isTrackDue(note.prod, now)) dueProd++;
  }

  const asymmetricGapCount = computeAsymmetricGaps(
    eligible,
    settings.asymmetricGapThresholdDays,
  ).length;

  return {
    dueRec,
    dueProd,
    newRec,
    newProd,
    studiedCount,
    asymmetricGapCount,
    totalEligible,
  };
}

/**
 * Build a prioritized study queue with optional Rec/Prod interleaving
 * that avoids scheduling the same note back-to-back.
 */
export function buildStudyQueue(
  notes: JishoNote[],
  settings: SrsSettings,
  filter: StudyDeckFilter,
  now: Date = new Date(),
): StudyQueueItem[] {
  const eligible = notes.filter((n) => isEligibleNote(n, filter));
  const includeNew = filter.includeNew ?? true;
  const newLimit = filter.dailyNewLimit ?? settings.dailyNewLimit;
  const reviewLimit = filter.dailyReviewLimit ?? settings.dailyReviewLimit;

  if (filter.mode === "asymmetric_gap") {
    const gaps = computeAsymmetricGaps(eligible, settings.asymmetricGapThresholdDays);
    return gaps.slice(0, reviewLimit).map((g, idx) => ({
      note: g.note,
      direction: "prod",
      isNew: (g.note.prod?.reps ?? 0) === 0,
      isOverdue: isTrackDue(g.note.prod, now),
      dueDate: g.note.prod?.due,
      priority: 1000 - idx,
    }));
  }

  const directions: CardDirection[] =
    filter.mode === "rec_only"
      ? ["rec"]
      : filter.mode === "prod_only"
        ? ["prod"]
        : ["rec", "prod"];

  const dueItems: StudyQueueItem[] = [];
  const newItems: StudyQueueItem[] = [];

  for (const note of eligible) {
    for (const direction of directions) {
      const track = direction === "rec" ? note.rec : note.prod;
      const isNew = !track || track.reps === 0;

      if (isNew) {
        if (!includeNew) continue;
        // Prioritize frequency-ranked & to_learn notes first
        const freqBonus = note.freqRank ? Math.max(0, 1000 - note.freqRank) : 0;
        const statusBonus = note.status === "to_learn" ? 500 : 0;
        // Prefer introducing Recognition slightly before Production for brand-new words
        const dirBonus = direction === "rec" ? 50 : 0;
        newItems.push({
          note,
          direction,
          isNew: true,
          isOverdue: false,
          priority: freqBonus + statusBonus + dirBonus,
        });
      } else if (isTrackDue(track, now)) {
        const overdueDays = Math.max(
          0,
          (now.getTime() - parseDueDate(track.due).getTime()) / 86_400_000,
        );
        dueItems.push({
          note,
          direction,
          isNew: false,
          isOverdue: true,
          dueDate: track.due,
          priority: 10_000 + overdueDays * 10,
        });
      } else if (filter.includeNotDue) {
        dueItems.push({
          note,
          direction,
          isNew: false,
          isOverdue: false,
          dueDate: track.due,
          priority: 5_000,
        });
      }
    }
  }

  dueItems.sort((a, b) => b.priority - a.priority);
  newItems.sort((a, b) => b.priority - a.priority);

  const selectedDue = dueItems.slice(0, reviewLimit);
  const selectedNew = newItems.slice(0, newLimit);
  const combined = [...selectedDue, ...selectedNew];

  return spreadAdjacentSameNote(combined);
}

/**
 * Reorder queue minimally so the same note's Rec and Prod cards don't appear consecutively.
 */
function spreadAdjacentSameNote(items: StudyQueueItem[]): StudyQueueItem[] {
  const result = [...items];
  for (let i = 1; i < result.length; i++) {
    if (result[i]!.note.path === result[i - 1]!.note.path) {
      let swapIdx = -1;
      for (let j = i + 1; j < result.length; j++) {
        if (result[j]!.note.path !== result[i - 1]!.note.path) {
          swapIdx = j;
          break;
        }
      }
      if (swapIdx !== -1) {
        const tmp = result[i]!;
        result[i] = result[swapIdx]!;
        result[swapIdx] = tmp;
      }
    }
  }
  return result;
}
