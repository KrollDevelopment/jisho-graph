import type { JishoNote } from "../types";
import { isTrackDue, parseDueDate } from "../srs/fsrsEngine";

export interface ScoredTargetWord {
  note: JishoNote;
  score: number;
  reasons: string[];
}

export interface TargetSelectionOptions {
  count: number;
  topicLinkedPaths?: Set<string>;
  freqRankMap?: Map<string, number>;
  focusMode?: "balanced" | "prod_gap" | "due_soon" | "high_frequency";
  now?: Date;
}

/**
 * Select the highest-value vocabulary notes for conversation practice or graded reading.
 */
export function selectHighValueTargets(
  notes: JishoNote[],
  options: TargetSelectionOptions,
): ScoredTargetWord[] {
  const now = options.now ?? new Date();
  const focus = options.focusMode ?? "balanced";
  const scored: ScoredTargetWord[] = [];

  for (const note of notes) {
    if (note.type !== "vocab" && note.type !== "phrase" && note.type !== "grammar") {
      continue;
    }
    if (note.status === "suspended") continue;
    if (!note.primaryJp || !note.meaning) continue;

    let score = 0;
    const reasons: string[] = [];

    // 1. Topic / Memory Structure affinity
    if (options.topicLinkedPaths?.has(note.path)) {
      score += 55;
      reasons.push("Topic");
    }

    // 2. Asymmetric Production Gap (can recognize, struggles/untested on active recall)
    const recStab = note.rec?.stability ?? 0;
    const prodStab = note.prod?.stability ?? 0;
    const isProdGap =
      (recStab >= 5 || note.status === "familiar") && prodStab < Math.max(3, recStab * 0.4);
    if (isProdGap) {
      score += focus === "prod_gap" ? 65 : 35;
      reasons.push("Prod Gap");
    }

    // 3. SRS Due Urgency
    const prodDue = isTrackDue(note.prod, now);
    const recDue = isTrackDue(note.rec, now);
    if (prodDue || recDue) {
      score += focus === "due_soon" ? 60 : 40;
      reasons.push(prodDue ? "Prod Due" : "Rec Due");
    } else if (note.prod?.due || note.rec?.due) {
      const nextDueStr = note.prod?.due ?? note.rec?.due;
      if (nextDueStr) {
        const daysUntil = (parseDueDate(nextDueStr).getTime() - now.getTime()) / 86_400_000;
        if (daysUntil > 0 && daysUntil <= 3) {
          score += 22;
          reasons.push("Due Soon");
        }
      }
    }

    // 4. Recent Lapses / Hard Rating
    const totalLapses = (note.rec?.lapses ?? 0) + (note.prod?.lapses ?? 0);
    if (
      totalLapses > 0 ||
      note.prod?.lastResult === "again" ||
      note.prod?.lastResult === "hard"
    ) {
      score += 20;
      reasons.push("Needs Reinforcement");
    }

    // 5. Global Frequency Rank Bonus
    const rank =
      note.freqRank ??
      options.freqRankMap?.get(note.primaryJp) ??
      (note.kana ? options.freqRankMap?.get(note.kana) : undefined);

    if (rank !== undefined && rank <= 1000) {
      const freqWeight = focus === "high_frequency" ? 50 : 30;
      score += Math.round(((1001 - rank) / 1000) * freqWeight);
      reasons.push(`Top ${rank <= 250 ? 250 : rank <= 500 ? 500 : 1000}`);
    }

    // 6. Active learning / to_learn nudge
    if (note.status === "learning") {
      score += 12;
    } else if (note.status === "to_learn") {
      score += 18;
      reasons.push("To Learn");
    }

    if (score > 0) {
      scored.push({ note, score, reasons });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, options.count));
}
