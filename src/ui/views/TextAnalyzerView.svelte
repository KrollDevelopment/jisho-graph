<script lang="ts">
  import { onMount, untrack } from "svelte";
  import type {
    JishoPluginBridge,
    ConversationUpdateItem,
    TextAnalyzerTab,
  } from "../context";
  import type {
    CoverageReport,
    RecognitionAnalysisResult,
    SuggestedVocabCandidate,
  } from "../../core/types";
  import {
    analyzeConversation,
    type ConversationAnalysisResult,
  } from "../../core/nlp/conversationParser";
  import { analyzeRecognitionText } from "../../core/nlp/recognitionParser";
  import { analyzeTextCoverage } from "../../core/nlp/coverageAnalyzer";
  import type { PassiveUpdateMode } from "../../core/srs/fsrsEngine";
  import { hasKanji } from "../../core/schema/filenameParser";
  import {
    resolveDefaultFolder,
    type CreateStudyNoteInput,
  } from "../../obsidian/noteCreator";
  import type {
    TextAnalyzerEphemeralState,
    TextAnalyzerViewState,
  } from "../../core/navigation/viewState";

  let {
    bridge,
    initialTab = "recognition",
    initialEphemeral,
    onStateChange,
    onEphemeralChange,
  }: {
    bridge: JishoPluginBridge;
    initialTab?: TextAnalyzerTab;
    initialEphemeral?: TextAnalyzerEphemeralState;
    onStateChange?: (state: TextAnalyzerViewState) => void;
    onEphemeralChange?: (state: TextAnalyzerEphemeralState) => void;
  } = $props();

  let activeTab = $state<TextAnalyzerTab>(untrack(() => initialTab));
  let dictInstalled = $state(false);
  let analyzing = $state(false);
  let indexVersion = $state(0);

  // Recognition tab state
  let recText = $state(untrack(() => initialEphemeral?.recText ?? ""));
  let recSourceLabel = $state(untrack(() => initialEphemeral?.recSourceLabel ?? ""));
  let recUpdateMode = $state<PassiveUpdateMode>("fsrs_good");
  let recResult = $state<RecognitionAnalysisResult | null>(null);
  let recSelectedPaths = $state<Set<string>>(new Set());
  let recIncludeKanjiNotes = $state(false);
  let recSelectedKanjiPaths = $state<Set<string>>(new Set());
  let recApplying = $state(false);
  let recSuggestionTab = $state<"vocab" | "kanji">("vocab");
  let recVocabSort = $state<"priority" | "count" | "rank" | "free_win">("priority");
  let recFreeWinOnly = $state(false);
  let recSelectedNewVocab = $state<Set<string>>(new Set());
  let recSelectedNewKanji = $state<Set<string>>(new Set());
  let recBatchCreating = $state(false);

  const DEFAULT_USER_SPEAKERS = "User, Me";

  // Conversation tab state
  let convoText = $state(untrack(() => initialEphemeral?.convoText ?? ""));
  let convoSourceLabel = $state(untrack(() => initialEphemeral?.convoSourceLabel ?? ""));
  let userSpeakers = $state(
    untrack(() => initialEphemeral?.userSpeakers ?? DEFAULT_USER_SPEAKERS),
  );
  let updateMode = $state<PassiveUpdateMode>("fsrs_good");
  let convoResult = $state<ConversationAnalysisResult | null>(null);
  let selectedKeys = $state<Set<string>>(new Set());
  let applying = $state(false);

  // Coverage tab state
  let mediaText = $state(untrack(() => initialEphemeral?.mediaText ?? ""));
  let mediaFilename = $state(untrack(() => initialEphemeral?.mediaFilename ?? ""));
  let coverageReport = $state<CoverageReport | null>(null);

  export function applyEphemeralState(next: TextAnalyzerEphemeralState): void {
    const nextRecText = next.recText ?? "";
    const nextRecSourceLabel = next.recSourceLabel ?? "";
    if (nextRecText !== recText || nextRecSourceLabel !== recSourceLabel) {
      recResult = null;
      recSelectedPaths = new Set();
      recSelectedKanjiPaths = new Set();
      recSelectedNewVocab = new Set();
      recSelectedNewKanji = new Set();
    }
    recText = nextRecText;
    recSourceLabel = nextRecSourceLabel;

    const nextConvoText = next.convoText ?? "";
    const nextConvoSourceLabel = next.convoSourceLabel ?? "";
    const nextUserSpeakers = next.userSpeakers ?? DEFAULT_USER_SPEAKERS;
    if (
      nextConvoText !== convoText ||
      nextConvoSourceLabel !== convoSourceLabel ||
      nextUserSpeakers !== userSpeakers
    ) {
      convoResult = null;
      selectedKeys = new Set();
    }
    convoText = nextConvoText;
    convoSourceLabel = nextConvoSourceLabel;
    userSpeakers = nextUserSpeakers;

    const nextMediaText = next.mediaText ?? "";
    const nextMediaFilename = next.mediaFilename ?? "";
    if (nextMediaText !== mediaText || nextMediaFilename !== mediaFilename) {
      coverageReport = null;
    }
    mediaText = nextMediaText;
    mediaFilename = nextMediaFilename;
  }

  $effect(() => {
    onStateChange?.({ tab: activeTab });
  });

  $effect(() => {
    onEphemeralChange?.({
      ...(recText ? { recText } : {}),
      ...(recSourceLabel ? { recSourceLabel } : {}),
      ...(convoText ? { convoText } : {}),
      ...(convoSourceLabel ? { convoSourceLabel } : {}),
      ...(userSpeakers ? { userSpeakers } : {}),
      ...(mediaText ? { mediaText } : {}),
      ...(mediaFilename ? { mediaFilename } : {}),
    });
  });

  onMount(() => {
    void bridge.isDictionaryInstalled().then((installed) => {
      dictInstalled = installed;
    });
    return bridge.onIndexChange(() => {
      indexVersion++;
    });
  });

  const recTotalSelectedUpdates = $derived(
    recSelectedPaths.size + (recIncludeKanjiNotes ? recSelectedKanjiPaths.size : 0),
  );

  const filteredSuggestedVocab = $derived.by((): SuggestedVocabCandidate[] => {
    if (!recResult) return [];
    let list = recResult.suggestedVocab;
    if (recFreeWinOnly) {
      list = list.filter((c) => c.isFreeWin);
    }
    const copy = [...list];
    switch (recVocabSort) {
      case "count":
        copy.sort((a, b) => b.count - a.count || b.priorityScore - a.priorityScore);
        break;
      case "rank":
        copy.sort(
          (a, b) => (a.freqRank ?? 999_999) - (b.freqRank ?? 999_999) || b.count - a.count,
        );
        break;
      case "free_win":
        copy.sort(
          (a, b) =>
            Number(b.isFreeWin) - Number(a.isFreeWin) ||
            b.priorityScore - a.priorityScore,
        );
        break;
      case "priority":
      default:
        break;
    }
    return copy;
  });

  const existingVocabPaths = $derived.by((): Map<string, string> => {
    void indexVersion;
    const map = new Map<string, string>();
    if (!recResult) return map;
    const index = bridge.getIndex();
    for (const cand of recResult.suggestedVocab) {
      const matched = index.findWordMatch(cand.lemma, cand.reading);
      if (matched) map.set(cand.lemma, matched.note.path);
    }
    return map;
  });

  const existingKanjiPaths = $derived.by((): Map<string, string> => {
    void indexVersion;
    const map = new Map<string, string>();
    if (!recResult) return map;
    const index = bridge.getIndex();
    for (const cand of recResult.suggestedKanji) {
      const matched = index.getKanjiNote(cand.kanji);
      if (matched) map.set(cand.kanji, matched.path);
    }
    return map;
  });

  function formatError(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }

  async function loadActiveInto(target: TextAnalyzerTab) {
    const active = await bridge.getActiveNoteText();
    if (!active) {
      bridge.notify("No active Markdown note found.");
      return;
    }
    if (target === "recognition") {
      recText = active.text;
      recSourceLabel = active.path;
      await runRecognitionAnalysis();
    } else if (target === "conversation") {
      convoText = active.text;
      convoSourceLabel = active.path;
      await runConversationAnalysis();
    } else {
      mediaText = active.text;
      mediaFilename = active.path;
      await runCoverageAnalysis();
    }
  }

  async function handleRecFileUpload(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      recSourceLabel = file.name;
      recText = await file.text();
      await runRecognitionAnalysis();
    } catch (err) {
      bridge.notify(`Failed to load file: ${formatError(err)}`);
    } finally {
      input.value = "";
    }
  }

  async function runRecognitionAnalysis() {
    if (!recText.trim()) return;
    analyzing = true;
    try {
      const tokenizer = await bridge.getTokenizer();
      const freqEntryMap = await bridge.getFrequencyEntryMap();
      const res = await analyzeRecognitionText(recText, bridge.getIndex(), tokenizer, {
        filename: recSourceLabel || undefined,
        freqEntryMap,
      });
      recResult = res;
      recSelectedPaths = new Set(
        res.matchedNotes
          .filter((m) => m.note.status !== "suspended")
          .map((m) => m.note.path),
      );
      recSelectedKanjiPaths = new Set(
        res.matchedKanjiNotes
          .filter((m) => m.note.status !== "suspended")
          .map((m) => m.note.path),
      );
      recSelectedNewVocab = new Set();
      recSelectedNewKanji = new Set();
    } catch (err) {
      bridge.notify(`Recognition analysis failed: ${formatError(err)}`);
    } finally {
      analyzing = false;
    }
  }

  function toggleRecNote(path: string) {
    const next = new Set(recSelectedPaths);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    recSelectedPaths = next;
  }

  function toggleRecKanjiNote(path: string) {
    const next = new Set(recSelectedKanjiPaths);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    recSelectedKanjiPaths = next;
  }

  function selectRecMatched(mode: "all" | "none" | "exclude_to_learn") {
    if (!recResult) return;
    if (mode === "none") {
      recSelectedPaths = new Set();
      return;
    }
    recSelectedPaths = new Set(
      recResult.matchedNotes
        .filter((m) => {
          if (m.note.status === "suspended") return false;
          if (mode === "exclude_to_learn" && m.note.status === "to_learn") return false;
          return true;
        })
        .map((m) => m.note.path),
    );
  }

  function toggleSuggestedVocab(lemma: string) {
    const next = new Set(recSelectedNewVocab);
    if (next.has(lemma)) next.delete(lemma);
    else next.add(lemma);
    recSelectedNewVocab = next;
  }

  function toggleSuggestedKanji(kanji: string) {
    const next = new Set(recSelectedNewKanji);
    if (next.has(kanji)) next.delete(kanji);
    else next.add(kanji);
    recSelectedNewKanji = next;
  }

  async function applyRecognitionUpdates() {
    if (!recResult || recTotalSelectedUpdates === 0 || recApplying) return;
    recApplying = true;
    try {
      const items: ConversationUpdateItem[] = [];
      for (const m of recResult.matchedNotes) {
        if (!recSelectedPaths.has(m.note.path)) continue;
        items.push({
          note: m.note,
          direction: "rec",
          mode: recUpdateMode,
        });
      }
      if (recIncludeKanjiNotes) {
        for (const m of recResult.matchedKanjiNotes) {
          if (!recSelectedKanjiPaths.has(m.note.path)) continue;
          items.push({
            note: m.note,
            direction: "rec",
            mode: recUpdateMode,
          });
        }
      }
      const res = await bridge.applyConversationUpdates(items);
      const updatedPathSet = new Set(res.updatedTracks.map((t) => t.path));
      recSelectedPaths = new Set(
        [...recSelectedPaths].filter((p) => !updatedPathSet.has(p)),
      );
      if (recIncludeKanjiNotes) {
        recSelectedKanjiPaths = new Set(
          [...recSelectedKanjiPaths].filter((p) => !updatedPathSet.has(p)),
        );
      }
      if (res.failed > 0) {
        bridge.notify(
          `Updated ${res.updatedCount} note(s); ${res.failed} failed (${res.errors[0]}). Failed note(s) remain selected.`,
        );
      } else {
        bridge.notify(`Updated Recognition SRS metadata for ${res.updatedCount} note(s).`);
      }
    } catch (err) {
      bridge.notify(`Failed to apply recognition updates: ${formatError(err)}`);
    } finally {
      recApplying = false;
    }
  }

  async function batchCreateSelectedVocab() {
    if (!recResult || recSelectedNewVocab.size === 0 || recBatchCreating) return;
    recBatchCreating = true;
    try {
      const settings = bridge.getSettings();
      const inputs: CreateStudyNoteInput[] = [];
      for (const cand of recResult.suggestedVocab) {
        if (!recSelectedNewVocab.has(cand.lemma)) continue;
        if (existingVocabPaths.has(cand.lemma)) continue;
        const folder = resolveDefaultFolder(
          settings,
          "vocab",
          cand.suggestedSubtype,
        );
        inputs.push({
          type: "vocab",
          subtype: cand.suggestedSubtype,
          folder,
          jp: cand.lemma,
          kana: cand.reading,
          meaning: cand.meaning ?? "",
          kanaOnly: !hasKanji(cand.lemma),
          status: "to_learn",
          freqRank: cand.freqRank,
          exampleSentenceJp: cand.sampleQuote,
        });
      }
      const { createdPaths } = await bridge.createNotesBatch(inputs);
      recSelectedNewVocab = new Set();
      bridge.notify(
        createdPaths.length > 0
          ? `Added ${createdPaths.length} new vocab note(s) (status: to_learn).`
          : "All selected words are already in your vault.",
      );
    } catch (err) {
      bridge.notify(`Failed to create vocab notes: ${formatError(err)}`);
    } finally {
      recBatchCreating = false;
    }
  }

  async function batchCreateSelectedKanji() {
    if (!recResult || recSelectedNewKanji.size === 0 || recBatchCreating) return;
    recBatchCreating = true;
    try {
      const settings = bridge.getSettings();
      const folder = resolveDefaultFolder(settings, "kanji");
      const inputs: CreateStudyNoteInput[] = [];
      for (const cand of recResult.suggestedKanji) {
        if (!recSelectedNewKanji.has(cand.kanji)) continue;
        if (existingKanjiPaths.has(cand.kanji)) continue;
        inputs.push({
          type: "kanji",
          folder,
          jp: cand.kanji,
          meaning: "",
          status: "to_learn",
          exampleSentenceJp: cand.sampleQuote,
        });
      }
      const { createdPaths } = await bridge.createNotesBatch(inputs);
      recSelectedNewKanji = new Set();
      bridge.notify(
        createdPaths.length > 0
          ? `Added ${createdPaths.length} new kanji note(s) (to_learn).`
          : "All selected kanji are already in your vault.",
      );
    } catch (err) {
      bridge.notify(`Failed to create kanji notes: ${formatError(err)}`);
    } finally {
      recBatchCreating = false;
    }
  }

  async function runConversationAnalysis() {
    if (!convoText.trim()) return;
    analyzing = true;
    try {
      const tokenizer = await bridge.getTokenizer();
      const freqRankMap = await bridge.getFrequencyRankMap();
      const speakerList = userSpeakers
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await analyzeConversation(convoText, bridge.getIndex(), tokenizer, {
        userSpeakerNames: speakerList,
        freqRankMap,
      });
      convoResult = res;
      const keys = new Set<string>();
      for (const m of [...res.producedMatches, ...res.recognizedMatches]) {
        keys.add(`${m.direction}::${m.note.path}`);
      }
      selectedKeys = keys;
    } catch (err) {
      bridge.notify(`Conversation analysis failed: ${formatError(err)}`);
    } finally {
      analyzing = false;
    }
  }

  function toggleSelection(key: string) {
    const next = new Set(selectedKeys);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    selectedKeys = next;
  }

  async function applySelectedUpdates() {
    if (!convoResult || selectedKeys.size === 0 || applying) return;
    applying = true;
    try {
      const items: ConversationUpdateItem[] = [];
      for (const m of [...convoResult.producedMatches, ...convoResult.recognizedMatches]) {
        const key = `${m.direction}::${m.note.path}`;
        if (!selectedKeys.has(key)) continue;
        const effectiveMode: PassiveUpdateMode =
          m.flaggedInCorrections && updateMode === "fsrs_good" ? "fsrs_hard" : updateMode;
        items.push({
          note: m.note,
          direction: m.direction,
          mode: effectiveMode,
        });
      }
      const res = await bridge.applyConversationUpdates(items);
      const updatedKeySet = new Set(
        res.updatedTracks.map((t) => `${t.direction}::${t.path}`),
      );
      selectedKeys = new Set(
        [...selectedKeys].filter((k) => !updatedKeySet.has(k)),
      );
      if (res.failed > 0) {
        bridge.notify(
          `Updated ${res.updatedCount} track(s); ${res.failed} error(s) (${res.errors[0]}). Failed item(s) remain selected.`,
        );
      } else {
        bridge.notify(`Updated SRS metadata for ${res.updatedCount} vocabulary track(s).`);
      }
    } catch (err) {
      bridge.notify(`Failed to apply conversation updates: ${formatError(err)}`);
    } finally {
      applying = false;
    }
  }

  async function runCoverageAnalysis() {
    if (!mediaText.trim()) return;
    analyzing = true;
    try {
      const tokenizer = await bridge.getTokenizer();
      const freqRankMap = await bridge.getFrequencyRankMap();
      coverageReport = await analyzeTextCoverage(mediaText, bridge.getIndex(), tokenizer, {
        filename: mediaFilename || undefined,
        freqRankMap,
      });
    } catch (err) {
      bridge.notify(`Difficulty analysis failed: ${formatError(err)}`);
    } finally {
      analyzing = false;
    }
  }

  async function handleFileUpload(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      mediaFilename = file.name;
      mediaText = await file.text();
      await runCoverageAnalysis();
    } catch (err) {
      bridge.notify(`Failed to load file: ${formatError(err)}`);
    } finally {
      input.value = "";
    }
  }

  function coverageBadgeClass(label: CoverageReport["ratingLabel"]): string {
    switch (label) {
      case "Extensive":
        return "jg-pill-success";
      case "i+1 Sweet Spot":
        return "jg-pill-rec";
      case "Intensive":
        return "jg-pill-warning";
      case "Stretch":
        return "jg-pill-error";
    }
  }

  function statusPillClass(status: string): string {
    switch (status) {
      case "known":
        return "jg-pill-success";
      case "familiar":
        return "jg-pill-rec";
      case "learning":
        return "jg-pill-info";
      case "to_learn":
        return "jg-pill-warning";
      default:
        return "";
    }
  }
</script>

<div class="jg-root">
  <div class="jg-header">
    <h2>Japanese Text &amp; Conversation Analyzer</h2>
    <div class="jg-row">
      {#if dictInstalled}
        <span class="jg-pill jg-pill-success">Kuromoji IPADIC Ready (Lemmatization)</span>
      {:else}
        <span class="jg-pill jg-pill-warning">Intl.Segmenter Fallback</span>
        <button class="jg-btn jg-btn-sm" onclick={() => bridge.openSettingsTab()}>
          Download IPADIC
        </button>
      {/if}
    </div>
  </div>

  <div class="jg-tabs">
    <button
      class="jg-tab {activeTab === 'recognition' ? 'active' : ''}"
      onclick={() => (activeTab = "recognition")}
    >
      Recognition (Videos / Articles / Books)
    </button>
    <button
      class="jg-tab {activeTab === 'conversation' ? 'active' : ''}"
      onclick={() => (activeTab = "conversation")}
    >
      Conversation Review Updater
    </button>
    <button
      class="jg-tab {activeTab === 'coverage' ? 'active' : ''}"
      onclick={() => (activeTab = "coverage")}
    >
      Media / Text Difficulty Scorer
    </button>
  </div>

  {#if activeTab === "recognition"}
    <div class="jg-card" style="margin-bottom: 14px;">
      <div class="jg-row" style="justify-content: space-between; margin-bottom: 8px;">
        <div class="jg-row">
          <button class="jg-btn" onclick={() => loadActiveInto("recognition")}>
            Load Active Note
          </button>
          <label class="jg-btn" style="cursor: pointer;">
            Load .srt / .ass / .txt File
            <input
              type="file"
              accept=".txt,.srt,.ass,.ssa,.md"
              style="display: none;"
              onchange={handleRecFileUpload}
            />
          </label>
        </div>
        <div class="jg-row">
          <select class="jg-select" bind:value={recUpdateMode}>
            <option value="fsrs_good">FSRS Recognition Credit (Good)</option>
            <option value="touch_only">Update Last Reviewed Date Only</option>
          </select>
          <button
            class="jg-btn jg-btn-primary"
            disabled={analyzing || !recText.trim()}
            onclick={runRecognitionAnalysis}
          >
            {analyzing ? "Parsing..." : "Parse Recognition Text"}
          </button>
        </div>
      </div>

      {#if recSourceLabel}
        <div class="jg-muted" style="margin-bottom: 6px;">Source: {recSourceLabel}</div>
      {/if}

      <textarea
        class="jg-textarea"
        placeholder="Paste Japanese text from videos, articles, or books you've read/watched, or load an .srt/.ass/.txt subtitle file or active note..."
        bind:value={recText}
      ></textarea>
    </div>

    {#if recResult}
      <div class="jg-card" style="margin-bottom: 14px;">
        <div class="jg-row" style="justify-content: space-between;">
          <div class="jg-row">
            <span class="jg-pill jg-pill-rec">
              Vault Matches (JP → EN): {recResult.matchedNotes.length}
            </span>
            {#if recResult.matchedKanjiNotes.length > 0}
              <span class="jg-pill">
                Constituent Kanji in Vault: {recResult.matchedKanjiNotes.length}
              </span>
            {/if}
            <span class="jg-pill jg-pill-warning">
              Suggested Vocab: {recResult.suggestedVocab.length}
            </span>
            {#if recResult.suggestedKanji.length > 0}
              <span class="jg-pill jg-pill-info">
                Suggested Kanji: {recResult.suggestedKanji.length}
              </span>
            {/if}
            <span class="jg-pill jg-pill-success">
              Known: {recResult.coveragePct}%
            </span>
            <span class="jg-muted">Engine: {recResult.tokenizerName}</span>
          </div>
          <button
            class="jg-btn jg-btn-primary"
            disabled={recApplying || recTotalSelectedUpdates === 0}
            onclick={applyRecognitionUpdates}
          >
            {recApplying
              ? "Updating..."
              : `Apply ${recTotalSelectedUpdates} Recognition Update(s)`}
          </button>
        </div>
      </div>

      <!-- Existing Vault Notes Recognized -->
      <div class="jg-card" style="margin-bottom: 14px;">
        <div class="jg-row" style="justify-content: space-between; margin-bottom: 8px;">
          <div class="jg-row">
            <strong>Recognized Vault Notes (Updates `jg_rec_*`)</strong>
            <span class="jg-muted">
              {recSelectedPaths.size} / {recResult.matchedNotes.length} selected
            </span>
          </div>
          <div class="jg-row">
            <button
              class="jg-btn jg-btn-sm"
              onclick={() => selectRecMatched("all")}
            >
              Select All
            </button>
            <button
              class="jg-btn jg-btn-sm"
              onclick={() => selectRecMatched("exclude_to_learn")}
            >
              Exclude To Learn
            </button>
            <button
              class="jg-btn jg-btn-sm"
              onclick={() => selectRecMatched("none")}
            >
              Deselect All
            </button>
            {#if recResult.matchedKanjiNotes.length > 0}
              <label class="jg-row jg-muted" style="cursor: pointer; font-size: 0.82rem;">
                <input type="checkbox" bind:checked={recIncludeKanjiNotes} />
                Include {recResult.matchedKanjiNotes.length} constituent Kanji note(s)
              </label>
            {/if}
          </div>
        </div>

        {#if recResult.matchedNotes.length === 0}
          <p class="jg-muted">No matching vocabulary or grammar notes found in your vault.</p>
        {:else}
          <div class="jg-table-wrap">
            <table class="jg-table">
              <thead>
                <tr>
                  <th></th>
                  <th>Word</th>
                  <th>Status</th>
                  <th>Forms &amp; Context</th>
                </tr>
              </thead>
              <tbody>
                {#each recResult.matchedNotes as m (m.note.path)}
                  <tr>
                    <td>
                      <input
                        type="checkbox"
                        checked={recSelectedPaths.has(m.note.path)}
                        onchange={() => toggleRecNote(m.note.path)}
                      />
                    </td>
                    <td>
                      <button class="jg-link" onclick={() => bridge.openNote(m.note.path)}>
                        <strong>{m.note.primaryJp}</strong>
                      </button>
                      {#if m.note.kana && m.note.kana !== m.note.primaryJp}
                        <span class="jg-muted"> ({m.note.kana})</span>
                      {/if}
                      <span class="jg-muted"> ×{m.occurrences}</span>
                      {#if m.note.meaning}
                        <div class="jg-muted" style="font-size: 0.78rem;">{m.note.meaning}</div>
                      {/if}
                    </td>
                    <td>
                      <span class="jg-pill {statusPillClass(m.note.status)}">
                        {m.note.status}
                      </span>
                    </td>
                    <td class="jg-muted">
                      <div>{m.surfaceForms.join(", ")}</div>
                      <div style="font-size: 0.78rem;">{m.sampleQuotes[0]}</div>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}

        {#if recIncludeKanjiNotes && recResult.matchedKanjiNotes.length > 0}
          <div style="margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--background-modifier-border);">
            <div class="jg-row" style="justify-content: space-between; margin-bottom: 8px;">
              <strong>Constituent Kanji Notes in Vault (Updates `jg_rec_*`)</strong>
              <span class="jg-muted">
                {recSelectedKanjiPaths.size} / {recResult.matchedKanjiNotes.length} selected
              </span>
            </div>
            <div class="jg-table-wrap">
              <table class="jg-table">
                <thead>
                  <tr>
                    <th></th>
                    <th>Kanji</th>
                    <th>Status</th>
                    <th>Seen In Words &amp; Context</th>
                  </tr>
                </thead>
                <tbody>
                  {#each recResult.matchedKanjiNotes as m (m.note.path)}
                    <tr>
                      <td>
                        <input
                          type="checkbox"
                          checked={recSelectedKanjiPaths.has(m.note.path)}
                          onchange={() => toggleRecKanjiNote(m.note.path)}
                        />
                      </td>
                      <td>
                        <button class="jg-link" onclick={() => bridge.openNote(m.note.path)}>
                          <strong>{m.note.primaryJp}</strong>
                        </button>
                        <span class="jg-muted"> ×{m.occurrences}</span>
                        {#if m.note.meaning}
                          <div class="jg-muted" style="font-size: 0.78rem;">{m.note.meaning}</div>
                        {/if}
                      </td>
                      <td>
                        <span class="jg-pill {statusPillClass(m.note.status)}">
                          {m.note.status}
                        </span>
                      </td>
                      <td class="jg-muted">
                        <div>{m.surfaceForms.join("、")}</div>
                        <div style="font-size: 0.78rem;">{m.sampleQuotes[0]}</div>
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          </div>
        {/if}
      </div>

      <!-- Suggested New Notes to Add -->
      <div class="jg-card">
        <div class="jg-row" style="justify-content: space-between; margin-bottom: 10px;">
          <div class="jg-row">
            <strong>Suggested New Notes to Add</strong>
            <button
              class="jg-btn jg-btn-sm {recSuggestionTab === 'vocab' ? 'jg-btn-primary' : ''}"
              onclick={() => (recSuggestionTab = "vocab")}
            >
              Vocabulary ({recResult.suggestedVocab.length})
            </button>
            <button
              class="jg-btn jg-btn-sm {recSuggestionTab === 'kanji' ? 'jg-btn-primary' : ''}"
              onclick={() => (recSuggestionTab = "kanji")}
            >
              Kanji ({recResult.suggestedKanji.length})
            </button>
          </div>

          {#if recSuggestionTab === "vocab"}
            <div class="jg-row">
              <label class="jg-row jg-muted" style="cursor: pointer; font-size: 0.82rem;">
                <input type="checkbox" bind:checked={recFreeWinOnly} />
                Free Wins Only
              </label>
              <select class="jg-select" style="padding: 3px 8px; font-size: 0.82rem;" bind:value={recVocabSort}>
                <option value="priority">Sort: Smart Priority</option>
                <option value="count">Sort: Occurrences in Text</option>
                <option value="rank">Sort: Corpus Frequency Rank</option>
                <option value="free_win">Sort: Free Wins First</option>
              </select>
              <button
                class="jg-btn jg-btn-sm jg-btn-primary"
                disabled={recBatchCreating || recSelectedNewVocab.size === 0}
                onclick={batchCreateSelectedVocab}
              >
                {recBatchCreating
                  ? "Creating..."
                  : `+ Add Selected (${recSelectedNewVocab.size}) as To Learn`}
              </button>
            </div>
          {:else}
            <button
              class="jg-btn jg-btn-sm jg-btn-primary"
              disabled={recBatchCreating || recSelectedNewKanji.size === 0}
              onclick={batchCreateSelectedKanji}
            >
              {recBatchCreating
                ? "Creating..."
                : `+ Add Selected Kanji (${recSelectedNewKanji.size})`}
            </button>
          {/if}
        </div>

        {#if recSuggestionTab === "vocab"}
          {#if filteredSuggestedVocab.length === 0}
            <p class="jg-muted">
              {recFreeWinOnly
                ? "No Free Win suggestions found in this text."
                : "No unknown vocabulary words found — great coverage!"}
            </p>
          {:else}
            <div class="jg-table-wrap">
              <table class="jg-table">
                <thead>
                  <tr>
                    <th></th>
                    <th>Word</th>
                    <th>Reading / Type</th>
                    <th>Why Suggested</th>
                    <th>Meaning &amp; Context</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {#each filteredSuggestedVocab.slice(0, 60) as cand (cand.lemma)}
                    <tr>
                      <td>
                        <input
                          type="checkbox"
                          disabled={existingVocabPaths.has(cand.lemma)}
                          checked={recSelectedNewVocab.has(cand.lemma)}
                          onchange={() => toggleSuggestedVocab(cand.lemma)}
                        />
                      </td>
                      <td>
                        <strong>{cand.lemma}</strong>
                        <span class="jg-muted"> ×{cand.count}</span>
                      </td>
                      <td class="jg-muted">
                        <div>{cand.reading || "—"}</div>
                        <div style="font-size: 0.76rem;">{cand.suggestedSubtype}</div>
                      </td>
                      <td>
                        <div class="jg-row" style="gap: 4px;">
                          {#if cand.isFreeWin}
                            <span class="jg-pill jg-pill-freewin">Free Win</span>
                          {/if}
                          {#if cand.freqRank}
                            <span class="jg-pill jg-pill-info">#{cand.freqRank}</span>
                          {/if}
                          {#if !cand.isFreeWin && cand.knownKanjiCount > 0}
                            <span class="jg-pill">
                              {cand.knownKanjiCount}/{cand.totalKanjiCount} kanji
                            </span>
                          {/if}
                          {#if !cand.isFreeWin && !cand.freqRank && cand.knownKanjiCount === 0}
                            <span class="jg-muted">×{cand.count} in text</span>
                          {/if}
                        </div>
                      </td>
                      <td class="jg-muted">
                        {#if cand.meaning}
                          <div style="color: var(--text-normal); font-size: 0.84rem;">
                            {cand.meaning}
                          </div>
                        {/if}
                        {#if cand.sampleQuote}
                          <div style="font-size: 0.78rem;">{cand.sampleQuote}</div>
                        {/if}
                      </td>
                      <td>
                        {#if existingVocabPaths.has(cand.lemma)}
                          <button
                            class="jg-btn jg-btn-sm"
                            onclick={() => {
                              const p = existingVocabPaths.get(cand.lemma);
                              if (p) void bridge.openNote(p);
                            }}
                          >
                            In Vault ✓
                          </button>
                        {:else}
                          <div class="jg-row">
                            <button
                              class="jg-btn jg-btn-sm"
                              onclick={() =>
                                bridge.openQuickCreateModal({
                                  type: "vocab",
                                  subtype: cand.suggestedSubtype,
                                  jp: cand.lemma,
                                  kana: cand.reading,
                                  meaning: cand.meaning,
                                  kanaOnly: !hasKanji(cand.lemma),
                                  status: "to_learn",
                                  freqRank: cand.freqRank,
                                  exampleSentenceJp: cand.sampleQuote,
                                })}
                            >
                              + Create Note
                            </button>
                            <button
                              class="jg-btn jg-btn-sm"
                              onclick={() =>
                                bridge.openPromptModal({
                                  tab: "nihongo_connecto",
                                  jp: cand.lemma,
                                  kana: cand.reading,
                                  meaning: cand.meaning,
                                })}
                            >
                              Connecto
                            </button>
                          </div>
                        {/if}
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
        {:else}
          {#if recResult.suggestedKanji.length === 0}
            <p class="jg-muted">Every kanji in this text already has a note in your vault!</p>
          {:else}
            <div class="jg-table-wrap">
              <table class="jg-table">
                <thead>
                  <tr>
                    <th></th>
                    <th>Kanji</th>
                    <th>Count</th>
                    <th>Words in Text</th>
                    <th>Context</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {#each recResult.suggestedKanji as k (k.kanji)}
                    <tr>
                      <td>
                        <input
                          type="checkbox"
                          disabled={existingKanjiPaths.has(k.kanji)}
                          checked={recSelectedNewKanji.has(k.kanji)}
                          onchange={() => toggleSuggestedKanji(k.kanji)}
                        />
                      </td>
                      <td><strong style="font-size: 1.15rem;">{k.kanji}</strong></td>
                      <td>×{k.occurrences}</td>
                      <td>{k.wordsInText.join("、")}</td>
                      <td class="jg-muted" style="font-size: 0.78rem;">
                        {k.sampleQuote ?? ""}
                      </td>
                      <td>
                        {#if existingKanjiPaths.has(k.kanji)}
                          <button
                            class="jg-btn jg-btn-sm"
                            onclick={() => {
                              const p = existingKanjiPaths.get(k.kanji);
                              if (p) void bridge.openNote(p);
                            }}
                          >
                            In Vault ✓
                          </button>
                        {:else}
                          <div class="jg-row">
                            <button
                              class="jg-btn jg-btn-sm"
                              onclick={() =>
                                bridge.openQuickCreateModal({
                                  type: "kanji",
                                  jp: k.kanji,
                                  status: "to_learn",
                                  exampleSentenceJp: k.sampleQuote,
                                })}
                            >
                              + Kanji Note
                            </button>
                            <button
                              class="jg-btn jg-btn-sm"
                              onclick={() =>
                                bridge.openPromptModal({
                                  tab: "nihongo_connecto",
                                  jp: k.kanji,
                                })}
                            >
                              Connecto
                            </button>
                          </div>
                        {/if}
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
        {/if}
      </div>
    {/if}
  {:else if activeTab === "conversation"}
    <div class="jg-card" style="margin-bottom: 14px;">
      <div class="jg-row" style="justify-content: space-between; margin-bottom: 8px;">
        <div class="jg-row">
          <button class="jg-btn" onclick={() => loadActiveInto("conversation")}>
            Load Active Note
          </button>
          <input
            class="jg-input"
            style="width: 210px;"
            title="Comma-separated labels identifying YOUR utterances (counted as Production)"
            placeholder="Your speaker labels..."
            bind:value={userSpeakers}
          />
        </div>
        <div class="jg-row">
          <select class="jg-select" bind:value={updateMode}>
            <option value="fsrs_good">FSRS Credit (Good / Hard if corrected)</option>
            <option value="touch_only">Update Last Reviewed Date Only</option>
          </select>
          <button
            class="jg-btn jg-btn-primary"
            disabled={analyzing || !convoText.trim()}
            onclick={runConversationAnalysis}
          >
            {analyzing ? "Parsing..." : "Parse Conversation"}
          </button>
        </div>
      </div>

      {#if convoSourceLabel}
        <div class="jg-muted" style="margin-bottom: 6px;">Source: {convoSourceLabel}</div>
      {/if}

      <textarea
        class="jg-textarea"
        placeholder="Paste an AI Conversation Summary, Tandem chat, or click 'Load Active Note'..."
        bind:value={convoText}
      ></textarea>
    </div>

    {#if convoResult}
      <div class="jg-card" style="margin-bottom: 14px;">
        <div class="jg-row" style="justify-content: space-between;">
          <div class="jg-row">
            <span class="jg-pill jg-pill-prod">
              Produced (EN → JP): {convoResult.producedMatches.length}
            </span>
            <span class="jg-pill jg-pill-rec">
              Recognized (JP → EN): {convoResult.recognizedMatches.length}
            </span>
            <span class="jg-pill">Unknown Words: {convoResult.unknownWords.length}</span>
            <span class="jg-muted">Engine: {convoResult.tokenizerName}</span>
          </div>
          <button
            class="jg-btn jg-btn-primary"
            disabled={applying || selectedKeys.size === 0}
            onclick={applySelectedUpdates}
          >
            {applying ? "Updating..." : `Apply ${selectedKeys.size} Review Update(s)`}
          </button>
        </div>
      </div>

      <div class="jg-grid-2">
        <div class="jg-card">
          <strong>Produced by You (Updates `jg_prod_*`)</strong>
          {#if convoResult.producedMatches.length === 0}
            <p class="jg-muted">No matched vault words in your utterances.</p>
          {:else}
            <div class="jg-table-wrap" style="margin-top: 8px;">
              <table class="jg-table">
                <thead>
                  <tr>
                    <th></th>
                    <th>Word</th>
                    <th>Forms &amp; Quote</th>
                  </tr>
                </thead>
                <tbody>
                  {#each convoResult.producedMatches as m (`prod::${m.note.path}`)}
                    <tr>
                      <td>
                        <input
                          type="checkbox"
                          checked={selectedKeys.has(`prod::${m.note.path}`)}
                          onchange={() => toggleSelection(`prod::${m.note.path}`)}
                        />
                      </td>
                      <td>
                        <button class="jg-link" onclick={() => bridge.openNote(m.note.path)}>
                          <strong>{m.note.primaryJp}</strong>
                        </button>
                        <span class="jg-muted"> ×{m.occurrences}</span>
                        {#if m.flaggedInCorrections}
                          <div><span class="jg-pill jg-pill-warning">Corrected → Hard</span></div>
                        {/if}
                      </td>
                      <td class="jg-muted">
                        <div>{m.surfaceForms.join(", ")}</div>
                        <div style="font-size: 0.78rem;">{m.sampleQuotes[0]}</div>
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
        </div>

        <div class="jg-card">
          <strong>Heard / Read from Partner (Updates `jg_rec_*`)</strong>
          {#if convoResult.recognizedMatches.length === 0}
            <p class="jg-muted">No matched vault words in partner utterances.</p>
          {:else}
            <div class="jg-table-wrap" style="margin-top: 8px;">
              <table class="jg-table">
                <thead>
                  <tr>
                    <th></th>
                    <th>Word</th>
                    <th>Forms &amp; Quote</th>
                  </tr>
                </thead>
                <tbody>
                  {#each convoResult.recognizedMatches as m (`rec::${m.note.path}`)}
                    <tr>
                      <td>
                        <input
                          type="checkbox"
                          checked={selectedKeys.has(`rec::${m.note.path}`)}
                          onchange={() => toggleSelection(`rec::${m.note.path}`)}
                        />
                      </td>
                      <td>
                        <button class="jg-link" onclick={() => bridge.openNote(m.note.path)}>
                          <strong>{m.note.primaryJp}</strong>
                        </button>
                        <span class="jg-muted"> ×{m.occurrences}</span>
                      </td>
                      <td class="jg-muted">
                        <div>{m.surfaceForms.join(", ")}</div>
                        <div style="font-size: 0.78rem;">{m.sampleQuotes[0]}</div>
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
        </div>
      </div>

      {#if convoResult.unknownWords.length > 0}
        <div class="jg-card">
          <strong>Unknown Words Found in Conversation</strong>
          <div class="jg-table-wrap" style="margin-top: 8px;">
            <table class="jg-table">
              <thead>
                <tr>
                  <th>Word</th>
                  <th>Reading</th>
                  <th>Count</th>
                  <th>Freq Rank</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {#each convoResult.unknownWords.slice(0, 35) as unk (unk.lemma)}
                  <tr>
                    <td>
                      <strong>{unk.lemma}</strong>
                      {#if unk.isFreeWin}
                        <span class="jg-pill jg-pill-freewin">Free Win</span>
                      {/if}
                    </td>
                    <td class="jg-muted">{unk.reading}</td>
                    <td>{unk.count}</td>
                    <td class="jg-muted">{unk.freqRank ? `#${unk.freqRank}` : "—"}</td>
                    <td>
                      <div class="jg-row">
                        <button
                          class="jg-btn jg-btn-sm"
                          onclick={() =>
                            bridge.openQuickCreateModal({
                              type: "vocab",
                              jp: unk.lemma,
                              kana: unk.reading,
                              status: "to_learn",
                              freqRank: unk.freqRank,
                              exampleSentenceJp: unk.sampleQuote,
                            })}
                        >
                          + To Learn
                        </button>
                        <button
                          class="jg-btn jg-btn-sm"
                          onclick={() =>
                            bridge.openPromptModal({
                              tab: "nihongo_connecto",
                              jp: unk.lemma,
                              kana: unk.reading,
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
        </div>
      {/if}
    {/if}
  {:else}
    <!-- Media / Text Difficulty & Comprehensibility Scorer -->
    <div class="jg-card" style="margin-bottom: 14px;">
      <div class="jg-row" style="justify-content: space-between; margin-bottom: 8px;">
        <div class="jg-row">
          <button class="jg-btn" onclick={() => loadActiveInto("coverage")}>
            Load Active Note
          </button>
          <label class="jg-btn" style="cursor: pointer;">
            Load .srt / .ass / .txt File
            <input
              type="file"
              accept=".txt,.srt,.ass,.ssa,.md"
              style="display: none;"
              onchange={handleFileUpload}
            />
          </label>
          {#if mediaFilename}
            <span class="jg-muted">{mediaFilename}</span>
          {/if}
        </div>
        <button
          class="jg-btn jg-btn-primary"
          disabled={analyzing || !mediaText.trim()}
          onclick={runCoverageAnalysis}
        >
          {analyzing ? "Scoring..." : "Analyze Difficulty"}
        </button>
      </div>

      <textarea
        class="jg-textarea"
        placeholder="Paste Japanese book excerpt, article, song lyrics, or load a Netflix/anime .srt/.ass subtitle file..."
        bind:value={mediaText}
      ></textarea>
    </div>

    {#if coverageReport}
      <div class="jg-grid-4">
        <div class="jg-card">
          <div class="jg-stat-label">Running Word Coverage</div>
          <div class="jg-stat-value">{coverageReport.tokenCoveragePct}%</div>
          <span class="jg-pill {coverageBadgeClass(coverageReport.ratingLabel)}">
            {coverageReport.ratingLabel}
          </span>
        </div>

        <div class="jg-card">
          <div class="jg-stat-label">Unique Vocabulary</div>
          <div class="jg-stat-value">{coverageReport.uniqueCoveragePct}%</div>
          <div class="jg-stat-sub">
            {coverageReport.knownUniqueLemmas} / {coverageReport.uniqueContentLemmas} unique words
          </div>
        </div>

        <div class="jg-card">
          <div class="jg-stat-label">Kanji Coverage</div>
          <div class="jg-stat-value">{coverageReport.kanjiCoveragePct}%</div>
          <div class="jg-stat-sub">
            {coverageReport.knownKanjiCount} / {coverageReport.uniqueKanjiCount} unique kanji
          </div>
        </div>

        <div class="jg-card">
          <div class="jg-stat-label">Path to 95% Fluency</div>
          <div class="jg-stat-value">
            {coverageReport.wordsToReach95 === 0 ? "Reached!" : `+${coverageReport.wordsToReach95}`}
          </div>
          <div class="jg-stat-sub">
            {coverageReport.wordsToReach95 === 0
              ? "Already at 95%+ coverage"
              : "top unknown words to hit 95%"}
          </div>
        </div>
      </div>

      {#if coverageReport.contentTokens > 0}
        <div class="jg-card" style="margin-bottom: 14px;">
          <strong>Token Mastery Breakdown</strong>
          <div class="jg-coverage-bar">
            <div
              style="width: {(coverageReport.tierTokenCounts.mastered / coverageReport.contentTokens) * 100}%; background: #10b981;"
              title="Mastered"
            ></div>
            <div
              style="width: {(coverageReport.tierTokenCounts.rec_only / coverageReport.contentTokens) * 100}%; background: #14b8a6;"
              title="Rec Only"
            ></div>
            <div
              style="width: {(coverageReport.tierTokenCounts.learning / coverageReport.contentTokens) * 100}%; background: #3b82f6;"
              title="Learning"
            ></div>
            <div
              style="width: {(coverageReport.tierTokenCounts.overdue / coverageReport.contentTokens) * 100}%; background: #f97316;"
              title="Overdue"
            ></div>
            <div
              style="width: {(coverageReport.tierTokenCounts.to_learn / coverageReport.contentTokens) * 100}%; background: #f59e0b;"
              title="To Learn"
            ></div>
            <div
              style="width: {(coverageReport.tierTokenCounts.missing / coverageReport.contentTokens) * 100}%; background: #ef4444;"
              title="Unknown"
            ></div>
          </div>
          <div class="jg-row jg-muted" style="font-size: 0.78rem;">
            <span>Mastered: {coverageReport.tierTokenCounts.mastered}</span>
            <span>Rec Only: {coverageReport.tierTokenCounts.rec_only}</span>
            <span>Learning: {coverageReport.tierTokenCounts.learning}</span>
            <span>Overdue: {coverageReport.tierTokenCounts.overdue}</span>
            <span>To Learn: {coverageReport.tierTokenCounts.to_learn}</span>
            <span>Unknown: {coverageReport.tierTokenCounts.missing}</span>
          </div>
        </div>
      {/if}

      <div class="jg-grid-2">
        <div class="jg-card">
          <strong>High-Impact Pre-Study Vocab Pack</strong>
          <div class="jg-table-wrap" style="margin-top: 8px;">
            <table class="jg-table">
              <thead>
                <tr>
                  <th>Word</th>
                  <th>Reading</th>
                  <th>Count</th>
                  <th>Rank</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {#each coverageReport.topUnknownWords.slice(0, 40) as unk (unk.lemma)}
                  <tr>
                    <td>
                      <strong>{unk.lemma}</strong>
                      {#if unk.isFreeWin}
                        <span class="jg-pill jg-pill-freewin">Free Win</span>
                      {/if}
                    </td>
                    <td class="jg-muted">{unk.reading}</td>
                    <td>×{unk.count}</td>
                    <td class="jg-muted">{unk.freqRank ? `#${unk.freqRank}` : "—"}</td>
                    <td>
                      <button
                        class="jg-btn jg-btn-sm"
                        onclick={() =>
                          bridge.openQuickCreateModal({
                            type: "vocab",
                            jp: unk.lemma,
                            kana: unk.reading,
                            status: "to_learn",
                            freqRank: unk.freqRank,
                          })}
                      >
                        + Note
                      </button>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </div>

        <div class="jg-card">
          <strong>Annotated Reading Preview</strong>
          <div class="jg-muted" style="margin-bottom: 6px; font-size: 0.78rem;">
            Red underline = unknown · Amber = to learn · Blue/Teal/Green = in vault (hover for gloss, click to open/create)
          </div>
          <div class="jg-reader-box">
            {#each coverageReport.annotatedSegments as seg, idx (idx)}
              {#if seg.tier === "ignored"}
                {seg.surface}
              {:else}
                <span
                  class="jg-tok jg-tok-{seg.tier}"
                  style="cursor: pointer;"
                  role="button"
                  tabindex="0"
                  title={`${seg.lemma}${seg.reading ? ` (${seg.reading})` : ""}${seg.meaning ? ` — ${seg.meaning}` : " [Unknown]"}`}
                  onclick={() => {
                    if (seg.notePath) {
                      void bridge.openNote(seg.notePath);
                    } else {
                      bridge.openQuickCreateModal({
                        type: "vocab",
                        jp: seg.lemma,
                        kana: seg.reading,
                        status: "to_learn",
                      });
                    }
                  }}
                  onkeydown={(e) => {
                    if (e.key === "Enter") {
                      if (seg.notePath) void bridge.openNote(seg.notePath);
                    }
                  }}
                >{seg.surface}</span>
              {/if}
            {/each}
          </div>
        </div>
      </div>
    {/if}
  {/if}
</div>
