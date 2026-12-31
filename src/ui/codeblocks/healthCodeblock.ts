import { MarkdownRenderChild, type MarkdownPostProcessorContext } from "obsidian";
import { mount, unmount } from "svelte";
import type { JishoPluginBridge } from "../context";
import type { KnowledgeGraphNode } from "../../core/types";
import {
  buildKnowledgeGraph,
  type TopicConnectionInfo,
} from "../../core/graph/graphBuilder";
import {
  parseHealthBlockOptions,
  type HealthBlockOptions,
} from "../../core/graph/healthBlockOptions";
import { computeKnowledgeGraphLayout } from "../../core/graph/layoutEngine";
import { findPreferredJlptDataset } from "../../core/frequency/datasetBuilder";
import { hasKanji } from "../../core/schema/filenameParser";
import KnowledgeGraphCanvas from "../components/KnowledgeGraphCanvas.svelte";

class JishoHealthRenderChild extends MarkdownRenderChild {
  private bridge: JishoPluginBridge;
  private options: HealthBlockOptions;
  private mounted: Record<string, unknown> | null = null;
  private unsub: (() => void) | null = null;
  private renderSeq = 0;
  private unloaded = false;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    containerEl: HTMLElement,
    bridge: JishoPluginBridge,
    options: HealthBlockOptions,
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
      }, 200);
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
    const needsDataset =
      this.options.grouping === "jlpt" || this.options.grouping === "frequency";

    let datasetEntries;
    if (needsDataset) {
      const settings = this.bridge.getSettings();
      let datasetId = this.options.dataset;
      if (!datasetId && this.options.grouping === "jlpt") {
        datasetId = findPreferredJlptDataset(settings.frequencyDatasets)?.id;
      }
      if (datasetId || this.options.grouping === "frequency") {
        const loaded = await this.bridge.loadFrequencyDataset(datasetId);
        datasetEntries = loaded.entries;
      }
    }

    if (this.unloaded || seq !== this.renderSeq) {
      return;
    }

    if (this.mounted) {
      void unmount(this.mounted);
      this.mounted = null;
    }
    this.containerEl.empty();

    let topicConnections: TopicConnectionInfo[] | undefined;
    if (this.options.grouping === "subject_topics") {
      topicConnections = this.bridge.getTopicNotes().map((t) => ({
        path: t.path,
        title: t.title,
        connectedPaths: this.bridge.getConnectedPaths(t.path),
      }));
    }

    const data = buildKnowledgeGraph(this.bridge.getIndex(), {
      grouping: this.options.grouping,
      lens: this.options.lens,
      srsSettings: this.bridge.getSettings().srs,
      now: new Date(),
      includeMissing: this.options.includeMissing,
      includeWikilinks: this.options.includeEdges,
      includeKanjiLinks: this.options.includeEdges,
      topicConnections,
      datasetEntries,
    });
    const layout = computeKnowledgeGraphLayout(data, this.options.layout);

    const header = this.containerEl.createDiv({ cls: "jg-row" });
    header.style.justifyContent = "space-between";
    header.style.marginBottom = "8px";
    header.createEl("strong", {
      text: `Knowledge Health Map · ${Math.round(data.overallHealth * 100)}% (${data.nodes.length} nodes)`,
    });
    const openBtn = header.createEl("button", {
      cls: "jg-btn jg-btn-sm",
      text: "Open Full Map",
    });
    openBtn.addEventListener("click", () => {
      void this.bridge.openHealthGraphView(this.options.grouping);
    });

    if (data.notice) {
      const noticeEl = this.containerEl.createDiv({ cls: "jg-muted" });
      noticeEl.style.marginBottom = "6px";
      noticeEl.setText(data.notice);
    }

    const mountTarget = this.containerEl.createDiv();
    this.mounted = mount(KnowledgeGraphCanvas, {
      target: mountTarget,
      props: {
        data,
        layout,
        height: this.options.height,
        compact: true,
        onSelectNode: (node: KnowledgeGraphNode | null) => {
          if (!node) return;
          if (node.note) {
            void this.bridge.openNote(node.note.path);
          } else {
            this.bridge.openQuickCreateModal({
              type: "vocab",
              jp: node.label,
              kana: node.kana || node.label,
              meaning: node.meaning,
              kanaOnly: !hasKanji(node.label),
              status: "to_learn",
              freqRank: node.freqRank,
              exampleSentenceJp: node.frequencyEntry?.sentenceJp,
              exampleSentenceEn: node.frequencyEntry?.sentenceEn,
            });
          }
        },
      },
    });
  }
}

export function createHealthCodeblockProcessor(bridge: JishoPluginBridge) {
  return (source: string, el: HTMLElement, _ctx: MarkdownPostProcessorContext) => {
    const opts = parseHealthBlockOptions(source);
    _ctx.addChild(new JishoHealthRenderChild(el, bridge, opts));
  };
}
