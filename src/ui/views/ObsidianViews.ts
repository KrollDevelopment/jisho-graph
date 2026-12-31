import { ItemView, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import { mount, unmount } from "svelte";
import type { JishoPluginBridge } from "../context";
import {
  deserializeStudyFilter,
  frequencyViewStatesEqual,
  healthGraphViewStatesEqual,
  linterViewStatesEqual,
  normalizeFrequencyViewState,
  normalizeHealthGraphViewState,
  normalizeLinterViewState,
  normalizeStudyViewState,
  normalizeTextAnalyzerEphemeralState,
  normalizeTextAnalyzerViewState,
  studyViewStatesEqual,
  textAnalyzerViewStatesEqual,
  type FrequencyViewState,
  type HealthGraphViewState,
  type LinterViewState,
  type StudyViewState,
  type TextAnalyzerEphemeralState,
  type TextAnalyzerViewState,
} from "../../core/navigation/viewState";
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

abstract class BaseSvelteView<
  TState extends Record<string, unknown> = Record<string, unknown>,
> extends ItemView {
  protected bridge: JishoPluginBridge;
  protected component: Record<string, unknown> | null = null;
  protected viewState: TState;
  private isOpen = false;
  private hasAppliedState = false;
  private mountFallbackTimer: number | null = null;
  private pendingScrollTop: number | null = null;

  constructor(leaf: WorkspaceLeaf, bridge: JishoPluginBridge, initialState: TState) {
    super(leaf);
    this.bridge = bridge;
    // Enable Obsidian's native per-leaf navigation history (Back/Forward arrows & reusing this leaf)
    this.navigation = true;
    this.viewState = initialState;
  }

  protected abstract parseState(raw: unknown): TState;
  protected abstract statesEqual(a: TState, b: TState): boolean;
  protected abstract renderComponent(): Record<string, unknown>;

  protected updateLiveState(next: TState): void {
    this.viewState = next;
  }

  protected clearMountFallback(): void {
    if (this.mountFallbackTimer !== null) {
      window.clearTimeout(this.mountFallbackTimer);
      this.mountFallbackTimer = null;
    }
  }

  protected mountComponent(): void {
    this.clearMountFallback();
    this.unmountComponent();
    this.contentEl.empty();
    this.component = this.renderComponent();
    this.applyPendingScroll();
  }

  protected unmountComponent(): void {
    if (this.component) {
      void unmount(this.component);
      this.component = null;
    }
  }

  protected getScrollContainer(): HTMLElement | null {
    return (
      this.contentEl?.querySelector<HTMLElement>(".jg-root") ??
      this.contentEl ??
      null
    );
  }

  protected applyPendingScroll(): void {
    if (this.pendingScrollTop === null || !this.component) return;
    const target = this.pendingScrollTop;
    this.pendingScrollTop = null;
    window.requestAnimationFrame(() => {
      const scroller = this.isOpen ? this.getScrollContainer() : null;
      if (scroller) {
        scroller.scrollTop = target;
      }
    });
  }

  override async onOpen(): Promise<void> {
    this.isOpen = true;
    this.contentEl.empty();
    // Obsidian invokes setState() immediately after onOpen() during leaf.setViewState().
    // Deferring mount by one macrotask avoids double-mounting with default props when
    // setState() supplies the real state, while still mounting if opened via leaf.open().
    this.clearMountFallback();
    this.mountFallbackTimer = window.setTimeout(() => {
      this.mountFallbackTimer = null;
      if (this.isOpen && !this.component) {
        this.mountComponent();
      }
    }, 0);
  }

  override getState(): Record<string, unknown> {
    return { ...this.viewState };
  }

  override async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const nextState = this.parseState(state);
    const isFirstState = !this.hasAppliedState;
    const changed = !this.statesEqual(this.viewState, nextState);

    this.hasAppliedState = true;
    this.viewState = nextState;

    if (isFirstState || changed) {
      result.history = true;
      if (this.isOpen) {
        this.mountComponent();
      }
    } else if (this.isOpen && !this.component) {
      this.mountComponent();
    }

    await super.setState(state, result);
  }

  override getEphemeralState(): Record<string, unknown> {
    return {
      ...super.getEphemeralState(),
      scrollTop: this.getScrollContainer()?.scrollTop ?? 0,
    };
  }

  override setEphemeralState(state: unknown): void {
    super.setEphemeralState(state);
    if (state && typeof state === "object" && "scrollTop" in state) {
      const scrollTop = (state as { scrollTop?: unknown }).scrollTop;
      if (typeof scrollTop === "number" && Number.isFinite(scrollTop) && scrollTop >= 0) {
        this.pendingScrollTop = scrollTop;
        this.applyPendingScroll();
      }
    }
  }

  override async onClose(): Promise<void> {
    this.isOpen = false;
    this.clearMountFallback();
    this.unmountComponent();
  }
}

export class JishoDashboardItemView extends BaseSvelteView<Record<string, never>> {
  constructor(leaf: WorkspaceLeaf, bridge: JishoPluginBridge) {
    super(leaf, bridge, {});
  }

  override getViewType(): string {
    return VIEW_TYPE_DASHBOARD;
  }
  override getDisplayText(): string {
    return "Jisho Graph Dashboard";
  }
  override getIcon(): string {
    return "languages";
  }

  protected override parseState(): Record<string, never> {
    return {};
  }
  protected override statesEqual(): boolean {
    return true;
  }
  protected override renderComponent(): Record<string, unknown> {
    return mount(DashboardView, {
      target: this.contentEl,
      props: { bridge: this.bridge },
    });
  }
}

export class JishoStudyItemView extends BaseSvelteView<StudyViewState> {
  constructor(leaf: WorkspaceLeaf, bridge: JishoPluginBridge) {
    super(leaf, bridge, { mode: "mixed", includeNew: true });
  }

  override getViewType(): string {
    return VIEW_TYPE_STUDY;
  }
  override getDisplayText(): string {
    return "Jisho Study (FSRS)";
  }
  override getIcon(): string {
    return "graduation-cap";
  }

  protected override parseState(raw: unknown): StudyViewState {
    return normalizeStudyViewState(raw);
  }
  protected override statesEqual(a: StudyViewState, b: StudyViewState): boolean {
    return studyViewStatesEqual(a, b);
  }
  protected override renderComponent(): Record<string, unknown> {
    return mount(StudyView, {
      target: this.contentEl,
      props: {
        bridge: this.bridge,
        initialMode: this.viewState.mode,
        initialFilter: deserializeStudyFilter(this.viewState.filter),
        initialIncludeNew: this.viewState.includeNew ?? true,
        onStateChange: (next: StudyViewState) => {
          this.updateLiveState(normalizeStudyViewState(next));
        },
        isViewActive: () =>
          this.app.workspace.getActiveViewOfType(JishoStudyItemView) === this,
      },
    });
  }
}

export class JishoHealthGraphItemView extends BaseSvelteView<HealthGraphViewState> {
  constructor(leaf: WorkspaceLeaf, bridge: JishoPluginBridge) {
    super(leaf, bridge, { grouping: "subject_folders" });
  }

  override getViewType(): string {
    return VIEW_TYPE_HEALTH_GRAPH;
  }
  override getDisplayText(): string {
    return "Knowledge Health Map";
  }
  override getIcon(): string {
    return "sparkles";
  }

  protected override parseState(raw: unknown): HealthGraphViewState {
    return normalizeHealthGraphViewState(raw);
  }
  protected override statesEqual(
    a: HealthGraphViewState,
    b: HealthGraphViewState,
  ): boolean {
    return healthGraphViewStatesEqual(a, b);
  }
  protected override renderComponent(): Record<string, unknown> {
    return mount(HealthGraphView, {
      target: this.contentEl,
      props: {
        bridge: this.bridge,
        initialGrouping: this.viewState.grouping,
        initialState: this.viewState,
        onStateChange: (next: HealthGraphViewState) => {
          this.updateLiveState(normalizeHealthGraphViewState(next));
        },
      },
    });
  }
}

export class JishoFrequencyItemView extends BaseSvelteView<FrequencyViewState> {
  constructor(leaf: WorkspaceLeaf, bridge: JishoPluginBridge) {
    super(leaf, bridge, {});
  }

  override getViewType(): string {
    return VIEW_TYPE_FREQUENCY;
  }
  override getDisplayText(): string {
    return "Vocabulary Frequency Grid";
  }
  override getIcon(): string {
    return "grid";
  }

  protected override parseState(raw: unknown): FrequencyViewState {
    return normalizeFrequencyViewState(raw);
  }
  protected override statesEqual(a: FrequencyViewState, b: FrequencyViewState): boolean {
    return frequencyViewStatesEqual(a, b);
  }
  protected override renderComponent(): Record<string, unknown> {
    return mount(FrequencyGridView, {
      target: this.contentEl,
      props: {
        bridge: this.bridge,
        initialState: this.viewState,
        onStateChange: (next: FrequencyViewState) => {
          this.updateLiveState(normalizeFrequencyViewState(next));
        },
      },
    });
  }
}

export class JishoLinterItemView extends BaseSvelteView<LinterViewState> {
  constructor(leaf: WorkspaceLeaf, bridge: JishoPluginBridge) {
    super(leaf, bridge, {});
  }

  override getViewType(): string {
    return VIEW_TYPE_LINTER;
  }
  override getDisplayText(): string {
    return "Jisho Vault Linter";
  }
  override getIcon(): string {
    return "check-circle";
  }

  protected override parseState(raw: unknown): LinterViewState {
    return normalizeLinterViewState(raw);
  }
  protected override statesEqual(a: LinterViewState, b: LinterViewState): boolean {
    return linterViewStatesEqual(a, b);
  }
  protected override renderComponent(): Record<string, unknown> {
    return mount(LinterView, {
      target: this.contentEl,
      props: {
        bridge: this.bridge,
        initialState: this.viewState,
        onStateChange: (next: LinterViewState) => {
          this.updateLiveState(normalizeLinterViewState(next));
        },
      },
    });
  }
}

interface TextAnalyzerComponentHandle extends Record<string, unknown> {
  applyEphemeralState?: (state: TextAnalyzerEphemeralState) => void;
}

export class JishoTextAnalyzerItemView extends BaseSvelteView<TextAnalyzerViewState> {
  private ephemeralDraft: TextAnalyzerEphemeralState = {};

  constructor(leaf: WorkspaceLeaf, bridge: JishoPluginBridge) {
    super(leaf, bridge, { tab: "recognition" });
  }

  override getViewType(): string {
    return VIEW_TYPE_TEXT_ANALYZER;
  }
  override getDisplayText(): string {
    return "Japanese Text Analyzer";
  }
  override getIcon(): string {
    return "file-search";
  }

  protected override parseState(raw: unknown): TextAnalyzerViewState {
    return normalizeTextAnalyzerViewState(raw);
  }
  protected override statesEqual(
    a: TextAnalyzerViewState,
    b: TextAnalyzerViewState,
  ): boolean {
    return textAnalyzerViewStatesEqual(a, b);
  }

  protected override renderComponent(): Record<string, unknown> {
    return mount(TextAnalyzerView, {
      target: this.contentEl,
      props: {
        bridge: this.bridge,
        initialTab: this.viewState.tab,
        initialEphemeral: this.ephemeralDraft,
        onStateChange: (next: TextAnalyzerViewState) => {
          this.updateLiveState(normalizeTextAnalyzerViewState(next));
        },
        onEphemeralChange: (next: TextAnalyzerEphemeralState) => {
          this.ephemeralDraft = normalizeTextAnalyzerEphemeralState(next);
        },
      },
    });
  }

  override getEphemeralState(): Record<string, unknown> {
    return {
      ...super.getEphemeralState(),
      draft: this.ephemeralDraft,
    };
  }

  override setEphemeralState(state: unknown): void {
    super.setEphemeralState(state);
    const rawDraft =
      state && typeof state === "object" && "draft" in state
        ? (state as { draft?: unknown }).draft
        : undefined;
    const parsed = normalizeTextAnalyzerEphemeralState(rawDraft);
    this.ephemeralDraft = parsed;
    const handle = this.component as TextAnalyzerComponentHandle | null;
    handle?.applyEphemeralState?.(parsed);
  }
}
