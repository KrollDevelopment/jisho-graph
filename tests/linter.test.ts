import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../src/core/types";
import { buildJishoNote } from "../src/core/schema/frontmatter";
import { VaultIndex } from "../src/core/index/vaultIndex";
import { runVaultLint } from "../src/core/linter/lintEngine";
import { buildBatchFixPlan } from "../src/core/linter/batchPlanner";

describe("Vault Linter (frontmatter, naming, and graph rules)", () => {
  it("flags real vault anomalies with deterministic auto-fixes", () => {
    const notes = [
      buildJishoNote(
        {
          path: "Japanese/Vocabulary/Adjectives/ureshii - うれしい - 嬉しい.md.md",
          relPath: "Vocabulary/Adjectives/ureshii - うれしい - 嬉しい.md.md",
          filename: "ureshii - うれしい - 嬉しい.md.md",
          folder: "Vocabulary/Adjectives",
          frontmatter: null,
          bodyText: "happy, glad",
          tags: [],
          outgoingLinks: [],
        },
        DEFAULT_SETTINGS,
      ),
      buildJishoNote(
        {
          path: "Japanese/Vocabulary/Adverbs/douse -  どうせ.md",
          relPath: "Vocabulary/Adverbs/douse -  どうせ.md",
          filename: "douse -  どうせ.md",
          folder: "Vocabulary/Adverbs",
          frontmatter: { jg_type: "vocab", jg_jp: "どうせ", jg_kana: "どうせ", jg_romaji: "douse", jg_meaning: "anyhow", jg_subtype: "adverb", jg_status: "learning" },
          bodyText: "anyhow, in any case",
          tags: [],
          outgoingLinks: [],
        },
        DEFAULT_SETTINGS,
      ),
      buildJishoNote(
        {
          path: "Japanese/Vocabulary/Nouns/seikatsu - 生活.md",
          relPath: "Vocabulary/Nouns/seikatsu - 生活.md",
          filename: "seikatsu - 生活.md",
          folder: "Vocabulary/Nouns",
          frontmatter: { jg_type: "vocab", jg_jp: "生活", jg_kana: "せいかつ", jg_romaji: "seikatsu", jg_meaning: "daily life", jg_subtype: "noun", jg_status: "learning" },
          bodyText: "daily life",
          tags: [],
          outgoingLinks: [],
        },
        DEFAULT_SETTINGS,
      ),
      buildJishoNote(
        {
          path: "Japanese/Vocabulary/Kanji/生.md",
          relPath: "Vocabulary/Kanji/生.md",
          filename: "生.md",
          folder: "Vocabulary/Kanji",
          frontmatter: { jg_type: "kanji", jg_jp: "生", jg_meaning: "life", jg_status: "known" },
          bodyText: "life, birth",
          tags: [],
          outgoingLinks: [],
        },
        DEFAULT_SETTINGS,
      ),
      buildJishoNote(
        {
          path: "Japanese/Vocabulary/To Learn/mazu - まず.md",
          relPath: "Vocabulary/To Learn/mazu - まず.md",
          filename: "mazu - まず.md",
          folder: "Vocabulary/To Learn",
          frontmatter: null,
          bodyText: "",
          tags: [],
          outgoingLinks: [],
        },
        DEFAULT_SETTINGS,
      ),
    ];

    const index = new VaultIndex();
    index.rebuild(notes);

    const report = runVaultLint(index, DEFAULT_SETTINGS);
    const ruleIds = new Set(report.issues.map((i) => i.ruleId));

    expect(ruleIds.has("fm-missing")).toBe(true);
    expect(ruleIds.has("name-double-md")).toBe(true);
    expect(ruleIds.has("name-extra-whitespace")).toBe(true);
    expect(ruleIds.has("graph-missing-kanji-link")).toBe(true);
    expect(ruleIds.has("graph-empty-stub")).toBe(true);

    const doubleMd = report.issues.find((i) => i.ruleId === "name-double-md");
    expect(doubleMd?.fix?.kind).toBe("rename");
    if (doubleMd?.fix?.kind === "rename") {
      expect(doubleMd.fix.newPath).toBe(
        "Japanese/Vocabulary/Adjectives/ureshii - うれしい - 嬉しい.md",
      );
    }

    const extraSpace = report.issues.find((i) => i.ruleId === "name-extra-whitespace");
    if (extraSpace?.fix?.kind === "rename") {
      expect(extraSpace.fix.newPath).toBe("Japanese/Vocabulary/Adverbs/douse - どうせ.md");
    }

    const missingKanji = report.issues.find((i) => i.ruleId === "graph-missing-kanji-link");
    expect(missingKanji?.fix?.kind).toBe("append_body");
    if (missingKanji?.fix?.kind === "append_body") {
      expect(missingKanji.fix.text).toContain("[[Japanese/Vocabulary/Kanji/生|生]]");
    }
  });

  it("orders frontmatter and append fixes before renames and coalesces multi-rename notes", () => {
    const notes = [
      buildJishoNote(
        {
          path: "Japanese/Vocabulary/Adjectives/ureshii  - うれしい - 嬉しい.md.md",
          relPath: "Vocabulary/Adjectives/ureshii  - うれしい - 嬉しい.md.md",
          filename: "ureshii  - うれしい - 嬉しい.md.md",
          folder: "Vocabulary/Adjectives",
          frontmatter: null,
          bodyText: "happy, glad",
          tags: [],
          outgoingLinks: [],
        },
        DEFAULT_SETTINGS,
      ),
    ];
    const index = new VaultIndex();
    index.rebuild(notes);

    const report = runVaultLint(index, DEFAULT_SETTINGS);
    const plan = buildBatchFixPlan(report.issues);

    expect(plan.frontmatterOps).toHaveLength(1);
    expect(plan.renameOps).toHaveLength(1);
    // Coalesced rename strips BOTH .md.md AND double whitespace in one atomic rename
    expect(plan.renameOps[0]!.newPath).toBe(
      "Japanese/Vocabulary/Adjectives/ureshii - うれしい - 嬉しい.md",
    );
  });
});
