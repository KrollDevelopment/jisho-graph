import type {
  FrequencyEntry,
  RecognitionAnalysisResult,
  RecognitionMatch,
  SuggestedKanjiCandidate,
  SuggestedVocabCandidate,
} from "../types";
import type { VaultIndex } from "../index/vaultIndex";
import { matchTokenInVault, type JapaneseTokenizer } from "./tokenizer";
import { extractCleanStudyText } from "./subtitleParser";
import { evaluateKanjiKnowledge } from "../index/graphAnalyzer";
import { extractKanjiChars, hasKanji } from "../schema/filenameParser";

const JAPANESE_CHAR_RE = /[\u3040-\u30ff\u4e00-\u9fff\u3400-\u4dbf]/;
const SENTENCE_SEGMENT_RE = /[^。！？!?]+[。！？!?]*|[。！？!?]+/g;

export interface RecognitionParseOptions {
  filename?: string;
  freqRankMap?: Map<string, number>;
  freqEntryMap?: Map<string, FrequencyEntry>;
  maxSuggestedVocab?: number;
  maxSuggestedKanji?: number;
}

/**
 * Split cleaned Japanese study text (from articles, books, or subtitles) into
 * compact sentence segments for accurate context quotes.
 */
export function extractRecognitionSentences(
  rawText: string,
  filename?: string,
): string[] {
  const cleanText = extractCleanStudyText(rawText, filename);
  const sentences: string[] = [];

  for (const rawLine of cleanText.split(/\r?\n/)) {
    const trimmedLine = rawLine.trim();
    if (!trimmedLine || !JAPANESE_CHAR_RE.test(trimmedLine)) continue;

    const parts = trimmedLine.match(SENTENCE_SEGMENT_RE) ?? [trimmedLine];
    for (const part of parts) {
      const sentence = part.trim();
      if (sentence && JAPANESE_CHAR_RE.test(sentence)) {
        sentences.push(sentence);
      }
    }
  }

  return sentences;
}

/**
 * Map an IPADIC part-of-speech tag to a valid Jisho Graph vocab subtype.
 */
export function inferSubtypeFromPos(pos: string, posDetail?: string): string {
  switch (pos) {
    case "名詞":
      if (posDetail === "形容動詞語幹") return "na-adjective";
      if (posDetail === "代名詞") return "pronoun";
      return "noun";
    case "動詞":
      return "verb";
    case "形容詞":
      return "i-adjective";
    case "副詞":
      return "adverb";
    case "接続詞":
      return "conjunction";
    case "感動詞":
      return "interjection";
    default:
      return "noun";
  }
}

function truncateQuote(text: string, maxLen = 140): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

function computeSuggestionPriority(cand: {
  count: number;
  freqRank?: number;
  isFreeWin: boolean;
  knownKanjiCount: number;
  totalKanjiCount: number;
}): { priorityScore: number; reasons: string[] } {
  let score = Math.min(cand.count, 20) * 10;
  const reasons: string[] = [];

  if (cand.isFreeWin) {
    score += 30;
    reasons.push("Free Win");
  } else if (cand.knownKanjiCount > 0 && cand.totalKanjiCount > 0) {
    score += 10;
    reasons.push(`${cand.knownKanjiCount}/${cand.totalKanjiCount} kanji known`);
  }

  if (cand.freqRank !== undefined) {
    if (cand.freqRank <= 1000) {
      score += 40;
      reasons.push(`Top 1k (#${cand.freqRank})`);
    } else if (cand.freqRank <= 3000) {
      score += 25;
      reasons.push(`Top 3k (#${cand.freqRank})`);
    } else if (cand.freqRank <= 10000) {
      score += 12;
      reasons.push(`#${cand.freqRank}`);
    } else {
      score += 5;
      reasons.push(`#${cand.freqRank}`);
    }
  }

  if (cand.count >= 2) {
    reasons.push(`Appears ×${cand.count}`);
  }

  return { priorityScore: score, reasons };
}

/**
 * Parse Japanese text from videos, articles, or books for Recognition (`rec`, JP -> EN) updates:
 * - Matches existing vault notes (vocab, phrases, grammar, and separately constituent kanji notes)
 * - Suggests prioritized new vocabulary and kanji notes to add to the vault.
 */
export async function analyzeRecognitionText(
  rawText: string,
  index: VaultIndex,
  tokenizer: JapaneseTokenizer,
  options?: RecognitionParseOptions,
): Promise<RecognitionAnalysisResult> {
  const sentences = extractRecognitionSentences(rawText, options?.filename);
  const maxSuggestedVocab = options?.maxSuggestedVocab ?? 120;
  const maxSuggestedKanji = options?.maxSuggestedKanji ?? 60;

  const matchedMap = new Map<string, RecognitionMatch>();
  const matchedKanjiMap = new Map<string, RecognitionMatch>();
  const unknownVocabMap = new Map<
    string,
    {
      lemma: string;
      reading: string;
      pos: string;
      posDetail?: string;
      count: number;
      surfaceForms: string[];
      sampleQuote?: string;
    }
  >();
  const missingKanjiMap = new Map<
    string,
    {
      kanji: string;
      occurrences: number;
      wordsInText: string[];
      sampleQuote?: string;
    }
  >();

  let contentTokens = 0;
  let knownContentTokens = 0;

  for (const sentence of sentences) {
    const quote = truncateQuote(sentence);
    const tokens = await tokenizer.tokenize(sentence);

    for (const tok of tokens) {
      const matched = matchTokenInVault(tok, index);

      if (tok.isContentWord) {
        contentTokens++;
      }

      if (matched) {
        if (tok.isContentWord && matched.note.status !== "to_learn") {
          knownContentTokens++;
        }

        const existing = matchedMap.get(matched.note.path);
        if (existing) {
          existing.occurrences++;
          if (!existing.surfaceForms.includes(tok.surface)) {
            existing.surfaceForms.push(tok.surface);
          }
          if (existing.sampleQuotes.length < 3 && !existing.sampleQuotes.includes(quote)) {
            existing.sampleQuotes.push(quote);
          }
        } else {
          matchedMap.set(matched.note.path, {
            note: matched.note,
            occurrences: 1,
            surfaceForms: [tok.surface],
            sampleQuotes: [quote],
          });
        }
      } else if (tok.isContentWord) {
        const existingUnk = unknownVocabMap.get(tok.lemma);
        if (existingUnk) {
          existingUnk.count++;
          if (
            existingUnk.surfaceForms.length < 5 &&
            !existingUnk.surfaceForms.includes(tok.surface)
          ) {
            existingUnk.surfaceForms.push(tok.surface);
          }
          if (!existingUnk.reading && tok.reading) {
            existingUnk.reading = tok.reading;
          }
        } else {
          unknownVocabMap.set(tok.lemma, {
            lemma: tok.lemma,
            reading: tok.reading,
            pos: tok.pos,
            posDetail: tok.posDetail,
            count: 1,
            surfaceForms: [tok.surface],
            sampleQuote: quote,
          });
        }
      }

      // Track constituent kanji seen in this token (both known kanji notes and missing kanji suggestions)
      const tokenKanji = extractKanjiChars(tok.surface);
      if (tokenKanji.length > 0) {
        const wordLabel = tok.lemma || tok.surface;
        for (const ch of tokenKanji) {
          const kanjiNote = index.getKanjiNote(ch);
          if (kanjiNote) {
            // Skip if this single-kanji note was already directly matched as the token itself
            if (matched?.note.path === kanjiNote.path) continue;
            const existingK = matchedKanjiMap.get(kanjiNote.path);
            if (existingK) {
              existingK.occurrences++;
              if (
                existingK.surfaceForms.length < 5 &&
                !existingK.surfaceForms.includes(wordLabel)
              ) {
                existingK.surfaceForms.push(wordLabel);
              }
              if (existingK.sampleQuotes.length < 3 && !existingK.sampleQuotes.includes(quote)) {
                existingK.sampleQuotes.push(quote);
              }
            } else {
              matchedKanjiMap.set(kanjiNote.path, {
                note: kanjiNote,
                occurrences: 1,
                surfaceForms: [wordLabel],
                sampleQuotes: [quote],
              });
            }
          } else {
            const existingMissing = missingKanjiMap.get(ch);
            if (existingMissing) {
              existingMissing.occurrences++;
              if (
                existingMissing.wordsInText.length < 6 &&
                !existingMissing.wordsInText.includes(wordLabel)
              ) {
                existingMissing.wordsInText.push(wordLabel);
              }
            } else {
              missingKanjiMap.set(ch, {
                kanji: ch,
                occurrences: 1,
                wordsInText: [wordLabel],
                sampleQuote: quote,
              });
            }
          }
        }
      }
    }
  }

  // Deduplicate any kanji note that was also matched directly as a primary token match
  for (const path of matchedMap.keys()) {
    matchedKanjiMap.delete(path);
  }

  const matchedNotes = Array.from(matchedMap.values()).sort((a, b) => {
    if (b.occurrences !== a.occurrences) return b.occurrences - a.occurrences;
    return a.note.primaryJp.localeCompare(b.note.primaryJp, "ja");
  });

  const matchedKanjiNotes = Array.from(matchedKanjiMap.values()).sort((a, b) => {
    if (b.occurrences !== a.occurrences) return b.occurrences - a.occurrences;
    return a.note.primaryJp.localeCompare(b.note.primaryJp, "ja");
  });

  const suggestedVocab: SuggestedVocabCandidate[] = Array.from(unknownVocabMap.values())
    .map((item) => {
      const kanjiInfo = evaluateKanjiKnowledge(item.lemma, index);
      const lemmaHasKanji = hasKanji(item.lemma);
      const freqEntry =
        options?.freqEntryMap?.get(item.lemma) ??
        (!lemmaHasKanji && item.reading
          ? options?.freqEntryMap?.get(item.reading)
          : undefined);
      const freqRank =
        freqEntry?.rank ??
        options?.freqRankMap?.get(item.lemma) ??
        (!lemmaHasKanji && item.reading
          ? options?.freqRankMap?.get(item.reading)
          : undefined);

      const { priorityScore, reasons } = computeSuggestionPriority({
        count: item.count,
        freqRank,
        isFreeWin: kanjiInfo.isFreeWin,
        knownKanjiCount: kanjiInfo.knownKanjiCount,
        totalKanjiCount: kanjiInfo.totalKanjiCount,
      });

      return {
        lemma: item.lemma,
        reading: item.reading || freqEntry?.kana || "",
        pos: item.pos,
        posDetail: item.posDetail,
        suggestedSubtype: inferSubtypeFromPos(item.pos, item.posDetail),
        count: item.count,
        surfaceForms: item.surfaceForms,
        freqRank,
        meaning: freqEntry?.meaning,
        sampleQuote: item.sampleQuote,
        isFreeWin: kanjiInfo.isFreeWin,
        knownKanjiCount: kanjiInfo.knownKanjiCount,
        totalKanjiCount: kanjiInfo.totalKanjiCount,
        priorityScore,
        reasons,
      };
    })
    .sort((a, b) => {
      if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
      if (b.count !== a.count) return b.count - a.count;
      return (a.freqRank ?? 999_999) - (b.freqRank ?? 999_999);
    })
    .slice(0, maxSuggestedVocab);

  const suggestedKanji: SuggestedKanjiCandidate[] = Array.from(missingKanjiMap.values())
    .sort((a, b) => {
      if (b.wordsInText.length !== a.wordsInText.length) {
        return b.wordsInText.length - a.wordsInText.length;
      }
      return b.occurrences - a.occurrences;
    })
    .slice(0, maxSuggestedKanji);

  const coveragePct =
    contentTokens > 0
      ? Math.round((knownContentTokens / contentTokens) * 1000) / 10
      : 0;

  return {
    sentenceCount: sentences.length,
    contentTokens,
    knownContentTokens,
    coveragePct,
    matchedNotes,
    matchedKanjiNotes,
    suggestedVocab,
    suggestedKanji,
    tokenizerName: tokenizer.name,
  };
}
