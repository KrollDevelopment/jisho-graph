import { MarkdownRenderChild, type MarkdownPostProcessorContext } from "obsidian";
import { mount, unmount } from "svelte";
import type { JishoPluginBridge } from "../context";
import type {
  GraphGroupingMode,
  GraphLayoutMode,
  HealthLens,
  KnowledgeGraphNode,
} from "../../core/types";
import {
  buildKnowledgeGraph,
  type TopicConnectionInfo,
} from "../../core/graph/graphBuilder";
import { computeKnowledgeGraphLayout } from "../../core/graph/layoutEngine";
import { hasKanji } from "../../core/schema/filenameParser";
import KnowledgeGraphCanvas from "../components/KnowledgeGraphCanvas.svelte";

interface HealthBlockOptions {
  grouping: GraphGroupingMode;
  lens: HealthLens;
  layout: GraphLayoutMode;
  dataset?: string;
  height: number;
  includeMissing: boolean;
  includeEdges: boolean;
}

function parseGroupingAlias(val: string): GraphGroupingMode | null {
  const lower = val.trim().toLowerCase();
  switch (lower) {
    case "folders":
    case "folder":
    case "subject_folders":
      return "subject_folders";
    case "topics":
    case "topic":
    case "subject_topics":
      return "subject_topics";
    case "tags":
    case "tag":
    case "subject_tags":
      return "subject_tags";
    case "jlpt":
      return "jlpt";
    case "frequency":
    case "freq":
      return "frequency";
    case "ai_embeddings":
      return "ai_embeddings";
    case "ai_classifier":
      return "ai_classifier";
    default:
      return null;
  }
}

function parseHealthBlockOptions(source: string): HealthBlockOptions {
  const opts: HealthBlockOptions = {
    grouping: "subject_folders",
    lens: "overall",
    layout: "constellation",
    height: 360,
    includeMissing: true,
    includeEdges: true,
  };
  let explicitLayout = false;

  for (const line of source.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();

    if (key === "grouping" || key === "group") {
      const parsed = parseGroupingAlias(val);
      if (parsed) opts.grouping = parsed;
    } else if (
      key === "lens" &&
      (val === "overall" || val === "rec" || val === "prod" || val === "gap")
    ) {
      opts.lens = val;
    } else if (key === "layout" && (val === "constellation" || val === "radial")) {
      opts.layout = val;
      explicitLayout = true;
    } else if (key === "dataset") {
      opts.dataset = val;
    } else if (key === "height") {
      const h = Number.parseInt(val, 10);
      if (Number.isFinite(h) && h >= 180 && h <= 900) opts.height = h;
    } else if (key === "missing") {
      opts.includeMissing = val.toLowerCase() !== "false";
    } else if (key === "edges") {
      opts.includeEdges = val.toLowerCase() !== "false";
    }
  }

  if (!explicitLayout && (opts.grouping === "jlpt" || opts.grouping === "frequency")) {
    opts.layout = "radial";
  }

  return opts;
}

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
        datasetId =
          settings.frequencyDatasets.find((d) => d.id === "jlpt-all" || Boolean(d.jlptCol))
            ?.id;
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
