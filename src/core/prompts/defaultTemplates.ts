export type BuiltinTemplateId = "conversation" | "nihongo_connecto" | "graded_story";

export interface PromptTemplateSpec {
  id: BuiltinTemplateId;
  name: string;
  description: string;
  template: string;
}

export const DEFAULT_PROMPT_TEMPLATES: Record<BuiltinTemplateId, PromptTemplateSpec> = {
  conversation: {
    id: "conversation",
    name: "Conversation Practice (Voice / Chat)",
    description:
      "Weaves your highest-value vocabulary into natural Japanese conversation and outputs a structured transcript Jisho Graph can re-import.",
    template: `You are my Japanese conversation partner. Let's have a natural Japanese conversation about: **{{topic}}**.

## Conversation Settings
- **Register / Politeness**: {{politeness}}
- **Pace & Complexity**: Keep sentences clear and natural (roughly {{level}} level). If I make a mistake, gently continue the conversation and save detailed corrections for the end.

## Target Vocabulary to Weave In
Try to naturally use and prompt me to actively produce these target words during our conversation:
{{target_list}}

## End-of-Session Summary Format
When I say "wrap up" or "summary", output a Markdown summary in this exact structure so my Obsidian plugin can parse and update my review dates automatically:

### Advice and Corrections for Improvement
1. **"<exact Japanese phrase I said>"**
   - **Correction:** 「<natural correction>」
   - **Reasoning:** <concise explanation>

### Conversation Blocks
**User:**
<my Japanese utterance>
**Kana:** <hiragana reading>
**English:** <English translation>

**AI:**
<your Japanese response>
**Kana:** <hiragana reading>
**English:** <English translation>

Start by greeting me in Japanese and asking an opening question about **{{topic}}**!`,
  },

  nihongo_connecto: {
    id: "nihongo_connecto",
    name: "Nihongo Connecto (Graph-Grounded Note Links)",
    description:
      "Finds vivid, memorable connections for a new word or kanji anchored strictly to notes already in your vault.",
    template: `Help me anchor a new Japanese item to my existing Obsidian knowledge graph. Connections are more valuable than definitions — favor a few vivid, durable memory hooks over exhaustive lists. Keep it concise!

## New Item
- **Japanese**: {{jp}}
- **Kana**: {{kana}}
- **Romaji**: {{romaji}}
- **Meaning**: {{meaning}}

## Already In My Vault (Use these EXACT full-path aliased wikilinks)
{{related_vault_context}}

## Requested Output Format
1. **Line 1**: Concise English meaning (no heading).
2. **## Connections**: Include only the strongest 3–5 hooks from:
   - Kanji decomposition & compound breakdown
   - Shared kanji with notes listed above
   - Same reading / homophones or ⚠️ Do Not Confuse soundalikes
   - Word-form relationships (transitive/intransitive, noun ↔ verb)
   - Nuance / register note
   - 1 vivid mnemonic (component storytelling, rhyming container, or proverb)
3. **Note**: Flag any helpful kanji/vocab notes I don't have yet separately at the bottom.`,
  },

  graded_story: {
    id: "graded_story",
    name: "i+1 Graded Mini-Story",
    description:
      "Generates a short Japanese reading passage built around your known words plus selected target vocabulary.",
    template: `Write a short, engaging Japanese story (~200–300 characters) about **{{topic}}** in {{politeness}} style.

## Vocabulary Constraints
- **Must include these target words** (bold them the first time they appear):
{{target_list}}
- **Anchor vocabulary I already know** (feel free to lean heavily on these):
{{known_sample}}
- Keep any other vocabulary simple ({{level}} level) so the passage stays in my comprehensible i+1 zone.

## Format
1. **Japanese Story** (natural kanji + kana, no inline romaji)
2. **Comprehension Questions** (3 short questions in Japanese)
3. **English Translation** (inside a collapsed callout or at the bottom)`,
  },
};
