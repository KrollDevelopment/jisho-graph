import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../src/core/types";
import { buildJishoNote } from "../src/core/schema/frontmatter";
import { VaultIndex } from "../src/core/index/vaultIndex";
import { selectHighValueTargets } from "../src/core/prompts/targetSelector";
import {
  renderConnectoPrompt,
  renderConversationPrompt,
} from "../src/core/prompts/promptRenderer";

describe("High-value target selection & graph-grounded prompt rendering", () => {
  it("prioritizes topic-linked and production-gap notes for conversation practice", () => {
    const gapNote = buildJishoNote(
      {
        path: "Japanese/Vocabulary/Nouns/dentou - 伝統.md",
        relPath: "Vocabulary/Nouns/dentou - 伝統.md",
        filename: "dentou - 伝統.md",
        folder: "Vocabulary/Nouns",
        frontmatter: {
          jg_type: "vocab",
          jg_jp: "伝統",
          jg_kana: "でんとう",
          jg_meaning: "tradition",
          jg_rec_state: "review",
          jg_rec_due: "2027-02-01",
          jg_rec_stability: 20,
          jg_rec_reps: 5,
        },
        bodyText: "tradition",
        tags: [],
        outgoingLinks: [],
      },
      DEFAULT_SETTINGS,
    );

    const easyNote = buildJishoNote(
      {
        path: "Japanese/Vocabulary/Nouns/neko - 猫.md",
        relPath: "Vocabulary/Nouns/neko - 猫.md",
        filename: "neko - 猫.md",
        folder: "Vocabulary/Nouns",
        frontmatter: {
          jg_type: "vocab",
          jg_jp: "猫",
          jg_kana: "ねこ",
          jg_meaning: "cat",
          jg_status: "known",
          jg_rec_state: "review",
          jg_rec_due: "2027-06-01",
          jg_rec_stability: 90,
          jg_rec_reps: 10,
          jg_prod_state: "review",
          jg_prod_due: "2027-06-01",
          jg_prod_stability: 90,
          jg_prod_reps: 10,
        },
        bodyText: "cat",
        tags: [],
        outgoingLinks: [],
      },
      DEFAULT_SETTINGS,
    );

    const selected = selectHighValueTargets([easyNote, gapNote], {
      count: 5,
      focusMode: "prod_gap",
      now: new Date("2026-12-27T12:00:00Z"),
    });

    expect(selected[0]!.note.primaryJp).toBe("伝統");
    expect(selected[0]!.reasons).toContain("Prod Gap");

    const prompt = renderConversationPrompt({
      topic: "Japanese Culture",
      politeness: "Polite",
      level: "N4",
      targets: selected,
    });
    expect(prompt).toContain("伝統");
    expect(prompt).toContain("Japanese Culture");
  });

  it("grounds nihongo_connecto prompts with exact vault wikilinks for shared kanji and homophones", () => {
    const index = new VaultIndex();
    index.rebuild([
      buildJishoNote(
        {
          path: "Japanese/Vocabulary/Kanji/電.md",
          relPath: "Vocabulary/Kanji/電.md",
          filename: "電.md",
          folder: "Vocabulary/Kanji",
          frontmatter: { jg_type: "kanji", jg_jp: "電", jg_meaning: "electricity" },
          bodyText: "electricity",
          tags: [],
          outgoingLinks: [],
        },
        DEFAULT_SETTINGS,
      ),
      buildJishoNote(
        {
          path: "Japanese/Vocabulary/Nouns/dentou - 伝統.md",
          relPath: "Vocabulary/Nouns/dentou - 伝統.md",
          filename: "dentou - 伝統.md",
          folder: "Vocabulary/Nouns",
          frontmatter: {
            jg_type: "vocab",
            jg_jp: "伝統",
            jg_kana: "でんとう",
            jg_meaning: "tradition",
          },
          bodyText: "tradition",
          tags: [],
          outgoingLinks: [],
        },
        DEFAULT_SETTINGS,
      ),
    ]);

    const prompt = renderConnectoPrompt({
      jp: "電灯",
      kana: "でんとう",
      romaji: "dentou",
      meaning: "electric light",
      index,
      settings: DEFAULT_SETTINGS,
    });

    expect(prompt).toContain("[[Japanese/Vocabulary/Kanji/電|電]]");
    expect(prompt).toContain("[[Japanese/Vocabulary/Nouns/dentou - 伝統|dentou - 伝統]]");
  });
});
