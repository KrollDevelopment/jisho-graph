import type { JishoNote, JishoPluginSettings } from "../types";
import type { VaultIndex } from "../index/vaultIndex";
import type { ScoredTargetWord } from "./targetSelector";
import { DEFAULT_PROMPT_TEMPLATES } from "./defaultTemplates";

export function formatFullWikilink(
  note: JishoNote,
  settings: JishoPluginSettings,
): string {
  const prefix = (settings.wikilinkPrefix || settings.japaneseRoot).replace(/\/+$/, "");
  const relNoExt = note.relPath.replace(/\.md$/i, "");
  const target = prefix ? `${prefix}/${relNoExt}` : relNoExt;
  return `[[${target}|${note.basename}]]`;
}

export function renderTemplate(
  template: string,
  variables: Record<string, string>,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
    return variables[key] ?? "";
  });
}

export function renderConversationPrompt(opts: {
  topic: string;
  politeness: string;
  level: string;
  targets: ScoredTargetWord[];
  customTemplate?: string;
}): string {
  const targetList =
    opts.targets.length > 0
      ? opts.targets
          .map((t) => {
            const reading = t.note.kana ? ` (${t.note.kana})` : "";
            const reasons = t.reasons.length > 0 ? ` _[${t.reasons.join(", ")}]_` : "";
            return `- **${t.note.primaryJp}**${reading} — ${t.note.meaning}${reasons}`;
          })
          .join("\n")
      : "- *(Select vocabulary targets to include)*";

  return renderTemplate(
    opts.customTemplate || DEFAULT_PROMPT_TEMPLATES.conversation.template,
    {
      topic: opts.topic.trim() || "everyday life and hobbies",
      politeness: opts.politeness,
      level: opts.level,
      target_list: targetList,
    },
  );
}

export function renderConnectoPrompt(opts: {
  jp: string;
  kana?: string;
  romaji?: string;
  meaning?: string;
  excludePath?: string;
  index: VaultIndex;
  settings: JishoPluginSettings;
  customTemplate?: string;
}): string {
  const related = opts.index.findRelatedForPrompt(opts.jp, opts.kana, opts.excludePath);
  const sections: string[] = [];

  if (related.kanjiNotes.length > 0) {
    const lines = related.kanjiNotes.map(
      (k) => `  - ${formatFullWikilink(k, opts.settings)} — ${k.meaning || "(kanji note)"}`,
    );
    sections.push(`- **Existing Kanji Notes**:\n${lines.join("\n")}`);
  }

  if (related.sharedKanjiCompounds.length > 0) {
    const lines: string[] = [];
    for (const group of related.sharedKanjiCompounds) {
      const items = group.notes
        .map((n) => `${formatFullWikilink(n, opts.settings)} (${n.meaning})`)
        .join("; ");
      lines.push(`  - Shares **${group.kanji}**: ${items}`);
    }
    sections.push(`- **Shared-Kanji Words in Vault**:\n${lines.join("\n")}`);
  }

  if (related.homophones.length > 0) {
    const lines = related.homophones.map(
      (h) => `  - ${formatFullWikilink(h, opts.settings)} (${h.kana}) — ${h.meaning}`,
    );
    sections.push(`- **Same-Reading / Homophones**:\n${lines.join("\n")}`);
  }

  if (related.lookalikes.length > 0) {
    const lines = related.lookalikes.map(
      (l) => `  - ${formatFullWikilink(l, opts.settings)} (${l.kana}) — ${l.meaning}`,
    );
    sections.push(`- **Potential Soundalikes / Lookalikes**:\n${lines.join("\n")}`);
  }

  const relatedVaultContext =
    sections.length > 0
      ? sections.join("\n")
      : "- *(No direct kanji/reading matches found in vault yet — feel free to suggest foundational kanji or thematic links!)*";

  return renderTemplate(
    opts.customTemplate || DEFAULT_PROMPT_TEMPLATES.nihongo_connecto.template,
    {
      jp: opts.jp,
      kana: opts.kana || "(unknown)",
      romaji: opts.romaji || "(unknown)",
      meaning: opts.meaning || "(please provide concise meaning)",
      related_vault_context: relatedVaultContext,
    },
  );
}

export function renderGradedStoryPrompt(opts: {
  topic: string;
  politeness: string;
  level: string;
  targets: ScoredTargetWord[];
  knownNotes: JishoNote[];
  customTemplate?: string;
}): string {
  const targetList = opts.targets
    .map((t) => `- **${t.note.primaryJp}** (${t.note.kana}) — ${t.note.meaning}`)
    .join("\n");

  const knownSample = opts.knownNotes
    .slice(0, 35)
    .map((n) => n.primaryJp)
    .join("、");

  return renderTemplate(
    opts.customTemplate || DEFAULT_PROMPT_TEMPLATES.graded_story.template,
    {
      topic: opts.topic.trim() || "a short everyday slice-of-life scene",
      politeness: opts.politeness,
      level: opts.level,
      target_list: targetList || "- *(None selected)*",
      known_sample: knownSample || "(use N5/N4 basics)",
    },
  );
}
