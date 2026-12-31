import type {
  GraphGroupingMode,
  GraphLayoutMode,
  HealthLens,
  JishoNoteType,
  LintCategory,
  LintSeverity,
} from "../types";
import type { StudyMode } from "../srs/queueBuilder";

export type GridColorMode = "presence" | "mastery" | "prod_gap";
export type TextAnalyzerTab = "recognition" | "conversation" | "coverage";

export interface StudyLaunchFilter {
  /** Restrict study deck to an explicit set of note paths (e.g. a graph cluster) */
  paths?: Set<string>;
  /** Human-readable badge shown in StudyView (e.g. "JLPT N5" or "Verbs") */
  label?: string;
  /** Optional topic note path */
  topicPath?: string;
  /** Allow reviewing cards that are already studied and not yet due */
  includeNotDue?: boolean;
}

export interface SerializedStudyFilter {
  paths?: string[];
  label?: string;
  topicPath?: string;
  includeNotDue?: boolean;
}

export interface StudyViewState extends Record<string, unknown> {
  mode: StudyMode;
  filter?: SerializedStudyFilter;
  includeNew?: boolean;
}

export interface HealthGraphViewState extends Record<string, unknown> {
  grouping: GraphGroupingMode;
  lens?: HealthLens;
  layoutMode?: GraphLayoutMode;
  datasetId?: string;
  includeMissing?: boolean;
  includeWikilinks?: boolean;
  includeKanjiLinks?: boolean;
  searchQuery?: string;
  enabledTypes?: JishoNoteType[];
}

export interface FrequencyViewState extends Record<string, unknown> {
  datasetId?: string;
  colorMode?: GridColorMode;
  missingSearch?: string;
  freeWinsOnly?: boolean;
}

export interface LinterViewState extends Record<string, unknown> {
  categoryFilter?: "all" | LintCategory;
  severityFilter?: "all" | LintSeverity;
  ruleFilter?: string;
  fixableOnly?: boolean;
  searchQuery?: string;
}

export interface TextAnalyzerViewState extends Record<string, unknown> {
  tab: TextAnalyzerTab;
}

export interface TextAnalyzerEphemeralState {
  recText?: string;
  recSourceLabel?: string;
  convoText?: string;
  convoSourceLabel?: string;
  userSpeakers?: string;
  mediaText?: string;
  mediaFilename?: string;
}

export const ALL_NOTE_TYPES: readonly JishoNoteType[] = [
  "vocab",
  "kanji",
  "radical",
  "grammar",
  "phrase",
  "kana",
];

const STUDY_MODES = new Set<StudyMode>([
  "mixed",
  "rec_only",
  "prod_only",
  "asymmetric_gap",
]);

const GROUPING_MODES = new Set<GraphGroupingMode>([
  "subject_folders",
  "subject_topics",
  "subject_tags",
  "jlpt",
  "frequency",
  "ai_embeddings",
  "ai_classifier",
]);

const HEALTH_LENSES = new Set<HealthLens>(["overall", "rec", "prod", "gap"]);
const LAYOUT_MODES = new Set<GraphLayoutMode>(["constellation", "radial"]);
const NOTE_TYPE_SET = new Set<JishoNoteType>(ALL_NOTE_TYPES);
const GRID_COLOR_MODES = new Set<GridColorMode>(["presence", "mastery", "prod_gap"]);
const LINT_CATEGORIES = new Set<"all" | LintCategory>([
  "all",
  "frontmatter",
  "naming",
  "graph",
]);
const LINT_SEVERITIES = new Set<"all" | LintSeverity>([
  "all",
  "error",
  "warning",
  "info",
]);
const TEXT_ANALYZER_TABS = new Set<TextAnalyzerTab>([
  "recognition",
  "conversation",
  "coverage",
]);

const MAX_EPHEMERAL_TEXT_LEN = 250_000;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function uniqueStrings(arr: unknown): string[] | undefined {
  if (!Array.isArray(arr)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of arr) {
    if (typeof item === "string" && item.length > 0 && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function stringArraysEqual(a?: readonly string[], b?: readonly string[]): boolean {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

export function serializeStudyFilter(
  filter?: StudyLaunchFilter,
): SerializedStudyFilter | undefined {
  if (!filter) return undefined;
  const out: SerializedStudyFilter = {};
  if (filter.paths) {
    out.paths = [...filter.paths].sort();
  }
  if (typeof filter.label === "string" && filter.label.length > 0) {
    out.label = filter.label;
  }
  if (typeof filter.topicPath === "string" && filter.topicPath.length > 0) {
    out.topicPath = filter.topicPath;
  }
  if (filter.includeNotDue) {
    out.includeNotDue = true;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function deserializeStudyFilter(
  raw?: SerializedStudyFilter,
): StudyLaunchFilter | undefined {
  if (!raw) return undefined;
  const out: StudyLaunchFilter = {};
  if (Array.isArray(raw.paths)) {
    out.paths = new Set(raw.paths);
  }
  if (raw.label) out.label = raw.label;
  if (raw.topicPath) out.topicPath = raw.topicPath;
  if (raw.includeNotDue) out.includeNotDue = true;
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeStudyFilter(raw: unknown): SerializedStudyFilter | undefined {
  const obj = asRecord(raw);
  const out: SerializedStudyFilter = {};
  const paths = uniqueStrings(obj.paths);
  if (paths) {
    out.paths = [...paths].sort();
  }
  if (typeof obj.label === "string" && obj.label.length > 0) {
    out.label = obj.label;
  }
  if (typeof obj.topicPath === "string" && obj.topicPath.length > 0) {
    out.topicPath = obj.topicPath;
  }
  if (obj.includeNotDue === true) {
    out.includeNotDue = true;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function normalizeStudyViewState(raw: unknown): StudyViewState {
  const obj = asRecord(raw);
  const mode =
    typeof obj.mode === "string" && STUDY_MODES.has(obj.mode as StudyMode)
      ? (obj.mode as StudyMode)
      : "mixed";
  const filter = normalizeStudyFilter(obj.filter);
  const includeNew = typeof obj.includeNew === "boolean" ? obj.includeNew : true;

  const state: StudyViewState = { mode, includeNew };
  if (filter) state.filter = filter;
  return state;
}

export function studyViewStatesEqual(a: StudyViewState, b: StudyViewState): boolean {
  if (a.mode !== b.mode) return false;
  if ((a.includeNew ?? true) !== (b.includeNew ?? true)) return false;
  const fa = a.filter;
  const fb = b.filter;
  if (!fa && !fb) return true;
  if (!fa || !fb) return false;
  return (
    (fa.label ?? "") === (fb.label ?? "") &&
    (fa.topicPath ?? "") === (fb.topicPath ?? "") &&
    Boolean(fa.includeNotDue) === Boolean(fb.includeNotDue) &&
    Boolean(fa.paths) === Boolean(fb.paths) &&
    stringArraysEqual(fa.paths, fb.paths)
  );
}

export function normalizeHealthGraphViewState(raw: unknown): HealthGraphViewState {
  const obj = asRecord(raw);
  const grouping =
    typeof obj.grouping === "string" &&
    GROUPING_MODES.has(obj.grouping as GraphGroupingMode)
      ? (obj.grouping as GraphGroupingMode)
      : "subject_folders";

  const state: HealthGraphViewState = { grouping };

  if (typeof obj.lens === "string" && HEALTH_LENSES.has(obj.lens as HealthLens)) {
    state.lens = obj.lens as HealthLens;
  }
  if (
    typeof obj.layoutMode === "string" &&
    LAYOUT_MODES.has(obj.layoutMode as GraphLayoutMode)
  ) {
    state.layoutMode = obj.layoutMode as GraphLayoutMode;
  }
  if (typeof obj.datasetId === "string" && obj.datasetId.length > 0) {
    state.datasetId = obj.datasetId;
  }
  if (typeof obj.includeMissing === "boolean") {
    state.includeMissing = obj.includeMissing;
  }
  if (typeof obj.includeWikilinks === "boolean") {
    state.includeWikilinks = obj.includeWikilinks;
  }
  if (typeof obj.includeKanjiLinks === "boolean") {
    state.includeKanjiLinks = obj.includeKanjiLinks;
  }
  if (typeof obj.searchQuery === "string" && obj.searchQuery.length > 0) {
    state.searchQuery = obj.searchQuery;
  }
  if (Array.isArray(obj.enabledTypes)) {
    const valid = obj.enabledTypes.filter(
      (t): t is JishoNoteType =>
        typeof t === "string" && NOTE_TYPE_SET.has(t as JishoNoteType),
    );
    if (valid.length > 0) {
      const seen = new Set(valid);
      state.enabledTypes = ALL_NOTE_TYPES.filter((t) => seen.has(t));
    }
  }

  return state;
}

export function healthGraphViewStatesEqual(
  a: HealthGraphViewState,
  b: HealthGraphViewState,
): boolean {
  const defaultLayout = (g: GraphGroupingMode): GraphLayoutMode =>
    g === "jlpt" || g === "frequency" ? "radial" : "constellation";

  return (
    a.grouping === b.grouping &&
    (a.lens ?? "overall") === (b.lens ?? "overall") &&
    (a.layoutMode ?? defaultLayout(a.grouping)) ===
      (b.layoutMode ?? defaultLayout(b.grouping)) &&
    (a.datasetId ?? "") === (b.datasetId ?? "") &&
    (a.includeMissing ?? true) === (b.includeMissing ?? true) &&
    (a.includeWikilinks ?? true) === (b.includeWikilinks ?? true) &&
    (a.includeKanjiLinks ?? true) === (b.includeKanjiLinks ?? true) &&
    (a.searchQuery ?? "") === (b.searchQuery ?? "") &&
    stringArraysEqual(a.enabledTypes ?? ALL_NOTE_TYPES, b.enabledTypes ?? ALL_NOTE_TYPES)
  );
}

export function normalizeFrequencyViewState(raw: unknown): FrequencyViewState {
  const obj = asRecord(raw);
  const state: FrequencyViewState = {};
  if (typeof obj.datasetId === "string" && obj.datasetId.length > 0) {
    state.datasetId = obj.datasetId;
  }
  if (
    typeof obj.colorMode === "string" &&
    GRID_COLOR_MODES.has(obj.colorMode as GridColorMode)
  ) {
    state.colorMode = obj.colorMode as GridColorMode;
  }
  if (typeof obj.missingSearch === "string" && obj.missingSearch.length > 0) {
    state.missingSearch = obj.missingSearch;
  }
  if (typeof obj.freeWinsOnly === "boolean" && obj.freeWinsOnly) {
    state.freeWinsOnly = true;
  }
  return state;
}

export function frequencyViewStatesEqual(
  a: FrequencyViewState,
  b: FrequencyViewState,
): boolean {
  return (
    (a.datasetId ?? "") === (b.datasetId ?? "") &&
    (a.colorMode ?? "mastery") === (b.colorMode ?? "mastery") &&
    (a.missingSearch ?? "") === (b.missingSearch ?? "") &&
    Boolean(a.freeWinsOnly) === Boolean(b.freeWinsOnly)
  );
}

export function normalizeLinterViewState(raw: unknown): LinterViewState {
  const obj = asRecord(raw);
  const state: LinterViewState = {};
  if (
    typeof obj.categoryFilter === "string" &&
    LINT_CATEGORIES.has(obj.categoryFilter as "all" | LintCategory)
  ) {
    state.categoryFilter = obj.categoryFilter as "all" | LintCategory;
  }
  if (
    typeof obj.severityFilter === "string" &&
    LINT_SEVERITIES.has(obj.severityFilter as "all" | LintSeverity)
  ) {
    state.severityFilter = obj.severityFilter as "all" | LintSeverity;
  }
  if (typeof obj.ruleFilter === "string" && obj.ruleFilter.length > 0) {
    state.ruleFilter = obj.ruleFilter;
  }
  if (typeof obj.fixableOnly === "boolean" && obj.fixableOnly) {
    state.fixableOnly = true;
  }
  if (typeof obj.searchQuery === "string" && obj.searchQuery.length > 0) {
    state.searchQuery = obj.searchQuery;
  }
  return state;
}

export function linterViewStatesEqual(
  a: LinterViewState,
  b: LinterViewState,
): boolean {
  return (
    (a.categoryFilter ?? "all") === (b.categoryFilter ?? "all") &&
    (a.severityFilter ?? "all") === (b.severityFilter ?? "all") &&
    (a.ruleFilter ?? "all") === (b.ruleFilter ?? "all") &&
    Boolean(a.fixableOnly) === Boolean(b.fixableOnly) &&
    (a.searchQuery ?? "") === (b.searchQuery ?? "")
  );
}

export function normalizeTextAnalyzerViewState(raw: unknown): TextAnalyzerViewState {
  const obj = asRecord(raw);
  const tab =
    typeof obj.tab === "string" &&
    TEXT_ANALYZER_TABS.has(obj.tab as TextAnalyzerTab)
      ? (obj.tab as TextAnalyzerTab)
      : "recognition";
  return { tab };
}

export function textAnalyzerViewStatesEqual(
  a: TextAnalyzerViewState,
  b: TextAnalyzerViewState,
): boolean {
  return a.tab === b.tab;
}

function boundedString(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  if (value.length > MAX_EPHEMERAL_TEXT_LEN) return undefined;
  return value;
}

export function normalizeTextAnalyzerEphemeralState(
  raw: unknown,
): TextAnalyzerEphemeralState {
  const obj = asRecord(raw);
  const out: TextAnalyzerEphemeralState = {};
  const recText = boundedString(obj.recText);
  const recSourceLabel = boundedString(obj.recSourceLabel);
  const convoText = boundedString(obj.convoText);
  const convoSourceLabel = boundedString(obj.convoSourceLabel);
  const userSpeakers = boundedString(obj.userSpeakers);
  const mediaText = boundedString(obj.mediaText);
  const mediaFilename = boundedString(obj.mediaFilename);

  if (recText !== undefined) out.recText = recText;
  if (recSourceLabel !== undefined) out.recSourceLabel = recSourceLabel;
  if (convoText !== undefined) out.convoText = convoText;
  if (convoSourceLabel !== undefined) out.convoSourceLabel = convoSourceLabel;
  if (userSpeakers !== undefined) out.userSpeakers = userSpeakers;
  if (mediaText !== undefined) out.mediaText = mediaText;
  if (mediaFilename !== undefined) out.mediaFilename = mediaFilename;

  return out;
}
