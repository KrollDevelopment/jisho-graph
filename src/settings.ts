import { Notice, PluginSettingTab, Setting, type App } from "obsidian";
import type JishoGraphPlugin from "./main";
import { LLM_PRESETS, fetchAvailableModels } from "./obsidian/llmClient";
import {
  BUILTIN_REMOTE_DATASETS,
  nextCustomDatasetId,
} from "./core/frequency/datasetBuilder";

export class JishoGraphSettingTab extends PluginSettingTab {
  plugin: JishoGraphPlugin;
  private rescanTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(app: App, plugin: JishoGraphPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  private scheduleRescan(): void {
    if (this.rescanTimer) clearTimeout(this.rescanTimer);
    this.rescanTimer = setTimeout(() => {
      this.rescanTimer = null;
      void this.plugin.rescanVault();
    }, 400);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Jisho Graph Settings" });

    // === 1. Vault Structure ===
    containerEl.createEl("h3", { text: "Vault Structure & Conventions" });

    new Setting(containerEl)
      .setName("Japanese root folder")
      .setDesc(
        'Vault-relative folder containing your Japanese notes (e.g. "Japanese" or "Knowledge and Wisdom Compendia/Languages/Japanese"). Leave empty to scan the entire vault.',
      )
      .addText((text) =>
        text
          .setPlaceholder("Japanese")
          .setValue(this.plugin.settings.japaneseRoot)
          .onChange(async (value) => {
            this.plugin.settings.japaneseRoot = value.trim();
            await this.plugin.saveSettings();
            this.scheduleRescan();
          }),
      );

    new Setting(containerEl)
      .setName("Wikilink path prefix override")
      .setDesc(
        "Optional path prefix when generating full-path aliased wikilinks (defaults to Japanese root folder).",
      )
      .addText((text) =>
        text
          .setPlaceholder("Leave empty to use Japanese root")
          .setValue(this.plugin.settings.wikilinkPrefix)
          .onChange(async (value) => {
            this.plugin.settings.wikilinkPrefix = value.trim();
            await this.plugin.saveSettings();
          }),
      );

    // === 2. Spaced Repetition (FSRS) ===
    containerEl.createEl("h3", { text: "Spaced Repetition (Dual-Direction FSRS)" });

    new Setting(containerEl)
      .setName("Target retention")
      .setDesc("FSRS desired recall probability between 0.70 and 0.99 (default: 0.90).")
      .addText((text) =>
        text
          .setValue(String(this.plugin.settings.srs.desiredRetention))
          .onChange(async (value) => {
            const parsed = Number.parseFloat(value);
            if (Number.isFinite(parsed) && parsed >= 0.7 && parsed <= 0.99) {
              this.plugin.settings.srs.desiredRetention = parsed;
              await this.plugin.saveSettings();
            }
          }),
      );

    new Setting(containerEl)
      .setName("Daily new cards limit")
      .setDesc("Maximum new cards added per study session.")
      .addText((text) =>
        text
          .setValue(String(this.plugin.settings.srs.dailyNewLimit))
          .onChange(async (value) => {
            const n = Number.parseInt(value, 10);
            if (Number.isFinite(n) && n >= 0) {
              this.plugin.settings.srs.dailyNewLimit = n;
              await this.plugin.saveSettings();
            }
          }),
      );

    new Setting(containerEl)
      .setName("Daily review cards limit")
      .setDesc("Maximum due review cards queued per study session.")
      .addText((text) =>
        text
          .setValue(String(this.plugin.settings.srs.dailyReviewLimit))
          .onChange(async (value) => {
            const n = Number.parseInt(value, 10);
            if (Number.isFinite(n) && n >= 1) {
              this.plugin.settings.srs.dailyReviewLimit = n;
              await this.plugin.saveSettings();
            }
          }),
      );

    new Setting(containerEl)
      .setName("Enable Japanese TTS audio on reveal")
      .setDesc("Use the device's built-in ja-JP Web Speech voice when revealing cards.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.srs.enableAudioTts)
          .onChange(async (value) => {
            this.plugin.settings.srs.enableAudioTts = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Show romaji on card reveal")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.srs.showRomajiOnReveal)
          .onChange(async (value) => {
            this.plugin.settings.srs.showRomajiOnReveal = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Show kana hint on Recognition front")
      .setDesc("Display kana reading below kanji before revealing on JP → EN cards.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.srs.showFuriganaOnRecFront)
          .onChange(async (value) => {
            this.plugin.settings.srs.showFuriganaOnRecFront = value;
            await this.plugin.saveSettings();
          }),
      );

    // === 3. Frequency & JLPT Datasets ===
    containerEl.createEl("h3", { text: "JLPT & Frequency CSV Datasets" });

    if (this.plugin.settings.frequencyDatasets.length > 0) {
      new Setting(containerEl)
        .setName("Active default dataset")
        .setDesc(
          "Used by Recognition Parser, Conversation Parser, Difficulty Scorer, and as the initial Frequency Grid list.",
        )
        .addDropdown((dropdown) => {
          for (const ds of this.plugin.settings.frequencyDatasets) {
            dropdown.addOption(ds.id, ds.name);
          }
          const validActive = this.plugin.settings.frequencyDatasets.some(
            (d) => d.id === this.plugin.settings.activeDatasetId,
          )
            ? this.plugin.settings.activeDatasetId
            : this.plugin.settings.frequencyDatasets[0]!.id;
          dropdown.setValue(validActive).onChange(async (value) => {
            this.plugin.settings.activeDatasetId = value;
            await this.plugin.saveSettings();
          });
        });
    }

    for (const builtin of BUILTIN_REMOTE_DATASETS) {
      const existing = this.plugin.settings.frequencyDatasets.find(
        (d) => d.id === builtin.id,
      );
      const installed =
        Boolean(existing) &&
        Boolean(this.app.vault.getAbstractFileByPath(existing!.path));

      new Setting(containerEl)
        .setName(builtin.name)
        .setDesc(`${builtin.description} Source: ${builtin.sourceLabel}`)
        .addButton((btn) =>
          btn
            .setButtonText(installed ? "Re-download CSV" : "Download to Vault")
            .setCta()
            .onClick(async () => {
              btn.setDisabled(true);
              btn.setButtonText("Downloading...");
              try {
                const res = await this.plugin.downloadDataset(builtin.id, (status) => {
                  btn.setButtonText(status);
                });
                new Notice(
                  `Jisho Graph: Saved ${res.entryCount} entries to ${res.path}`,
                );
                this.display();
              } catch (err) {
                new Notice(
                  `Dataset download failed: ${err instanceof Error ? err.message : String(err)}`,
                );
                btn.setDisabled(false);
                btn.setButtonText("Retry Download");
              }
            }),
        );
    }

    for (let idx = 0; idx < this.plugin.settings.frequencyDatasets.length; idx++) {
      const ds = this.plugin.settings.frequencyDatasets[idx]!;
      new Setting(containerEl)
        .setName(`Dataset: ${ds.name}`)
        .setDesc(
          `ID: ${ds.id} · Columns: word="${ds.wordCol}", kana="${ds.kanaCol}", meaning="${ds.meaningCol}"${ds.jlptCol ? `, jlpt="${ds.jlptCol}"` : ""}`,
        )
        .addText((text) =>
          text
            .setPlaceholder("Japanese/Datasets/list.csv")
            .setValue(ds.path)
            .onChange(async (value) => {
              ds.path = value.trim();
              await this.plugin.saveSettings();
            }),
        )
        .addExtraButton((btn) =>
          btn
            .setIcon("trash")
            .setTooltip("Remove dataset")
            .onClick(async () => {
              if (this.plugin.settings.frequencyDatasets.length <= 1) {
                new Notice("Keep at least one dataset entry configured.");
                return;
              }
              this.plugin.settings.frequencyDatasets.splice(idx, 1);
              if (this.plugin.settings.activeDatasetId === ds.id) {
                this.plugin.settings.activeDatasetId =
                  this.plugin.settings.frequencyDatasets[0]?.id ?? "";
              }
              await this.plugin.saveSettings();
              this.display();
            }),
        );
    }

    new Setting(containerEl)
      .setName("Add custom CSV dataset")
      .setDesc(
        "Adds a custom frequency or JLPT CSV entry (expected columns: rank, word, kana, meaning, optional jlpt).",
      )
      .addButton((btn) =>
        btn.setButtonText("+ Add Custom Dataset").onClick(async () => {
          const { id, num } = nextCustomDatasetId(
            this.plugin.settings.frequencyDatasets,
          );
          const root = this.plugin.settings.japaneseRoot.replace(/\/+$/, "");
          const prefix = root ? `${root}/Datasets` : "Datasets";
          this.plugin.settings.frequencyDatasets.push({
            id,
            name: `Custom List ${num}`,
            path: `${prefix}/custom_${num}.csv`,
            rankCol: "rank",
            wordCol: "word",
            kanaCol: "kana",
            meaningCol: "meaning",
            jlptCol: "jlpt",
            limit: 5000,
          });
          await this.plugin.saveSettings();
          this.display();
        }),
      );

    // === 4. Offline Japanese Morphological Analyzer (Kuromoji IPADIC) ===
    containerEl.createEl("h3", { text: "Japanese NLP / Morphological Lemmatizer" });

    const dictSetting = new Setting(containerEl)
      .setName("Kuromoji IPADIC Dictionary")
      .setDesc(
        "Enables accurate verb/adjective lemmatization (e.g. 話してください → 話す) offline on desktop and mobile (~16 MB one-time download into plugin folder).",
      );

    void this.plugin.dataManager.isDictionaryInstalled().then((installed) => {
      dictSetting.addButton((btn) =>
        btn
          .setButtonText(installed ? "Re-download IPADIC" : "Download IPADIC (~16 MB)")
          .setCta()
          .onClick(async () => {
            btn.setDisabled(true);
            btn.setButtonText("Downloading...");
            try {
              await this.plugin.dataManager.downloadDictionary(
                this.plugin.settings.nlp.dictBaseUrl,
                (done, total, file) => {
                  btn.setButtonText(`Downloading ${done}/${total} (${file})`);
                },
              );
              new Notice("Jisho Graph: Kuromoji IPADIC dictionary installed!");
              this.display();
            } catch (err) {
              new Notice(
                `Dictionary download failed: ${err instanceof Error ? err.message : String(err)}`,
              );
              btn.setDisabled(false);
              btn.setButtonText("Retry Download");
            }
          }),
      );
    });

    new Setting(containerEl)
      .setName("Dictionary download base URL")
      .setDesc("Source directory hosting the 12 IPADIC .dat.gz files.")
      .addText((text) =>
        text
          .setValue(this.plugin.settings.nlp.dictBaseUrl)
          .onChange(async (value) => {
            this.plugin.settings.nlp.dictBaseUrl = value.trim();
            await this.plugin.saveSettings();
          }),
      );

    // === 5. Local LLM (oMLX / OpenAI-Compatible) ===
    containerEl.createEl("h3", { text: "Local LLM Integration (oMLX / OpenAI-Compatible)" });

    new Setting(containerEl)
      .setName("Enable direct local LLM button")
      .setDesc("Allows sending generated prompts directly to oMLX, Ollama, or LM Studio in addition to Copy to Clipboard.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.llm.enabled)
          .onChange(async (value) => {
            this.plugin.settings.llm.enabled = value;
            await this.plugin.saveSettings();
          }),
      );

    const presetSetting = new Setting(containerEl)
      .setName("Endpoint presets")
      .setDesc("Quickly switch between oMLX (port 8000), Ollama (11434), or LM Studio (1234).");
    for (const preset of LLM_PRESETS) {
      presetSetting.addButton((btn) =>
        btn.setButtonText(preset.label).onClick(async () => {
          this.plugin.settings.llm.baseUrl = preset.baseUrl;
          await this.plugin.saveSettings();
          this.display();
        }),
      );
    }

    new Setting(containerEl)
      .setName("OpenAI-compatible Base URL")
      .setDesc("Defaults to oMLX at http://localhost:8000/v1.")
      .addText((text) =>
        text
          .setPlaceholder("http://localhost:8000/v1")
          .setValue(this.plugin.settings.llm.baseUrl)
          .onChange(async (value) => {
            this.plugin.settings.llm.baseUrl = value.trim();
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Model ID")
      .setDesc("Leave blank to auto-select the first loaded model from /v1/models.")
      .addText((text) =>
        text
          .setPlaceholder("auto-detect")
          .setValue(this.plugin.settings.llm.model)
          .onChange(async (value) => {
            this.plugin.settings.llm.model = value.trim();
            await this.plugin.saveSettings();
          }),
      )
      .addButton((btn) =>
        btn.setButtonText("Test & Detect").onClick(async () => {
          try {
            const models = await fetchAvailableModels(this.plugin.settings.llm);
            if (models.length === 0) {
              new Notice("Connected, but no models returned by /v1/models.");
            } else {
              this.plugin.settings.llm.model = models[0]!;
              await this.plugin.saveSettings();
              new Notice(`Connected! Detected models: ${models.join(", ")}`);
              this.display();
            }
          } catch (err) {
            new Notice(
              `Connection failed: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }),
      );

    new Setting(containerEl)
      .setName("Prompt templates folder")
      .setDesc(
        "Optional vault folder for custom prompt overrides (conversation.md, nihongo_connecto.md, graded_story.md).",
      )
      .addText((text) =>
        text
          .setPlaceholder("Japanese/Prompts")
          .setValue(this.plugin.settings.llm.promptTemplatesFolder)
          .onChange(async (value) => {
            this.plugin.settings.llm.promptTemplatesFolder = value.trim();
            await this.plugin.saveSettings();
          }),
      );
  }
}
