import type {
  HealthBand,
  HealthLens,
  JishoNote,
  NodeHealthMetrics,
  SrsSettings,
  SrsTrack,
} from "../types";
import {
  getTrackRetrievability,
  isTrackDue,
  parseDueDate,
  type FsrsScheduler,
} from "../srs/fsrsEngine";

const MS_PER_DAY = 86_400_000;

export const HEALTH_BAND_COLORS: Record<HealthBand, string> = {
  radiant: "#34d399",
  healthy: "#38bdf8",
  fading: "#fbbf24",
  dim: "#64748b",
  unlearned: "#334155",
  missing: "#1e293b",
};

export const GAP_HIGH_COLOR = "#c084fc";

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function daysSinceIsoDate(dateStr: string | undefined, now: Date): number | null {
  if (!dateStr) return null;
  const parsed = parseDueDate(dateStr);
  const diff = (now.getTime() - parsed.getTime()) / MS_PER_DAY;
  return Math.max(0, Math.round(diff * 10) / 10);
}

/**
 * Compute continuous health score in [0, 1] for a single FSRS track.
 * Blends:
 *  - 50% FSRS Retrievability R(t, S)
 *  - 35% Log-normalized Stability (1.0 at ~30d stability)
 *  - 15% Refresh Recency decay (21-day half-life style exponential)
 */
export function scoreSrsTrack(
  track: SrsTrack | undefined,
  settings: SrsSettings,
  now: Date = new Date(),
  scheduler?: FsrsScheduler,
): { score: number; retrievability: number; daysSince: number | null; overdue: boolean } {
  if (!track || track.reps === 0 || track.stability <= 0) {
    return { score: 0, retrievability: 0, daysSince: null, overdue: false };
  }

  const retrievability = clamp01(getTrackRetrievability(track, settings, now, scheduler));
  const maturity = clamp01(Math.log(1 + track.stability) / Math.log(1 + 30));
  const daysSince = daysSinceIsoDate(track.last, now);
  const recency = daysSince !== null ? Math.exp(-daysSince / 21) : 0.4;
  const overdue = isTrackDue(track, now);

  let raw = 0.5 * retrievability + 0.35 * maturity + 0.15 * recency;
  // Overdue items visibly dim below radiant so they call attention for refresh
  if (overdue) {
    raw = Math.min(raw * 0.72, 0.54);
  }

  return {
    score: round3(clamp01(raw)),
    retrievability: round3(retrievability),
    daysSince,
    overdue,
  };
}

function fallbackStatusScore(note: JishoNote): number {
  switch (note.status) {
    case "known":
      return 0.78;
    case "familiar":
      return 0.55;
    case "learning":
      return 0.32;
    case "to_learn":
      return 0.1;
    case "suspended":
      return 0.06;
  }
}

export function classifyHealthBand(
  score: number,
  isMissing: boolean,
  isUnlearned: boolean,
): HealthBand {
  if (isMissing) return "missing";
  if (isUnlearned || score <= 0.14) return "unlearned";
  if (score >= 0.8) return "radiant";
  if (score >= 0.58) return "healthy";
  if (score >= 0.35) return "fading";
  return "dim";
}

export function computeMissingNodeHealth(): NodeHealthMetrics {
  return {
    score: 0,
    glow: 0,
    recScore: 0,
    prodScore: 0,
    recRetrievability: 0,
    prodRetrievability: 0,
    daysSinceRefresh: null,
    isOverdue: false,
    band: "missing",
    colorHex: HEALTH_BAND_COLORS.missing,
  };
}

/**
 * Evaluate full Knowledge Health & Glow metrics for an indexed JishoNote
 * under the chosen HealthLens ("overall" | "rec" | "prod" | "gap").
 */
export function computeNoteHealth(
  note: JishoNote,
  lens: HealthLens,
  settings: SrsSettings,
  now: Date = new Date(),
  scheduler?: FsrsScheduler,
): NodeHealthMetrics {
  const recEval = scoreSrsTrack(note.rec, settings, now, scheduler);
  const prodEval = scoreSrsTrack(note.prod, settings, now, scheduler);

  const hasRec = (note.rec?.reps ?? 0) > 0;
  const hasProd = (note.prod?.reps ?? 0) > 0;
  const hasAnySrs = hasRec || hasProd;

  const fallback = fallbackStatusScore(note);
  const recScore = hasRec
    ? recEval.score
    : hasProd
      ? note.status === "known"
        ? 0.72
        : 0.08
      : fallback;
  const prodScore = hasProd
    ? prodEval.score
    : note.status === "known"
      ? 0.72
      : note.status === "to_learn" || note.status === "suspended"
        ? fallback
        : Math.min(0.24, fallback * 0.55);

  const daysCandidates = [recEval.daysSince, prodEval.daysSince].filter(
    (d): d is number => d !== null,
  );
  const daysSinceRefresh =
    daysCandidates.length > 0 ? Math.min(...daysCandidates) : null;
  const isOverdue = recEval.overdue || prodEval.overdue;

  let score: number;
  if (lens === "rec") {
    score = recScore;
  } else if (lens === "prod") {
    score = hasProd ? prodEval.score : note.status === "known" ? 0.72 : 0.08;
  } else if (lens === "gap") {
    // Highlights words recognized brightly but weak in active production
    const gap = Math.max(0, recScore - prodScore);
    score = round3(clamp01(gap * 1.35));
  } else {
    // Overall health: combines Rec & Prod; if only Rec is studied, caps slightly below full brilliance
    if (hasRec && hasProd) {
      score = round3(clamp01(0.6 * recEval.score + 0.4 * prodEval.score));
    } else if (hasRec) {
      score = round3(clamp01(Math.min(0.84, recEval.score * 0.92)));
    } else if (hasProd) {
      score = round3(clamp01(prodEval.score));
    } else {
      score = fallback;
    }
  }

  const isUnlearned =
    !hasAnySrs && (note.status === "to_learn" || note.status === "suspended");

  let band: HealthBand;
  let colorHex: string;

  if (lens === "gap") {
    if (score >= 0.45) {
      band = "radiant";
      colorHex = GAP_HIGH_COLOR;
    } else if (score >= 0.22) {
      band = "fading";
      colorHex = "#a78bfa";
    } else {
      band = "dim";
      colorHex = "#475569";
    }
  } else {
    band = classifyHealthBand(score, false, isUnlearned);
    colorHex = HEALTH_BAND_COLORS[band];
  }

  // Non-linear glow curve so well-learned/fresh notes radiate clearly while dim notes stay muted
  const glow =
    band === "unlearned" || band === "missing"
      ? 0
      : round3(clamp01(Math.pow(score, 1.35)));

  return {
    score,
    glow,
    recScore: round3(recScore),
    prodScore: round3(prodScore),
    recRetrievability: recEval.retrievability,
    prodRetrievability: prodEval.retrievability,
    daysSinceRefresh,
    isOverdue,
    band,
    colorHex,
  };
}
