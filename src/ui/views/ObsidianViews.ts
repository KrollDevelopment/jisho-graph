import { ItemView, type WorkspaceLeaf } from "obsidian";
import { mount, unmount } from "svelte";
import type {
  JishoPluginBridge,
  StudyLaunchFilter,
  TextAnalyzerTab,
} from "../context";
import type { GraphGroupingMode } from "../../core/types";
import type { StudyMode } from "../../core/srs/queueBuilder";
import DashboardView from "./DashboardView.svelte";
import StudyView from "./StudyView.svelte";
import FrequencyGridView from "./FrequencyGridView.svelte";
import HealthGraphView from "./HealthGraphView.svelte";
import LinterView from "./LinterView.svelte";
import TextAnalyzerView from "./TextAnalyzerView.svelte";

export const VIEW_TYPE_DASHBOARD = "jisho-graph-dashboard";
export const VIEW_TYPE_STUDY = "jisho-graph-study";
export const VIEW_TYPE_FREQUENCY = "jisho-graph-frequency";
export const VIEW_TYPE_HEALTH_GRAPH = "jisho-graph-health-graph";
export const VIEW_TYPE_LINTER = "jisho-graph-linter";
export const VIEW_TYPE_TEXT_ANALYZER = "jisho-graph-text-analyzer";

abstract class BaseSvelteView extends ItemView {
  protected bridge: JishoPluginBridge;
  protected component: Record<string, unknown> | null = null;

  constructor(leaf: WorkspaceLeaf, bridge: JishoPluginBridge) {
    super(leaf);
    this.bridge = bridge;
  }

  protected unmountComponent(): void {
    if (this.component) {
      void unmount(this.component);
      this.component = null;
    }
  }

  override async onClose(): Promise<void> {
    this.unmountComponent();
  }
}

export class JishoDashboardItemView extends BaseSvelteView {
  override getViewType(): string {
    return VIEW_TYPE_DASHBOARD;
  }
  override getDisplayText(): string {
    return "Jisho Graph Dashboard";
  }
  override getIcon(): string {
    return "languages";
  }
  override async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.component = mount(DashboardView, {
      target: this.contentEl,
      props: { bridge: this.bridge },
    });
  }
}

export class JishoStudyItemView extends BaseSvelteView {
  private initialMode: StudyMode = "mixed";
  private initialFilter: StudyLaunchFilter | undefined;

  override getViewType(): string {
    return VIEW_TYPE_STUDY;
  }
  override getDisplayText(): string {
    return "Jisho Study (FSRS)";
  }
  override getIcon(): string {
    return "graduation-cap";
  }
  setInitialMode(mode: StudyMode, filter?: StudyLaunchFilter): void {
    this.initialMode = mode;
    this.initialFilter = filter;
    if (this.component) {
      this.unmountComponent();
      void this.onOpen();
    }
  }
  override async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.component = mount(StudyView, {
      target: this.contentEl,
      props: {
        bridge: this.bridge,
        initialMode: this.initialMode,
        initialFilter: this.initialFilter,
        isViewActive: () =>
          this.app.workspace.getActiveViewOfType(JishoStudyItemView) === this,
      },
    });
  }
}

export class JishoHealthGraphItemView extends BaseSvelteView {
  private initialGrouping: GraphGroupingMode = "subject_folders";

  override getViewType(): string {
    return VIEW_TYPE_HEALTH_GRAPH;
  }
  override getDisplayText(): string {
    return "Knowledge Health Map";
  }
  override getIcon(): string {
    return "sparkles";
  }
  setInitialGrouping(grouping: GraphGroupingMode): void {
    this.initialGrouping = grouping;
    if (this.component) {
      this.unmountComponent();
      void this.onOpen();
    }
  }
  override async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.component = mount(HealthGraphView, {
      target: this.contentEl,
      props: {
        bridge: this.bridge,
        initialGrouping: this.initialGrouping,
      },
    });
  }
}

export class JishoFrequencyItemView extends BaseSvelteView {
  override getViewType(): string {
    return VIEW_TYPE_FREQUENCY;
  }
  override getDisplayText(): string {
    return "Vocabulary Frequency Grid";
  }
  override getIcon(): string {
    return "grid";
  }
  override async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.component = mount(FrequencyGridView, {
      target: this.contentEl,
      props: { bridge: this.bridge },
    });
  }
}

export class JishoLinterItemView extends BaseSvelteView {
  override getViewType(): string {
    return VIEW_TYPE_LINTER;
  }
  override getDisplayText(): string {
    return "Jisho Vault Linter";
  }
  override getIcon(): string {
    return "check-circle";
  }
  override async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.component = mount(LinterView, {
      target: this.contentEl,
      props: { bridge: this.bridge },
    });
  }
}

export class JishoTextAnalyzerItemView extends BaseSvelteView {
  private initialTab: TextAnalyzerTab = "recognition";

  override getViewType(): string {
    return VIEW_TYPE_TEXT_ANALYZER;
  }
  override getDisplayText(): string {
    return "Japanese Text Analyzer";
  }
  override getIcon(): string {
    return "file-search";
  }
  setInitialTab(tab: TextAnalyzerTab): void {
    this.initialTab = tab;
    if (this.component) {
      this.unmountComponent();
      void this.onOpen();
    }
  }
  override async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.component = mount(TextAnalyzerView, {
      target: this.contentEl,
      props: { bridge: this.bridge, initialTab: this.initialTab },
    });
  }
}
