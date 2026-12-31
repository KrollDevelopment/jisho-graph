<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import type { JishoPluginBridge } from "../context";
  import type {
    FrequencyEntry,
    FrequencyMatch,
    GraphGroupingMode,
    GraphLayoutMode,
    HealthLens,
    JishoNoteType,
    KnowledgeGraphCluster,
    KnowledgeGraphData,
    KnowledgeGraphNode,
  } from "../../core/types";
  import { matchCorpusEntries } from "../../core/frequency/corpusMatcher";
  import {
    buildKnowledgeGraph,
    type TopicConnectionInfo,
  } from "../../core/graph/graphBuilder";
  import {
    computeKnowledgeGraphLayout,
    type KnowledgeGraphLayout,
  } from "../../core/graph/layoutEngine";
  import {
    findPreferredJlptDataset,
    type BuiltinDatasetKind,
  } from "../../core/frequency/datasetBuilder";
  import { hasKanji } from "../../core/schema/filenameParser";
  import {
    ALL_NOTE_TYPES,
    type HealthGraphViewState,
  } from "../../core/navigation/viewState";
  import KnowledgeGraphCanvas from "../components/KnowledgeGraphCanvas.svelte";

  let {
    bridge,
    initialGrouping = "subject_folders",
    initialState,
    onStateChange,
  }: {
    bridge: JishoPluginBridge;
    initialGrouping?: GraphGroupingMode;
    initialState?: HealthGraphViewState;
    onStateChange?: (state: HealthGraphViewState) => void;
  } = $props();

  const resolvedInitialGrouping = untrack(
    () => initialState?.grouping ?? initialGrouping,
  );
  let grouping = $state<GraphGroupingMode>(resolvedInitialGrouping);
  let lens = $state<HealthLens>(untrack(() => initialState?.lens ?? "overall"));
  let layoutMode = $state<GraphLayoutMode>(
    untrack(
      () =>
        initialState?.layoutMode ??
        (resolvedInitialGrouping === "jlpt" || resolvedInitialGrouping === "frequency"
          ? "radial"
          : "constellation"),
    ),
  );
  let selectedDatasetId = $state<string>(
    untrack(() => initialState?.datasetId || bridge.getSettings().activeDatasetId),
  );
  let datasetEntries = $state<FrequencyEntry[]>([]);
  let datasetLoadError = $state<string | null>(null);
  let loadingDataset = $state(false);
  let downloadingKind = $state<BuiltinDatasetKind | null>(null);
  let downloadStatus = $state("");

  let includeMissing = $state<boolean>(
    untrack(() => initialState?.includeMissing ?? true),
  );
  let includeWikilinks = $state<boolean>(
    untrack(() => initialState?.includeWikilinks ?? true),
  );
  let includeKanjiLinks = $state<boolean>(
    untrack(() => initialState?.includeKanjiLinks ?? true),
  );
  let searchQuery = $state<string>(untrack(() => initialState?.searchQuery ?? ""));
  let debouncedSearchQuery = $state<string>(
    untrack(() => initialState?.searchQuery ?? ""),
  );
  let enabledTypes = $state<Set<JishoNoteType>>(
    untrack(
      () =>
        new Set(
          initialState?.enabledTypes && initialState.enabledTypes.length > 0
            ? initialState.enabledTypes
            : ALL_NOTE_TYPES,
        ),
    ),
  );

  let selectedNodeId = $state<string | null>(null);
  let indexVersion = $state(0);
  let settingsVersion = $state(0);
  let canvasRef = $state<{
    fitToView: () => void;
    focusCluster: (id: string) => void;
    focusNode: (id: string) => void;
  } | null>(null);

  const datasets = $derived.by(() => {
    void settingsVersion;
    return bridge.getSettings().frequencyDatasets;
  });

  const needsDataset = $derived(grouping === "frequency" || grouping === "jlpt");
  let datasetLoadSeq = 0;

  $effect(() => {
    const next = searchQuery;
    if (!next.trim()) {
      debouncedSearchQuery = "";
      return;
    }
    const timer = setTimeout(() => {
      debouncedSearchQuery = next;
    }, 180);
    return () => clearTimeout(timer);
  });

  async function loadSelectedDataset(preferredId?: string) {
    const id = preferredId ?? selectedDatasetId;
    const seq = ++datasetLoadSeq;
    if (!id) {
      datasetEntries = [];
      datasetLoadError = null;
      loadingDataset = false;
      return;
    }
    loadingDataset = true;
    datasetLoadError = null;
    try {
      const res = await bridge.loadFrequencyDataset(id);
      if (seq !== datasetLoadSeq) return;
      datasetEntries = res.entries;
      datasetLoadError = res.error ?? null;
    } catch (err) {
      if (seq !== datasetLoadSeq) return;
      datasetEntries = [];
      datasetLoadError = err instanceof Error ? err.message : String(err);
    } finally {
      if (seq === datasetLoadSeq) {
        loadingDataset = false;
      }
    }
  }

  async function handleGroupingChange(preferredLayout?: GraphLayoutMode) {
    selectedNodeId = null;
    if (grouping === "jlpt") {
      layoutMode = preferredLayout ?? "radial";
      // Auto-select a JLPT-capable dataset if configured (preferring jlpt-all)
      const jlptDs = findPreferredJlptDataset(datasets);
      if (jlptDs) {
        selectedDatasetId = jlptDs.id;
        await loadSelectedDataset(jlptDs.id);
      } else {
        datasetLoadSeq++;
        loadingDataset = false;
        datasetEntries = [];
        datasetLoadError = null;
      }
    } else if (grouping === "frequency") {
      layoutMode = preferredLayout ?? "radial";
      const freqDs =
        datasets.find((d) => d.id === selectedDatasetId) ?? datasets[0];
      if (freqDs) {
        selectedDatasetId = freqDs.id;
        await loadSelectedDataset(freqDs.id);
      } else {
        datasetLoadSeq++;
        loadingDataset = false;
        datasetEntries = [];
        datasetLoadError = null;
      }
    } else {
      datasetLoadSeq++;
      loadingDataset = false;
      layoutMode = preferredLayout ?? "constellation";
    }
  }

  async function triggerBuiltinDownload(kind: BuiltinDatasetKind) {
    if (downloadingKind) return;
    downloadingKind = kind;
    downloadStatus = "Downloading...";
    try {
      const res = await bridge.downloadBuiltinDataset(kind, (msg) => {
        downloadStatus = msg;
      });
      settingsVersion++;
      selectedDatasetId = res.config.id;
      await loadSelectedDataset(res.config.id);
      bridge.notify(`Downloaded ${res.entryCount} entries to ${res.path}`);
    } catch (err) {
      bridge.notify(
        `Dataset download failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      downloadingKind = null;
      downloadStatus = "";
    }
  }

  function toggleNoteType(t: JishoNoteType) {
    const next = new Set(enabledTypes);
    if (next.has(t)) {
      if (next.size > 1) next.delete(t);
    } else {
      next.add(t);
    }
    enabledTypes = next;
  }

  $effect(() => {
    onStateChange?.({
      grouping,
      lens,
      layoutMode,
      ...(needsDataset && selectedDatasetId ? { datasetId: selectedDatasetId } : {}),
      includeMissing,
      includeWikilinks,
      includeKanjiLinks,
      ...(searchQuery ? { searchQuery } : {}),
      enabledTypes: ALL_NOTE_TYPES.filter((t) => enabledTypes.has(t)),
    });
  });

  onMount(() => {
    if (needsDataset) {
      const explicitId = initialState?.datasetId;
      if (explicitId && datasets.some((d) => d.id === explicitId)) {
        selectedDatasetId = explicitId;
        void loadSelectedDataset(explicitId);
      } else {
        void handleGroupingChange(initialState?.layoutMode);
      }
    }
    return bridge.onIndexChange(() => {
      indexVersion++;
    });
  });

  // Memoize vault-to-corpus matching separately so search typing and lens changes don't re-scan 8k+ rows
  const corpusMatches = $derived.by<FrequencyMatch[] | undefined>(() => {
    void indexVersion;
    if (!needsDataset) return undefined;
    if (datasetEntries.length === 0) return [];
    return matchCorpusEntries(datasetEntries, bridge.getIndex(), new Date());
  });

  const graphData = $derived.by<KnowledgeGraphData>(() => {
    void indexVersion;
    const index = bridge.getIndex();
    const settings = bridge.getSettings();

    let topicConnections: TopicConnectionInfo[] | undefined;
    if (grouping === "subject_topics") {
      topicConnections = bridge.getTopicNotes().map((t) => ({
        path: t.path,
        title: t.title,
        connectedPaths: bridge.getConnectedPaths(t.path),
      }));
    }

    return buildKnowledgeGraph(index, {
      grouping,
      lens,
      srsSettings: settings.srs,
      now: new Date(),
      noteTypes: enabledTypes,
      includeMissing,
      includeWikilinks,
      includeKanjiLinks,
      searchQuery: debouncedSearchQuery,
      topicConnections,
      datasetEntries: needsDataset ? datasetEntries : undefined,
      corpusMatches,
    });
  });

  const graphLayout = $derived.by<KnowledgeGraphLayout>(() => {
    return computeKnowledgeGraphLayout(graphData, layoutMode);
  });

  const selectedNode = $derived.by<KnowledgeGraphNode | null>(() => {
    if (!selectedNodeId) return null;
    return graphData.nodes.find((n) => n.id === selectedNodeId) ?? null;
  });

  const selectedCluster = $derived.by<KnowledgeGraphCluster | null>(() => {
    if (!selectedNode) return null;
    return graphData.clusters.find((c) => c.id === selectedNode.clusterId) ?? null;
  });

  const connectedNodes = $derived.by<KnowledgeGraphNode[]>(() => {
    if (!selectedNode) return [];
    const ids = new Set<string>();
    for (const e of graphData.edges) {
      if (e.source === selectedNode.id) ids.add(e.target);
      else if (e.target === selectedNode.id) ids.add(e.source);
    }
    const byId = new Map(graphData.nodes.map((n) => [n.id, n]));
    return Array.from(ids)
      .map((id) => byId.get(id))
      .filter((n): n is KnowledgeGraphNode => Boolean(n))
      .slice(0, 14);
  });

  function studyCluster(cluster: KnowledgeGraphCluster) {
    if (cluster.studyNotePaths.length === 0) {
      bridge.notify("No study notes in this cluster yet.");
      return;
    }
    const studyMode =
      lens === "rec"
        ? "rec_only"
        : lens === "prod"
          ? "prod_only"
          : lens === "gap"
            ? "asymmetric_gap"
            : "mixed";
    void bridge.openStudyView(studyMode, {
      paths: new Set(cluster.studyNotePaths),
      label: cluster.label,
      topicPath: cluster.topicPath,
    });
  }

  function studySingleNode(node: KnowledgeGraphNode) {
    if (!node.note) return;
    const studyMode = lens === "prod" ? "prod_only" : lens === "rec" ? "rec_only" : "mixed";
    void bridge.openStudyView(studyMode, {
      paths: new Set([node.note.path]),
      label: node.label,
      includeNotDue: true,
    });
  }

  function createMissingNodeNote(node: KnowledgeGraphNode) {
    const entry = node.frequencyEntry;
    bridge.openQuickCreateModal({
      type: "vocab",
      jp: node.label,
      kana: node.kana || node.label,
      meaning: node.meaning,
      kanaOnly: !hasKanji(node.label),
      status: "to_learn",
      freqRank: node.freqRank,
      exampleSentenceJp: entry?.sentenceJp,
      exampleSentenceEn: entry?.sentenceEn,
    });
  }

  function healthBarColor(score: number): string {
    if (lens === "gap") {
      if (score >= 0.45) return "#c084fc";
      if (score >= 0.22) return "#a78bfa";
      return "#64748b";
    }
    if (score >= 0.75) return "#34d399";
    if (score >= 0.5) return "#38bdf8";
    if (score >= 0.25) return "#fbbf24";
    return "#64748b";
  }

  async function jumpToFirstSearchResult() {
    debouncedSearchQuery = searchQuery;
    if (!searchQuery.trim() || graphData.nodes.length === 0) return;
    const first = graphData.nodes[0]!;
    selectedNodeId = first.id;
    await tick();
    canvasRef?.focusNode(first.id);
  }
</script>

<div class="jg-root">
  <div class="jg-header">
    <h2>Japanese Knowledge Health Map</h2>
    <div class="jg-row">
      <select
        class="jg-select"
        aria-label="Grouping Mode"
        bind:value={grouping}
        onchange={() => void handleGroupingChange()}
      >
        <option value="subject_folders">Subject: Folders (Default)</option>
        <option value="subject_topics">Subject: Topic / MOC Notes</option>
        <option value="subject_tags">Subject: Tags</option>
        <option value="jlpt">JLPT Level (N5–N1)</option>
        <option value="frequency">Frequency List</option>
        <option value="ai_embeddings">AI Embeddings (Preview Stub)</option>
        <option value="ai_classifier">AI Topic Classifier (Preview Stub)</option>
      </select>

      {#if needsDataset}
        <select
          class="jg-select"
          aria-label="Dataset"
          bind:value={selectedDatasetId}
          onchange={() => loadSelectedDataset()}
        >
          {#each datasets as ds (ds.id)}
            <option value={ds.id}>{ds.name}</option>
          {/each}
        </select>
      {/if}

      <select class="jg-select" aria-label="Health Lens" bind:value={lens}>
        <option value="overall">Glow: Overall Health</option>
        <option value="rec">Glow: Recognition (JP→EN)</option>
        <option value="prod">Glow: Production (EN→JP)</option>
        <option value="gap">Glow: Recall Gap (Rec &gt;&gt; Prod)</option>
      </select>

      <select class="jg-select" aria-label="Layout Mode" bind:value={layoutMode}>
        <option value="constellation">Layout: Constellation</option>
        <option value="radial">Layout: Radial Rings</option>
      </select>
    </div>
  </div>

  <!-- Filter & Quick Dataset Download Bar -->
  <div class="jg-card" style="padding: 10px 12px; margin-bottom: 12px;">
    <div class="jg-row" style="justify-content: space-between;">
      <div class="jg-row">
        <input
          class="jg-input"
          style="width: 210px;"
          placeholder="Search title, word, kana, romaji, meaning..."
          bind:value={searchQuery}
          onkeydown={(e) => {
            if (e.key === "Enter") void jumpToFirstSearchResult();
          }}
        />
        {#if needsDataset}
          <label class="jg-row jg-muted" style="cursor: pointer; gap: 4px;">
            <input type="checkbox" bind:checked={includeMissing} />
            Show Unlearned / Missing
          </label>
        {/if}
        <label class="jg-row jg-muted" style="cursor: pointer; gap: 4px;">
          <input type="checkbox" bind:checked={includeWikilinks} />
          Wikilinks
        </label>
        <label class="jg-row jg-muted" style="cursor: pointer; gap: 4px;">
          <input type="checkbox" bind:checked={includeKanjiLinks} />
          Kanji Links
        </label>
      </div>

      <div class="jg-row">
        {#each ["vocab", "kanji", "radical", "grammar", "phrase", "kana"] as const as t (t)}
          <button
            type="button"
            class="jg-btn jg-btn-sm {enabledTypes.has(t) ? 'jg-btn-primary' : ''}"
            onclick={() => toggleNoteType(t)}
          >
            {t}
          </button>
        {/each}
      </div>
    </div>

    {#if grouping === "jlpt" || grouping === "frequency"}
      <div class="jg-row" style="margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--background-modifier-border); justify-content: space-between;">
        <span class="jg-muted" style="font-size: 0.8rem;">
          {#if loadingDataset}
            Loading dataset...
          {:else if datasetLoadError}
            {datasetLoadError}
          {:else}
            Loaded {datasetEntries.length.toLocaleString()} corpus entries.
          {/if}
        </span>
        <div class="jg-row">
          <button
            type="button"
            class="jg-btn jg-btn-sm"
            disabled={downloadingKind !== null}
            onclick={() => triggerBuiltinDownload("jlpt-all")}
          >
            {downloadingKind === "jlpt-all"
              ? downloadStatus
              : "Download JLPT N5–N1 CSV"}
          </button>
          <button
            type="button"
            class="jg-btn jg-btn-sm"
            disabled={downloadingKind !== null}
            onclick={() => triggerBuiltinDownload("opensubtitles-5k")}
          >
            {downloadingKind === "opensubtitles-5k"
              ? downloadStatus
              : "Download OpenSubtitles 5k CSV"}
          </button>
        </div>
      </div>
    {/if}
  </div>

  {#if graphData.notice}
    <div class="jg-card" style="padding: 9px 12px; margin-bottom: 12px; border-color: rgba(245, 158, 11, 0.45);">
      <span class="jg-muted" style="color: var(--text-normal);">{graphData.notice}</span>
    </div>
  {/if}

  <!-- Summary Strip -->
  <div class="jg-grid-4" style="margin-bottom: 12px;">
    {#if lens === "gap"}
      <div class="jg-card" style="padding: 10px 12px;">
        <div class="jg-stat-label">Average Recall Gap</div>
        <div class="jg-stat-value" style="color: {healthBarColor(graphData.overallHealth)};">
          {Math.round(graphData.overallHealth * 100)}%
        </div>
        <div class="jg-stat-sub">{graphData.nodes.length} nodes · {graphData.edges.length} links</div>
      </div>

      <div class="jg-card" style="padding: 10px 12px;">
        <div class="jg-stat-label">High Recall Gap</div>
        <div class="jg-stat-value" style="color: #c084fc;">
          {graphData.bandCounts.radiant}
        </div>
        <div class="jg-stat-sub">Recognized well, weak recall</div>
      </div>

      <div class="jg-card" style="padding: 10px 12px;">
        <div class="jg-stat-label">Mild Recall Gap</div>
        <div class="jg-stat-value" style="color: #a78bfa;">
          {graphData.bandCounts.fading}
        </div>
        <div class="jg-stat-sub">Moderate Rec &gt; Prod gap</div>
      </div>

      <div class="jg-card" style="padding: 10px 12px;">
        <div class="jg-stat-label">Balanced / Missing</div>
        <div class="jg-stat-value" style="color: #94a3b8;">
          {graphData.bandCounts.dim + graphData.bandCounts.unlearned + graphData.bandCounts.missing}
        </div>
        <div class="jg-stat-sub">
          {graphData.bandCounts.dim} balanced · {graphData.bandCounts.missing} not in vault
        </div>
      </div>
    {:else}
      <div class="jg-card" style="padding: 10px 12px;">
        <div class="jg-stat-label">Overall Knowledge Health</div>
        <div class="jg-stat-value" style="color: {healthBarColor(graphData.overallHealth)};">
          {Math.round(graphData.overallHealth * 100)}%
        </div>
        <div class="jg-stat-sub">{graphData.nodes.length} nodes · {graphData.edges.length} links</div>
      </div>

      <div class="jg-card" style="padding: 10px 12px;">
        <div class="jg-stat-label">Radiant &amp; Healthy</div>
        <div class="jg-stat-value" style="color: #34d399;">
          {graphData.bandCounts.radiant + graphData.bandCounts.healthy}
        </div>
        <div class="jg-stat-sub">
          {graphData.bandCounts.radiant} radiant · {graphData.bandCounts.healthy} healthy
        </div>
      </div>

      <div class="jg-card" style="padding: 10px 12px;">
        <div class="jg-stat-label">Fading &amp; Dim</div>
        <div class="jg-stat-value" style="color: #fbbf24;">
          {graphData.bandCounts.fading + graphData.bandCounts.dim}
        </div>
        <div class="jg-stat-sub">
          {graphData.bandCounts.fading} fading · {graphData.bandCounts.dim} dim
        </div>
      </div>

      <div class="jg-card" style="padding: 10px 12px;">
        <div class="jg-stat-label">Unlearned / Missing</div>
        <div class="jg-stat-value" style="color: #94a3b8;">
          {graphData.bandCounts.unlearned + graphData.bandCounts.missing}
        </div>
        <div class="jg-stat-sub">
          {graphData.bandCounts.unlearned} to learn · {graphData.bandCounts.missing} not in vault
        </div>
      </div>
    {/if}
  </div>

  <!-- Main Workspace: Constellation Canvas + Inspector / Cluster Health Sidebar -->
  <div class="jg-graph-layout">
    <div class="jg-col" style="min-width: 0;">
      <KnowledgeGraphCanvas
        bind:this={canvasRef}
        data={graphData}
        layout={graphLayout}
        {selectedNodeId}
        height={540}
        onSelectNode={(n) => (selectedNodeId = n?.id ?? null)}
      />

      <div class="jg-row jg-muted" style="font-size: 0.78rem; padding: 0 4px;">
        {#if lens === "gap"}
          <span><strong style="color:#c084fc;">●</strong> High Recall Gap (Rec &gt;&gt; Prod)</span>
          <span><strong style="color:#a78bfa;">●</strong> Mild Gap</span>
          <span><strong style="color:#475569;">●</strong> Balanced</span>
        {:else}
          <span><strong style="color:#34d399;">✦</strong> Radiant (Well-learned &amp; fresh)</span>
          <span><strong style="color:#38bdf8;">●</strong> Healthy</span>
          <span><strong style="color:#fbbf24;">●</strong> Fading / Overdue</span>
          <span><strong style="color:#64748b;">●</strong> Dim</span>
          <span><strong style="color:#334155;">●</strong> Unlearned</span>
          <span><strong style="color:#94a3b8;">◌</strong> Missing (Gold ring = Free Win)</span>
        {/if}
      </div>
    </div>

    <div class="jg-graph-sidebar">
      {#if selectedNode}
        <div class="jg-card">
          <div class="jg-row" style="justify-content: space-between; margin-bottom: 6px;">
            <strong style="font-size: 1.25rem;">{selectedNode.label}</strong>
            <span
              class="jg-pill"
              style="color: {selectedNode.health.colorHex}; background: rgba(255,255,255,0.06);"
            >
              {selectedNode.health.band === "missing"
                ? "Missing"
                : `${Math.round(selectedNode.health.score * 100)}% · ${selectedNode.health.band}`}
            </span>
          </div>

          {#if selectedNode.kana && selectedNode.kana !== selectedNode.label}
            <div class="jg-muted" style="margin-bottom: 4px;">{selectedNode.kana}</div>
          {/if}
          {#if selectedNode.meaning}
            <div style="margin-bottom: 8px;">{selectedNode.meaning}</div>
          {/if}

          <div class="jg-row" style="gap: 6px; margin-bottom: 10px;">
            {#if selectedCluster}
              <span class="jg-pill">{selectedCluster.label}</span>
            {/if}
            {#if selectedNode.jlpt}
              <span class="jg-pill jg-pill-info">{selectedNode.jlpt}</span>
            {/if}
            {#if selectedNode.freqRank}
              <span class="jg-pill">#{selectedNode.freqRank}</span>
            {/if}
            {#if selectedNode.isFreeWin}
              <span class="jg-pill jg-pill-freewin">Free Win</span>
            {/if}
          </div>

          {#if selectedNode.note}
            <div class="jg-col" style="gap: 6px; margin-bottom: 10px;">
              <div>
                <div class="jg-row" style="justify-content: space-between; font-size: 0.78rem;">
                  <span class="jg-muted">Recognition (JP → EN)</span>
                  <span>{Math.round(selectedNode.health.recScore * 100)}%</span>
                </div>
                <div class="jg-health-meter">
                  <div
                    class="jg-health-meter-fill"
                    style="width: {Math.round(selectedNode.health.recScore * 100)}%; background: #38bdf8;"
                  ></div>
                </div>
                {#if selectedNode.note.rec}
                  <div class="jg-muted" style="font-size: 0.74rem;">
                    S={selectedNode.note.rec.stability}d · R={Math.round(selectedNode.health.recRetrievability * 100)}% · due {selectedNode.note.rec.due}
                  </div>
                {/if}
              </div>

              <div>
                <div class="jg-row" style="justify-content: space-between; font-size: 0.78rem;">
                  <span class="jg-muted">Production (EN → JP)</span>
                  <span>{Math.round(selectedNode.health.prodScore * 100)}%</span>
                </div>
                <div class="jg-health-meter">
                  <div
                    class="jg-health-meter-fill"
                    style="width: {Math.round(selectedNode.health.prodScore * 100)}%; background: #c084fc;"
                  ></div>
                </div>
                {#if selectedNode.note.prod}
                  <div class="jg-muted" style="font-size: 0.74rem;">
                    S={selectedNode.note.prod.stability}d · R={Math.round(selectedNode.health.prodRetrievability * 100)}% · due {selectedNode.note.prod.due}
                  </div>
                {/if}
              </div>
            </div>

            <div class="jg-row">
              <button
                type="button"
                class="jg-btn jg-btn-sm jg-btn-primary"
                onclick={() => selectedNode.note && bridge.openNote(selectedNode.note.path)}
              >
                Open Note
              </button>
              <button
                type="button"
                class="jg-btn jg-btn-sm"
                onclick={() => studySingleNode(selectedNode)}
              >
                Study Now
              </button>
              <button
                type="button"
                class="jg-btn jg-btn-sm"
                onclick={() =>
                  bridge.openPromptModal({
                    tab: "nihongo_connecto",
                    jp: selectedNode.label,
                    kana: selectedNode.kana,
                    meaning: selectedNode.meaning,
                    excludePath: selectedNode.note?.path,
                  })}
              >
                Connecto
              </button>
            </div>
          {:else}
            <div class="jg-row">
              <button
                type="button"
                class="jg-btn jg-btn-sm jg-btn-primary"
                onclick={() => createMissingNodeNote(selectedNode)}
              >
                + Create Note
              </button>
              <button
                type="button"
                class="jg-btn jg-btn-sm"
                onclick={() =>
                  bridge.openPromptModal({
                    tab: "nihongo_connecto",
                    jp: selectedNode.label,
                    kana: selectedNode.kana,
                    meaning: selectedNode.meaning,
                  })}
              >
                Connecto
              </button>
            </div>
          {/if}

          {#if connectedNodes.length > 0}
            <div style="margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--background-modifier-border);">
              <div class="jg-stat-label" style="margin-bottom: 6px;">
                Connected Notes ({connectedNodes.length})
              </div>
              <div class="jg-row" style="gap: 5px;">
                {#each connectedNodes as cn (cn.id)}
                  <button
                    type="button"
                    class="jg-btn jg-btn-sm"
                    onclick={() => {
                      selectedNodeId = cn.id;
                      canvasRef?.focusNode(cn.id);
                    }}
                  >
                    <span style="color: {cn.health.colorHex};">●</span> {cn.label}
                  </button>
                {/each}
              </div>
            </div>
          {/if}
        </div>
      {/if}

      <!-- Cluster Health Overview -->
      <div class="jg-card">
        <div class="jg-row" style="justify-content: space-between; margin-bottom: 8px;">
          <strong>Clusters ({graphData.clusters.length})</strong>
          <span class="jg-muted" style="font-size: 0.76rem;">Click to focus</span>
        </div>

        {#if graphData.clusters.length === 0}
          <div class="jg-muted">No matching nodes to display.</div>
        {:else}
          <div class="jg-col" style="gap: 8px; max-height: 360px; overflow-y: auto;">
            {#each graphData.clusters as cluster (cluster.id)}
              <div class="jg-cluster-row">
                <div class="jg-row" style="justify-content: space-between;">
                  <button
                    type="button"
                    class="jg-link"
                    style="font-weight: 600;"
                    onclick={() => canvasRef?.focusCluster(cluster.id)}
                  >
                    {cluster.label}
                  </button>
                  <div class="jg-row" style="gap: 6px;">
                    <span class="jg-muted" style="font-size: 0.78rem;">
                      {Math.round(cluster.avgHealth * 100)}% ({cluster.totalCount})
                    </span>
                    {#if cluster.studyNotePaths.length > 0}
                      <button
                        type="button"
                        class="jg-btn jg-btn-sm"
                        title="Launch SRS study session for this cluster"
                        onclick={() => studyCluster(cluster)}
                      >
                        Study
                      </button>
                    {/if}
                  </div>
                </div>
                <div class="jg-health-meter" style="margin-top: 4px;">
                  <div
                    class="jg-health-meter-fill"
                    style="width: {Math.round(cluster.avgHealth * 100)}%; background: {healthBarColor(cluster.avgHealth)};"
                  ></div>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </div>
</div>
