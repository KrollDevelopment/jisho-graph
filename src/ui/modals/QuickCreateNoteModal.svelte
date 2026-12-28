<script lang="ts">
  import { untrack } from "svelte";
  import type { JishoPluginBridge, QuickCreatePrefill } from "../context";
  import type { JishoNoteType, JishoStatus } from "../../core/types";
  import {
    formatConventionFilename,
    hasKanji,
    kanaToRomajiSafe,
  } from "../../core/schema/filenameParser";
  import { resolveDefaultFolder } from "../../obsidian/noteCreator";

  let {
    bridge,
    prefill,
    onClose,
  }: {
    bridge: JishoPluginBridge;
    prefill?: QuickCreatePrefill;
    onClose: () => void;
  } = $props();

  const settings = untrack(() => bridge.getSettings());
  const init = untrack(() => prefill);

  let type = $state<JishoNoteType>(init?.type ?? "vocab");
  let subtype = $state(init?.subtype ?? "noun");
  let jp = $state(init?.jp ?? "");
  let kana = $state(init?.kana ?? "");
  let romaji = $state(
    init?.romaji ?? (init?.kana ? kanaToRomajiSafe(init.kana) : ""),
  );
  let meaning = $state(init?.meaning ?? "");
  let kanaOnly = $state(init?.kanaOnly ?? false);
  let status = $state<JishoStatus>(init?.status ?? "learning");
  let folder = $state(
    resolveDefaultFolder(
      settings,
      init?.type ?? "vocab",
      init?.subtype,
      init?.status === "to_learn",
    ),
  );
  let creating = $state(false);
  let error = $state<string | null>(null);

  const previewFilename = $derived(
    formatConventionFilename({
      type,
      jp: jp || "単語",
      kana,
      romaji,
      kanaOnly,
    }),
  );

  function syncFolderFromType() {
    folder = resolveDefaultFolder(
      settings,
      type,
      type === "vocab" ? subtype : undefined,
      status === "to_learn",
    );
  }

  function handleKanaInput() {
    if (!prefill?.romaji) {
      romaji = kanaToRomajiSafe(kana);
    }
  }

  async function submit(openConnectoAfter: boolean) {
    if (!jp.trim()) {
      error = "Japanese expression is required.";
      return;
    }
    creating = true;
    error = null;
    try {
      const createdPath = await bridge.createNote({
        type,
        subtype: type === "vocab" ? subtype : undefined,
        folder,
        jp: jp.trim(),
        kana: kana.trim(),
        romaji: romaji.trim(),
        meaning: meaning.trim(),
        kanaOnly: kanaOnly || (!hasKanji(jp.trim()) && type === "vocab"),
        status,
        freqRank: prefill?.freqRank,
        exampleSentenceJp: prefill?.exampleSentenceJp,
        exampleSentenceEn: prefill?.exampleSentenceEn,
      });
      await bridge.openNote(createdPath);
      onClose();
      if (openConnectoAfter) {
        bridge.openPromptModal({
          tab: "nihongo_connecto",
          jp: jp.trim(),
          kana: kana.trim(),
          romaji: romaji.trim(),
          meaning: meaning.trim(),
          excludePath: createdPath,
        });
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      creating = false;
    }
  }
</script>

<div class="jg-modal-root">
  <h3 style="margin: 0;">Create Convention-Compliant Japanese Note</h3>

  <div class="jg-form-grid">
    <div class="jg-field">
      <label for="jg-c-type">Type (`jg_type`)</label>
      <select id="jg-c-type" class="jg-select" bind:value={type} onchange={syncFolderFromType}>
        <option value="vocab">Vocab</option>
        <option value="kanji">Kanji</option>
        <option value="radical">Radical</option>
        <option value="grammar">Grammar</option>
        <option value="phrase">Phrase</option>
        <option value="kana">Kana</option>
      </select>
    </div>

    {#if type === "vocab"}
      <div class="jg-field">
        <label for="jg-c-sub">Subtype (`jg_subtype`)</label>
        <select id="jg-c-sub" class="jg-select" bind:value={subtype} onchange={syncFolderFromType}>
          <option value="noun">noun</option>
          <option value="godan-verb">godan-verb</option>
          <option value="ichidan-verb">ichidan-verb</option>
          <option value="suru-verb">suru-verb</option>
          <option value="verb">verb</option>
          <option value="i-adjective">i-adjective</option>
          <option value="na-adjective">na-adjective</option>
          <option value="adverb">adverb</option>
          <option value="particle">particle</option>
          <option value="conjunction">conjunction</option>
          <option value="interjection">interjection</option>
          <option value="colloquialism">colloquialism</option>
          <option value="pronoun">pronoun</option>
          <option value="onomatopoeia">onomatopoeia</option>
          <option value="loanword">loanword</option>
        </select>
      </div>
    {/if}

    <div class="jg-field">
      <label for="jg-c-status">Status (`jg_status`)</label>
      <select id="jg-c-status" class="jg-select" bind:value={status} onchange={syncFolderFromType}>
        <option value="learning">learning</option>
        <option value="to_learn">to_learn</option>
        <option value="familiar">familiar</option>
        <option value="known">known</option>
      </select>
    </div>

    <div class="jg-field">
      <label for="jg-c-folder">Subfolder</label>
      <input id="jg-c-folder" class="jg-input" bind:value={folder} />
    </div>
  </div>

  <div class="jg-form-grid">
    <div class="jg-field">
      <label for="jg-c-jp">Japanese (`jg_jp`)</label>
      <input id="jg-c-jp" class="jg-input" bind:value={jp} placeholder="例: 伝統, なぜ, 集" />
    </div>

    {#if type !== "kanji" && type !== "radical"}
      <div class="jg-field">
        <label for="jg-c-kana">Kana (`jg_kana`)</label>
        <input
          id="jg-c-kana"
          class="jg-input"
          bind:value={kana}
          oninput={handleKanaInput}
          placeholder="でんとう"
        />
      </div>

      <div class="jg-field">
        <label for="jg-c-romaji">Romaji (`jg_romaji`)</label>
        <input id="jg-c-romaji" class="jg-input" bind:value={romaji} placeholder="dentou" />
      </div>
    {/if}
  </div>

  <div class="jg-field">
    <label for="jg-c-meaning">English Meaning (`jg_meaning`)</label>
    <input
      id="jg-c-meaning"
      class="jg-input"
      bind:value={meaning}
      placeholder="tradition, convention"
    />
  </div>

  {#if type === "vocab" && hasKanji(jp)}
    <label class="jg-row jg-muted" style="cursor: pointer;">
      <input type="checkbox" bind:checked={kanaOnly} />
      Commonly written in kana (`romaji - kana - 漢字.md`)
    </label>
  {/if}

  <div class="jg-card" style="padding: 8px 12px;">
    <span class="jg-muted">Target Path:</span>
    <code>{settings.japaneseRoot}/{folder}/{previewFilename}</code>
  </div>

  {#if error}
    <div style="color: #f87171; font-size: 0.85rem;">{error}</div>
  {/if}

  <div class="jg-row" style="justify-content: flex-end;">
    <button class="jg-btn" onclick={onClose}>Cancel</button>
    <button class="jg-btn" disabled={creating} onclick={() => submit(true)}>
      Create + Connecto Prompt
    </button>
    <button class="jg-btn jg-btn-primary" disabled={creating} onclick={() => submit(false)}>
      {creating ? "Creating..." : "Create & Open Note"}
    </button>
  </div>
</div>
