import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  type FrequencyDatasetConfig,
  type FrequencyEntry,
} from "../src/core/types";
import { buildJishoNote } from "../src/core/schema/frontmatter";
import { VaultIndex } from "../src/core/index/vaultIndex";
import {
  computeMissingNodeHealth,
  computeNoteHealth,
} from "../src/core/graph/healthScorer";
import { buildKnowledgeGraph } from "../src/core/graph/graphBuilder";
import { parseHealthBlockOptions } from "../src/core/graph/healthBlockOptions";
import { computeKnowledgeGraphLayout } from "../src/core/graph/layoutEngine";
import { createScheduler } from "../src/core/srs/fsrsEngine";
import {
  normalizeJlptLevel,
  parseFrequencyCsv,
} from "../src/core/frequency/csvParser";
import {
  buildDatasetConfigForBuiltin,
  convertFrequencyWordListToCsv,
  findPreferredJlptDataset,
  mergeEnrichmentEntries,
  mergeOpenAnkiJlptCsvs,
  nextCustomDatasetId,
} from "../src/core/frequency/datasetBuilder";

const NOW = new Date(2026, 11, 30, 12, 0, 0);

function makeNote(opts: {
  relPath: string;
  jp: string;
  kana?: string;
  meaning?: string;
  type?: "vocab" | "kanji" | "grammar" | "phrase";
  status?: "to_learn" | "learning" | "familiar" | "known" | "suspended";
  jlpt?: string;
  tags?: string[];
  outgoingLinks?: string[];
  fmExtra?: Record<string, unknown>;
}) {
  const folder = opts.relPath.slice(0, opts.relPath.lastIndexOf("/"));
  const filename = opts.relPath.split("/").pop()!;
  return buildJishoNote(
    {
      path: `Japanese/${opts.relPath}`,
      relPath: opts.relPath,
      filename,
      folder,
      frontmatter: {
        jg_type: opts.type ?? "vocab",
        jg_jp: opts.jp,
        jg_kana: opts.kana,
        jg_meaning: opts.meaning ?? "meaning",
        jg_status: opts.status ?? "learning",
        jg_jlpt: opts.jlpt,
        ...(opts.fmExtra ?? {}),
      },
      bodyText: opts.meaning ?? "meaning",
      tags: opts.tags ?? [],
      outgoingLinks: opts.outgoingLinks ?? [],
    },
    DEFAULT_SETTINGS,
  );
}

describe("Knowledge Health Scorer", () => {
  it("scores well-learned and recently refreshed notes as radiant, and overdue/stale notes as dim/fading", () => {
    const radiantNote = makeNote({
      relPath: "Vocabulary/Nouns/eiga - 映画.md",
      jp: "映画",
      kana: "えいが",
      status: "known",
      fmExtra: {
        jg_rec_state: "review",
        jg_rec_due: "2027-01-30",
        jg_rec_last: "2026-12-29",
        jg_rec_interval: 32,
        jg_rec_stability: 35,
        jg_rec_difficulty: 4.5,
        jg_rec_reps: 8,
        jg_rec_lapses: 0,
        jg_prod_state: "review",
        jg_prod_due: "2027-01-25",
        jg_prod_last: "2026-12-28",
        jg_prod_interval: 28,
        jg_prod_stability: 30,
        jg_prod_difficulty: 4.8,
        jg_prod_reps: 7,
        jg_prod_lapses: 0,
      },
    });

    const overdueNote = makeNote({
      relPath: "Vocabulary/Nouns/kaze - 風.md",
      jp: "風",
      kana: "かぜ",
      status: "learning",
      fmExtra: {
        jg_rec_state: "review",
        jg_rec_due: "2026-10-15",
        jg_rec_last: "2026-10-01",
        jg_rec_interval: 14,
        jg_rec_stability: 6,
        jg_rec_difficulty: 6.2,
        jg_rec_reps: 3,
        jg_rec_lapses: 1,
      },
    });

    const toLearnNote = makeNote({
      relPath: "Vocabulary/To Learn/saibou - 細胞.md",
      jp: "細胞",
      kana: "さいぼう",
      status: "to_learn",
    });

    const hRadiant = computeNoteHealth(radiantNote, "overall", DEFAULT_SETTINGS.srs, NOW);
    const hOverdue = computeNoteHealth(overdueNote, "overall", DEFAULT_SETTINGS.srs, NOW);
    const hToLearn = computeNoteHealth(toLearnNote, "overall", DEFAULT_SETTINGS.srs, NOW);
    const hMissing = computeMissingNodeHealth();

    expect(hRadiant.band).toBe("radiant");
    expect(hRadiant.score).toBeGreaterThanOrEqual(0.85);
    expect(hRadiant.glow).toBeGreaterThan(0.8);

    expect(hOverdue.isOverdue).toBe(true);
    expect(hOverdue.score).toBeLessThan(0.45);
    expect(["fading", "dim"]).toContain(hOverdue.band);

    expect(hToLearn.band).toBe("unlearned");
    expect(hToLearn.glow).toBe(0);

    expect(hMissing.band).toBe("missing");
    expect(hMissing.score).toBe(0);
  });

  it("highlights asymmetric Rec >> Prod gaps under the gap lens", () => {
    const gapNote = makeNote({
      relPath: "Vocabulary/Verbs/nokoru - 残る.md",
      jp: "残る",
      kana: "のこる",
      status: "familiar",
      fmExtra: {
        jg_rec_state: "review",
        jg_rec_due: "2027-01-25",
        jg_rec_last: "2026-12-29",
        jg_rec_interval: 27,
        jg_rec_stability: 28,
        jg_rec_difficulty: 4.5,
        jg_rec_reps: 6,
        jg_rec_lapses: 0,
      },
    });

    const hGap = computeNoteHealth(gapNote, "gap", DEFAULT_SETTINGS.srs, NOW);
    expect(hGap.score).toBeGreaterThan(0.5);
    expect(hGap.band).toBe("radiant");
  });

  it("keeps unreviewed Recognition tracks low when only Production was studied and matches shared scheduler output", () => {
    const prodOnlyNote = makeNote({
      relPath: "Vocabulary/Verbs/hanasu - 話す.md",
      jp: "話す",
      kana: "はなす",
      status: "familiar",
      fmExtra: {
        jg_prod_state: "review",
        jg_prod_due: "2027-01-20",
        jg_prod_last: "2026-12-28",
        jg_prod_interval: 23,
        jg_prod_stability: 24,
        jg_prod_difficulty: 4.6,
        jg_prod_reps: 5,
        jg_prod_lapses: 0,
      },
    });

    const sharedScheduler = createScheduler(DEFAULT_SETTINGS.srs);
    const hRec = computeNoteHealth(prodOnlyNote, "rec", DEFAULT_SETTINGS.srs, NOW);
    const hRecShared = computeNoteHealth(
      prodOnlyNote,
      "rec",
      DEFAULT_SETTINGS.srs,
      NOW,
      sharedScheduler,
    );
    expect(hRec).toEqual(hRecShared);
    expect(hRec.score).toBeLessThanOrEqual(0.14);
    expect(hRec.band).toBe("unlearned");
  });
});

describe("Knowledge Graph Builder, Grouping Providers & Layout Engine", () => {
  function createRichIndex(): VaultIndex {
    const index = new VaultIndex();
    index.rebuild([
      makeNote({
        relPath: "Vocabulary/Nouns/eiga - 映画.md",
        jp: "映画",
        kana: "えいが",
        meaning: "movie",
        status: "known",
        jlpt: "N5",
        tags: ["media", "entertainment"],
        outgoingLinks: ["Japanese/Vocabulary/Verbs/miru - 見る.md"],
      }),
      makeNote({
        relPath: "Vocabulary/Verbs/miru - 見る.md",
        jp: "見る",
        kana: "みる",
        meaning: "to watch",
        status: "familiar",
        jlpt: "N5",
        tags: ["media"],
      }),
      makeNote({
        relPath: "Vocabulary/Kanji/映.md",
        jp: "映",
        meaning: "reflect, project",
        type: "kanji",
        status: "known",
        jlpt: "N3",
      }),
      makeNote({
        relPath: "Vocabulary/Kanji/画.md",
        jp: "画",
        meaning: "picture",
        type: "kanji",
        status: "known",
        jlpt: "N4",
      }),
    ]);
    return index;
  }

  it("clusters by Folders (default), Topic Notes, Tags, JLPT, Frequency, and AI Stubs with wikilink + kanji edges", () => {
    const index = createRichIndex();

    // 1. Folders (default)
    const byFolders = buildKnowledgeGraph(index, {
      grouping: "subject_folders",
      lens: "overall",
      srsSettings: DEFAULT_SETTINGS.srs,
      now: NOW,
    });
    expect(byFolders.nodes.length).toBe(4);
    expect(byFolders.clusters.map((c) => c.label)).toContain("Nouns");
    expect(byFolders.clusters.map((c) => c.label)).toContain("Verbs");
    expect(byFolders.edges.some((e) => e.kind === "wikilink")).toBe(true);
    expect(byFolders.edges.some((e) => e.kind === "kanji")).toBe(true);

    // 2. Topics
    const byTopics = buildKnowledgeGraph(index, {
      grouping: "subject_topics",
      lens: "overall",
      srsSettings: DEFAULT_SETTINGS.srs,
      now: NOW,
      topicConnections: [
        {
          path: "Japanese/Memory Structures/Cinema.md",
          title: "Cinema",
          connectedPaths: new Set([
            "Japanese/Vocabulary/Nouns/eiga - 映画.md",
            "Japanese/Vocabulary/Verbs/miru - 見る.md",
          ]),
        },
      ],
    });
    const cinema = byTopics.clusters.find((c) => c.label === "Cinema");
    expect(cinema?.totalCount).toBe(2);
    expect(cinema?.studyNotePaths.length).toBe(2);

    // 3. Tags
    const byTags = buildKnowledgeGraph(index, {
      grouping: "subject_tags",
      lens: "overall",
      srsSettings: DEFAULT_SETTINGS.srs,
      now: NOW,
    });
    expect(byTags.clusters.some((c) => c.label === "#media")).toBe(true);

    // 4. JLPT CSV merged with vault notes + missing ghost nodes
    const jlptEntries: FrequencyEntry[] = [
      { rank: 1, word: "映画", kana: "えいが", meaning: "movie", jlpt: "N5" },
      { rank: 2, word: "学校", kana: "がっこう", meaning: "school", jlpt: "N5" },
      { rank: 3, word: "計画", kana: "けいかく", meaning: "plan", jlpt: "N4" },
    ];
    const byJlpt = buildKnowledgeGraph(index, {
      grouping: "jlpt",
      lens: "overall",
      srsSettings: DEFAULT_SETTINGS.srs,
      now: NOW,
      datasetEntries: jlptEntries,
      includeMissing: true,
    });
    const n5 = byJlpt.clusters.find((c) => c.id === "jlpt:N5");
    expect(n5).toBeDefined();
    expect(n5?.missingCount).toBe(1); // 学校 is missing
    expect(byJlpt.nodes.some((n) => n.label === "学校" && n.health.band === "missing")).toBe(
      true,
    );

    // 5. Frequency bands
    const freqEntries: FrequencyEntry[] = [
      { rank: 12, word: "映画", kana: "えいが", meaning: "movie" },
      { rank: 180, word: "図書館", kana: "としょかん", meaning: "library" },
    ];
    const byFreq = buildKnowledgeGraph(index, {
      grouping: "frequency",
      lens: "overall",
      srsSettings: DEFAULT_SETTINGS.srs,
      now: NOW,
      datasetEntries: freqEntries,
      includeMissing: true,
    });
    expect(byFreq.clusters.map((c) => c.id)).toEqual(["freq:1-100", "freq:101-250"]);

    // 6. Stubbed AI grouping providers return fallback clusters + informative notice
    const byEmb = buildKnowledgeGraph(index, {
      grouping: "ai_embeddings",
      lens: "overall",
      srsSettings: DEFAULT_SETTINGS.srs,
      now: NOW,
    });
    expect(byEmb.nodes.length).toBe(4);
    expect(byEmb.notice).toContain("AI Embeddings");

    const byCls = buildKnowledgeGraph(index, {
      grouping: "ai_classifier",
      lens: "overall",
      srsSettings: DEFAULT_SETTINGS.srs,
      now: NOW,
    });
    expect(byCls.nodes.length).toBe(4);
    expect(byCls.notice).toContain("AI Topic Classifier");

    // 7. Search matches note filename/title (including kana only in filename) and romaji
    index.upsert(
      makeNote({
        relPath: "Vocabulary/Adverbs/naze - なぜ - 何故.md",
        jp: "何故",
        kana: "",
        meaning: "why",
        status: "learning",
      }),
    );
    const byFilenameKana = buildKnowledgeGraph(index, {
      grouping: "subject_folders",
      lens: "overall",
      srsSettings: DEFAULT_SETTINGS.srs,
      now: NOW,
      searchQuery: "なぜ",
    });
    expect(byFilenameKana.nodes.map((n) => n.label)).toContain("何故");

    const byFilenameRomaji = buildKnowledgeGraph(index, {
      grouping: "subject_folders",
      lens: "overall",
      srsSettings: DEFAULT_SETTINGS.srs,
      now: NOW,
      searchQuery: "naze",
    });
    expect(byFilenameRomaji.nodes.map((n) => n.label)).toContain("何故");
  });

  it("computes deterministic, finite Constellation and Radial layouts at 500+ node scale", () => {
    const index = createRichIndex();
    const syntheticEntries: FrequencyEntry[] = Array.from({ length: 520 }, (_, i) => ({
      rank: i + 1,
      word: `語${i + 1}`,
      kana: `ご${i + 1}`,
      meaning: `word ${i + 1}`,
      jlpt: (["N5", "N4", "N3", "N2", "N1"] as const)[i % 5],
    }));

    const data = buildKnowledgeGraph(index, {
      grouping: "jlpt",
      lens: "overall",
      srsSettings: DEFAULT_SETTINGS.srs,
      now: NOW,
      datasetEntries: syntheticEntries,
    });

    const constellationA = computeKnowledgeGraphLayout(data, "constellation");
    const constellationB = computeKnowledgeGraphLayout(data, "constellation");
    const radial = computeKnowledgeGraphLayout(data, "radial");

    expect(constellationA.nodes.size).toBe(data.nodes.length);
    expect(radial.nodes.size).toBe(data.nodes.length);

    // Deterministic coordinates
    const firstId = data.nodes[0]!.id;
    expect(constellationA.nodes.get(firstId)).toEqual(constellationB.nodes.get(firstId));

    // All coordinates finite
    for (const p of constellationA.nodes.values()) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
    }
    for (const p of radial.nodes.values()) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
    }
  });
});

describe("JLPT CSV Parser, Remote Dataset Builders & Codeblock Options", () => {
  it("normalizes JLPT levels strictly without false positives on unrelated numbers or tags", () => {
    expect(normalizeJlptLevel("N5")).toBe("N5");
    expect(normalizeJlptLevel("n4")).toBe("N4");
    expect(normalizeJlptLevel("3")).toBe("N3");
    expect(normalizeJlptLevel("JLPT_N2")).toBe("N2");
    expect(normalizeJlptLevel("chapter12 JLPT_N4")).toBe("N4");
    expect(normalizeJlptLevel("tag1, N3, verb")).toBe("N3");

    // Must not falsely match unrelated numbers or malformed tokens
    expect(normalizeJlptLevel("2021")).toBeUndefined();
    expect(normalizeJlptLevel("unit_2")).toBeUndefined();
    expect(normalizeJlptLevel("LEVEL 15")).toBeUndefined();
    expect(normalizeJlptLevel("N6")).toBeUndefined();

    const merged = mergeOpenAnkiJlptCsvs([
      {
        jlpt: "N5",
        csvText: `expression,reading,meaning,tags,guid
会う,あう,"to meet, to see",JLPT_N5,abc1
映画,えいが,movie,JLPT_N5,abc2`,
      },
      {
        jlpt: "N4",
        csvText: `expression,reading,meaning,tags,guid
計画,けいかく,plan,JLPT_N4,abc3`,
      },
    ]);

    expect(merged.count).toBe(3);

    const cfg: FrequencyDatasetConfig = {
      id: "jlpt-all",
      name: "JLPT",
      path: "Japanese/Datasets/jlpt_n5_n1.csv",
      rankCol: "rank",
      wordCol: "word",
      kanaCol: "kana",
      meaningCol: "meaning",
      jlptCol: "jlpt",
    };
    const parsed = parseFrequencyCsv(merged.csvText, cfg);
    expect(parsed.length).toBe(3);
    expect(parsed[0]?.word).toBe("会う");
    expect(parsed[0]?.jlpt).toBe("N5");
    expect(parsed[2]?.word).toBe("計画");
    expect(parsed[2]?.jlpt).toBe("N4");
  });

  it("converts OpenSubtitles word frequency text to CSV and enriches from JLPT map", () => {
    const enrichment = new Map<string, FrequencyEntry>([
      ["映画", { rank: 1, word: "映画", kana: "えいが", meaning: "movie", jlpt: "N5" }],
    ]);

    const rawFreq = `の 999999
映画 50000
12345 45000
hello 40000
細胞 12000
`;
    const converted = convertFrequencyWordListToCsv(rawFreq, {
      limit: 100,
      enrichmentMap: enrichment,
    });

    // Single hiragana 'の', digits, and ASCII should be skipped
    expect(converted.count).toBe(2);
    expect(converted.csvText).toContain("1,映画,えいが,movie,N5");
    expect(converted.csvText).toContain("2,細胞,,,");
  });

  it("merges missing kana, meaning, and JLPT tags across multiple enrichment datasets", () => {
    // Earlier dataset has empty/partial metadata (e.g. Netflix without JLPT or older blank export);
    // later JLPT dataset must fill missing fields without clobbering populated ones.
    const merged = mergeEnrichmentEntries([
      [
        { rank: 1, word: "映画", kana: "えいが", meaning: "film (netflix)" },
        { rank: 2, word: "計画", kana: "", meaning: "" },
      ],
      [
        { rank: 10, word: "映画", kana: "えいが", meaning: "movie", jlpt: "N5" },
        { rank: 20, word: "計画", kana: "けいかく", meaning: "plan", jlpt: "N4" },
      ],
    ]);

    expect(merged.get("映画")).toMatchObject({
      kana: "えいが",
      meaning: "film (netflix)",
      jlpt: "N5",
    });
    expect(merged.get("計画")).toMatchObject({
      kana: "けいかく",
      meaning: "plan",
      jlpt: "N4",
    });
  });

  it("parses jisho-health codeblock options and defaults radial layout for JLPT/Frequency", () => {
    const jlptDefaults = parseHealthBlockOptions("grouping: jlpt\nheight: 420");
    expect(jlptDefaults).toEqual({
      grouping: "jlpt",
      lens: "overall",
      layout: "radial",
      height: 420,
      includeMissing: true,
      includeEdges: true,
    });

    const custom = parseHealthBlockOptions(`
group: freq
lens: gap
layout: constellation
dataset: opensubtitles-5k
height: 500
missing: false
edges: false
`);
    expect(custom).toEqual({
      grouping: "frequency",
      lens: "gap",
      layout: "constellation",
      dataset: "opensubtitles-5k",
      height: 500,
      includeMissing: false,
      includeEdges: false,
    });
  });

  it("prefers jlpt-all over earlier datasets that also declare jlptCol", () => {
    const openSub = buildDatasetConfigForBuiltin(
      "opensubtitles-5k",
      "Japanese/Datasets/opensubtitles_ja_5k.csv",
    );
    const jlptAll = buildDatasetConfigForBuiltin(
      "jlpt-all",
      "Japanese/Datasets/jlpt_n5_n1.csv",
    );

    expect(findPreferredJlptDataset([openSub, jlptAll])?.id).toBe("jlpt-all");
    expect(findPreferredJlptDataset([openSub])?.id).toBe("opensubtitles-5k");
    expect(findPreferredJlptDataset(DEFAULT_SETTINGS.frequencyDatasets)).toBeUndefined();
  });

  it("generates collision-free custom dataset IDs after deletions", () => {
    expect(nextCustomDatasetId([{ id: "netflix-1k" }])).toEqual({
      id: "custom-1",
      num: 1,
    });
    expect(
      nextCustomDatasetId([{ id: "netflix-1k" }, { id: "custom-1" }, { id: "custom-3" }]),
    ).toEqual({
      id: "custom-2",
      num: 2,
    });
    expect(
      nextCustomDatasetId([{ id: "custom-1" }, { id: "custom-2" }, { id: "custom-3" }]),
    ).toEqual({
      id: "custom-4",
      num: 4,
    });
  });
});
