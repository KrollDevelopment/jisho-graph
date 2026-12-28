import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type JishoNote } from "../src/core/types";
import { buildJishoNote } from "../src/core/schema/frontmatter";
import {
  applyConversationReview,
  previewRatings,
  reviewTrack,
} from "../src/core/srs/fsrsEngine";
import { buildStudyQueue, computeStudyCounts } from "../src/core/srs/queueBuilder";
import { computeStudyStats, parseRevlogJsonl, serializeRevlogEntry } from "../src/core/srs/revlog";

function makeVocabNote(
  name: string,
  meaning: string,
  fm: Record<string, unknown> = {},
): JishoNote {
  return buildJishoNote(
    {
      path: `Japanese/Vocabulary/Nouns/${name}`,
      relPath: `Vocabulary/Nouns/${name}`,
      filename: name,
      folder: "Vocabulary/Nouns",
      frontmatter: { jg_type: "vocab", ...fm },
      bodyText: meaning,
      tags: [],
      outgoingLinks: [],
    },
    DEFAULT_SETTINGS,
  );
}

describe("Dual-direction FSRS engine & study queue", () => {
  const fixedNow = new Date("2026-12-27T12:00:00Z");

  it("schedules Recognition and Production tracks independently with ts-fsrs", () => {
    const previews = previewRatings(undefined, DEFAULT_SETTINGS.srs, fixedNow);
    expect(previews.again.intervalLabel).toBeTruthy();
    expect(previews.easy.track.stability).toBeGreaterThan(previews.again.track.stability);

    const rec1 = reviewTrack(undefined, "good", DEFAULT_SETTINGS.srs, fixedNow);
    expect(rec1.track.reps).toBe(1);
    expect(rec1.track.stability).toBeGreaterThan(0);
    expect(rec1.track.last).toBe("2026-12-27");

    // Simulate a second review 5 days later -> interval and stability should grow
    const fiveDaysLater = new Date("2027-01-01T12:00:00Z");
    const rec2 = reviewTrack(rec1.track, "good", DEFAULT_SETTINGS.srs, fiveDaysLater);
    expect(rec2.track.reps).toBe(2);
    expect(rec2.track.stability).toBeGreaterThan(rec1.track.stability);
  });

  it("supports conversation passive updates (touch_only and fsrs_good/fsrs_hard)", () => {
    const base = reviewTrack(undefined, "good", DEFAULT_SETTINGS.srs, fixedNow).track;
    const nextDay = new Date("2026-12-28T12:00:00Z");

    const touched = applyConversationReview(
      base,
      "prod",
      "touch_only",
      DEFAULT_SETTINGS.srs,
      nextDay,
    );
    expect(touched.track.last).toBe("2026-12-28");
    expect(touched.track.lastResult).toBe("passive_used");
    expect(touched.track.interval).toBe(base.interval);

    const credited = applyConversationReview(
      base,
      "rec",
      "fsrs_good",
      DEFAULT_SETTINGS.srs,
      nextDay,
    );
    expect(credited.track.reps).toBe(base.reps + 1);
    expect(credited.track.lastResult).toBe("passive_seen");
  });

  it("builds mixed and asymmetric_gap decks without adjacent same-note duplicates", () => {
    const noteA = makeVocabNote("dentou - 伝統.md", "tradition", {
      jg_rec_state: "review",
      jg_rec_due: "2027-01-20",
      jg_rec_last: "2026-12-20",
      jg_rec_interval: 30,
      jg_rec_stability: 28,
      jg_rec_difficulty: 4.5,
      jg_rec_reps: 6,
      jg_rec_lapses: 0,
    });
    const noteB = makeVocabNote("kotoshi - 今年.md", "this year", {
      jg_rec_state: "review",
      jg_rec_due: "2026-12-26",
      jg_rec_last: "2026-12-20",
      jg_rec_interval: 6,
      jg_rec_stability: 6,
      jg_rec_difficulty: 5,
      jg_rec_reps: 3,
      jg_rec_lapses: 0,
      jg_prod_state: "review",
      jg_prod_due: "2026-12-26",
      jg_prod_last: "2026-12-20",
      jg_prod_interval: 6,
      jg_prod_stability: 6,
      jg_prod_difficulty: 5,
      jg_prod_reps: 3,
      jg_prod_lapses: 0,
    });
    const noteC = makeVocabNote("kansou - 感想.md", "impression, thoughts");

    const counts = computeStudyCounts([noteA, noteB, noteC], DEFAULT_SETTINGS.srs, fixedNow);
    expect(counts.dueRec).toBe(1);
    expect(counts.dueProd).toBe(1);
    expect(counts.asymmetricGapCount).toBe(1);

    const gapQueue = buildStudyQueue(
      [noteA, noteB, noteC],
      DEFAULT_SETTINGS.srs,
      { mode: "asymmetric_gap" },
      fixedNow,
    );
    expect(gapQueue).toHaveLength(1);
    expect(gapQueue[0]!.note.primaryJp).toBe("伝統");
    expect(gapQueue[0]!.direction).toBe("prod");

    const mixedQueue = buildStudyQueue(
      [noteA, noteB, noteC],
      DEFAULT_SETTINGS.srs,
      { mode: "mixed", includeNew: true },
      fixedNow,
    );
    for (let i = 1; i < mixedQueue.length; i++) {
      expect(mixedQueue[i]!.note.path).not.toBe(mixedQueue[i - 1]!.note.path);
    }
  });

  it("computes streak and 30d retention from revlog JSONL", () => {
    const raw = [
      serializeRevlogEntry({
        ts: "2026-12-26T10:00:00Z",
        path: "a.md",
        jp: "伝統",
        direction: "rec",
        rating: "good",
        prevInterval: 1,
        nextInterval: 4,
        stability: 4,
        difficulty: 5,
      }),
      serializeRevlogEntry({
        ts: "2026-12-27T10:00:00Z",
        path: "a.md",
        jp: "伝統",
        direction: "prod",
        rating: "again",
        prevInterval: 4,
        nextInterval: 0,
        stability: 1,
        difficulty: 6,
      }),
      serializeRevlogEntry({
        ts: "2026-12-27T11:00:00Z",
        path: "b.md",
        jp: "今年",
        direction: "rec",
        rating: "easy",
        prevInterval: 1,
        nextInterval: 7,
        stability: 7,
        difficulty: 4,
      }),
    ].join("\n");

    const entries = parseRevlogJsonl(raw);
    const stats = computeStudyStats(entries, fixedNow, 7);
    expect(stats.reviewsToday).toBe(2);
    expect(stats.streakDays).toBe(2);
    expect(stats.retentionRate30d).toBe(66.7);
    expect(stats.dailyHistory).toHaveLength(7);
  });
});
