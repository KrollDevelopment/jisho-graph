<script lang="ts">
  import { onMount, untrack } from "svelte";
  import type { JishoPluginBridge, PromptModalPrefill } from "../context";
  import {
    selectHighValueTargets,
    type ScoredTargetWord,
  } from "../../core/prompts/targetSelector";
  import {
    renderConnectoPrompt,
    renderConversationPrompt,
    renderGradedStoryPrompt,
  } from "../../core/prompts/promptRenderer";

  let {
    bridge,
    prefill,
    onClose,
  }: {
    bridge: JishoPluginBridge;
    prefill?: PromptModalPrefill;
    onClose: () => void;
  } = $props();

  const init = untrack(() => prefill);
  let tab = $state<"conversation" | "nihongo_connecto" | "graded_story">(
    init?.tab ?? "conversation",
  );

  // Conversation / Story inputs
  let topic = $state(init?.topic ?? "");
  let selectedTopicPath = $state("");
  let politeness = $state("Polite (丁寧語 / です・ます)");
  let level = $state("N4–N3");
  let focusMode = $state<"balanced" | "prod_gap" | "due_soon" | "high_frequency">("balanced");
  let targetCount = $state(12);

  // Connecto inputs
  let jp = $state(init?.jp ?? "");
  let kana = $state(init?.kana ?? "");
  let romaji = $state(init?.romaji ?? "");
  let meaning = $state(init?.meaning ?? "");

  // Generated prompt & local LLM (oMLX) response
  let freqRankMap = $state<Map<string, number>>(new Map());
  let targets = $state<ScoredTargetWord[]>([]);
  let generatedPrompt = $state("");
  let llmResponse = $state("");
  let llmRunning = $state(false);
  let llmError = $state<string | null>(null);

  const topics = $derived(bridge.getTopicNotes());
  const llmSettings = $derived(bridge.getSettings().llm);

  onMount(async () => {
    freqRankMap = await bridge.getFrequencyRankMap();
    await regenerate();
  });

  async function regenerate() {
    const index = bridge.getIndex();
    const settings = bridge.getSettings();
    const customTemplate = await bridge.loadCustomPromptTemplate(tab);

    if (tab === "nihongo_connecto") {
      generatedPrompt = renderConnectoPrompt({
        jp: jp.trim() || "(enter word)",
        kana,
        romaji,
        meaning,
        excludePath: prefill?.excludePath,
        index,
        settings,
        customTemplate: customTemplate ?? undefined,
      });
      return;
    }

    const topicLinkedPaths = selectedTopicPath
      ? bridge.getConnectedPaths(selectedTopicPath)
      : undefined;

    targets = selectHighValueTargets(index.getStudyNotes(), {
      count: targetCount,
      topicLinkedPaths,
      freqRankMap,
      focusMode,
    });

    const resolvedTopic =
      topic.trim() ||
      topics.find((t) => t.path === selectedTopicPath)?.title ||
      "everyday life and recent experiences";

    if (tab === "conversation") {
      generatedPrompt = renderConversationPrompt({
        topic: resolvedTopic,
        politeness,
        level,
        targets,
        customTemplate: customTemplate ?? undefined,
      });
    } else {
      const knownNotes = index
        .getStudyNotes(["vocab", "phrase"])
        .filter((n) => n.status === "known" || n.status === "familiar");
      generatedPrompt = renderGradedStoryPrompt({
        topic: resolvedTopic,
        politeness,
        level,
        targets,
        knownNotes,
        customTemplate: customTemplate ?? undefined,
      });
    }
  }

  async function safeCopyToClipboard(text: string, label: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        bridge.notify(`${label} copied to clipboard!`);
        return;
      }
    } catch {
      // Fall through to legacy textarea copy fallback (e.g. mobile WebViews)
    }

    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      if (ok) {
        bridge.notify(`${label} copied to clipboard!`);
        return;
      }
    } catch {
      // Ignore fallback errors
    }
    bridge.notify(`Could not access clipboard automatically — select and copy the text box manually.`);
  }

  async function copyPrompt() {
    await safeCopyToClipboard(generatedPrompt, "Prompt");
  }

  async function sendToLocalLlm() {
    if (!generatedPrompt.trim() || llmRunning) return;
    llmRunning = true;
    llmError = null;
    llmResponse = "";
    try {
      llmResponse = await bridge.runLocalLlm(generatedPrompt);
    } catch (err) {
      llmError = err instanceof Error ? err.message : String(err);
    } finally {
      llmRunning = false;
    }
  }

  async function copyResponse() {
    if (!llmResponse) return;
    await safeCopyToClipboard(llmResponse, "LLM response");
  }
</script>

<div class="jg-modal-root">
  <div class="jg-row" style="justify-content: space-between;">
    <h3 style="margin: 0;">LLM Study Prompt Generator</h3>
    <button class="jg-btn jg-btn-sm" onclick={onClose}>Close</button>
  </div>

  <div class="jg-tabs" style="margin-bottom: 4px;">
    <button
      class="jg-tab {tab === 'conversation' ? 'active' : ''}"
      onclick={() => {
        tab = "conversation";
        void regenerate();
      }}
    >
      Conversation Practice
    </button>
    <button
      class="jg-tab {tab === 'nihongo_connecto' ? 'active' : ''}"
      onclick={() => {
        tab = "nihongo_connecto";
        void regenerate();
      }}
    >
      Nihongo Connecto
    </button>
    <button
      class="jg-tab {tab === 'graded_story' ? 'active' : ''}"
      onclick={() => {
        tab = "graded_story";
        void regenerate();
      }}
    >
      i+1 Graded Story
    </button>
  </div>

  {#if tab === "nihongo_connecto"}
    <div class="jg-form-grid">
      <div class="jg-field">
        <label for="jg-p-jp">Japanese (Word or Kanji)</label>
        <input id="jg-p-jp" class="jg-input" bind:value={jp} oninput={regenerate} placeholder="例: 細胞, 伝統" />
      </div>
      <div class="jg-field">
        <label for="jg-p-kana">Kana Reading</label>
        <input id="jg-p-kana" class="jg-input" bind:value={kana} oninput={regenerate} placeholder="さいぼう" />
      </div>
      <div class="jg-field">
        <label for="jg-p-romaji">Romaji</label>
        <input id="jg-p-romaji" class="jg-input" bind:value={romaji} oninput={regenerate} placeholder="saibou" />
      </div>
      <div class="jg-field">
        <label for="jg-p-meaning">Meaning</label>
        <input id="jg-p-meaning" class="jg-input" bind:value={meaning} oninput={regenerate} placeholder="cell (biology)" />
      </div>
    </div>
  {:else}
    <div class="jg-form-grid">
      <div class="jg-field">
        <label for="jg-p-topic">Topic</label>
        <input
          id="jg-p-topic"
          class="jg-input"
          bind:value={topic}
          oninput={regenerate}
          placeholder="e.g. Health, Travel, Game Dev..."
        />
      </div>
      <div class="jg-field">
        <label for="jg-p-vtopic">Or Vault Memory Structure</label>
        <select
          id="jg-p-vtopic"
          class="jg-select"
          bind:value={selectedTopicPath}
          onchange={regenerate}
        >
          <option value="">None (All Vault Vocab)</option>
          {#each topics as t (t.path)}
            <option value={t.path}>{t.title} ({t.linkedStudyCount})</option>
          {/each}
        </select>
      </div>
      <div class="jg-field">
        <label for="jg-p-focus">Target Word Priority</label>
        <select id="jg-p-focus" class="jg-select" bind:value={focusMode} onchange={regenerate}>
          <option value="balanced">Balanced (Freq + Due + Gap)</option>
          <option value="prod_gap">Production Recall Gap</option>
          <option value="due_soon">SRS Due / Overdue</option>
          <option value="high_frequency">High Frequency (Top 1K)</option>
        </select>
      </div>
      <div class="jg-field">
        <label for="jg-p-pol">Register / Politeness</label>
        <select id="jg-p-pol" class="jg-select" bind:value={politeness} onchange={regenerate}>
          <option value="Polite (丁寧語 / です・ます)">Polite (です・ます)</option>
          <option value="Casual (タメ口 / plain form)">Casual (タメ口)</option>
          <option value="Mixed (polite base with casual examples)">Mixed</option>
        </select>
      </div>
      <div class="jg-field">
        <label for="jg-p-lvl">Target Level</label>
        <select id="jg-p-lvl" class="jg-select" bind:value={level} onchange={regenerate}>
          <option value="N5">JLPT N5</option>
          <option value="N4">JLPT N4</option>
          <option value="N4–N3">JLPT N4–N3</option>
          <option value="N3">JLPT N3</option>
          <option value="N2">JLPT N2</option>
        </select>
      </div>
      <div class="jg-field">
        <label for="jg-p-cnt">Target Word Count ({targetCount})</label>
        <input
          id="jg-p-cnt"
          type="range"
          min="5"
          max="25"
          bind:value={targetCount}
          oninput={regenerate}
        />
      </div>
    </div>

    {#if targets.length > 0}
      <div class="jg-row" style="gap: 6px;">
        {#each targets as t (t.note.path)}
          <span class="jg-pill" title={`${t.note.meaning} (${t.reasons.join(", ")})`}>
            {t.note.primaryJp}
            {#if t.reasons[0]}
              <span class="jg-muted" style="font-size: 0.7rem;">· {t.reasons[0]}</span>
            {/if}
          </span>
        {/each}
      </div>
    {/if}
  {/if}

  <div class="jg-field">
    <label for="jg-p-out">Generated Prompt</label>
    <textarea id="jg-p-out" class="jg-textarea" style="min-height: 210px;" bind:value={generatedPrompt}></textarea>
  </div>

  <div class="jg-row" style="justify-content: space-between;">
    <div class="jg-row">
      <button class="jg-btn jg-btn-primary" onclick={copyPrompt}>
        Copy to Clipboard
      </button>
      {#if llmSettings.enabled}
        <button
          class="jg-btn"
          disabled={llmRunning || !generatedPrompt.trim()}
          onclick={sendToLocalLlm}
        >
          {llmRunning ? "Running Local LLM..." : `Send to Local LLM (${llmSettings.model || "auto"})`}
        </button>
      {/if}
    </div>
    <span class="jg-muted" style="font-size: 0.78rem;">
      Endpoint: {llmSettings.baseUrl}
    </span>
  </div>

  {#if llmError}
    <div class="jg-card" style="border-color: rgba(239, 68, 68, 0.5);">
      <strong style="color: #f87171;">Local LLM Error</strong>
      <div class="jg-muted">{llmError}</div>
    </div>
  {/if}

  {#if llmResponse}
    <div class="jg-card">
      <div class="jg-row" style="justify-content: space-between; margin-bottom: 6px;">
        <strong>Local LLM Response</strong>
        <button class="jg-btn jg-btn-sm" onclick={copyResponse}>Copy Response</button>
      </div>
      <textarea class="jg-textarea" style="min-height: 180px;" readonly value={llmResponse}></textarea>
    </div>
  {/if}
</div>
