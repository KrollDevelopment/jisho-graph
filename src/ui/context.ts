import type {
  CardDirection,
  FrequencyDatasetConfig,
  FrequencyEntry,
  GraphGroupingMode,
  JishoNote,
  JishoNoteType,
  JishoPluginSettings,
  JishoStatus,
  LintIssue,
  RevlogEntry,
  SrsRatingName,
} from "../core/types";
import type { VaultIndex } from "../core/index/vaultIndex";
import type { StudyMode } from "../core/srs/queueBuilder";
import type { PassiveUpdateMode } from "../core/srs/fsrsEngine";
import type { JapaneseTokenizer } from "../core/nlp/tokenizer";
import type { BatchFixResult } from "../obsidian/frontmatterWriter";
import type { CreateStudyNoteInput } from "../obsidian/noteCreator";
import type { BuiltinDatasetKind } from "../core/frequency/datasetBuilder";
import type { DatasetDownloadResult } from "../obsidian/datasetDownloader";

export type GridColorMode = "presence" | "mastery" | "prod_gap";

export type TextAnalyzerTab = "recognition" | "conversation" | "coverage";

export interface StudyLaunchFilter {
  /** Restrict study deck to an explicit set of note paths (e.g. a graph cluster) */
  paths?: Set<string>;
  /** Human-readable badge shown in StudyView (e.g. "JLPT N5" or "Verbs") */
  label?: string;
  /** Optional topic note path */
  topicPath?: string;
  /** Allow reviewing cards that are already studied and not yet due */
  includeNotDue?: boolean;
}

export interface BatchCreateNotesResult {
  createdPaths: string[];
  skippedCount: number;
}

export interface QuickCreatePrefill {
  type?: JishoNoteType;
  subtype?: string;
  jp?: string;
  kana?: string;
  romaji?: string;
  meaning?: string;
  kanaOnly?: boolean;
  status?: JishoStatus;
  freqRank?: number;
  exampleSentenceJp?: string;
  exampleSentenceEn?: string;
}

export interface PromptModalPrefill {
  tab?: "conversation" | "nihongo_connecto" | "graded_story";
  jp?: string;
  kana?: string;
  romaji?: string;
  meaning?: string;
  excludePath?: string;
  topic?: string;
}

export interface ConversationUpdateItem {
  note: JishoNote;
  direction: CardDirection;
  mode: PassiveUpdateMode;
}

export interface JishoPluginBridge {
  getSettings(): JishoPluginSettings;
  getIndex(): VaultIndex;
  onIndexChange(cb: () => void): () => void;

  // Navigation & Views
  openNote(path: string, split?: boolean): Promise<void>;
  openStudyView(initialMode?: StudyMode, filter?: StudyLaunchFilter): Promise<void>;
  openFrequencyView(): Promise<void>;
  openHealthGraphView(initialGrouping?: GraphGroupingMode): Promise<void>;
  openLinterView(): Promise<void>;
  openTextAnalyzerView(tab?: TextAnalyzerTab): Promise<void>;
  openPromptModal(prefill?: PromptModalPrefill): void;
  openQuickCreateModal(prefill?: QuickCreatePrefill): void;
  openSettingsTab(): void;

  // Markdown rendering inside Svelte views (returns cleanup disposer for Component lifecycle)
  renderMarkdown(markdown: string, container: HTMLElement, sourcePath: string): Promise<() => void>;

  // SRS Actions
  recordCardReview(
    note: JishoNote,
    direction: CardDirection,
    rating: SrsRatingName,
    durationMs?: number,
  ): Promise<void>;
  loadRevlog(): Promise<RevlogEntry[]>;
  speakJapanese(text: string): void;

  // Topic & Graph helpers
  getTopicNotes(): Array<{ path: string; title: string; linkedStudyCount: number }>;
  getConnectedPaths(topicPath: string): Set<string>;

  // Linter Actions
  applyFix(issue: LintIssue): Promise<void>;
  applyBatchFixes(
    issues: LintIssue[],
    onProgress?: (done: number, total: number) => void,
  ): Promise<BatchFixResult>;

  // Frequency Datasets
  loadFrequencyDataset(datasetId?: string): Promise<{
    config: FrequencyDatasetConfig | null;
    entries: FrequencyEntry[];
    error?: string;
  }>;
  getFrequencyRankMap(): Promise<Map<string, number>>;
  getFrequencyEntryMap(): Promise<Map<string, FrequencyEntry>>;
  downloadBuiltinDataset(
    kind: BuiltinDatasetKind,
    onProgress?: (status: string) => void,
  ): Promise<DatasetDownloadResult>;

  // Note creation
  createNote(input: CreateStudyNoteInput): Promise<string>;
  createNotesBatch(inputs: CreateStudyNoteInput[]): Promise<BatchCreateNotesResult>;

  // NLP & Conversation / Coverage
  getActiveNoteText(): Promise<{ path: string; text: string } | null>;
  getTokenizer(): Promise<JapaneseTokenizer>;
  isDictionaryInstalled(): Promise<boolean>;
  applyConversationUpdates(items: ConversationUpdateItem[]): Promise<number>;

  // Prompt templates & Local LLM (oMLX / OpenAI-compatible)
  loadCustomPromptTemplate(templateId: string): Promise<string | null>;
  runLocalLlm(prompt: string, systemPrompt?: string): Promise<string>;
  notify(message: string): void;
}
