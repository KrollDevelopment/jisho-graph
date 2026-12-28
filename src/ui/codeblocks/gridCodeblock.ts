import { MarkdownRenderChild, type MarkdownPostProcessorContext } from "obsidian";
import { mount, unmount } from "svelte";
import type { GridColorMode, JishoPluginBridge } from "../context";
import type { FrequencyMatch } from "../../core/types";
import { analyzeCorpusAgainstVault } from "../../core/frequency/corpusMatcher";
import { hasKanji } from "../../core/schema/filenameParser";
import MasteryGrid from "../components/MasteryGrid.svelte";

interface GridBlockOptions {
  dataset?: string;
  mode: GridColorMode;
  cols: number;
  limit?: number;
}

function parseBlockOptions(source: string): GridBlockOptions {
  const opts: GridBlockOptions = {
    mode: "mastery",
    cols: 40,
  };
  for (const line of source.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (key === "dataset") opts.dataset = val;
    else if (key === "mode" && (val === "presence" || val === "mastery" || val === "prod_gap")) {
      opts.mode = val;
    } else if (key === "cols" || key === "columns") {
      const n = Number.parseInt(val, 10);
      if (Number.isFinite(n) && n >= 5 && n <= 100) opts.cols = n;
    } else if (key === "limit") {
      const n = Number.parseInt(val, 10);
      if (Number.isFinite(n) && n > 0) opts.limit = n;
    }
  }
  return opts;
}

class JishoGridRenderChild extends MarkdownRenderChild {
  private bridge: JishoPluginBridge;
  private options: GridBlockOptions;
  private mounted: Record<string, unknown> | null = null;
  private unsub: (() => void) | null = null;
  private renderSeq = 0;
  private unloaded = false;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    containerEl: HTMLElement,
    bridge: JishoPluginBridge,
    options: GridBlockOptions,
  ) {
    super(containerEl);
    this.bridge = bridge;
    this.options = options;
  }

  override onload(): void {
    this.unloaded = false;
    void this.render();
    this.unsub = this.bridge.onIndexChange(() => {
      if (this.unloaded) return;
      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        if (!this.unloaded) void this.render();
      }, 150);
    });
  }

  override onunload(): void {
    this.unloaded = true;
    this.renderSeq++;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.unsub?.();
    this.unsub = null;
    if (this.mounted) {
      void unmount(this.mounted);
      this.mounted = null;
    }
  }

  private async render(): Promise<void> {
    const seq = ++this.renderSeq;
    const loaded = await this.bridge.loadFrequencyDataset(this.options.dataset);

    // Guard against stale async completion or unmount during await
    if (this.unloaded || seq !== this.renderSeq) {
      return;
    }

    if (this.mounted) {
      void unmount(this.mounted);
      this.mounted = null;
    }
    this.containerEl.empty();

    if (loaded.error || loaded.entries.length === 0) {
      const msg = this.containerEl.createDiv({ cls: "jg-muted" });
      msg.setText(loaded.error ?? "No frequency entries found.");
      return;
    }

    const entries = this.options.limit
      ? loaded.entries.slice(0, this.options.limit)
      : loaded.entries;
    const analysis = analyzeCorpusAgainstVault(entries, this.bridge.getIndex(), new Date());

    const header = this.containerEl.createDiv({ cls: "jg-row" });
    header.style.marginBottom = "8px";
    header.createEl("strong", {
      text: `${loaded.config?.name ?? "Vocabulary Grid"}: ${analysis.knownCount}/${entries.length} known`,
    });

    const mountTarget = this.containerEl.createDiv();
    this.mounted = mount(MasteryGrid, {
      target: mountTarget,
      props: {
        matches: analysis.matches,
        colorMode: this.options.mode,
        columns: this.options.cols,
        onSelectMatch: (m: FrequencyMatch) => {
          if (m.note) {
            void this.bridge.openNote(m.note.path);
          } else {
            this.bridge.openQuickCreateModal({
              type: "vocab",
              jp: m.entry.word,
              kana: m.entry.kana || m.entry.word,
              meaning: m.entry.meaning,
              kanaOnly: !hasKanji(m.entry.word),
              status: "to_learn",
              freqRank: m.entry.rank,
              exampleSentenceJp: m.entry.sentenceJp,
              exampleSentenceEn: m.entry.sentenceEn,
            });
          }
        },
      },
    });
  }
}

export function createGridCodeblockProcessor(bridge: JishoPluginBridge) {
  return (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
    const opts = parseBlockOptions(source);
    ctx.addChild(new JishoGridRenderChild(el, bridge, opts));
  };
}
