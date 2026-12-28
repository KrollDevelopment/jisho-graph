import type { RevlogEntry } from "../types";
import { formatIsoDate } from "./fsrsEngine";

export interface DailyReviewCount {
  date: string;
  rec: number;
  prod: number;
  total: number;
}

export interface StudyStats {
  reviewsToday: number;
  recToday: number;
  prodToday: number;
  streakDays: number;
  retentionRate30d: number | null;
  totalReviews: number;
  dailyHistory: DailyReviewCount[];
}

export function serializeRevlogEntry(entry: RevlogEntry): string {
  return JSON.stringify(entry);
}

export function parseRevlogJsonl(content: string): RevlogEntry[] {
  const entries: RevlogEntry[] = [];
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as RevlogEntry;
      if (parsed && typeof parsed.ts === "string" && typeof parsed.path === "string") {
        entries.push(parsed);
      }
    } catch {
      // Ignore malformed lines gracefully
    }
  }
  return entries;
}

export function computeStudyStats(
  entries: RevlogEntry[],
  now: Date = new Date(),
  historyDays = 30,
): StudyStats {
  const todayStr = formatIsoDate(now);
  const byDay = new Map<string, { rec: number; prod: number }>();

  const cutoff30d = now.getTime() - 30 * 86_400_000;
  let active30d = 0;
  let passed30d = 0;

  for (const e of entries) {
    const tsDate = new Date(e.ts);
    const day = Number.isNaN(tsDate.getTime()) ? e.ts.slice(0, 10) : formatIsoDate(tsDate);
    const bucket = byDay.get(day) ?? { rec: 0, prod: 0 };
    if (e.direction === "rec") bucket.rec++;
    else bucket.prod++;
    byDay.set(day, bucket);

    const tsMs = tsDate.getTime();
    if (
      !Number.isNaN(tsMs) &&
      tsMs >= cutoff30d &&
      e.rating !== "passive_seen" &&
      e.rating !== "passive_used"
    ) {
      active30d++;
      if (e.rating !== "again") passed30d++;
    }
  }

  const todayBucket = byDay.get(todayStr) ?? { rec: 0, prod: 0 };

  // Compute current consecutive streak ending today (or yesterday if no review yet today) in local calendar days
  let streakDays = 0;
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!byDay.has(todayStr)) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (byDay.has(formatIsoDate(cursor))) {
    streakDays++;
    cursor.setDate(cursor.getDate() - 1);
  }

  const dailyHistory: DailyReviewCount[] = [];
  for (let i = historyDays - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = formatIsoDate(d);
    const bucket = byDay.get(key) ?? { rec: 0, prod: 0 };
    dailyHistory.push({
      date: key,
      rec: bucket.rec,
      prod: bucket.prod,
      total: bucket.rec + bucket.prod,
    });
  }

  return {
    reviewsToday: todayBucket.rec + todayBucket.prod,
    recToday: todayBucket.rec,
    prodToday: todayBucket.prod,
    streakDays,
    retentionRate30d:
      active30d > 0 ? Math.round((passed30d / active30d) * 1000) / 10 : null,
    totalReviews: entries.length,
    dailyHistory,
  };
}
