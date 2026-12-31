import {
  Rating,
  State,
  createEmptyCard,
  fsrs,
  generatorParameters,
  type Card,
  type Grade,
} from "ts-fsrs";
import type {
  CardDirection,
  SrsRatingName,
  SrsResultName,
  SrsSettings,
  SrsStateName,
  SrsTrack,
} from "../types";
import { round2 } from "../schema/frontmatter";

const STATE_TO_NAME: Record<State, SrsStateName> = {
  [State.New]: "new",
  [State.Learning]: "learning",
  [State.Review]: "review",
  [State.Relearning]: "relearning",
};

const NAME_TO_STATE: Record<SrsStateName, State> = {
  new: State.New,
  learning: State.Learning,
  review: State.Review,
  relearning: State.Relearning,
};

const RATING_TO_GRADE: Record<SrsRatingName, Grade> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
};

export interface RatingPreview {
  rating: SrsRatingName;
  track: SrsTrack;
  intervalLabel: string;
}

export interface ReviewOutcome {
  track: SrsTrack;
  prevInterval: number;
  nextInterval: number;
}

export type FsrsScheduler = ReturnType<typeof createScheduler>;

export function createScheduler(settings: SrsSettings) {
  const params = generatorParameters({
    request_retention: clampRetention(settings.desiredRetention),
    maximum_interval: Math.max(30, settings.maximumInterval),
    enable_fuzz: settings.enableFuzz,
    enable_short_term: true,
  });
  return fsrs(params);
}

function clampRetention(val: number): number {
  if (!Number.isFinite(val)) return 0.9;
  return Math.min(0.99, Math.max(0.7, val));
}

/**
 * Format a Date as a LOCAL calendar ISO date (YYYY-MM-DD) so evening reviews
 * never roll over prematurely to tomorrow in non-UTC timezones.
 */
export function formatIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatDueString(due: Date, scheduledDays: number): string {
  // Use clean local YYYY-MM-DD for day-level intervals; keep full ISO for intraday learning steps
  if (scheduledDays >= 1) {
    return formatIsoDate(due);
  }
  return due.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function parseDueDate(dueStr: string): Date {
  const dateOnly = dueStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    // Parse date-only due strings at LOCAL midnight so they become due on that local calendar day
    const y = Number(dateOnly[1]);
    const m = Number(dateOnly[2]);
    const d = Number(dateOnly[3]);
    return new Date(y, m - 1, d, 0, 0, 0, 0);
  }
  const parsed = new Date(dueStr);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

export function isTrackDue(track: SrsTrack | undefined, now: Date = new Date()): boolean {
  if (!track || track.reps === 0) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(track.due)) {
    return track.due <= formatIsoDate(now);
  }
  return parseDueDate(track.due).getTime() <= now.getTime();
}

export function trackToFsrsCard(
  track: SrsTrack | undefined,
  now: Date = new Date(),
): Card {
  if (!track || (track.state === "new" && track.reps === 0)) {
    return createEmptyCard(now);
  }
  const due = parseDueDate(track.due);
  const lastReview = track.last ? parseDueDate(track.last) : undefined;
  const elapsedDays = lastReview
    ? Math.max(0, (now.getTime() - lastReview.getTime()) / 86_400_000)
    : 0;

  return {
    due,
    stability: track.stability,
    difficulty: track.difficulty,
    elapsed_days: elapsedDays,
    scheduled_days: track.interval,
    learning_steps: track.learningStep ?? 0,
    reps: track.reps,
    lapses: track.lapses,
    state: NAME_TO_STATE[track.state] ?? State.New,
    last_review: lastReview,
  };
}

export function fsrsCardToTrack(
  card: Card,
  lastResult: SrsResultName,
  now: Date,
): SrsTrack {
  const state = STATE_TO_NAME[card.state] ?? "learning";
  return {
    state,
    due: formatDueString(card.due, card.scheduled_days),
    last: formatIsoDate(now),
    interval: round2(card.scheduled_days),
    stability: round2(card.stability),
    difficulty: round2(card.difficulty),
    reps: card.reps,
    lapses: card.lapses,
    learningStep:
      state === "learning" || state === "relearning" ? card.learning_steps : undefined,
    lastResult,
  };
}

export function formatIntervalLabel(card: Card, now: Date): string {
  const diffMs = Math.max(0, card.due.getTime() - now.getTime());
  const mins = Math.round(diffMs / 60_000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const hours = Math.round(diffMs / 3_600_000);
  if (hours < 24 && card.scheduled_days < 1) return `${hours}h`;
  const days = Math.max(1, Math.round(card.scheduled_days || diffMs / 86_400_000));
  if (days < 30) return `${days}d`;
  if (days < 365) return `${round2(days / 30)}mo`;
  return `${round2(days / 365)}y`;
}

export function previewRatings(
  track: SrsTrack | undefined,
  settings: SrsSettings,
  now: Date = new Date(),
): Record<SrsRatingName, RatingPreview> {
  const scheduler = createScheduler(settings);
  const card = trackToFsrsCard(track, now);
  const preview = scheduler.repeat(card, now);

  const build = (rating: SrsRatingName): RatingPreview => {
    const item = preview[RATING_TO_GRADE[rating]];
    return {
      rating,
      track: fsrsCardToTrack(item.card, rating, now),
      intervalLabel: formatIntervalLabel(item.card, now),
    };
  };

  return {
    again: build("again"),
    hard: build("hard"),
    good: build("good"),
    easy: build("easy"),
  };
}

export function reviewTrack(
  track: SrsTrack | undefined,
  rating: SrsRatingName,
  settings: SrsSettings,
  now: Date = new Date(),
): ReviewOutcome {
  const scheduler = createScheduler(settings);
  const card = trackToFsrsCard(track, now);
  const prevInterval = track?.interval ?? 0;
  const result = scheduler.next(card, now, RATING_TO_GRADE[rating]);
  const updated = fsrsCardToTrack(result.card, rating, now);
  return {
    track: updated,
    prevInterval,
    nextInterval: updated.interval,
  };
}

export type PassiveUpdateMode = "touch_only" | "fsrs_good" | "fsrs_hard";

/**
 * Update a track from passive/real-world exposure (e.g., conversation transcripts).
 */
export function applyConversationReview(
  track: SrsTrack | undefined,
  direction: CardDirection,
  mode: PassiveUpdateMode,
  settings: SrsSettings,
  now: Date = new Date(),
): ReviewOutcome {
  const passiveLabel: SrsResultName =
    direction === "prod" ? "passive_used" : "passive_seen";

  if (mode === "touch_only") {
    const today = formatIsoDate(now);
    if (!track) {
      const nextDue = formatIsoDate(new Date(now.getTime() + 86_400_000));
      return {
        track: {
          state: "learning",
          due: nextDue,
          last: today,
          interval: 1,
          stability: 1,
          difficulty: 5,
          reps: 1,
          lapses: 0,
          lastResult: passiveLabel,
        },
        prevInterval: 0,
        nextInterval: 1,
      };
    }
    return {
      track: {
        ...track,
        last: today,
        lastResult: passiveLabel,
      },
      prevInterval: track.interval,
      nextInterval: track.interval,
    };
  }

  const grade: SrsRatingName = mode === "fsrs_hard" ? "hard" : "good";
  const outcome = reviewTrack(track, grade, settings, now);
  outcome.track.lastResult = passiveLabel;
  return outcome;
}

/**
 * Compute current probability of recall R(t, S) in [0, 1].
 */
export function getTrackRetrievability(
  track: SrsTrack | undefined,
  settings: SrsSettings,
  now: Date = new Date(),
  scheduler?: FsrsScheduler,
): number {
  if (!track || track.reps === 0 || track.stability <= 0) return 0;
  const sched = scheduler ?? createScheduler(settings);
  const card = trackToFsrsCard(track, now);
  return sched.get_retrievability(card, now, false);
}
