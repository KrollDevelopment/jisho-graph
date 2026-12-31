<script lang="ts">
  import { onMount, untrack } from "svelte";
  import type { GridColorMode, JishoPluginBridge } from "../context";
  import type { FrequencyEntry, FrequencyMatch } from "../../core/types";
  import {
    analyzeCorpusAgainstVault,
    type CorpusAnalysis,
  } from "../../core/frequency/corpusMatcher";
  import MasteryGrid from "../components/MasteryGrid.svelte";
  import { hasKanji } from "../../core/schema/filenameParser";
  import type { FrequencyViewState } from "../../core/navigation/viewState";

  let {
    bridge,
    initialState,
    onStateChange,
  }: {
    bridge: JishoPluginBridge;
    initialState?: FrequencyViewState;
    onStateChange?: (state: FrequencyViewState) => void;
  } = $props();

  let selectedDatasetId = $state(
    untrack(() => initialState?.datasetId || bridge.getSettings().activeDatasetId),
  );
  let entries = $state<FrequencyEntry[]>([]);
  let loadError = $state<string | null>(null);
  let loading = $state(true);
  let colorMode = $state<GridColorMode>(
    untrack(() => initialState?.colorMode ?? "mastery"),
  );
  let missingSearch = $state(untrack(() => initialState?.missingSearch ?? ""));
  let freeWinsOnly = $state(untrack(() => Boolean(initialState?.freeWinsOnly)));
  let version = $state(0);
  let missingLimit = $state(75);

  $effect(() => {
    onStateChange?.({
      ...(selectedDatasetId ? { datasetId: selectedDatasetId } : {}),
      colorMode,
      ...(missingSearch ? { missingSearch } : {}),
      ...(freeWinsOnly ? { freeWinsOnly: true } : {}),
    });
  });

  const datasets = $derived(bridge.getSettings().frequencyDatasets);

  async function loadDataset() {
    loading = true;
    loadError = null;
    try {
      const res = await bridge.loadFrequencyDataset(selectedDatasetId);
      entries = res.entries;
      loadError = res.error ?? null;
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void loadDataset();
    return bridge.onIndexChange(() => {
      version++;
    });
  });

  const analysis = $derived.by<CorpusAnalysis | null>(() => {
    void version;
    if (entries.length === 0) return null;
    return analyzeCorpusAgainstVault(entries, bridge.getIndex(), new Date());
  });

  const filteredMissing = $derived.by(() => {
    if (!analysis) return [];
    const q = missingSearch.trim().toLowerCase();
    return analysis.matches.filter((m) => {
      if (m.known) return false;
      if (freeWinsOnly && !m.isFreeWin) return false;
      if (
        q &&
        !m.entry.word.toLowerCase().includes(q) &&
        !m.entry.kana.toLowerCase().includes(q) &&
        !m.entry.meaning.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  });

  function handleSelectMatch(m: FrequencyMatch) {
    if (m.note) {
      void bridge.openNote(m.note.path);
      return;
    }
    bridge.openQuickCreateModal({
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
</script>

<div class="jg-root">
  <div class="jg-header">
    <h2>Visual Vocabulary Frequency Grid</h2>
    <div class="jg-row">
      <select
        class="jg-select"
        aria-label="Frequency Dataset"
        bind:value={selectedDatasetId}
        onchange={loadDataset}
      >
        {#each datasets as ds (ds.id)}
          <option value={ds.id}>{ds.name}</option>
        {/each}
      </select>

      <select class="jg-select" aria-label="Color Mode" bind:value={colorMode}>
        <option value="mastery">SRS Mastery Heatmap</option>
        <option value="presence">Vault Presence (Classic)</option>
        <option value="prod_gap">Production Recall Gap</option>
      </select>

      <button class="jg-btn" onclick={loadDataset}>Reload</button>
    </div>
  </div>

  {#if loading}
    <div class="jg-card jg-empty">Loading frequency corpus...</div>
  {:else if loadError}
    <div class="jg-card">
      <strong>Could not load dataset</strong>
      <p class="jg-muted">{loadError}</p>
      <button class="jg-btn" onclick={() => bridge.openSettingsTab()}>
        Configure Dataset Path in Settings
      </button>
    </div>
  {:else if analysis}
    <div class="jg-grid-4">
      {#each analysis.bands as band (band.label)}
        <div class="jg-card">
          <div class="jg-stat-label">{band.label} Coverage</div>
          <div class="jg-stat-value" style="color: #00d4aa;">{band.pct}%</div>
          <div class="jg-stat-sub">{band.known} / {band.total} in vault</div>
        </div>
      {/each}
    </div>

    <div style="margin-bottom: 16px;">
      <MasteryGrid
        matches={analysis.matches}
        {colorMode}
        columns={40}
        onSelectMatch={handleSelectMatch}
      />
    </div>

    <div class="jg-grid-2">
      <div class="jg-card">
        <div class="jg-row" style="justify-content: space-between; margin-bottom: 10px;">
          <strong>High-Priority Missing Words ({filteredMissing.length})</strong>
          <div class="jg-row">
            <label class="jg-row jg-muted" style="gap: 4px; cursor: pointer;">
              <input type="checkbox" bind:checked={freeWinsOnly} />
              Free Wins Only ({analysis.freeWinCount})
            </label>
          </div>
        </div>

        <input
          class="jg-input"
          style="width: 100%; box-sizing: border-box; margin-bottom: 10px;"
          placeholder="Search missing words or meanings..."
          bind:value={missingSearch}
        />

        <div class="jg-table-wrap">
          <table class="jg-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Word</th>
                <th>Meaning</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {#each filteredMissing.slice(0, missingLimit) as m (m.entry.rank)}
                <tr>
                  <td>{m.entry.rank}</td>
                  <td>
                    <strong>{m.entry.word}</strong>
                    {#if m.entry.kana && m.entry.kana !== m.entry.word}
                      <div class="jg-muted" style="font-size: 0.78rem;">{m.entry.kana}</div>
                    {/if}
                    {#if m.isFreeWin}
                      <span class="jg-pill jg-pill-freewin">Free Win</span>
                    {/if}
                  </td>
                  <td>{m.entry.meaning}</td>
                  <td>
                    <div class="jg-row">
                      <button
                        class="jg-btn jg-btn-sm jg-btn-primary"
                        onclick={() => handleSelectMatch(m)}
                      >
                        + Note
                      </button>
                      <button
                        class="jg-btn jg-btn-sm"
                        onclick={() =>
                          bridge.openPromptModal({
                            tab: "nihongo_connecto",
                            jp: m.entry.word,
                            kana: m.entry.kana,
                            meaning: m.entry.meaning,
                          })}
                      >
                        Connecto
                      </button>
                    </div>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>

        {#if filteredMissing.length > missingLimit}
          <div style="text-align: center; margin-top: 10px;">
            <button class="jg-btn jg-btn-sm" onclick={() => (missingLimit += 100)}>
              Show More ({filteredMissing.length - missingLimit} left)
            </button>
          </div>
        {/if}
      </div>

      <div class="jg-card">
        <div class="jg-row" style="justify-content: space-between; margin-bottom: 10px;">
          <strong>High-Leverage Missing Kanji</strong>
          <span class="jg-muted">Unlocks the most missing words</span>
        </div>

        {#if analysis.highLeverageKanji.length === 0}
          <div class="jg-muted">You already have Kanji notes for all kanji in the missing words!</div>
        {:else}
          <div class="jg-table-wrap">
            <table class="jg-table">
              <thead>
                <tr>
                  <th>Kanji</th>
                  <th>Unlocks</th>
                  <th>Sample Missing Words</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {#each analysis.highLeverageKanji as item (item.kanji)}
                  <tr>
                    <td style="font-size: 1.3rem; font-weight: 700;">{item.kanji}</td>
                    <td><span class="jg-pill">{item.unlockedCount}</span></td>
                    <td class="jg-muted">
                      {item.unlockedWords
                        .slice(0, 4)
                        .map((w) => `${w.word} (#${w.rank})`)
                        .join(", ")}
                    </td>
                    <td>
                      <button
                        class="jg-btn jg-btn-sm"
                        onclick={() =>
                          bridge.openQuickCreateModal({
                            type: "kanji",
                            jp: item.kanji,
                            meaning: "",
                          })}
                      >
                        + Kanji
                      </button>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </div>
    </div>
  {/if}
</div>
