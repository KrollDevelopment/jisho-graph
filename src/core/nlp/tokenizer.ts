import type { MorphToken } from "../types";
import { hasKana, hasKanji, normalizeToHiragana } from "../schema/filenameParser";
import type { VaultIndex, VaultMatchResult } from "../index/vaultIndex";

/**
 * POS-aware vault matching for a morphological token:
 * Prevents grammatical particles (助詞 like は) or auxiliaries (助動詞)
 * from falsely matching homophone nouns/verbs (like 葉 = leaf).
 */
export function matchTokenInVault(
  tok: MorphToken,
  index: VaultIndex,
): VaultMatchResult | null {
  if (tok.pos === "記号" || !tok.surface.trim()) return null;

  const isSingleKanjiSurface = tok.lemma.length === 1 && hasKanji(tok.lemma);

  if (tok.pos === "助詞") {
    const res = index.findWordMatch(tok.lemma, tok.reading);
    if (
      res &&
      (res.note.subtype === "particle" ||
        res.note.subtype === "conjunction" ||
        res.note.type === "grammar")
    ) {
      return res;
    }
    return null;
  }

  if (tok.pos === "助動詞") {
    const res = index.findWordMatch(tok.lemma, tok.reading);
    if (res && res.note.type === "grammar") {
      return res;
    }
    return null;
  }

  const opts = { allowKanjiFallback: isSingleKanjiSurface };
  const primary = index.findWordMatch(tok.lemma, tok.reading, opts);
  if (primary) {
    // If token is pure kana (no kanji) and single character, avoid matching a kanji noun homophone
    if (
      !hasKanji(tok.lemma) &&
      tok.lemma.length === 1 &&
      primary.note.kanjiChars.length > 0 &&
      !primary.note.kanaOnly
    ) {
      return null;
    }
    return primary;
  }

  if (tok.surface !== tok.lemma) {
    return index.findWordMatch(tok.surface, tok.reading, {
      allowKanjiFallback: tok.surface.length === 1 && hasKanji(tok.surface),
    });
  }
  return null;
}

export interface JapaneseTokenizer {
  readonly name: string;
  readonly isLemmatizing: boolean;
  tokenize(text: string): Promise<MorphToken[]>;
}

const JAPANESE_CHAR_RE = /[\u3040-\u30ff\u4e00-\u9fff\u3400-\u4dbf々ー]/;

/**
 * Determine whether an IPADIC token represents a meaningful lexical content word
 * for vocabulary tracking and coverage statistics.
 */
export function isIpadicContentWord(
  surface: string,
  pos: string,
  posDetail1?: string,
): boolean {
  if (!surface.trim() || !JAPANESE_CHAR_RE.test(surface)) return false;

  switch (pos) {
    case "名詞":
      if (
        posDetail1 === "数" ||
        posDetail1 === "非自立" ||
        posDetail1 === "接尾" ||
        posDetail1 === "特殊"
      ) {
        return false;
      }
      return true;
    case "動詞":
      if (posDetail1 === "非自立" || posDetail1 === "接尾") return false;
      return true;
    case "形容詞":
      if (posDetail1 === "非自立") return false;
      return true;
    case "副詞":
    case "連体詞":
    case "接続詞":
    case "感動詞":
      return true;
    default:
      return false;
  }
}

/**
 * Zero-dependency fallback tokenizer powered by the runtime's built-in ICU Intl.Segmenter.
 * Segments Japanese text cleanly even before the Kuromoji IPADIC dictionary is downloaded.
 */
export class SegmenterFallbackTokenizer implements JapaneseTokenizer {
  readonly name = "Intl.Segmenter (fallback)";
  readonly isLemmatizing = false;

  async tokenize(text: string): Promise<MorphToken[]> {
    const tokens: MorphToken[] = [];
    if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
      const segmenter = new Intl.Segmenter("ja", { granularity: "word" });
      for (const seg of segmenter.segment(text)) {
        const surface = seg.segment;
        const isJp = JAPANESE_CHAR_RE.test(surface);
        const isContent = Boolean(seg.isWordLike && isJp && (hasKanji(surface) || surface.length >= 2));
        tokens.push({
          surface,
          lemma: surface,
          reading: !hasKanji(surface) && hasKana(surface) ? normalizeToHiragana(surface) : "",
          pos: isContent ? "語" : "記号",
          isContentWord: isContent,
        });
      }
      return tokens;
    }

    // Minimal regex fallback if Intl.Segmenter is unavailable
    const parts = text.match(/[\u4e00-\u9fff\u3400-\u4dbf]+|[\u3040-\u309f]+|[\u30a0-\u30ffー]+|[^\u3040-\u30ff\u4e00-\u9fff]+/g) ?? [];
    for (const surface of parts) {
      const isJp = JAPANESE_CHAR_RE.test(surface);
      const isContent = isJp && (hasKanji(surface) || surface.length >= 2);
      tokens.push({
        surface,
        lemma: surface,
        reading: !hasKanji(surface) && hasKana(surface) ? normalizeToHiragana(surface) : "",
        pos: isContent ? "語" : "記号",
        isContentWord: isContent,
      });
    }
    return tokens;
  }
}
