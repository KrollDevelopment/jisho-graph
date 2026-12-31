import { describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { promisify } from "node:util";
import { DEFAULT_SETTINGS, type FrequencyEntry } from "../src/core/types";
import { buildJishoNote } from "../src/core/schema/frontmatter";
import { VaultIndex } from "../src/core/index/vaultIndex";
import { KuromojiTokenizer } from "../src/core/nlp/kuromojiTokenizer";
import { analyzeConversation } from "../src/core/nlp/conversationParser";
import {
  analyzeRecognitionText,
  extractRecognitionSentences,
} from "../src/core/nlp/recognitionParser";
import { analyzeTextCoverage } from "../src/core/nlp/coverageAnalyzer";
import { extractCleanStudyText } from "../src/core/nlp/subtitleParser";
import { SegmenterFallbackTokenizer } from "../src/core/nlp/tokenizer";

const gunzip = promisify(zlib.gunzip);

async function createTestKuromoji(): Promise<KuromojiTokenizer> {
  const dictDir = path.resolve(process.cwd(), "node_modules/@patdx/kuromoji/dict");
  return KuromojiTokenizer.create({
    loadArrayBuffer: async (filename: string) => {
      const cleanName = filename.split("/").pop() ?? filename;
      const buf = await fs.readFile(path.join(dictDir, cleanName));
      const unzipped = await gunzip(buf);
      return unzipped.buffer.slice(
        unzipped.byteOffset,
        unzipped.byteOffset + unzipped.byteLength,
      );
    },
  });
}

function createSampleIndex(): VaultIndex {
  const index = new VaultIndex();
  const defs: Array<[string, string, string, string]> = [
    ["Vocabulary/Verbs/hanasu - 話す.md", "話す", "はなす", "to speak"],
    ["Vocabulary/Verbs/miru - 見る.md", "見る", "みる", "to watch, to see"],
    ["Vocabulary/Verbs/nokoru - 残る.md", "残る", "のこる", "to remain"],
    ["Vocabulary/Adjectives/omoshiroi - 面白い.md", "面白い", "おもしろい", "interesting"],
    ["Vocabulary/Nouns/eiga - 映画.md", "映画", "えいが", "movie"],
    ["Vocabulary/Nouns/kokoro - 心.md", "心", "こころ", "heart, mind"],
    ["Vocabulary/Nouns/ha - 葉.md", "葉", "は", "leaf"],
    ["Vocabulary/Kanji/映.md", "映", "", "reflect, project"],
    ["Vocabulary/Kanji/画.md", "画", "", "picture"],
    ["Vocabulary/Kanji/心.md", "心", "", "heart"],
  ];

  index.rebuild(
    defs.map(([rel, jp, kana, meaning]) =>
      buildJishoNote(
        {
          path: `Japanese/${rel}`,
          relPath: rel,
          filename: rel.split("/").pop()!,
          folder: rel.slice(0, rel.lastIndexOf("/")),
          frontmatter: {
            jg_type: rel.includes("/Kanji/") ? "kanji" : "vocab",
            jg_jp: jp,
            jg_kana: kana || undefined,
            jg_meaning: meaning,
            jg_status: "known",
          },
          bodyText: meaning,
          tags: [],
          outgoingLinks: [],
        },
        DEFAULT_SETTINGS,
      ),
    ),
  );
  return index;
}

describe("Kuromoji lemmatization, conversation parser & difficulty analyzer", () => {
  it("lemmatizes conjugated Japanese verbs and adjectives accurately", async () => {
    const tokenizer = await createTestKuromoji();
    const tokens = await tokenizer.tokenize(
      "ゆっくり話してください。映画はとても面白かったです。心に残りました。",
    );
    const lemmas = tokens.map((t) => t.lemma);
    expect(lemmas).toContain("話す");
    expect(lemmas).toContain("映画");
    expect(lemmas).toContain("面白い");
    expect(lemmas).toContain("心");
    expect(lemmas).toContain("残る");
  });

  it("separates User (prod) vs AI (rec), skips Kana/English lines, and flags corrections", async () => {
    const tokenizer = await createTestKuromoji();
    const index = createSampleIndex();

    const conversationMd = `---
type: conversation_summary
---
## Advice and Corrections for Improvement
1. **"全部のシーンは心になります"**
   - **Correction:** 「全部のシーンが心に残りました。」

## Conversation Blocks

### Block 1
**User:**
映画を見ました。とても面白かったです。心になります。
**Kana:** えいがをみました。とてもおもしろかったです。
**English:** I watched a movie. It was very interesting.

**AI:**
どのシーンが一番心に残りましたか？ゆっくり話しますね。
**Kana:** どのシーンがいちばんこころにのこりましたか？
**English:** Which scene stayed in your heart most?
`;

    const res = await analyzeConversation(conversationMd, index, tokenizer);
    const prodWords = res.producedMatches.map((m) => m.note.primaryJp);
    const recWords = res.recognizedMatches.map((m) => m.note.primaryJp);

    expect(prodWords).toContain("映画");
    expect(prodWords).toContain("見る");
    expect(prodWords).toContain("面白い");
    expect(prodWords).toContain("心");
    expect(prodWords).not.toContain("葉"); // Particle は must not match noun 葉 (leaf)
    expect(recWords).toContain("残る");
    expect(recWords).toContain("話す");

    // 心 was inside the quoted mistake in Advice & Corrections, while 映画 was not
    const kokoroProd = res.producedMatches.find((m) => m.note.primaryJp === "心");
    const eigaProd = res.producedMatches.find((m) => m.note.primaryJp === "映画");
    expect(kokoroProd?.flaggedInCorrections).toBe(true);
    expect(eigaProd?.flaggedInCorrections).toBe(false);
  });

  it("strips .srt and .ass subtitles and computes accurate coverage and wordsToReach95", async () => {
    const tokenizer = await createTestKuromoji();
    const index = createSampleIndex();

    const srt = `1
00:00:01,000 --> 00:00:03,500
<i>映画を見ました。</i>

2
00:00:04,000 --> 00:00:06,500
本当に面白かったです。血液と細胞の話です。
`;
    const cleaned = extractCleanStudyText(srt, "episode1.srt");
    expect(cleaned).not.toContain("-->");
    expect(cleaned).not.toContain("<i>");

    const report = await analyzeTextCoverage(srt, index, tokenizer, {
      filename: "episode1.srt",
    });

    expect(report.contentTokens).toBeGreaterThan(0);
    expect(report.knownContentTokens).toBeGreaterThanOrEqual(3);
    expect(report.tokenCoveragePct).toBeGreaterThan(0);
    expect(report.kanjiCoveragePct).toBeGreaterThan(0);
    expect(report.topUnknownWords.some((u) => u.lemma === "細胞" || u.lemma === "血液")).toBe(
      true,
    );
  });

  it("parses Japanese articles/books/subtitles for Recognition updates and prioritized new note suggestions", async () => {
    const tokenizer = await createTestKuromoji();
    const index = createSampleIndex();
    index.upsert(
      buildJishoNote(
        {
          path: "Japanese/Vocabulary/Kanji/関.md",
          relPath: "Vocabulary/Kanji/関.md",
          filename: "関.md",
          folder: "Vocabulary/Kanji",
          frontmatter: {
            jg_type: "kanji",
            jg_jp: "関",
            jg_meaning: "connection, barrier",
            jg_status: "known",
          },
          bodyText: "connection, barrier",
          tags: [],
          outgoingLinks: [],
        },
        DEFAULT_SETTINGS,
      ),
    );

    const freqEntryMap = new Map<string, FrequencyEntry>([
      [
        "細胞",
        {
          rank: 420,
          word: "細胞",
          kana: "さいぼう",
          meaning: "cell (biology)",
        },
      ],
      [
        "関心",
        {
          rank: 850,
          word: "関心",
          kana: "かんしん",
          meaning: "interest, concern",
        },
      ],
    ]);

    const articleText = `---
title: Reading Notes
---
昨日、映画を見ました！とても面白かったです。
その映画は心に残りました。
新しい細胞の研究について話しました。細胞は大事です。
科学への関心が高まりました。`;

    const res = await analyzeRecognitionText(articleText, index, tokenizer, {
      freqEntryMap,
    });

    // Matched existing vault notes
    const matchedJp = res.matchedNotes.map((m) => m.note.primaryJp);
    expect(matchedJp).toContain("映画");
    expect(matchedJp).toContain("見る");
    expect(matchedJp).toContain("面白い");
    expect(matchedJp).toContain("心");
    expect(matchedJp).toContain("残る");
    expect(matchedJp).toContain("話す");
    // Particle は must not falsely match noun 葉 (leaf)
    expect(matchedJp).not.toContain("葉");

    const eiga = res.matchedNotes.find((m) => m.note.primaryJp === "映画");
    expect(eiga?.occurrences).toBe(2);
    expect(eiga?.sampleQuotes.length).toBeGreaterThanOrEqual(1);

    // Constituent kanji notes already in vault (映, 画, 関) tracked separately
    const matchedKanji = res.matchedKanjiNotes.map((m) => m.note.primaryJp);
    expect(matchedKanji).toContain("映");
    expect(matchedKanji).toContain("画");
    expect(matchedKanji).toContain("関");

    // Suggested new vocabulary notes with subtype, frequency rank, meaning, and Free Win flag
    const saibou = res.suggestedVocab.find((v) => v.lemma === "細胞");
    expect(saibou).toBeDefined();
    expect(saibou?.count).toBe(2);
    expect(saibou?.suggestedSubtype).toBe("noun");
    expect(saibou?.freqRank).toBe(420);
    expect(saibou?.meaning).toBe("cell (biology)");
    expect(saibou?.sampleQuote).toContain("細胞");

    const kanshin = res.suggestedVocab.find((v) => v.lemma === "関心");
    expect(kanshin).toBeDefined();
    expect(kanshin?.isFreeWin).toBe(true);
    expect(kanshin?.knownKanjiCount).toBe(2);
    expect(kanshin?.totalKanjiCount).toBe(2);
    expect(kanshin?.meaning).toBe("interest, concern");

    // Suggested new kanji notes for kanji missing from the vault (e.g. 細, 胞)
    const missingKanji = res.suggestedKanji.map((k) => k.kanji);
    expect(missingKanji).toContain("細");
    expect(missingKanji).toContain("胞");
    expect(missingKanji).not.toContain("映");
    expect(missingKanji).not.toContain("画");
    expect(missingKanji).not.toContain("心");
  });

  it("handles .srt video subtitles and Intl.Segmenter fallback in Recognition parser", async () => {
    const fallbackTokenizer = new SegmenterFallbackTokenizer();
    const index = createSampleIndex();

    const srt = `1
00:00:01,000 --> 00:00:03,000
映画は面白いです。

2
00:00:04,000 --> 00:00:06,000
図書館に行きました。
`;

    const res = await analyzeRecognitionText(srt, index, fallbackTokenizer, {
      filename: "video.srt",
    });

    expect(res.sentenceCount).toBe(2);
    expect(res.matchedNotes.some((m) => m.note.primaryJp === "映画")).toBe(true);
    expect(res.suggestedVocab.some((v) => v.lemma === "図書館")).toBe(true);
    expect(res.suggestedKanji.some((k) => k.kanji === "図")).toBe(true);

    // Sentence splitting works cleanly across mixed punctuation and trailing unpunctuated text
    expect(
      extractRecognitionSentences("映画を見ました！面白かった？はい。また見たい"),
    ).toEqual(["映画を見ました！", "面白かった？", "はい。", "また見たい"]);
  });
});
