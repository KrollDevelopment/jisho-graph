import { describe, expect, it } from "vitest";
import {
  extractKanjiChars,
  extractKanjiReadings,
  formatConventionFilename,
  parseNoteFilename,
  resolveDefaultFolder,
} from "../src/core/schema/filenameParser";
import {
  buildIdentityFrontmatterPatch,
  buildJishoNote,
  serializeSrsTrack,
} from "../src/core/schema/frontmatter";
import { DEFAULT_SETTINGS } from "../src/core/types";

describe("filenameParser & jg_* frontmatter schema", () => {
  it("parses standard 2-part and 3-part kana-heavy vocab filenames", () => {
    const standard = parseNoteFilename("dentou - 伝統.md");
    expect(standard.romaji).toBe("dentou");
    expect(standard.kana).toBe("でんとう");
    expect(standard.jp).toEqual(["伝統"]);
    expect(standard.kanaOnly).toBe(false);

    const threePart = parseNoteFilename("naze - なぜ - 何故.md");
    expect(threePart.romaji).toBe("naze");
    expect(threePart.kana).toBe("なぜ");
    expect(threePart.jp).toEqual(["何故"]);
    expect(threePart.kanaOnly).toBe(true);
  });

  it("parses multi-kanji variants, single kanji, and catches real vault anomalies", () => {
    const multi = parseNoteFilename("noboru - 上る,登る,昇る.md");
    expect(multi.jp).toEqual(["上る", "登る", "昇る"]);
    expect(multi.kana).toBe("のぼる");

    const single = parseNoteFilename("生.md");
    expect(single.isSingleKanji).toBe(true);
    expect(single.jp).toEqual(["生"]);

    const doubleExt = parseNoteFilename("ureshii - うれしい - 嬉しい.md.md");
    expect(doubleExt.hasDoubleMdExt).toBe(true);
    expect(doubleExt.jp).toEqual(["嬉しい"]);

    const extraSpace = parseNoteFilename("douse -  どうせ.md");
    expect(extraSpace.hasExtraWhitespace).toBe(true);

    const asymHyphen = parseNoteFilename("kaeru - かえる- 帰る.md");
    expect(asymHyphen.romaji).toBe("kaeru");
    expect(asymHyphen.kana).toBe("かえる");
    expect(asymHyphen.jp).toEqual(["帰る"]);
  });

  it("extracts Kanji kun/on readings and builds minimal jg_* identity patches", () => {
    const body = `life, genuine, birth

くん：い.きる、う.まれる、なま
オン：セイ、ショウ
`;
    const readings = extractKanjiReadings(body);
    expect(readings.kun).toEqual(["い.きる", "う.まれる", "なま"]);
    expect(readings.on).toEqual(["セイ", "ショウ"]);

    const kanjiNote = buildJishoNote(
      {
        path: "Japanese/Vocabulary/Kanji/生.md",
        relPath: "Vocabulary/Kanji/生.md",
        filename: "生.md",
        folder: "Vocabulary/Kanji",
        frontmatter: null,
        bodyText: body,
        tags: [],
        outgoingLinks: [],
      },
      DEFAULT_SETTINGS,
    );

    const patch = buildIdentityFrontmatterPatch(kanjiNote, DEFAULT_SETTINGS);
    expect(patch.jg_type).toBe("kanji");
    expect(patch.jg_jp).toBe("生");
    expect(patch.jg_meaning).toBe("life, genuine, birth");
    expect(patch.jg_kun).toEqual(["い.きる", "う.まれる", "なま"]);
    expect(patch.jg_on).toEqual(["セイ", "ショウ"]);
    expect(patch.jg_status).toBe("learning");
  });

  it("refines verb/adjective subtypes into jg_subtype and formats filenames", () => {
    const verbNote = buildJishoNote(
      {
        path: "Japanese/Vocabulary/Verbs/butsu - ぶつ - 打つ.md",
        relPath: "Vocabulary/Verbs/butsu - ぶつ - 打つ.md",
        filename: "butsu - ぶつ - 打つ.md",
        folder: "Vocabulary/Verbs",
        frontmatter: null,
        bodyText: "to hit, to strike (transitive godan verb)",
        tags: ["godan"],
        outgoingLinks: [],
      },
      DEFAULT_SETTINGS,
    );

    expect(verbNote.type).toBe("vocab");
    expect(verbNote.subtype).toBe("godan-verb");
    expect(extractKanjiChars(verbNote.primaryJp)).toEqual(["打"]);

    expect(
      formatConventionFilename({
        type: "vocab",
        jp: "何故",
        kana: "なぜ",
        romaji: "naze",
        kanaOnly: true,
      }),
    ).toBe("naze - なぜ - 何故.md");

    // Sanitize forbidden OS/Obsidian filename characters
    expect(
      formatConventionFilename({
        type: "vocab",
        jp: "何/誰?:*",
        kana: "なに",
        romaji: "nani?",
      }),
    ).toBe("nani - 何 誰.md");
  });

  it("serializes flat jg_rec_* and jg_prod_* keys without legacy fields", () => {
    const serialized = serializeSrsTrack("prod", {
      state: "review",
      due: "2027-01-10",
      last: "2026-12-27",
      interval: 14,
      stability: 14.234,
      difficulty: 5.126,
      reps: 4,
      lapses: 1,
      lastResult: "good",
    });

    expect(serialized).toEqual({
      jg_prod_state: "review",
      jg_prod_due: "2027-01-10",
      jg_prod_last: "2026-12-27",
      jg_prod_interval: 14,
      jg_prod_stability: 14.23,
      jg_prod_difficulty: 5.13,
      jg_prod_reps: 4,
      jg_prod_lapses: 1,
      jg_prod_step: undefined,
      jg_prod_last_result: "good",
    });
    expect("last_reviewed_date" in serialized).toBe(false);

    // During learning state, jg_*_step is persisted
    const learningSerialized = serializeSrsTrack("rec", {
      state: "learning",
      due: "2026-12-27T18:10:00Z",
      last: "2026-12-27",
      interval: 0,
      stability: 2.3,
      difficulty: 4.5,
      reps: 1,
      lapses: 0,
      learningStep: 1,
      lastResult: "good",
    });
    expect(learningSerialized.jg_rec_step).toBe(1);
  });

  it("routes new notes to type/subtype category folders instead of Vocabulary/To Learn", () => {
    expect(resolveDefaultFolder(DEFAULT_SETTINGS, "vocab", "noun")).toBe("Vocabulary/Nouns");
    expect(resolveDefaultFolder(DEFAULT_SETTINGS, "vocab", "verb")).toBe("Vocabulary/Verbs");
    expect(resolveDefaultFolder(DEFAULT_SETTINGS, "vocab", "godan-verb")).toBe("Vocabulary/Verbs");
    expect(resolveDefaultFolder(DEFAULT_SETTINGS, "vocab", "ichidan-verb")).toBe("Vocabulary/Verbs");
    expect(resolveDefaultFolder(DEFAULT_SETTINGS, "vocab", "suru-verb")).toBe("Vocabulary/Verbs");
    expect(resolveDefaultFolder(DEFAULT_SETTINGS, "vocab", "i-adjective")).toBe("Vocabulary/Adjectives");
    expect(resolveDefaultFolder(DEFAULT_SETTINGS, "vocab", "na-adjective")).toBe("Vocabulary/Adjectives");
    expect(resolveDefaultFolder(DEFAULT_SETTINGS, "vocab", "adverb")).toBe("Vocabulary/Adverbs");
    expect(resolveDefaultFolder(DEFAULT_SETTINGS, "vocab", "particle")).toBe("Vocabulary/Particles");
    expect(resolveDefaultFolder(DEFAULT_SETTINGS, "vocab", "loanword")).toBe("Vocabulary/Appropriations");
    expect(resolveDefaultFolder(DEFAULT_SETTINGS, "kanji")).toBe("Vocabulary/Kanji");
    expect(resolveDefaultFolder(DEFAULT_SETTINGS, "radical")).toBe("Vocabulary/Kanji/Radicals");
    expect(resolveDefaultFolder(DEFAULT_SETTINGS, "phrase")).toBe("Vocabulary/Essential Phrases");
    expect(resolveDefaultFolder(DEFAULT_SETTINGS, "grammar")).toBe("Grammar");
    expect(resolveDefaultFolder(DEFAULT_SETTINGS, "kana")).toBe("Kana");
  });
});
