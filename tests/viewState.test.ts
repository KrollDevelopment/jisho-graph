import { describe, expect, it } from "vitest";
import {
  ALL_NOTE_TYPES,
  deserializeStudyFilter,
  frequencyViewStatesEqual,
  healthGraphViewStatesEqual,
  linterViewStatesEqual,
  normalizeFrequencyViewState,
  normalizeHealthGraphViewState,
  normalizeLinterViewState,
  normalizeStudyViewState,
  normalizeTextAnalyzerEphemeralState,
  normalizeTextAnalyzerViewState,
  serializeStudyFilter,
  studyViewStatesEqual,
  textAnalyzerViewStatesEqual,
} from "../src/core/navigation/viewState";

describe("viewState serialization & normalization", () => {
  it("round-trips StudyLaunchFilter with Set<string> paths deterministically", () => {
    const serialized = serializeStudyFilter({
      paths: new Set(["Vocab/飲む.md", "Vocab/食べる.md"]),
      label: "JLPT N5",
      topicPath: "Topics/Food.md",
      includeNotDue: true,
    });

    expect(serialized).toEqual({
      paths: ["Vocab/食べる.md", "Vocab/飲む.md"],
      label: "JLPT N5",
      topicPath: "Topics/Food.md",
      includeNotDue: true,
    });

    const deserialized = deserializeStudyFilter(serialized);
    expect(deserialized?.label).toBe("JLPT N5");
    expect(deserialized?.topicPath).toBe("Topics/Food.md");
    expect(deserialized?.includeNotDue).toBe(true);
    expect([...(deserialized?.paths ?? [])]).toEqual([
      "Vocab/食べる.md",
      "Vocab/飲む.md",
    ]);
  });

  it("normalizes invalid StudyViewState inputs safely and detects changes", () => {
    const defaulted = normalizeStudyViewState({ mode: "bogus", includeNew: "yes" });
    expect(defaulted).toEqual({ mode: "mixed", includeNew: true });

    const a = normalizeStudyViewState({
      mode: "prod_only",
      includeNew: false,
      filter: { paths: ["b.md", "a.md", "a.md"], label: "Cluster", includeNotDue: true },
    });
    const b = normalizeStudyViewState({
      mode: "prod_only",
      includeNew: false,
      filter: { paths: ["a.md", "b.md"], label: "Cluster", includeNotDue: true },
    });
    const c = normalizeStudyViewState({ mode: "rec_only" });

    expect(studyViewStatesEqual(a, b)).toBe(true);
    expect(studyViewStatesEqual(a, c)).toBe(false);
  });

  it("normalizes HealthGraphViewState and treats default-equivalent states as equal", () => {
    const minimal = normalizeHealthGraphViewState({ grouping: "subject_folders" });
    const expanded = normalizeHealthGraphViewState({
      grouping: "subject_folders",
      lens: "overall",
      layoutMode: "constellation",
      includeMissing: true,
      includeWikilinks: true,
      includeKanjiLinks: true,
      enabledTypes: [...ALL_NOTE_TYPES],
    });
    expect(healthGraphViewStatesEqual(minimal, expanded)).toBe(true);

    const jlptProd = normalizeHealthGraphViewState({
      grouping: "jlpt",
      lens: "prod",
      layoutMode: "constellation",
      datasetId: "jlpt-all",
      searchQuery: "食べる",
      enabledTypes: ["kanji", "vocab", "invalid_type"],
    });
    expect(jlptProd.grouping).toBe("jlpt");
    expect(jlptProd.lens).toBe("prod");
    expect(jlptProd.enabledTypes).toEqual(["vocab", "kanji"]);
    expect(healthGraphViewStatesEqual(minimal, jlptProd)).toBe(false);
  });

  it("normalizes Frequency, Linter, and TextAnalyzer view states", () => {
    const f1 = normalizeFrequencyViewState({});
    const f2 = normalizeFrequencyViewState({ colorMode: "mastery", freeWinsOnly: false });
    const f3 = normalizeFrequencyViewState({
      datasetId: "jlpt-all",
      colorMode: "prod_gap",
      missingSearch: "食",
      freeWinsOnly: true,
    });
    expect(frequencyViewStatesEqual(f1, f2)).toBe(true);
    expect(frequencyViewStatesEqual(f1, f3)).toBe(false);

    const l1 = normalizeLinterViewState({});
    const l2 = normalizeLinterViewState({
      categoryFilter: "all",
      severityFilter: "all",
      ruleFilter: "all",
    });
    const l3 = normalizeLinterViewState({
      categoryFilter: "frontmatter",
      severityFilter: "error",
      fixableOnly: true,
      searchQuery: "jg_type",
    });
    expect(linterViewStatesEqual(l1, l2)).toBe(true);
    expect(linterViewStatesEqual(l1, l3)).toBe(false);

    const t1 = normalizeTextAnalyzerViewState({});
    const t2 = normalizeTextAnalyzerViewState({ tab: "invalid" });
    const t3 = normalizeTextAnalyzerViewState({ tab: "coverage" });
    expect(textAnalyzerViewStatesEqual(t1, t2)).toBe(true);
    expect(textAnalyzerViewStatesEqual(t1, t3)).toBe(false);
  });

  it("preserves bounded ephemeral text drafts and drops oversized strings", () => {
    const draft = normalizeTextAnalyzerEphemeralState({
      recText: "今日はいい天気ですね。",
      recSourceLabel: "News",
      convoText: "User: こんにちは",
      mediaText: "x".repeat(300_000),
      mediaFilename: "huge.srt",
    });

    expect(draft.recText).toBe("今日はいい天気ですね。");
    expect(draft.recSourceLabel).toBe("News");
    expect(draft.convoText).toBe("User: こんにちは");
    expect(draft.mediaText).toBeUndefined();
    expect(draft.mediaFilename).toBe("huge.srt");
  });
});
