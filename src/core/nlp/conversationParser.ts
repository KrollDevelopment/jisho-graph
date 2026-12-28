import type {
  CardDirection,
  ConversationMatch,
  ConversationSegment,
  SpeakerRole,
  UnknownWordCandidate,
} from "../types";
import type { VaultIndex } from "../index/vaultIndex";
import { matchTokenInVault, type JapaneseTokenizer } from "./tokenizer";
import { stripFrontmatter } from "../schema/frontmatter";
import { evaluateKanjiKnowledge } from "../index/graphAnalyzer";

const JAPANESE_LINE_RE = /[\u3040-\u30ff\u4e00-\u9fff]/;

const DEFAULT_USER_LABELS = new Set([
  "user",
  "me",
  "self",
  "chris",
  "learner",
  "student",
  "自分",
  "私",
  "僕",
]);

const SKIP_LABEL_RE =
  /^\*{0,2}(kana|english|romaji|translation|notes?|reasoning|correction)\s*:\*{0,2}/i;

const SPEAKER_HEADER_RE = /^\*{0,2}([A-Za-z0-9_\u3040-\u9fff\s]{1,24})\*{0,2}\s*[:：]\*{0,2}\s*(.*)$/;

export interface ConversationParseOptions {
  userSpeakerNames?: string[];
  defaultRole?: SpeakerRole;
  freqRankMap?: Map<string, number>;
  ignoreCorrectionsSection?: boolean;
}

export interface ConversationAnalysisResult {
  segments: ConversationSegment[];
  producedMatches: ConversationMatch[];
  recognizedMatches: ConversationMatch[];
  unknownWords: UnknownWordCandidate[];
  correctionPhrases: string[];
  tokenizerName: string;
}

/**
 * Parse Obsidian conversation logs (such as AI Conversation Summaries and Tandem transcripts)
 * into speaker-attributed Japanese text segments while filtering out Kana/English helper lines.
 */
export function extractConversationSegments(
  markdown: string,
  options?: ConversationParseOptions,
): { segments: ConversationSegment[]; correctionPhrases: string[] } {
  const body = stripFrontmatter(markdown);
  const lines = body.split(/\r?\n/);

  const userLabels = new Set(DEFAULT_USER_LABELS);
  for (const name of options?.userSpeakerNames ?? []) {
    userLabels.add(name.trim().toLowerCase());
  }

  const defaultRole: SpeakerRole = options?.defaultRole ?? "partner";
  const segments: ConversationSegment[] = [];
  const correctionPhrases: string[] = [];

  let currentRole: SpeakerRole = defaultRole;
  let currentLabel = defaultRole === "user" ? "User" : "Partner";
  let inAdviceSection = false;
  let inSummarySection = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const line = raw.trim();
    if (!line) continue;

    // Detect major sections in AI Conversation Summaries
    if (/^##\s+/.test(line)) {
      const heading = line.toLowerCase();
      inAdviceSection = heading.includes("advice") || heading.includes("correction");
      inSummarySection = heading.includes("summary") && !heading.includes("block");
      if (heading.includes("conversation") || heading.includes("transcript") || heading.includes("block")) {
        inAdviceSection = false;
        inSummarySection = false;
      }
      continue;
    }

    if (/^###\s+/.test(line)) {
      continue;
    }

    if (inSummarySection) continue;

    if (inAdviceSection) {
      // Only extract the learner's mistake from numbered heading lines (e.g. `1. **"全部のシーンは心になります"**`)
      // Avoid matching corrected phrasing inside `- **Correction:**` or `- **Reasoning:**`
      const mistakeHeading = line.match(/^\d+\.\s+\*{1,2}[「"『]?([^」"』*]+)[」"』]?\*{1,2}/);
      if (mistakeHeading?.[1] && JAPANESE_LINE_RE.test(mistakeHeading[1])) {
        correctionPhrases.push(mistakeHeading[1].trim());
      }
      continue;
    }

    // Skip Kana / English / Romaji helper lines
    if (SKIP_LABEL_RE.test(line)) continue;

    // Check for speaker prefix (e.g. "**User:**", "**AI:**", "Yuki:", "YUKI:")
    const speakerMatch = line.match(SPEAKER_HEADER_RE);
    if (speakerMatch) {
      const label = (speakerMatch[1] ?? "").replace(/\*/g, "").trim();
      const rest = (speakerMatch[2] ?? "").replace(/^\*{1,2}/, "").trim();
      const lower = label.toLowerCase();

      if (lower === "kana" || lower === "english" || lower === "romaji") {
        continue;
      }

      currentLabel = label;
      currentRole = userLabels.has(lower) ? "user" : "partner";

      if (rest && JAPANESE_LINE_RE.test(rest)) {
        segments.push({
          role: currentRole,
          speakerLabel: currentLabel,
          text: rest,
          lineNumber: i + 1,
        });
      }
      continue;
    }

    // Skip horizontal rules and parenthetical meta notes
    if (/^[-*_]{3,}$/.test(line) || /^\*\(Note:/i.test(line)) continue;

    if (JAPANESE_LINE_RE.test(line)) {
      segments.push({
        role: currentRole,
        speakerLabel: currentLabel,
        text: line,
        lineNumber: i + 1,
      });
    }
  }

  return { segments, correctionPhrases };
}

export async function analyzeConversation(
  markdown: string,
  index: VaultIndex,
  tokenizer: JapaneseTokenizer,
  options?: ConversationParseOptions,
): Promise<ConversationAnalysisResult> {
  const { segments, correctionPhrases } = extractConversationSegments(markdown, options);

  const matchMap = new Map<string, ConversationMatch>();
  const unknownMap = new Map<string, UnknownWordCandidate>();

  for (const seg of segments) {
    const direction: CardDirection = seg.role === "user" ? "prod" : "rec";
    const tokens = await tokenizer.tokenize(seg.text);

    for (const tok of tokens) {
      const matched = matchTokenInVault(tok, index);

      if (matched) {
        const key = `${direction}::${matched.note.path}`;
        const existing = matchMap.get(key);
        const flagged =
          direction === "prod" &&
          correctionPhrases.some(
            (p) => p.includes(tok.surface) || p.includes(tok.lemma),
          );

        if (existing) {
          existing.occurrences++;
          if (!existing.surfaceForms.includes(tok.surface)) {
            existing.surfaceForms.push(tok.surface);
          }
          if (existing.sampleQuotes.length < 3 && !existing.sampleQuotes.includes(seg.text)) {
            existing.sampleQuotes.push(seg.text);
          }
          if (flagged) existing.flaggedInCorrections = true;
        } else {
          matchMap.set(key, {
            note: matched.note,
            direction,
            occurrences: 1,
            surfaceForms: [tok.surface],
            sampleQuotes: [seg.text],
            flaggedInCorrections: flagged,
          });
        }
      } else if (tok.isContentWord) {
        const unkKey = tok.lemma;
        const existingUnk = unknownMap.get(unkKey);
        if (existingUnk) {
          existingUnk.count++;
        } else {
          const kanjiInfo = evaluateKanjiKnowledge(tok.lemma, index);
          unknownMap.set(unkKey, {
            lemma: tok.lemma,
            reading: tok.reading,
            pos: tok.pos,
            count: 1,
            freqRank: options?.freqRankMap?.get(tok.lemma),
            sampleQuote: seg.text,
            isFreeWin: kanjiInfo.isFreeWin,
          });
        }
      }
    }
  }

  const allMatches = Array.from(matchMap.values());
  const producedMatches = allMatches
    .filter((m) => m.direction === "prod")
    .sort((a, b) => b.occurrences - a.occurrences);
  const recognizedMatches = allMatches
    .filter((m) => m.direction === "rec")
    .sort((a, b) => b.occurrences - a.occurrences);

  const unknownWords = Array.from(unknownMap.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    const rA = a.freqRank ?? 999_999;
    const rB = b.freqRank ?? 999_999;
    return rA - rB;
  });

  return {
    segments,
    producedMatches,
    recognizedMatches,
    unknownWords: unknownWords.slice(0, 100),
    correctionPhrases,
    tokenizerName: tokenizer.name,
  };
}
