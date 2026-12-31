import {
  Component,
  MarkdownRenderer,
  MarkdownView,
  Notice,
  Plugin,
  TFile,
  type WorkspaceLeaf,
} from "obsidian";
import {
  DEFAULT_SETTINGS,
  type CardDirection,
  type FrequencyDatasetConfig,
  type FrequencyEntry,
  type GraphGroupingMode,
  type JishoNote,
  type JishoPluginSettings,
  type LintIssue,
  type RevlogEntry,
  type SrsRatingName,
} from "./core/types";
import {
  deriveStatusFromTracks,
  serializeSrsTrack,
} from "./core/schema/frontmatter";
import {
  applyConversationReview,
  reviewTrack,
} from "./core/srs/fsrsEngine";
import { computeStudyCounts, type StudyMode } from "./core/srs/queueBuilder";
import {
  buildFrequencyEntryMap,
  buildFrequencyRankMap,
  parseFrequencyCsv,
} from "./core/frequency/csvParser";
import { serializeStudyFilter } from "./core/navigation/viewState";
import { VaultScanner } from "./obsidian/vaultScanner";
import {
  applyBatchLintFixes,
  applyFrontmatterPatch,
  applyLintFix,
} from "./obsidian/frontmatterWriter";
import {
  createStudyNote,
  createStudyNoteWithStatus,
  type CreateStudyNoteInput,
} from "./obsidian/noteCreator";
import { PluginDataManager } from "./obsidian/dictManager";
import { downloadBuiltinDataset } from "./obsidian/datasetDownloader";
import type { BuiltinDatasetKind } from "./core/frequency/datasetBuilder";
import { runChatCompletion } from "./obsidian/llmClient";
import { JishoGraphSettingTab } from "./settings";
import type {
  ConversationUpdateItem,
  JishoPluginBridge,
  PromptModalPrefill,
  QuickCreatePrefill,
  StudyLaunchFilter,
  TextAnalyzerTab,
} from "./ui/context";
import {
  JishoDashboardItemView,
  JishoFrequencyItemView,
  JishoHealthGraphItemView,
  JishoLinterItemView,
  JishoStudyItemView,
  JishoTextAnalyzerItemView,
  VIEW_TYPE_DASHBOARD,
  VIEW_TYPE_FREQUENCY,
  VIEW_TYPE_HEALTH_GRAPH,
  VIEW_TYPE_LINTER,
  VIEW_TYPE_STUDY,
  VIEW_TYPE_TEXT_ANALYZER,
} from "./ui/views/ObsidianViews";
import {
  JishoPromptObsidianModal,
  JishoQuickCreateObsidianModal,
} from "./ui/modals/ObsidianModals";
import { createGridCodeblockProcessor } from "./ui/codeblocks/gridCodeblock";
import { createHealthCodeblockProcessor } from "./ui/codeblocks/healthCodeblock";

export default class JishoGraphPlugin extends Plugin {
  settings: JishoPluginSettings = structuredClone(DEFAULT_SETTINGS);
  scanner!: VaultScanner;
  dataManager!: PluginDataManager;
  private statusBarEl: HTMLElement | null = null;
  private bridge!: JishoPluginBridge;
  private lastActiveMarkdownFile: TFile | null = null;

  override async onload(): Promise<void> {
    await this.loadSettings();

    this.scanner = new VaultScanner(this.app, () => this.settings);
    this.dataManager = new PluginDataManager(this.app, this.manifest.id);
    this.bridge = this.createBridge();

    // Register custom views
    this.registerView(
      VIEW_TYPE_DASHBOARD,
      (leaf) => new JishoDashboardItemView(leaf, this.bridge),
    );
    this.registerView(
      VIEW_TYPE_STUDY,
      (leaf) => new JishoStudyItemView(leaf, this.bridge),
    );
    this.registerView(
      VIEW_TYPE_FREQUENCY,
      (leaf) => new JishoFrequencyItemView(leaf, this.bridge),
    );
    this.registerView(
      VIEW_TYPE_HEALTH_GRAPH,
      (leaf) => new JishoHealthGraphItemView(leaf, this.bridge),
    );
    this.registerView(
      VIEW_TYPE_LINTER,
      (leaf) => new JishoLinterItemView(leaf, this.bridge),
    );
    this.registerView(
      VIEW_TYPE_TEXT_ANALYZER,
      (leaf) => new JishoTextAnalyzerItemView(leaf, this.bridge),
    );

    // Live Markdown codeblocks: ```jisho-grid``` and ```jisho-health```
    this.registerMarkdownCodeBlockProcessor(
      "jisho-grid",
      createGridCodeblockProcessor(this.bridge),
    );
    this.registerMarkdownCodeBlockProcessor(
      "jisho-health",
      createHealthCodeblockProcessor(this.bridge),
    );

    // Ribbon & Status Bar
    this.addRibbonIcon("languages", "Open Jisho Graph Dashboard", () => {
      void this.activateView(VIEW_TYPE_DASHBOARD);
    });

    this.statusBarEl = this.addStatusBarItem();
    this.statusBarEl.addClass("mod-clickable");
    this.statusBarEl.addEventListener("click", () => {
      void this.activateView(VIEW_TYPE_DASHBOARD);
    });

    this.scanner.onChange(() => this.updateStatusBar());

    // Commands
    this.registerCommands();
    this.addSettingTab(new JishoGraphSettingTab(this.app, this));

    // Wait for layout & metadata cache readiness before initial vault scan
    this.app.workspace.onLayoutReady(() => {
      const current = this.app.workspace.getActiveFile();
      if (current && current.extension === "md") {
        this.lastActiveMarkdownFile = current;
      }
      void this.rescanVault();
    });

    // Track last focused Markdown file so "Load Active Note" works even from custom ItemViews
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if (leaf?.view instanceof MarkdownView && leaf.view.file?.extension === "md") {
          this.lastActiveMarkdownFile = leaf.view.file;
        }
      }),
    );
    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          this.lastActiveMarkdownFile = file;
        }
      }),
    );

    // Coalesced incremental vault synchronization
    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          this.scanner.scheduleFileScan(file);
        }
      }),
    );
    this.registerEvent(
      this.app.vault.on("create", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          this.scanner.scheduleFileScan(file);
        }
      }),
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          if (this.lastActiveMarkdownFile?.path === file.path) {
            this.lastActiveMarkdownFile = null;
          }
          this.scanner.scheduleDelete(file.path);
        }
      }),
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (file instanceof TFile && file.extension === "md") {
          this.scanner.scheduleRename(file, oldPath);
        }
      }),
    );
  }

  override onunload(): void {
    this.scanner?.dispose();
  }

  private registerCommands(): void {
    this.addCommand({
      id: "open-dashboard",
      name: "Open Jisho Graph Dashboard",
      callback: () => void this.activateView(VIEW_TYPE_DASHBOARD),
    });

    this.addCommand({
      id: "study-mixed",
      name: "Start SRS Study Session (Mixed Rec + Prod)",
      callback: () => void this.bridge.openStudyView("mixed"),
    });

    this.addCommand({
      id: "study-rec",
      name: "Start Recognition Study (JP → EN)",
      callback: () => void this.bridge.openStudyView("rec_only"),
    });

    this.addCommand({
      id: "study-prod",
      name: "Start Production Study (EN → JP)",
      callback: () => void this.bridge.openStudyView("prod_only"),
    });

    this.addCommand({
      id: "study-asymmetric-gap",
      name: "Drill Asymmetric Recall Gaps (Rec >> Prod)",
      callback: () => void this.bridge.openStudyView("asymmetric_gap"),
    });

    this.addCommand({
      id: "open-frequency-grid",
      name: "Open Visual Vocabulary Frequency Grid",
      callback: () => void this.activateView(VIEW_TYPE_FREQUENCY),
    });

    this.addCommand({
      id: "open-health-graph",
      name: "Open Japanese Knowledge Health Map",
      callback: () => void this.bridge.openHealthGraphView("subject_folders"),
    });

    this.addCommand({
      id: "open-linter",
      name: "Open Vault Linter & Frontmatter Repair",
      callback: () => void this.activateView(VIEW_TYPE_LINTER),
    });

    this.addCommand({
      id: "analyze-recognition",
      name: "Parse Recognition Text (Videos / Articles / Books) to Update Notes",
      callback: () => void this.bridge.openTextAnalyzerView("recognition"),
    });

    this.addCommand({
      id: "analyze-conversation",
      name: "Parse Conversation Text to Update Review Dates",
      callback: () => void this.bridge.openTextAnalyzerView("conversation"),
    });

    this.addCommand({
      id: "analyze-coverage",
      name: "Analyze Text / Subtitle Difficulty & % Known",
      callback: () => void this.bridge.openTextAnalyzerView("coverage"),
    });

    this.addCommand({
      id: "open-prompt-generator",
      name: "Generate LLM Study Prompt (Conversation / Connecto / Story)",
      callback: () => this.bridge.openPromptModal({ tab: "conversation" }),
    });

    this.addCommand({
      id: "connecto-active-note",
      name: "Generate Nihongo Connecto Prompt for Active Note",
      callback: () => {
        const active = this.app.workspace.getActiveFile();
        const note = active ? this.scanner.index.getByPath(active.path) : undefined;
        this.bridge.openPromptModal({
          tab: "nihongo_connecto",
          jp: note?.primaryJp ?? active?.basename ?? "",
          kana: note?.kana ?? "",
          romaji: note?.romaji ?? "",
          meaning: note?.meaning ?? "",
          excludePath: note?.path,
        });
      },
    });

    this.addCommand({
      id: "quick-create-note",
      name: "Create Convention-Compliant Japanese Note",
      callback: () => this.bridge.openQuickCreateModal(),
    });

    this.addCommand({
      id: "rescan-vault",
      name: "Rescan Japanese Vault Index",
      callback: async () => {
        await this.rescanVault();
        new Notice(
          `Jisho Graph indexed ${this.scanner.index.getStudyNotes().length} study notes.`,
        );
      },
    });
  }

  async rescanVault(): Promise<void> {
    await this.scanner.scanAll();
    this.updateStatusBar();
  }

  private updateStatusBar(): void {
    if (!this.statusBarEl) return;
    const vocab = this.scanner.index.getVocabCount();
    const kanji = this.scanner.index.getKanjiNoteCount();
    const counts = computeStudyCounts(
      this.scanner.index.getStudyNotes(),
      this.settings.srs,
    );
    const due = counts.dueRec + counts.dueProd;
    this.statusBarEl.setText(`辞書: ${vocab}v · ${kanji}漢 · ${due} due`);
  }

  private async activateView(
    viewType: string,
    state?: Record<string, unknown>,
  ): Promise<WorkspaceLeaf> {
    const leaf = this.app.workspace.getLeaf(false);
    if (leaf.view.getViewType() === viewType && state === undefined) {
      await this.app.workspace.revealLeaf(leaf);
      return leaf;
    }
    await leaf.setViewState({
      type: viewType,
      state: state ?? {},
      active: true,
    });
    await this.app.workspace.revealLeaf(leaf);
    return leaf;
  }

  private createBridge(): JishoPluginBridge {
    return {
      getSettings: () => this.settings,
      getIndex: () => this.scanner.index,
      onIndexChange: (cb) => this.scanner.onChange(cb),

      openNote: async (path, split = false) => {
        const file = this.scanner.getFileByPath(path);
        if (!file) {
          new Notice(`Note not found: ${path}`);
          return;
        }
        const leaf = this.app.workspace.getLeaf(split ? "split" : false);
        await leaf.openFile(file, { active: true });
      },

      openStudyView: async (
        initialMode: StudyMode = "mixed",
        filter?: StudyLaunchFilter,
      ) => {
        const serializedFilter = serializeStudyFilter(filter);
        await this.activateView(VIEW_TYPE_STUDY, {
          mode: initialMode,
          ...(serializedFilter ? { filter: serializedFilter } : {}),
        });
      },

      openFrequencyView: async () => {
        await this.activateView(VIEW_TYPE_FREQUENCY);
      },

      openHealthGraphView: async (initialGrouping: GraphGroupingMode = "subject_folders") => {
        await this.activateView(VIEW_TYPE_HEALTH_GRAPH, {
          grouping: initialGrouping,
        });
      },

      openLinterView: async () => {
        await this.activateView(VIEW_TYPE_LINTER);
      },

      openTextAnalyzerView: async (tab: TextAnalyzerTab = "recognition") => {
        await this.activateView(VIEW_TYPE_TEXT_ANALYZER, { tab });
      },

      openPromptModal: (prefill?: PromptModalPrefill) => {
        new JishoPromptObsidianModal(this.app, this.bridge, prefill).open();
      },

      openQuickCreateModal: (prefill?: QuickCreatePrefill) => {
        new JishoQuickCreateObsidianModal(this.app, this.bridge, prefill).open();
      },

      openSettingsTab: () => {
        const appWithSetting = this.app as unknown as {
          setting?: { open: () => void; openTabById: (id: string) => void };
        };
        appWithSetting.setting?.open();
        appWithSetting.setting?.openTabById(this.manifest.id);
      },

      renderMarkdown: async (markdown, container, sourcePath) => {
        const comp = new Component();
        comp.load();
        await MarkdownRenderer.render(this.app, markdown, container, sourcePath, comp);
        return () => comp.unload();
      },

      recordCardReview: async (
        note: JishoNote,
        direction: CardDirection,
        rating: SrsRatingName,
        durationMs?: number,
      ) => {
        const file = this.scanner.getFileByPath(note.path);
        if (!file) return;

        // Always read freshest indexed note to prevent stale snapshots on re-queued cards
        const latestNote = this.scanner.index.getByPath(note.path) ?? note;
        const now = new Date();
        const prevTrack = direction === "rec" ? latestNote.rec : latestNote.prod;
        const outcome = reviewTrack(prevTrack, rating, this.settings.srs, now);

        const nextRec = direction === "rec" ? outcome.track : latestNote.rec;
        const nextProd = direction === "prod" ? outcome.track : latestNote.prod;
        const nextStatus = deriveStatusFromTracks(latestNote.status, nextRec, nextProd);

        const patch: Record<string, unknown> = {
          ...serializeSrsTrack(direction, outcome.track),
          jg_status: nextStatus,
        };
        if (!latestNote.rawFrontmatter.jg_type && latestNote.type) {
          patch.jg_type = latestNote.type;
        }

        await this.scanner.withSuspendedEvents(async () => {
          await applyFrontmatterPatch(this.app, file, patch);
          await this.dataManager.appendRevlog({
            ts: now.toISOString(),
            path: latestNote.path,
            jp: latestNote.primaryJp,
            direction,
            rating,
            prevInterval: outcome.prevInterval,
            nextInterval: outcome.nextInterval,
            stability: outcome.track.stability,
            difficulty: outcome.track.difficulty,
            durationMs,
          });
        });
        await this.scanner.scanFile(file);
      },

      loadRevlog: () => this.dataManager.loadRevlog(),

      speakJapanese: (text: string) => {
        if (!text.trim() || typeof window === "undefined" || !("speechSynthesis" in window)) {
          return;
        }
        try {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = "ja-JP";
          window.speechSynthesis.speak(utterance);
        } catch {
          // Ignore TTS errors on platforms without Japanese voices
        }
      },

      getTopicNotes: () => this.scanner.getTopicNotes(),
      getConnectedPaths: (topicPath) => this.scanner.getConnectedPaths(topicPath),

      applyFix: async (issue: LintIssue) => {
        try {
          await this.scanner.withSuspendedEvents(async () => {
            await applyLintFix(this.app, issue);
          });
        } finally {
          await this.rescanVault();
        }
      },

      applyBatchFixes: async (issues, onProgress) => {
        try {
          return await this.scanner.withSuspendedEvents(async () => {
            return applyBatchLintFixes(this.app, issues, onProgress);
          });
        } finally {
          await this.rescanVault();
        }
      },

      loadFrequencyDataset: async (datasetId?: string) => {
        const id = datasetId || this.settings.activeDatasetId;
        let config: FrequencyDatasetConfig | null =
          this.settings.frequencyDatasets.find((d) => d.id === id) ??
          this.settings.frequencyDatasets[0] ??
          null;

        if (!config) {
          return { config: null, entries: [], error: "No frequency dataset configured." };
        }

        let file = this.app.vault.getAbstractFileByPath(config.path);
        // If no explicit dataset was requested and the active default doesn't exist on disk,
        // fall back to the first configured dataset whose CSV file is present in the vault.
        if (!(file instanceof TFile) && !datasetId) {
          for (const candidate of this.settings.frequencyDatasets) {
            const candidateFile = this.app.vault.getAbstractFileByPath(candidate.path);
            if (candidateFile instanceof TFile) {
              config = candidate;
              file = candidateFile;
              break;
            }
          }
        }

        if (!(file instanceof TFile)) {
          return {
            config,
            entries: [],
            error: `Dataset file not found in vault: "${config.path}". Check the path in Jisho Graph Settings.`,
          };
        }

        const csvText = await this.app.vault.cachedRead(file);
        const entries: FrequencyEntry[] = parseFrequencyCsv(csvText, config);
        return { config, entries };
      },

      getFrequencyRankMap: async () => {
        const loaded = await this.bridge.loadFrequencyDataset();
        return buildFrequencyRankMap(loaded.entries);
      },

      getFrequencyEntryMap: async () => {
        const loaded = await this.bridge.loadFrequencyDataset();
        return buildFrequencyEntryMap(loaded.entries);
      },

      downloadBuiltinDataset: (kind, onProgress) =>
        this.downloadDataset(kind, onProgress),

      createNote: async (input: CreateStudyNoteInput) => {
        const file = await createStudyNote(this.app, this.settings, input);
        await this.scanner.scanFile(file);
        return file.path;
      },

      createNotesBatch: async (inputs: CreateStudyNoteInput[]) => {
        const createdPaths: string[] = [];
        let skippedCount = 0;
        if (inputs.length === 0) {
          return { createdPaths, skippedCount };
        }

        try {
          await this.scanner.withSuspendedEvents(async () => {
            for (const input of inputs) {
              const { file, created } = await createStudyNoteWithStatus(
                this.app,
                this.settings,
                input,
              );
              if (created) createdPaths.push(file.path);
              else skippedCount++;
            }
          });
        } finally {
          await this.rescanVault();
        }

        return { createdPaths, skippedCount };
      },

      getActiveNoteText: async () => {
        const active = this.app.workspace.getActiveFile();
        let file: TFile | null = active && active.extension === "md" ? active : null;
        if (!file && this.lastActiveMarkdownFile) {
          const existing = this.app.vault.getAbstractFileByPath(
            this.lastActiveMarkdownFile.path,
          );
          if (existing instanceof TFile && existing.extension === "md") {
            file = existing;
          }
        }
        if (!file) return null;
        const text = await this.app.vault.read(file);
        return { path: file.path, text };
      },

      getTokenizer: () => this.dataManager.getTokenizer(this.settings.nlp.useKuromoji),
      isDictionaryInstalled: () => this.dataManager.isDictionaryInstalled(),

      applyConversationUpdates: async (items: ConversationUpdateItem[]) => {
        const now = new Date();
        // Group updates by note path so notes appearing in both User (prod) and AI (rec)
        // merge into one atomic frontmatter patch with no stale-cache conflict.
        const grouped = new Map<string, ConversationUpdateItem[]>();
        for (const item of items) {
          const list = grouped.get(item.note.path);
          if (list) list.push(item);
          else grouped.set(item.note.path, [item]);
        }

        const revlogEntries: RevlogEntry[] = [];
        const updatedTracks: Array<{ path: string; direction: CardDirection }> = [];
        const errors: string[] = [];
        let updatedCount = 0;

        try {
          await this.scanner.withSuspendedEvents(async () => {
            try {
              for (const [notePath, noteItems] of grouped) {
                const file = this.scanner.getFileByPath(notePath);
                if (!file) {
                  errors.push(`${notePath}: File not found`);
                  continue;
                }

                const latestNote = this.scanner.index.getByPath(notePath) ?? noteItems[0]!.note;
                let nextRec = latestNote.rec;
                let nextProd = latestNote.prod;
                const patch: Record<string, unknown> = {};
                const noteRevlogEntries: RevlogEntry[] = [];
                const noteTracks: Array<{ path: string; direction: CardDirection }> = [];

                for (const item of noteItems) {
                  const prevTrack = item.direction === "rec" ? nextRec : nextProd;
                  const outcome = applyConversationReview(
                    prevTrack,
                    item.direction,
                    item.mode,
                    this.settings.srs,
                    now,
                  );
                  if (item.direction === "rec") nextRec = outcome.track;
                  else nextProd = outcome.track;

                  Object.assign(patch, serializeSrsTrack(item.direction, outcome.track));
                  noteTracks.push({ path: notePath, direction: item.direction });
                  noteRevlogEntries.push({
                    ts: now.toISOString(),
                    path: latestNote.path,
                    jp: latestNote.primaryJp,
                    direction: item.direction,
                    rating: outcome.track.lastResult ?? "passive_seen",
                    prevInterval: outcome.prevInterval,
                    nextInterval: outcome.nextInterval,
                    stability: outcome.track.stability,
                    difficulty: outcome.track.difficulty,
                  });
                }

                patch.jg_status = deriveStatusFromTracks(latestNote.status, nextRec, nextProd);
                if (!latestNote.rawFrontmatter.jg_type && latestNote.type) {
                  patch.jg_type = latestNote.type;
                }

                try {
                  await applyFrontmatterPatch(this.app, file, patch);
                  revlogEntries.push(...noteRevlogEntries);
                  updatedTracks.push(...noteTracks);
                  updatedCount += noteRevlogEntries.length;
                } catch (err) {
                  errors.push(
                    `${notePath}: ${err instanceof Error ? err.message : String(err)}`,
                  );
                }
              }
            } finally {
              if (revlogEntries.length > 0) {
                try {
                  await this.dataManager.appendRevlogBatch(revlogEntries);
                } catch (err) {
                  errors.push(
                    `revlog: ${err instanceof Error ? err.message : String(err)}`,
                  );
                }
              }
            }
          });
        } finally {
          await this.rescanVault();
        }
        return {
          updatedCount,
          updatedTracks,
          failed: errors.length,
          errors,
        };
      },

      loadCustomPromptTemplate: async (templateId: string) => {
        const folder = this.settings.llm.promptTemplatesFolder.replace(/\/+$/, "");
        if (!folder) return null;
        const candidates = [
          `${folder}/jisho_${templateId}.md`,
          `${folder}/${templateId}.md`,
        ];
        for (const path of candidates) {
          const file = this.app.vault.getAbstractFileByPath(path);
          if (file instanceof TFile) {
            const content = await this.app.vault.cachedRead(file);
            // Only treat as override if it contains template placeholders ({{...}})
            if (/\{\{\w+\}\}/.test(content)) {
              return content;
            }
          }
        }
        return null;
      },

      runLocalLlm: (prompt, systemPrompt) =>
        runChatCompletion(this.settings.llm, prompt, systemPrompt),

      notify: (message: string) => {
        new Notice(message);
      },
    };
  }

  async downloadDataset(
    kind: BuiltinDatasetKind,
    onProgress?: (status: string) => void,
  ) {
    const res = await downloadBuiltinDataset(
      this.app,
      this.settings,
      kind,
      onProgress,
    );
    await this.saveSettings();
    return res;
  }

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) as Partial<JishoPluginSettings> | null;
    this.settings = {
      ...structuredClone(DEFAULT_SETTINGS),
      ...saved,
      srs: { ...DEFAULT_SETTINGS.srs, ...(saved?.srs ?? {}) },
      llm: { ...DEFAULT_SETTINGS.llm, ...(saved?.llm ?? {}) },
      nlp: { ...DEFAULT_SETTINGS.nlp, ...(saved?.nlp ?? {}) },
      folderMappings: saved?.folderMappings ?? structuredClone(DEFAULT_SETTINGS.folderMappings),
      frequencyDatasets:
        saved?.frequencyDatasets ?? structuredClone(DEFAULT_SETTINGS.frequencyDatasets),
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
