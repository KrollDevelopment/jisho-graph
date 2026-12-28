import type {
  CoverageReport,
  CoverageSegment,
  MasteryTier,
  UnknownWordCandidate,
} from "../types";
import type { VaultIndex } from "../index/vaultIndex";
import { matchTokenInVault, type JapaneseTokenizer } from "./tokenizer";
import { extractKanjiChars } from "../schema/filenameParser";
import { classifyNoteMasteryTier } from "../frequency/corpusMatcher";
import { evaluateKanjiKnowledge } from "../index/graphAnalyzer";
import { extractCleanStudyText } from "./subtitleParser";

export interface CoverageAnalyzeOptions {
  filename?: string;
  freqRankMap?: Map<string, number>;
  maxAnnotatedSegments?: number;
  now?: Date;
}

export async function analyzeTextCoverage(
  rawText: string,
  index: VaultIndex,
  tokenizer: JapaneseTokenizer,
  options?: CoverageAnalyzeOptions,
): Promise<CoverageReport> {
  const now = options?.now ?? new Date();
  const maxSegments = options?.maxAnnotatedSegments ?? 3000;
  const cleanText = extractCleanStudyText(rawText, options?.filename);
  const tokens = await tokenizer.tokenize(cleanText);

  const tierTokenCounts: Record<MasteryTier, number> = {
    missing: 0,
    to_learn: 0,
    learning: 0,
    rec_only: 0,
    mastered: 0,
    overdue: 0,
  };

  let contentTokens = 0;
  let knownContentTokens = 0;

  const uniqueContent = new Set<string>();
  const knownUnique = new Set<string>();
  const unknownMap = new Map<string, UnknownWordCandidate>();
  const annotatedSegments: CoverageSegment[] = [];

  for (const tok of tokens) {
    if (!tok.isContentWord) {
      if (annotatedSegments.length < maxSegments) {
        annotatedSegments.push({
          surface: tok.surface,
          lemma: tok.lemma,
          reading: tok.reading,
          isContentWord: false,
          tier: "ignored",
        });
      }
      continue;
    }

    contentTokens++;
    uniqueContent.add(tok.lemma);

    const matched = matchTokenInVault(tok, index);

    const tier = classifyNoteMasteryTier(matched?.note, now);
    tierTokenCounts[tier]++;

    const isKnown = Boolean(matched && tier !== "to_learn");
    if (isKnown) {
      knownContentTokens++;
      knownUnique.add(tok.lemma);
    } else {
      const existing = unknownMap.get(tok.lemma);
      if (existing) {
        existing.count++;
      } else {
        const kanjiInfo = evaluateKanjiKnowledge(tok.lemma, index);
        unknownMap.set(tok.lemma, {
          lemma: tok.lemma,
          reading: tok.reading,
          pos: tok.pos,
          count: 1,
          freqRank: options?.freqRankMap?.get(tok.lemma),
          isFreeWin: kanjiInfo.isFreeWin,
        });
      }
    }

    if (annotatedSegments.length < maxSegments) {
      annotatedSegments.push({
        surface: tok.surface,
        lemma: tok.lemma,
        reading: tok.reading,
        isContentWord: true,
        tier,
        notePath: matched?.note.path,
        meaning: matched?.note.meaning,
      });
    }
  }

  const uniqueKanji = extractKanjiChars(cleanText);
  let knownKanjiCount = 0;
  for (const ch of uniqueKanji) {
    if (index.hasKanjiNote(ch)) knownKanjiCount++;
  }

  const tokenCoveragePct =
    contentTokens > 0 ? Math.round((knownContentTokens / contentTokens) * 1000) / 10 : 0;
  const uniqueCoveragePct =
    uniqueContent.size > 0
      ? Math.round((knownUnique.size / uniqueContent.size) * 1000) / 10
      : 0;
  const kanjiCoveragePct =
    uniqueKanji.length > 0
      ? Math.round((knownKanjiCount / uniqueKanji.length) * 1000) / 10
      : 0;

  // Sort unknown words by frequency in this text, tie-breaking by corpus frequency
  const sortedUnknown = Array.from(unknownMap.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return (a.freqRank ?? 999_999) - (b.freqRank ?? 999_999);
  });

  // Compute how many top unknown words are needed to reach 95% running token coverage
  let wordsToReach95 = 0;
  if (contentTokens > 0 && tokenCoveragePct < 95) {
    const targetTokens = Math.ceil(contentTokens * 0.95);
    let runningKnown = knownContentTokens;
    for (const cand of sortedUnknown) {
      runningKnown += cand.count;
      wordsToReach95++;
      if (runningKnown >= targetTokens) break;
    }
  }

  const ratingLabel: CoverageReport["ratingLabel"] =
    tokenCoveragePct >= 98
      ? "Extensive"
      : tokenCoveragePct >= 92
        ? "i+1 Sweet Spot"
        : tokenCoveragePct >= 85
          ? "Intensive"
          : "Stretch";

  return {
    totalTokens: tokens.length,
    contentTokens,
    knownContentTokens,
    tokenCoveragePct,
    uniqueContentLemmas: uniqueContent.size,
    knownUniqueLemmas: knownUnique.size,
    uniqueCoveragePct,
    uniqueKanjiCount: uniqueKanji.length,
    knownKanjiCount,
    kanjiCoveragePct,
    tierTokenCounts,
    ratingLabel,
    wordsToReach95,
    topUnknownWords: sortedUnknown.slice(0, 100),
    annotatedSegments,
  };
}
