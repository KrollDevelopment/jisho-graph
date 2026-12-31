import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../src/core/types";
import {
  buildFrequencyEntryMap,
  buildFrequencyRankMap,
  parseFrequencyCsv,
} from "../src/core/frequency/csvParser";
import { analyzeCorpusAgainstVault } from "../src/core/frequency/corpusMatcher";
import { buildJishoNote } from "../src/core/schema/frontmatter";
import { VaultIndex } from "../src/core/index/vaultIndex";

const SAMPLE_NETFLIX_CSV = `ID,Ranking,JP,EN,JP Furigana,Pronounciation,Sentence JP,Sentence EN,Sentence Romaji,Sentence pronounciation,Explanation,Image
JPN1K-1,1,する,to do,する,する,あした、わたしもするね。,I'll do it tomorrow too.,"Ashita, watashi mo suru ne.",あした、わたしもするね。,Casual plain.,<img src='1.jpg'>
JPN1K-2,2,最後,"last, ""end"", conclusion",最[さい]後[ご],さいご,最後のシーンです。,It is the last scene.,Saigo no shiin desu.,さいごのしーんです。,"Common noun, everyday.",<img src='2.jpg'>
JPN1K-3,3,結婚,marriage,結[けっ]婚[こん],けっこん,結婚しました。,I got married.,Kekkon shimashita.,けっこんしました。,Suru verb.,<img src='3.jpg'>
`;

describe("Frequency CSV parser & mastery grid corpus matcher", () => {
  it("parses RFC-4180 CSV with quoted commas and escaped double quotes", () => {
    const entries = parseFrequencyCsv(
      SAMPLE_NETFLIX_CSV,
      DEFAULT_SETTINGS.frequencyDatasets[0]!,
    );
    expect(entries).toHaveLength(3);
    expect(entries[1]!.word).toBe("最後");
    expect(entries[1]!.meaning).toBe('last, "end", conclusion');
    expect(entries[1]!.kana).toBe("さいご");
  });

  it("matches vault notes, classifies mastery tiers, and detects Free-Win missing words", () => {
    const entries = parseFrequencyCsv(
      SAMPLE_NETFLIX_CSV,
      DEFAULT_SETTINGS.frequencyDatasets[0]!,
    );

    const index = new VaultIndex();
    index.rebuild([
      buildJishoNote(
        {
          path: "Japanese/Vocabulary/Verbs/suru - する.md",
          relPath: "Vocabulary/Verbs/suru - する.md",
          filename: "suru - する.md",
          folder: "Vocabulary/Verbs",
          frontmatter: {
            jg_type: "vocab",
            jg_jp: "する",
            jg_kana: "する",
            jg_status: "known",
            jg_rec_state: "review",
            jg_rec_due: "2027-02-01",
            jg_rec_stability: 30,
            jg_rec_reps: 5,
            jg_prod_state: "review",
            jg_prod_due: "2027-02-01",
            jg_prod_stability: 25,
            jg_prod_reps: 5,
          },
          bodyText: "to do",
          tags: [],
          outgoingLinks: [],
        },
        DEFAULT_SETTINGS,
      ),
      // User already knows BOTH 最 and 後 kanji notes -> 最後 is a Free Win!
      buildJishoNote(
        {
          path: "Japanese/Vocabulary/Kanji/最.md",
          relPath: "Vocabulary/Kanji/最.md",
          filename: "最.md",
          folder: "Vocabulary/Kanji",
          frontmatter: { jg_type: "kanji", jg_jp: "最", jg_meaning: "most" },
          bodyText: "most",
          tags: [],
          outgoingLinks: [],
        },
        DEFAULT_SETTINGS,
      ),
      buildJishoNote(
        {
          path: "Japanese/Vocabulary/Kanji/後.md",
          relPath: "Vocabulary/Kanji/後.md",
          filename: "後.md",
          folder: "Vocabulary/Kanji",
          frontmatter: { jg_type: "kanji", jg_jp: "後", jg_meaning: "after" },
          bodyText: "after",
          tags: [],
          outgoingLinks: [],
        },
        DEFAULT_SETTINGS,
      ),
    ]);

    const analysis = analyzeCorpusAgainstVault(
      entries,
      index,
      new Date("2026-12-27T12:00:00Z"),
    );

    expect(analysis.knownCount).toBe(1);
    expect(analysis.missingCount).toBe(2);
    expect(analysis.freeWinCount).toBe(1);
    expect(analysis.matches[0]!.tier).toBe("mastered");
    expect(analysis.matches[1]!.isFreeWin).toBe(true);
    expect(analysis.matches[2]!.isFreeWin).toBe(false);
    // 結 and 婚 are missing kanji from 結婚
    expect(analysis.highLeverageKanji.map((k) => k.kanji)).toEqual(["結", "婚"]);
  });

  it("prioritizes exact word matches over earlier homophones' kana readings in frequency maps", () => {
    const entries = [
      { rank: 10, word: "射る", kana: "いる", meaning: "to shoot (an arrow)" },
      { rank: 25, word: "いる", kana: "いる", meaning: "to exist (animate)" },
      { rank: 40, word: "橋", kana: "はし", meaning: "bridge" },
    ];

    const entryMap = buildFrequencyEntryMap(entries);
    expect(entryMap.get("射る")?.meaning).toBe("to shoot (an arrow)");
    expect(entryMap.get("いる")?.meaning).toBe("to exist (animate)");
    expect(entryMap.get("いる")?.rank).toBe(25);
    expect(entryMap.get("はし")?.meaning).toBe("bridge");

    const rankMap = buildFrequencyRankMap(entries);
    expect(rankMap.get("射る")).toBe(10);
    expect(rankMap.get("いる")).toBe(25);
    expect(rankMap.get("はし")).toBe(40);
  });
});
