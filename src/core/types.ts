export type JishoNoteType =
  | "vocab"
  | "kanji"
  | "radical"
  | "grammar"
  | "kana"
  | "phrase";

export type JishoStatus =
  | "to_learn"
  | "learning"
  | "familiar"
  | "known"
  | "suspended";

export type JlptLevel = "N5" | "N4" | "N3" | "N2" | "N1";

export type CardDirection = "rec" | "prod";

export type SrsStateName = "new" | "learning" | "review" | "relearning";

export type SrsRatingName = "again" | "hard" | "good" | "easy";

export type SrsResultName = SrsRatingName | "passive_seen" | "passive_used";

export interface SrsTrack {
  state: SrsStateName;
  due: string;
  last?: string;
  interval: number;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  learningStep?: number;
  lastResult?: SrsResultName;
}

export interface JishoNote {
  /** Vault-relative path, e.g. "Japanese/Vocabulary/Nouns/kotoshi - 今年.md" */
  path: string;
  /** Path relative to configured Japanese root, e.g. "Vocabulary/Nouns/kotoshi - 今年.md" */
  relPath: string;
  /** Filename without final .md */
  basename: string;
  /** Full filename with extension (captures anomalies like ".md.md") */
  filename: string;
  /** Subfolder relative to Japanese root, e.g. "Vocabulary/Nouns" */
  folder: string;

  type: JishoNoteType | null;
  subtype: string | null;
  jp: string[];
  primaryJp: string;
  kana: string;
  romaji: string;
  meaning: string;
  kanaOnly: boolean;
  status: JishoStatus;
  jlpt?: JlptLevel;
  freqRank?: number;
  pitch?: string;

  /** Kanji-specific metadata */
  kun: string[];
  on: string[];
  radicals: string[];

  /** Dual-direction FSRS tracks */
  rec?: SrsTrack;
  prod?: SrsTrack;

  /** Vault metadata & graph state */
  tags: string[];
  rawFrontmatter: Record<string, unknown>;
  hasFrontmatter: boolean;
  firstBodyLine: string;
  bodyText: string;
  outgoingLinks: string[];
  incomingLinks: string[];
  kanjiChars: string[];
}

export interface FolderMapping {
  folder: string;
  type: JishoNoteType;
  subtype?: string;
  defaultStatus?: JishoStatus;
}

export interface FrequencyDatasetConfig {
  id: string;
  name: string;
  /** Vault-relative path to CSV file */
  path: string;
  rankCol: string;
  wordCol: string;
  kanaCol: string;
  meaningCol: string;
  jlptCol?: string;
  furiganaCol?: string;
  sentenceJpCol?: string;
  sentenceEnCol?: string;
  explanationCol?: string;
  limit?: number;
}

export interface SrsSettings {
  desiredRetention: number;
  maximumInterval: number;
  enableFuzz: boolean;
  dailyNewLimit: number;
  dailyReviewLimit: number;
  enableAudioTts: boolean;
  showRomajiOnReveal: boolean;
  showFuriganaOnRecFront: boolean;
  /** Minimum recognition stability (days) before surfacing in Asymmetric Gap deck */
  asymmetricGapThresholdDays: number;
}

export interface LlmSettings {
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature: number;
  promptTemplatesFolder: string;
}

export interface NlpSettings {
  useKuromoji: boolean;
  dictBaseUrl: string;
  excludeStopwords: boolean;
}

export interface JishoPluginSettings {
  japaneseRoot: string;
  /** Optional prefix used when generating full-path wikilinks (defaults to japaneseRoot) */
  wikilinkPrefix: string;
  folderMappings: FolderMapping[];
  frequencyDatasets: FrequencyDatasetConfig[];
  activeDatasetId: string;
  srs: SrsSettings;
  llm: LlmSettings;
  nlp: NlpSettings;
}

export type LintSeverity = "error" | "warning" | "info";
export type LintCategory = "frontmatter" | "naming" | "graph";

export type LintFix =
  | {
      kind: "frontmatter";
      set: Record<string, unknown>;
      remove?: string[];
      description: string;
    }
  | {
      kind: "rename";
      newPath: string;
      description: string;
    }
  | {
      kind: "append_body";
      text: string;
      description: string;
    };

export interface LintIssue {
  id: string;
  ruleId: string;
  severity: LintSeverity;
  category: LintCategory;
  filePath: string;
  relPath: string;
  message: string;
  details?: string;
  fix?: LintFix;
}

export interface FrequencyEntry {
  rank: number;
  word: string;
  kana: string;
  meaning: string;
  jlpt?: JlptLevel;
  furigana?: string;
  sentenceJp?: string;
  sentenceEn?: string;
  explanation?: string;
}

export type MasteryTier =
  | "missing"
  | "to_learn"
  | "learning"
  | "rec_only"
  | "mastered"
  | "overdue";

export interface FrequencyMatch {
  entry: FrequencyEntry;
  known: boolean;
  note?: JishoNote;
  matchType?: "exact_jp" | "exact_kana" | "romaji_fallback";
  tier: MasteryTier;
  isFreeWin: boolean;
  knownKanjiCount: number;
  totalKanjiCount: number;
}

export interface MorphToken {
  surface: string;
  lemma: string;
  reading: string;
  pos: string;
  posDetail?: string;
  isContentWord: boolean;
}

export type SpeakerRole = "user" | "partner" | "unknown";

export interface ConversationSegment {
  role: SpeakerRole;
  speakerLabel: string;
  text: string;
  lineNumber: number;
}

export interface ConversationMatch {
  note: JishoNote;
  direction: CardDirection;
  occurrences: number;
  surfaceForms: string[];
  sampleQuotes: string[];
  flaggedInCorrections: boolean;
}

export interface UnknownWordCandidate {
  lemma: string;
  reading: string;
  pos: string;
  count: number;
  freqRank?: number;
  sampleQuote?: string;
  isFreeWin: boolean;
}

export interface RecognitionMatch {
  note: JishoNote;
  occurrences: number;
  surfaceForms: string[];
  sampleQuotes: string[];
}

export interface SuggestedVocabCandidate extends UnknownWordCandidate {
  posDetail?: string;
  suggestedSubtype: string;
  surfaceForms: string[];
  meaning?: string;
  knownKanjiCount: number;
  totalKanjiCount: number;
  priorityScore: number;
  reasons: string[];
}

export interface SuggestedKanjiCandidate {
  kanji: string;
  occurrences: number;
  wordsInText: string[];
  sampleQuote?: string;
}

export interface RecognitionAnalysisResult {
  sentenceCount: number;
  contentTokens: number;
  knownContentTokens: number;
  coveragePct: number;
  matchedNotes: RecognitionMatch[];
  matchedKanjiNotes: RecognitionMatch[];
  suggestedVocab: SuggestedVocabCandidate[];
  suggestedKanji: SuggestedKanjiCandidate[];
  tokenizerName: string;
}

export interface CoverageSegment {
  surface: string;
  lemma: string;
  reading: string;
  isContentWord: boolean;
  tier: MasteryTier | "ignored";
  notePath?: string;
  meaning?: string;
}

export interface CoverageReport {
  totalTokens: number;
  contentTokens: number;
  knownContentTokens: number;
  tokenCoveragePct: number;

  uniqueContentLemmas: number;
  knownUniqueLemmas: number;
  uniqueCoveragePct: number;

  uniqueKanjiCount: number;
  knownKanjiCount: number;
  kanjiCoveragePct: number;

  tierTokenCounts: Record<MasteryTier, number>;
  ratingLabel: "Extensive" | "i+1 Sweet Spot" | "Intensive" | "Stretch";
  wordsToReach95: number;
  topUnknownWords: UnknownWordCandidate[];
  annotatedSegments: CoverageSegment[];
}

export interface RevlogEntry {
  ts: string;
  path: string;
  jp: string;
  direction: CardDirection;
  rating: SrsResultName;
  prevInterval: number;
  nextInterval: number;
  stability: number;
  difficulty: number;
  durationMs?: number;
}

export interface StudyQueueItem {
  note: JishoNote;
  direction: CardDirection;
  isNew: boolean;
  isOverdue: boolean;
  dueDate?: string;
  priority: number;
}

export type HealthLens = "overall" | "rec" | "prod" | "gap";

export type GraphGroupingMode =
  | "subject_folders"
  | "subject_topics"
  | "subject_tags"
  | "jlpt"
  | "frequency"
  | "ai_embeddings"
  | "ai_classifier";

export type GraphLayoutMode = "constellation" | "radial";

export type HealthBand =
  | "radiant"
  | "healthy"
  | "fading"
  | "dim"
  | "unlearned"
  | "missing";

export interface NodeHealthMetrics {
  /** Normalized visual brightness / health in [0, 1] */
  score: number;
  /** Glow halo intensity in [0, 1] */
  glow: number;
  recScore: number;
  prodScore: number;
  recRetrievability: number;
  prodRetrievability: number;
  daysSinceRefresh: number | null;
  isOverdue: boolean;
  band: HealthBand;
  colorHex: string;
}

export interface KnowledgeGraphCluster {
  id: string;
  label: string;
  order: number;
  avgHealth: number;
  knownCount: number;
  radiantCount: number;
  healthyCount: number;
  fadingCount: number;
  dimCount: number;
  unlearnedCount: number;
  missingCount: number;
  totalCount: number;
  /** Vault paths of study notes in this cluster (used for Study-from-Cluster) */
  studyNotePaths: string[];
  /** Optional topic note path when grouped by Topic/MOC */
  topicPath?: string;
}

export interface KnowledgeGraphNode {
  id: string;
  clusterId: string;
  label: string;
  kana: string;
  meaning: string;
  noteType: JishoNoteType | "missing";
  status: JishoStatus | "missing";
  note?: JishoNote;
  frequencyEntry?: FrequencyEntry;
  jlpt?: JlptLevel;
  freqRank?: number;
  isFreeWin: boolean;
  health: NodeHealthMetrics;
  /** Importance weight for subtle node sizing (1..2.2) */
  weight: number;
}

export type KnowledgeGraphEdgeKind = "wikilink" | "kanji";

export interface KnowledgeGraphEdge {
  source: string;
  target: string;
  kind: KnowledgeGraphEdgeKind;
}

export interface KnowledgeGraphData {
  grouping: GraphGroupingMode;
  lens: HealthLens;
  clusters: KnowledgeGraphCluster[];
  nodes: KnowledgeGraphNode[];
  edges: KnowledgeGraphEdge[];
  overallHealth: number;
  bandCounts: Record<HealthBand, number>;
  /** Informational banner (e.g., for AI stub providers or missing JLPT CSV) */
  notice?: string;
}

export const DEFAULT_FOLDER_MAPPINGS: FolderMapping[] = [
  { folder: "Vocabulary/Kanji/Radicals", type: "radical" },
  { folder: "Vocabulary/Kanji", type: "kanji" },
  { folder: "Vocabulary/Nouns", type: "vocab", subtype: "noun" },
  { folder: "Vocabulary/Verbs", type: "vocab", subtype: "verb" },
  { folder: "Vocabulary/Adjectives", type: "vocab", subtype: "adjective" },
  { folder: "Vocabulary/Adverbs", type: "vocab", subtype: "adverb" },
  { folder: "Vocabulary/Essential Phrases", type: "phrase", subtype: "phrase" },
  { folder: "Vocabulary/Colloquialisms", type: "vocab", subtype: "colloquialism" },
  { folder: "Vocabulary/Particles", type: "vocab", subtype: "particle" },
  { folder: "Vocabulary/Conjunctions", type: "vocab", subtype: "conjunction" },
  { folder: "Vocabulary/Interjections", type: "vocab", subtype: "interjection" },
  { folder: "Vocabulary/Pronoun", type: "vocab", subtype: "pronoun" },
  { folder: "Vocabulary/Onamatopea", type: "vocab", subtype: "onomatopoeia" },
  { folder: "Vocabulary/Appropriations", type: "vocab", subtype: "loanword" },
  { folder: "Vocabulary/To Learn", type: "vocab", defaultStatus: "to_learn" },
  { folder: "Grammar", type: "grammar", subtype: "grammar" },
  { folder: "Kana", type: "kana", subtype: "kana" },
];

export const DEFAULT_SETTINGS: JishoPluginSettings = {
  japaneseRoot: "Japanese",
  wikilinkPrefix: "",
  folderMappings: DEFAULT_FOLDER_MAPPINGS,
  frequencyDatasets: [
    {
      id: "netflix-1k",
      name: "Netflix Top 1,000",
      path: "Japanese/Scripts/netflix_frequency.csv",
      rankCol: "Ranking",
      wordCol: "JP",
      kanaCol: "Pronounciation",
      meaningCol: "EN",
      furiganaCol: "JP Furigana",
      sentenceJpCol: "Sentence JP",
      sentenceEnCol: "Sentence EN",
      explanationCol: "Explanation",
      limit: 1000,
    },
  ],
  activeDatasetId: "netflix-1k",
  srs: {
    desiredRetention: 0.9,
    maximumInterval: 36500,
    enableFuzz: true,
    dailyNewLimit: 20,
    dailyReviewLimit: 150,
    enableAudioTts: true,
    showRomajiOnReveal: true,
    showFuriganaOnRecFront: false,
    asymmetricGapThresholdDays: 7,
  },
  llm: {
    enabled: true,
    baseUrl: "http://localhost:8000/v1",
    model: "",
    apiKey: "",
    temperature: 0.6,
    promptTemplatesFolder: "Japanese/Prompts",
  },
  nlp: {
    useKuromoji: true,
    dictBaseUrl: "https://cdn.jsdelivr.net/npm/kuromoji@0.1.2/dict",
    excludeStopwords: true,
  },
};
