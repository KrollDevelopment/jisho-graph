<script lang="ts">
  import { onMount, untrack } from "svelte";
  import type { JishoPluginBridge, ConversationUpdateItem } from "../context";
  import type { CoverageReport } from "../../core/types";
  import {
    analyzeConversation,
    type ConversationAnalysisResult,
  } from "../../core/nlp/conversationParser";
  import { analyzeTextCoverage } from "../../core/nlp/coverageAnalyzer";
  import type { PassiveUpdateMode } from "../../core/srs/fsrsEngine";

  let {
    bridge,
    initialTab = "conversation",
  }: {
    bridge: JishoPluginBridge;
    initialTab?: "conversation" | "coverage";
  } = $props();

  let activeTab = $state<"conversation" | "coverage">(untrack(() => initialTab));
  let dictInstalled = $state(false);
  let analyzing = $state(false);

  // Conversation tab state
  let convoText = $state("");
  let convoSourceLabel = $state("");
  let userSpeakers = $state("User, Me, Chris");
  let updateMode = $state<PassiveUpdateMode>("fsrs_good");
  let convoResult = $state<ConversationAnalysisResult | null>(null);
  let selectedKeys = $state<Set<string>>(new Set());
  let applying = $state(false);

  // Coverage tab state
  let mediaText = $state("");
  let mediaFilename = $state("");
  let coverageReport = $state<CoverageReport | null>(null);

  onMount(async () => {
    dictInstalled = await bridge.isDictionaryInstalled();
  });

  async function loadActiveInto(target: "conversation" | "coverage") {
    const active = await bridge.getActiveNoteText();
    if (!active) {
      bridge.notify("No active Markdown note found.");
      return;
    }
    if (target === "conversation") {
      convoText = active.text;
      convoSourceLabel = active.path;
      await runConversationAnalysis();
    } else {
      mediaText = active.text;
      mediaFilename = active.path;
      await runCoverageAnalysis();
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
      const updated = await bridge.applyConversationUpdates(items);
      bridge.notify(`Updated SRS metadata for ${updated} vocabulary track(s).`);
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
    } finally {
      analyzing = false;
    }
  }

  async function handleFileUpload(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    mediaFilename = file.name;
    mediaText = await file.text();
    await runCoverageAnalysis();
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

  {#if activeTab === "conversation"}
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
