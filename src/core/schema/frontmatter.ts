import type {
  CardDirection,
  JishoNote,
  JishoNoteType,
  JishoPluginSettings,
  JishoStatus,
  JlptLevel,
  SrsResultName,
  SrsStateName,
  SrsTrack,
} from "../types";
import {
  extractFirstMeaningLine,
  extractKanjiChars,
  extractKanjiReadings,
  inferInitialStatus,
  matchFolderMapping,
  parseNoteFilename,
  refineSubtype,
} from "./filenameParser";

export const VALID_NOTE_TYPES = new Set<JishoNoteType>([
  "vocab",
  "kanji",
  "radical",
  "grammar",
  "kana",
  "phrase",
]);

export const VALID_STATUSES = new Set<JishoStatus>([
  "to_learn",
  "learning",
  "familiar",
  "known",
  "suspended",
]);

export const VALID_JLPT = new Set<JlptLevel>(["N5", "N4", "N3", "N2", "N1"]);

export const VALID_SRS_STATES = new Set<SrsStateName>([
  "new",
  "learning",
  "review",
  "relearning",
]);

export const VALID_SRS_RESULTS = new Set<SrsResultName>([
  "again",
  "hard",
  "good",
  "easy",
  "passive_seen",
  "passive_used",
]);

function asString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  return "";
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((v) => asString(v)).filter(Boolean);
  }
  const single = asString(value);
  if (!single) return [];
  return single
    .split(/[,、]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function parseSrsTrack(
  fm: Record<string, unknown>,
  direction: CardDirection,
): SrsTrack | undefined {
  const prefix = direction === "rec" ? "jg_rec_" : "jg_prod_";
  const rawState = asString(fm[`${prefix}state`]);
  const due = asString(fm[`${prefix}due`]);
  const last = asString(fm[`${prefix}last`]) || undefined;
  const interval = asNumber(fm[`${prefix}interval`]);
  const stability = asNumber(fm[`${prefix}stability`]);
  const difficulty = asNumber(fm[`${prefix}difficulty`]);
  const reps = asNumber(fm[`${prefix}reps`]);
  const lapses = asNumber(fm[`${prefix}lapses`]);
  const learningStep = asNumber(fm[`${prefix}step`]);
  const rawResult = asString(fm[`${prefix}last_result`]);

  // If none of the track fields exist, this track hasn't entered SRS yet
  if (
    !rawState &&
    !due &&
    !last &&
    interval === undefined &&
    stability === undefined &&
    reps === undefined
  ) {
    return undefined;
  }

  const state: SrsStateName = VALID_SRS_STATES.has(rawState as SrsStateName)
    ? (rawState as SrsStateName)
    : "new";

  const lastResult = VALID_SRS_RESULTS.has(rawResult as SrsResultName)
    ? (rawResult as SrsResultName)
    : undefined;

  return {
    state,
    due: due || new Date().toISOString().slice(0, 10),
    last,
    interval: interval ?? 0,
    stability: stability ?? 0,
    difficulty: difficulty ?? 0,
    reps: reps ?? 0,
    lapses: lapses ?? 0,
    learningStep,
    lastResult,
  };
}

export function serializeSrsTrack(
  direction: CardDirection,
  track: SrsTrack,
): Record<string, unknown> {
  const prefix = direction === "rec" ? "jg_rec_" : "jg_prod_";
  const out: Record<string, unknown> = {
    [`${prefix}state`]: track.state,
    [`${prefix}due`]: track.due,
    [`${prefix}interval`]: round2(track.interval),
    [`${prefix}stability`]: round2(track.stability),
    [`${prefix}difficulty`]: round2(track.difficulty),
    [`${prefix}reps`]: track.reps,
    [`${prefix}lapses`]: track.lapses,
    // Keep step persisted only during active (re)learning; delete once graduated
    [`${prefix}step`]:
      track.state === "learning" || track.state === "relearning"
        ? (track.learningStep ?? 0)
        : undefined,
  };
  if (track.last) {
    out[`${prefix}last`] = track.last;
  }
  if (track.lastResult) {
    out[`${prefix}last_result`] = track.lastResult;
  }
  return out;
}

export function stripFrontmatter(markdown: string): string {
  const match = markdown.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return match ? markdown.slice(match[0].length) : markdown;
}

export interface RawNoteInput {
  path: string;
  relPath: string;
  filename: string;
  folder: string;
  frontmatter: Record<string, unknown> | null;
  bodyText: string;
  tags: string[];
  outgoingLinks: string[];
}

/**
 * Hydrate a JishoNote strictly from jg_* frontmatter with filename/folder fallbacks
 * for un-initialized notes (so indexing, grids, and linting work immediately).
 */
export function buildJishoNote(
  input: RawNoteInput,
  settings: JishoPluginSettings,
): JishoNote {
  const fm = input.frontmatter ?? {};
  const hasFrontmatter = input.frontmatter !== null;
  const parsedName = parseNoteFilename(input.filename);
  const folderMapping = matchFolderMapping(input.folder, settings.folderMappings);

  const rawType = asString(fm.jg_type);
  const type: JishoNoteType | null = VALID_NOTE_TYPES.has(rawType as JishoNoteType)
    ? (rawType as JishoNoteType)
    : (folderMapping?.type ?? null);

  const fmJp = asStringArray(fm.jg_jp);
  const jp = fmJp.length > 0 ? fmJp : parsedName.jp;
  const primaryJp = jp[0] ?? parsedName.rawBasename;

  const kana = asString(fm.jg_kana) || parsedName.kana;
  const romaji = asString(fm.jg_romaji) || parsedName.romaji;
  const firstBodyLine = extractFirstMeaningLine(input.bodyText);
  const meaning = asString(fm.jg_meaning) || firstBodyLine;

  const rawSubtype = asString(fm.jg_subtype);
  const subtype =
    rawSubtype ||
    refineSubtype(
      type,
      folderMapping?.subtype ?? null,
      primaryJp,
      input.bodyText,
      input.tags,
    );

  const kanaOnly = asBoolean(fm.jg_kana_only) ?? parsedName.kanaOnly;

  const rawStatus = asString(fm.jg_status);
  const status: JishoStatus = VALID_STATUSES.has(rawStatus as JishoStatus)
    ? (rawStatus as JishoStatus)
    : inferInitialStatus(folderMapping?.defaultStatus, input.tags);

  const rawJlpt = asString(fm.jg_jlpt).toUpperCase();
  const jlpt = VALID_JLPT.has(rawJlpt as JlptLevel) ? (rawJlpt as JlptLevel) : undefined;
  const freqRank = asNumber(fm.jg_freq_rank);
  const pitch = asString(fm.jg_pitch) || undefined;

  const bodyReadings =
    type === "kanji" ? extractKanjiReadings(input.bodyText) : { kun: [], on: [] };
  const kun = asStringArray(fm.jg_kun);
  const on = asStringArray(fm.jg_on);
  const radicals = asStringArray(fm.jg_radicals);

  const rec = parseSrsTrack(fm, "rec");
  const prod = parseSrsTrack(fm, "prod");

  const kanjiChars = extractKanjiChars(jp.join(""));

  return {
    path: input.path,
    relPath: input.relPath,
    basename: parsedName.rawBasename,
    filename: input.filename,
    folder: input.folder,
    type,
    subtype,
    jp,
    primaryJp,
    kana,
    romaji,
    meaning,
    kanaOnly,
    status,
    jlpt,
    freqRank,
    pitch,
    kun: kun.length > 0 ? kun : bodyReadings.kun,
    on: on.length > 0 ? on : bodyReadings.on,
    radicals,
    rec,
    prod,
    tags: input.tags,
    rawFrontmatter: fm,
    hasFrontmatter,
    firstBodyLine,
    bodyText: input.bodyText,
    outgoingLinks: input.outgoingLinks,
    incomingLinks: [],
    kanjiChars,
  };
}

/**
 * Compute a minimal jg_* frontmatter patch to bootstrap or repair a note's metadata.
 */
export function buildIdentityFrontmatterPatch(
  note: JishoNote,
  settings: JishoPluginSettings,
): Record<string, unknown> {
  const fm = note.rawFrontmatter;
  const patch: Record<string, unknown> = {};
  const folderMapping = matchFolderMapping(note.folder, settings.folderMappings);
  const parsed = parseNoteFilename(note.filename);

  const inferredType = note.type ?? folderMapping?.type ?? "vocab";
  if (!asString(fm.jg_type) || !VALID_NOTE_TYPES.has(asString(fm.jg_type) as JishoNoteType)) {
    patch.jg_type = inferredType;
  }

  if (inferredType === "vocab" || inferredType === "phrase") {
    const inferredSubtype =
      asString(fm.jg_subtype) ||
      refineSubtype(
        inferredType,
        folderMapping?.subtype ?? null,
        note.primaryJp,
        note.bodyText,
        note.tags,
      );
    if (!asString(fm.jg_subtype) && inferredSubtype) {
      patch.jg_subtype = inferredSubtype;
    }
  } else if (inferredType === "grammar" && !asString(fm.jg_subtype)) {
    patch.jg_subtype = folderMapping?.subtype ?? "grammar";
  }

  if (asStringArray(fm.jg_jp).length === 0 && parsed.jp.length > 0) {
    patch.jg_jp = parsed.jp.length === 1 ? parsed.jp[0] : parsed.jp;
  }

  if (inferredType !== "kanji" && inferredType !== "radical") {
    if (!asString(fm.jg_kana) && parsed.kana) {
      patch.jg_kana = parsed.kana;
    }
    if (!asString(fm.jg_romaji) && parsed.romaji) {
      patch.jg_romaji = parsed.romaji;
    }
    if (fm.jg_kana_only === undefined && parsed.kanaOnly) {
      patch.jg_kana_only = true;
    }
  } else if (inferredType === "kanji") {
    const readings = extractKanjiReadings(note.bodyText);
    if (asStringArray(fm.jg_kun).length === 0 && readings.kun.length > 0) {
      patch.jg_kun = readings.kun;
    }
    if (asStringArray(fm.jg_on).length === 0 && readings.on.length > 0) {
      patch.jg_on = readings.on;
    }
  }

  if (!asString(fm.jg_meaning) && note.firstBodyLine) {
    patch.jg_meaning = note.firstBodyLine;
  }

  if (!asString(fm.jg_status) || !VALID_STATUSES.has(asString(fm.jg_status) as JishoStatus)) {
    patch.jg_status = inferInitialStatus(folderMapping?.defaultStatus, note.tags);
  }

  return patch;
}

/**
 * Derive an updated jg_status when FSRS progress advances.
 */
export function deriveStatusFromTracks(
  currentStatus: JishoStatus,
  rec?: SrsTrack,
  prod?: SrsTrack,
): JishoStatus {
  if (currentStatus === "suspended") return "suspended";
  const recStab = rec?.stability ?? 0;
  const prodStab = prod?.stability ?? 0;

  if (recStab >= 21 && prodStab >= 21) return "known";
  if (recStab >= 14 || prodStab >= 14) return "familiar";
  if ((rec?.reps ?? 0) > 0 || (prod?.reps ?? 0) > 0) return "learning";
  return currentStatus;
}
