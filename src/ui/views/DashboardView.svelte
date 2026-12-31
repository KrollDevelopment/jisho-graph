<script lang="ts">
  import { onMount } from "svelte";
  import type { JishoPluginBridge } from "../context";
  import { computeStudyCounts, type StudyCounts } from "../../core/srs/queueBuilder";
  import { computeStudyStats, type StudyStats } from "../../core/srs/revlog";
  import { computeAsymmetricGaps } from "../../core/index/graphAnalyzer";

  let { bridge }: { bridge: JishoPluginBridge } = $props();

  let version = $state(0);
  let stats = $state<StudyStats | null>(null);

  async function refreshStats() {
    const entries = await bridge.loadRevlog();
    stats = computeStudyStats(entries, new Date(), 21);
  }

  onMount(() => {
    void refreshStats();
    return bridge.onIndexChange(() => {
      version++;
      void refreshStats();
    });
  });

  const summary = $derived.by(() => {
    void version;
    const index = bridge.getIndex();
    const settings = bridge.getSettings();
    const allNotes = index.getStudyNotes();
    const counts: StudyCounts = computeStudyCounts(allNotes, settings.srs);
    const gaps = computeAsymmetricGaps(allNotes, settings.srs.asymmetricGapThresholdDays);

    const byType = {
      vocab: allNotes.filter((n) => n.type === "vocab").length,
      kanji: allNotes.filter((n) => n.type === "kanji").length,
      radical: allNotes.filter((n) => n.type === "radical").length,
      grammar: allNotes.filter((n) => n.type === "grammar").length,
      phrase: allNotes.filter((n) => n.type === "phrase").length,
      kana: allNotes.filter((n) => n.type === "kana").length,
    };

    const withJgFm = allNotes.filter((n) => Boolean(n.rawFrontmatter.jg_type)).length;
    return { counts, gaps: gaps.slice(0, 8), byType, total: allNotes.length, withJgFm };
  });

  const maxDailyTotal = $derived.by(() => {
    if (!stats) return 1;
    return Math.max(1, ...stats.dailyHistory.map((d) => d.total));
  });
</script>

<div class="jg-root">
  <div class="jg-header">
    <h2>Jisho Graph Dashboard</h2>
    <div class="jg-row">
      <button class="jg-btn jg-btn-primary" onclick={() => bridge.openStudyView("mixed")}>
        Start Study ({summary.counts.dueRec + summary.counts.dueProd} due)
      </button>
      <button class="jg-btn" onclick={() => bridge.openQuickCreateModal()}>+ New Note</button>
      <button class="jg-btn" onclick={() => bridge.openPromptModal()}>LLM Prompts</button>
    </div>
  </div>

  <div class="jg-grid-4">
    <div class="jg-card">
      <div class="jg-stat-label">Recognition Due (JP → EN)</div>
      <div class="jg-stat-value" style="color: #38bdf8;">{summary.counts.dueRec}</div>
      <div class="jg-stat-sub">{summary.counts.newRec} new available</div>
      <button
        class="jg-btn jg-btn-sm"
        style="margin-top: 8px;"
        onclick={() => bridge.openStudyView("rec_only")}
      >
        Study Recognition
      </button>
    </div>

    <div class="jg-card">
      <div class="jg-stat-label">Production Due (EN → JP)</div>
      <div class="jg-stat-value" style="color: #c084fc;">{summary.counts.dueProd}</div>
      <div class="jg-stat-sub">{summary.counts.newProd} new available</div>
      <button
        class="jg-btn jg-btn-sm"
        style="margin-top: 8px;"
        onclick={() => bridge.openStudyView("prod_only")}
      >
        Study Production
      </button>
    </div>

    <div class="jg-card">
      <div class="jg-stat-label">Asymmetric Recall Gap</div>
      <div class="jg-stat-value" style="color: #fbbf24;">{summary.counts.asymmetricGapCount}</div>
      <div class="jg-stat-sub">Recognized well, weak recall</div>
      <button
        class="jg-btn jg-btn-sm"
        style="margin-top: 8px;"
        onclick={() => bridge.openStudyView("asymmetric_gap")}
      >
        Drill Recall Gap
      </button>
    </div>

    <div class="jg-card">
      <div class="jg-stat-label">Today / Streak</div>
      <div class="jg-stat-value" style="color: #34d399;">
        {stats?.reviewsToday ?? 0}
        <span style="font-size: 1rem; font-weight: 500; color: var(--text-muted);">
          · {stats?.streakDays ?? 0}d
        </span>
      </div>
      <div class="jg-stat-sub">
        {#if stats?.retentionRate30d !== null && stats?.retentionRate30d !== undefined}
          30d retention: {stats.retentionRate30d}%
        {:else}
          No reviews logged yet
        {/if}
      </div>
    </div>
  </div>

  <div class="jg-grid-2">
    <div class="jg-card">
      <div class="jg-row" style="justify-content: space-between; margin-bottom: 10px;">
        <strong>Quick Workbenches</strong>
      </div>
      <div class="jg-col">
        <button class="jg-btn jg-btn-primary" onclick={() => bridge.openHealthGraphView("subject_folders")}>
          Knowledge Health Map (Folders / Topics / JLPT / Frequency)
        </button>
        <button class="jg-btn" onclick={() => bridge.openFrequencyView()}>
          Visual Frequency Grid (Netflix / Custom CSV)
        </button>
        <button class="jg-btn" onclick={() => bridge.openLinterView()}>
          Vault Linter & Frontmatter Repair ({summary.withJgFm}/{summary.total} initialized)
        </button>
        <button class="jg-btn" onclick={() => bridge.openTextAnalyzerView("recognition")}>
          Recognition Parser (Videos / Articles / Books)
        </button>
        <button class="jg-btn" onclick={() => bridge.openTextAnalyzerView("conversation")}>
          Conversation Parser (Auto-Update Review Dates)
        </button>
        <button class="jg-btn" onclick={() => bridge.openTextAnalyzerView("coverage")}>
          Text / Subtitle Comprehensibility & Difficulty Scorer
        </button>
        <button class="jg-btn" onclick={() => bridge.openPromptModal({ tab: "conversation" })}>
          Generate High-Value Conversation Practice Prompt
        </button>
      </div>
    </div>

    <div class="jg-card">
      <div class="jg-row" style="justify-content: space-between; margin-bottom: 10px;">
        <strong>Vault Knowledge Breakdown</strong>
        <span class="jg-muted">{summary.total} study notes</span>
      </div>
      <div class="jg-row" style="gap: 8px; margin-bottom: 14px;">
        <span class="jg-pill">Vocab: {summary.byType.vocab}</span>
        <span class="jg-pill">Kanji: {summary.byType.kanji}</span>
        <span class="jg-pill">Radicals: {summary.byType.radical}</span>
        <span class="jg-pill">Grammar: {summary.byType.grammar}</span>
        <span class="jg-pill">Phrases: {summary.byType.phrase}</span>
        {#if summary.byType.kana > 0}
          <span class="jg-pill">Kana: {summary.byType.kana}</span>
        {/if}
      </div>

      {#if stats}
        <div class="jg-stat-label" style="margin-bottom: 6px;">21-Day Review Activity (Rec + Prod)</div>
        <div style="display: flex; align-items: flex-end; gap: 3px; height: 72px;">
          {#each stats.dailyHistory as day (day.date)}
            <div
              title={`${day.date}: ${day.rec} rec, ${day.prod} prod`}
              style="flex: 1; display: flex; flex-direction: column; justify-content: flex-end; height: 68px;"
            >
              {#if day.prod > 0}
                <div style="height: {Math.max(3, Math.round((day.prod / maxDailyTotal) * 64))}px; background: #c084fc; border-radius: 2px 2px 0 0;"></div>
              {/if}
              {#if day.rec > 0}
                <div style="height: {Math.max(3, Math.round((day.rec / maxDailyTotal) * 64))}px; background: #38bdf8; border-radius: 0 0 2px 2px;"></div>
              {/if}
              {#if day.total === 0}
                <div style="height: 2px; background: var(--background-modifier-border);"></div>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </div>

  {#if summary.gaps.length > 0}
    <div class="jg-card">
      <div class="jg-row" style="justify-content: space-between; margin-bottom: 8px;">
        <strong>Top Asymmetric Recall Gaps (Recognize &gt;&gt; Produce)</strong>
        <button class="jg-btn jg-btn-sm" onclick={() => bridge.openPromptModal({ tab: "conversation" })}>
          Practice These in Conversation
        </button>
      </div>
      <div class="jg-table-wrap">
        <table class="jg-table">
          <thead>
            <tr>
              <th>Japanese</th>
              <th>Meaning</th>
              <th>Rec Stability</th>
              <th>Prod Stability</th>
            </tr>
          </thead>
          <tbody>
            {#each summary.gaps as g (g.note.path)}
              <tr>
                <td>
                  <button class="jg-link" onclick={() => bridge.openNote(g.note.path)}>
                    <strong>{g.note.primaryJp}</strong>
                    {#if g.note.kana && g.note.kana !== g.note.primaryJp}
                      <span class="jg-muted">({g.note.kana})</span>
                    {/if}
                  </button>
                </td>
                <td>{g.note.meaning}</td>
                <td>{g.recStability}d</td>
                <td>{g.prodStability}d</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </div>
  {/if}
</div>
