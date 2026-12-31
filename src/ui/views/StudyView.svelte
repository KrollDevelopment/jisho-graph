<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { toHiragana } from "wanakana";
  import type { JishoPluginBridge, StudyLaunchFilter } from "../context";
  import type { SrsRatingName, StudyQueueItem } from "../../core/types";
  import { buildStudyQueue, type StudyMode } from "../../core/srs/queueBuilder";
  import { previewRatings } from "../../core/srs/fsrsEngine";
  import { normalizeToHiragana } from "../../core/schema/filenameParser";
  import {
    serializeStudyFilter,
    type StudyViewState,
  } from "../../core/navigation/viewState";

  let {
    bridge,
    initialMode = "mixed",
    initialFilter,
    initialIncludeNew = true,
    onStateChange,
    isViewActive = () => true,
  }: {
    bridge: JishoPluginBridge;
    initialMode?: StudyMode;
    initialFilter?: StudyLaunchFilter;
    initialIncludeNew?: boolean;
    onStateChange?: (state: StudyViewState) => void;
    isViewActive?: () => boolean;
  } = $props();

  let mode = $state<StudyMode>(untrack(() => initialMode));
  let selectedTopicPath = $state<string>(untrack(() => initialFilter?.topicPath ?? ""));
  let customPaths = $state<Set<string> | null>(
    untrack(() => (initialFilter?.paths ? new Set(initialFilter.paths) : null)),
  );
  let customFilterLabel = $state<string>(untrack(() => initialFilter?.label ?? ""));
  let includeNotDue = $state<boolean>(
    untrack(() => Boolean(initialFilter?.includeNotDue)),
  );
  let includeNew = $state<boolean>(untrack(() => initialIncludeNew));

  $effect(() => {
    const filter = serializeStudyFilter({
      paths: customPaths ?? undefined,
      label: customFilterLabel || undefined,
      topicPath: selectedTopicPath || undefined,
      includeNotDue: includeNotDue || undefined,
    });
    onStateChange?.({
      mode,
      includeNew,
      ...(filter ? { filter } : {}),
    });
  });

  let queue = $state<StudyQueueItem[]>([]);
  let currentIndex = $state(0);
  let revealed = $state(false);
  let showHint = $state(false);
  let typedAnswer = $state("");
  let completedCount = $state(0);
  let cardStartTime = $state(Date.now());
  let busy = $state(false);
  let indexVersion = $state(0);
  let bodyEl = $state<HTMLDivElement | null>(null);

  const topics = $derived.by(() => {
    void indexVersion;
    return bridge.getTopicNotes();
  });
  const currentItem = $derived(queue[currentIndex] ?? null);
  // Always hydrate from live VaultIndex so re-queued "Again" cards never use stale SRS state
  const currentNote = $derived.by(() => {
    void indexVersion;
    if (!currentItem) return null;
    return bridge.getIndex().getByPath(currentItem.note.path) ?? currentItem.note;
  });
  const settings = $derived(bridge.getSettings());

  const previews = $derived.by(() => {
    if (!currentItem || !currentNote) return null;
    const track =
      currentItem.direction === "rec" ? currentNote.rec : currentNote.prod;
    return previewRatings(track, settings.srs, new Date());
  });

  const typedMatchStatus = $derived.by(() => {
    if (!currentItem || !currentNote || currentItem.direction !== "prod" || !typedAnswer.trim()) {
      return null;
    }
    const raw = typedAnswer.trim();
    const asHira = normalizeToHiragana(toHiragana(raw));
    const expectedForms = [
      ...currentNote.jp,
      currentNote.kana,
      normalizeToHiragana(currentNote.kana),
    ].filter(Boolean);

    if (expectedForms.includes(raw) || expectedForms.includes(asHira)) {
      return "match";
    }
    return "mismatch";
  });

  function rebuildQueue() {
    const notes = bridge.getIndex().getStudyNotes();
    const linkedPaths = customPaths
      ? customPaths
      : selectedTopicPath
        ? bridge.getConnectedPaths(selectedTopicPath)
        : undefined;

    queue = buildStudyQueue(notes, settings.srs, {
      mode,
      includeNew,
      includeNotDue,
      linkedPaths,
    });
    currentIndex = 0;
    completedCount = 0;
    revealed = false;
    showHint = false;
    typedAnswer = "";
    cardStartTime = Date.now();
  }

  function clearCustomFilter() {
    customPaths = null;
    customFilterLabel = "";
    selectedTopicPath = "";
    includeNotDue = false;
    rebuildQueue();
  }

  onMount(() => {
    rebuildQueue();
    const unsub = bridge.onIndexChange(() => {
      indexVersion++;
    });

    const onKeyDown = (e: KeyboardEvent) => {
      // Only handle hotkeys when this StudyView is the active Obsidian leaf
      if (!isViewActive()) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable
      ) {
        if (e.key === "Enter" && !revealed && currentItem && target instanceof HTMLInputElement) {
          e.preventDefault();
          revealCard();
        }
        return;
      }
      if (!currentItem || !currentNote) return;
      if (e.code === "Space" && !revealed) {
        e.preventDefault();
        revealCard();
      } else if (revealed && !busy) {
        if (e.key === "1") void grade("again");
        else if (e.key === "2") void grade("hard");
        else if (e.key === "3") void grade("good");
        else if (e.key === "4") void grade("easy");
      }
      if (e.key.toLowerCase() === "a") {
        bridge.speakJapanese(currentNote.primaryJp || currentNote.kana);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      unsub();
      window.removeEventListener("keydown", onKeyDown);
    };
  });

  let renderSeq = 0;
  $effect(() => {
    const seq = ++renderSeq;
    let disposeRender: (() => void) | null = null;
    let cancelled = false;

    if (revealed && currentNote && bodyEl) {
      const targetEl = bodyEl;
      targetEl.innerHTML = "";
      void bridge
        .renderMarkdown(currentNote.bodyText, targetEl, currentNote.path)
        .then((dispose) => {
          if (cancelled || seq !== renderSeq) {
            dispose();
            return;
          }
          disposeRender = dispose;
        });
    }

    return () => {
      cancelled = true;
      disposeRender?.();
      disposeRender = null;
    };
  });

  function revealCard() {
    revealed = true;
    if (settings.srs.enableAudioTts && currentNote) {
      bridge.speakJapanese(currentNote.primaryJp || currentNote.kana);
    }
  }

  async function grade(rating: SrsRatingName) {
    if (!currentItem || !currentNote || busy) return;
    busy = true;
    try {
      const durationMs = Math.max(0, Date.now() - cardStartTime);
      await bridge.recordCardReview(
        currentNote,
        currentItem.direction,
        rating,
        durationMs,
      );
      completedCount++;

      // Always re-queue intraday "again" cards (including when it is the final card)
      if (rating === "again") {
        const refreshed = bridge.getIndex().getByPath(currentNote.path) ?? currentNote;
        const insertAt = Math.min(queue.length, currentIndex + 4);
        const requeued: StudyQueueItem = {
          ...currentItem,
          note: refreshed,
          isNew: false,
        };
        queue = [
          ...queue.slice(0, insertAt),
          requeued,
          ...queue.slice(insertAt),
        ];
      }

      currentIndex++;
      revealed = false;
      showHint = false;
      typedAnswer = "";
      cardStartTime = Date.now();
    } finally {
      busy = false;
    }
  }
</script>

<div class="jg-root">
  <div class="jg-study-shell">
    <div class="jg-header" style="margin-bottom: 4px;">
      <h2>SRS Study Session</h2>
      <div class="jg-row">
        <span class="jg-pill">Done: {completedCount}</span>
        <span class="jg-pill">Remaining: {Math.max(0, queue.length - currentIndex)}</span>
      </div>
    </div>

    <div class="jg-card" style="padding: 10px 12px;">
      <div class="jg-row" style="justify-content: space-between;">
        <div class="jg-row">
          <select
            class="jg-select"
            aria-label="Study Mode"
            bind:value={mode}
            onchange={rebuildQueue}
          >
            <option value="mixed">Mixed (Rec + Prod)</option>
            <option value="rec_only">Recognition Only (JP → EN)</option>
            <option value="prod_only">Production Only (EN → JP)</option>
            <option value="asymmetric_gap">Asymmetric Recall Gap</option>
          </select>

          <select
            class="jg-select"
            aria-label="Topic Filter"
            bind:value={selectedTopicPath}
            onchange={() => {
              customPaths = null;
              customFilterLabel = "";
              includeNotDue = false;
              rebuildQueue();
            }}
          >
            <option value="">All Topics</option>
            {#each topics as t (t.path)}
              <option value={t.path}>{t.title} ({t.linkedStudyCount})</option>
            {/each}
          </select>

          {#if customPaths}
            <span class="jg-pill jg-pill-info">
              Cluster: {customFilterLabel || `${customPaths.size} notes`}
              <button
                type="button"
                class="jg-link"
                style="margin-left: 4px; color: inherit; font-weight: 700;"
                title="Clear cluster filter"
                onclick={clearCustomFilter}
              >
                ×
              </button>
            </span>
          {/if}

          <label class="jg-row jg-muted" style="gap: 4px; cursor: pointer;">
            <input type="checkbox" bind:checked={includeNew} onchange={rebuildQueue} />
            Include New
          </label>
        </div>

        <button class="jg-btn jg-btn-sm" onclick={rebuildQueue}>Refresh Deck</button>
      </div>
    </div>

    {#if currentItem && currentNote}
      <div class="jg-flashcard">
        <div class="jg-row" style="justify-content: space-between; margin-bottom: 8px;">
          <div class="jg-row">
            <span class="jg-pill {currentItem.direction === 'rec' ? 'jg-pill-rec' : 'jg-pill-prod'}">
              {currentItem.direction === "rec" ? "Recognition · JP → EN" : "Production · EN → JP"}
            </span>
            {#if currentNote.subtype}
              <span class="jg-pill">{currentNote.subtype}</span>
            {:else if currentNote.type}
              <span class="jg-pill">{currentNote.type}</span>
            {/if}
            {#if currentItem.isNew}
              <span class="jg-pill jg-pill-info">New</span>
            {/if}
          </div>

          <div class="jg-row">
            <button
              class="jg-btn jg-btn-sm"
              title="Play Japanese TTS (A)"
              onclick={() => bridge.speakJapanese(currentNote.primaryJp || currentNote.kana)}
            >
              🔊 Audio
            </button>
            <button
              class="jg-btn jg-btn-sm"
              onclick={() => bridge.openNote(currentNote.path, true)}
            >
              Open Note
            </button>
          </div>
        </div>

        {#if currentItem.direction === "rec"}
          <!-- Recognition Front: Show Japanese -->
          <div class="jg-card-jp">{currentNote.jp.join(" ・ ")}</div>
          {#if (settings.srs.showFuriganaOnRecFront || showHint || revealed) && currentNote.kana && currentNote.kana !== currentNote.primaryJp}
            <div class="jg-card-kana">{currentNote.kana}</div>
          {/if}
          {#if !revealed && !settings.srs.showFuriganaOnRecFront && !showHint && currentNote.kana && currentNote.kana !== currentNote.primaryJp}
            <button class="jg-btn jg-btn-sm" onclick={() => (showHint = true)}>
              Show Reading Hint
            </button>
          {/if}
        {:else}
          <!-- Production Front: Show English Meaning -->
          <div class="jg-card-meaning">{currentNote.meaning || "(No English meaning set)"}</div>
          {#if !revealed}
            <div class="jg-col" style="align-items: center; margin-top: 10px;">
              <input
                class="jg-input"
                style="max-width: 320px; width: 100%; text-align: center; font-size: 1.05rem;"
                placeholder="Type Japanese or romaji (optional)..."
                bind:value={typedAnswer}
              />
              {#if !showHint && currentNote.kana}
                <button class="jg-btn jg-btn-sm" onclick={() => (showHint = true)}>
                  First Mora Hint ({currentNote.kana.slice(0, 1)}…)
                </button>
              {:else if showHint && currentNote.kana}
                <div class="jg-muted">Starts with: <strong>{currentNote.kana.slice(0, 2)}…</strong></div>
              {/if}
            </div>
          {/if}
        {/if}

        {#if !revealed}
          <div style="margin-top: 22px;">
            <button
              class="jg-btn jg-btn-primary"
              style="width: 100%; max-width: 320px; min-height: 46px; font-size: 1rem;"
              onclick={revealCard}
            >
              Show Answer (Space)
            </button>
          </div>
        {:else}
          <!-- Revealed Back -->
          <div style="margin-top: 14px; padding-top: 14px; border-top: 1px dashed var(--background-modifier-border);">
            {#if currentItem.direction === "prod"}
              <div class="jg-card-jp">{currentNote.jp.join(" ・ ")}</div>
              {#if currentNote.kana && currentNote.kana !== currentNote.primaryJp}
                <div class="jg-card-kana">{currentNote.kana}</div>
              {/if}
              {#if typedMatchStatus === "match"}
                <span class="jg-pill jg-pill-success">Exact Recall Match</span>
              {:else if typedMatchStatus === "mismatch"}
                <span class="jg-pill jg-pill-warning">You typed: {typedAnswer}</span>
              {/if}
            {:else}
              <div class="jg-card-meaning">{currentNote.meaning}</div>
            {/if}

            {#if settings.srs.showRomajiOnReveal && currentNote.romaji}
              <div class="jg-muted">{currentNote.romaji}</div>
            {/if}

            {#if currentNote.type === "kanji" && (currentNote.kun.length > 0 || currentNote.on.length > 0)}
              <div class="jg-row" style="justify-content: center; margin-top: 8px;">
                {#if currentNote.kun.length > 0}
                  <span class="jg-pill">くん: {currentNote.kun.join("、")}</span>
                {/if}
                {#if currentNote.on.length > 0}
                  <span class="jg-pill">オン: {currentNote.on.join("、")}</span>
                {/if}
              </div>
            {/if}

            <div class="jg-row" style="justify-content: center; margin-top: 10px;">
              <button
                class="jg-btn jg-btn-sm"
                onclick={() =>
                  bridge.openPromptModal({
                    tab: "nihongo_connecto",
                    jp: currentNote.primaryJp,
                    kana: currentNote.kana,
                    romaji: currentNote.romaji,
                    meaning: currentNote.meaning,
                    excludePath: currentNote.path,
                  })}
              >
                Enrich Connections (Prompt)
              </button>
            </div>
          </div>

          <!-- Actual Obsidian Note Connections & Mnemonics -->
          <div class="jg-card-body markdown-rendered" bind:this={bodyEl}></div>
        {/if}
      </div>

      {#if revealed && previews}
        <div class="jg-rating-bar">
          <button
            class="jg-rate-btn jg-rate-again"
            disabled={busy}
            onclick={() => grade("again")}
          >
            <span>1 · Again</span>
            <span class="jg-rate-ivl">{previews.again.intervalLabel}</span>
          </button>
          <button
            class="jg-rate-btn jg-rate-hard"
            disabled={busy}
            onclick={() => grade("hard")}
          >
            <span>2 · Hard</span>
            <span class="jg-rate-ivl">{previews.hard.intervalLabel}</span>
          </button>
          <button
            class="jg-rate-btn jg-rate-good"
            disabled={busy}
            onclick={() => grade("good")}
          >
            <span>3 · Good</span>
            <span class="jg-rate-ivl">{previews.good.intervalLabel}</span>
          </button>
          <button
            class="jg-rate-btn jg-rate-easy"
            disabled={busy}
            onclick={() => grade("easy")}
          >
            <span>4 · Easy</span>
            <span class="jg-rate-ivl">{previews.easy.intervalLabel}</span>
          </button>
        </div>
      {/if}
    {:else}
      <div class="jg-card jg-empty">
        <div style="font-size: 1.2rem; font-weight: 600; margin-bottom: 6px;">
          {completedCount > 0 ? "Session Complete! お疲れさまでした！" : "No cards due for this filter"}
        </div>
        <div class="jg-muted" style="margin-bottom: 14px;">
          {#if completedCount > 0}
            You completed {completedCount} reviews.
          {:else}
            Try enabling "Include New", switching modes, or clearing the topic filter.
          {/if}
        </div>
        <div class="jg-row" style="justify-content: center;">
          <button class="jg-btn jg-btn-primary" onclick={rebuildQueue}>Reload Deck</button>
          <button class="jg-btn" onclick={() => bridge.openFrequencyView()}>
            Explore Frequency Grid
          </button>
        </div>
      </div>
    {/if}
  </div>
</div>
