<script lang="ts">
  import type { FrequencyMatch, MasteryTier } from "../../core/types";
  import type { GridColorMode } from "../context";

  let {
    matches,
    colorMode = "mastery",
    columns = 40,
    onSelectMatch,
  }: {
    matches: FrequencyMatch[];
    colorMode?: GridColorMode;
    columns?: number;
    onSelectMatch?: (match: FrequencyMatch) => void;
  } = $props();

  let hovered = $state<FrequencyMatch | null>(null);

  const TIER_COLORS: Record<MasteryTier, string> = {
    missing: "#30343d",
    to_learn: "#f59e0b",
    learning: "#3b82f6",
    rec_only: "#14b8a6",
    mastered: "#10b981",
    overdue: "#f97316",
  };

  function cellColor(m: FrequencyMatch): string {
    if (colorMode === "presence") {
      return m.known ? "#00ffcc" : "#30343d";
    }
    if (colorMode === "prod_gap") {
      if (!m.known) return "#272a32";
      const prodStab = m.note?.prod?.stability ?? 0;
      const recStab = m.note?.rec?.stability ?? 0;
      if (prodStab >= 14) return "#10b981";
      if (prodStab >= 3) return "#60a5fa";
      if (recStab >= 5 || m.note?.status === "familiar") return "#c084fc";
      return "#475569";
    }
    return TIER_COLORS[m.tier];
  }

  function tierLabel(tier: MasteryTier): string {
    switch (tier) {
      case "missing":
        return "Missing";
      case "to_learn":
        return "To Learn";
      case "learning":
        return "Learning";
      case "rec_only":
        return "Rec Only";
      case "mastered":
        return "Mastered";
      case "overdue":
        return "Overdue";
    }
  }
</script>

<div class="jg-col">
  <div class="jg-grid-canvas-wrap">
    <div
      class="jg-cell-grid"
      style="grid-template-columns: repeat({columns}, auto);"
      role="grid"
      aria-label="Vocabulary frequency grid"
    >
      {#each matches as m (m.entry.rank)}
        <button
          type="button"
          class="jg-cell"
          style="background-color: {cellColor(m)}; {m.isFreeWin && colorMode !== 'presence' ? 'box-shadow: inset 0 0 0 1.5px #facc15;' : ''}"
          title={`#${m.entry.rank} ${m.entry.word} (${m.entry.kana}) — ${m.entry.meaning} [${tierLabel(m.tier)}]`}
          onmouseenter={() => (hovered = m)}
          onfocus={() => (hovered = m)}
          onclick={() => onSelectMatch?.(m)}
        ></button>
      {/each}
    </div>
  </div>

  <div class="jg-card" style="min-height: 68px; padding: 10px 14px;">
    {#if hovered}
      <div class="jg-row" style="justify-content: space-between;">
        <div class="jg-row">
          <strong>#{hovered.entry.rank}</strong>
          <span style="font-size: 1.15rem; font-weight: 700;">{hovered.entry.word}</span>
          {#if hovered.entry.kana && hovered.entry.kana !== hovered.entry.word}
            <span class="jg-muted">({hovered.entry.kana})</span>
          {/if}
          <span class="jg-pill">{tierLabel(hovered.tier)}</span>
          {#if hovered.isFreeWin}
            <span class="jg-pill jg-pill-freewin">Free Win (all kanji known)</span>
          {/if}
        </div>
        <span class="jg-muted">
          {hovered.known ? "Click to open note" : "Click to create note"}
        </span>
      </div>
      <div style="margin-top: 4px;">{hovered.entry.meaning}</div>
      {#if hovered.entry.sentenceJp}
        <div class="jg-muted" style="margin-top: 4px;">
          {hovered.entry.sentenceJp}
          {#if hovered.entry.sentenceEn}
            — <em>{hovered.entry.sentenceEn}</em>
          {/if}
        </div>
      {/if}
      {#if hovered.note}
        <div class="jg-row jg-muted" style="margin-top: 4px; font-size: 0.78rem;">
          <span>Note: {hovered.note.relPath}</span>
          {#if hovered.note.rec}
            <span>· Rec S={hovered.note.rec.stability}d (due {hovered.note.rec.due})</span>
          {/if}
          {#if hovered.note.prod}
            <span>· Prod S={hovered.note.prod.stability}d (due {hovered.note.prod.due})</span>
          {/if}
        </div>
      {/if}
    {:else}
      <div class="jg-muted">
        Hover any cell to inspect rank, reading, meaning, example sentence, and SRS state. Click a cell to open or create its note.
      </div>
    {/if}
  </div>

  <div class="jg-row jg-muted" style="font-size: 0.78rem;">
    {#if colorMode === "presence"}
      <span><strong style="color:#00ffcc;">■</strong> In Vault</span>
      <span><strong style="color:#666;">■</strong> Missing</span>
    {:else if colorMode === "prod_gap"}
      <span><strong style="color:#10b981;">■</strong> Active Recall Strong</span>
      <span><strong style="color:#60a5fa;">■</strong> Building Recall</span>
      <span><strong style="color:#c084fc;">■</strong> Rec &gt;&gt; Prod Gap</span>
      <span><strong style="color:#475569;">■</strong> Unreviewed</span>
      <span><strong style="color:#555;">■</strong> Missing</span>
    {:else}
      <span><strong style="color:#10b981;">■</strong> Mastered</span>
      <span><strong style="color:#14b8a6;">■</strong> Rec Only</span>
      <span><strong style="color:#3b82f6;">■</strong> Learning</span>
      <span><strong style="color:#f59e0b;">■</strong> To Learn</span>
      <span><strong style="color:#f97316;">■</strong> Overdue</span>
      <span><strong style="color:#666;">■</strong> Missing</span>
      <span><strong style="color:#facc15;">□</strong> Free Win (Kanji Known)</span>
    {/if}
  </div>
</div>
