import type { JishoNote, JishoPluginSettings, LintIssue } from "../types";
import type { VaultIndex } from "../index/vaultIndex";
import { findMissingKanjiLinks } from "../index/graphAnalyzer";

function formatWikilink(targetNote: JishoNote, settings: JishoPluginSettings): string {
  const prefix = (settings.wikilinkPrefix || settings.japaneseRoot).replace(/\/+$/, "");
  const relNoExt = targetNote.relPath.replace(/\.md$/i, "");
  const fullTarget = prefix ? `${prefix}/${relNoExt}` : relNoExt;
  const display = targetNote.basename;
  return `[[${fullTarget}|${display}]]`;
}

export function runGraphRules(
  notes: JishoNote[],
  index: VaultIndex,
  settings: JishoPluginSettings,
): LintIssue[] {
  const issues: LintIssue[] = [];

  for (const note of notes) {
    if (!note.type) continue;

    // Rule 1: Empty / stub note body
    if (note.bodyText.trim().length < 3) {
      issues.push({
        id: `graph-empty-stub:${note.path}`,
        ruleId: "graph-empty-stub",
        severity: "info",
        category: "graph",
        filePath: note.path,
        relPath: note.relPath,
        message: "Note body is empty (stub note — add meaning and connections)",
      });
    }

    // Rule 2: Missing links to existing Kanji notes
    const missingKanji = findMissingKanjiLinks(note, index);
    if (missingKanji.length > 0) {
      const chars = missingKanji.map((k) => k.primaryJp).join(", ");
      const bulletLines = missingKanji.map((k) => {
        const gloss = k.meaning ? ` (${k.meaning})` : "";
        return `- ${formatWikilink(k, settings)}${gloss}`;
      });
      const appendText = `\n\n### Kanji Decomposition\n${bulletLines.join("\n")}\n`;

      issues.push({
        id: `graph-missing-kanji-link:${note.path}`,
        ruleId: "graph-missing-kanji-link",
        severity: "info",
        category: "graph",
        filePath: note.path,
        relPath: note.relPath,
        message: `Unlinked existing kanji note(s): ${chars}`,
        details: `These kanji already exist in your Kanji folder but are not linked from this note.`,
        fix: {
          kind: "append_body",
          text: appendText,
          description: `Append Kanji Decomposition link(s) for ${chars}`,
        },
      });
    }

    // Rule 3: Orphan study note (no outgoing or incoming links)
    if (
      note.bodyText.trim().length >= 3 &&
      note.outgoingLinks.length === 0 &&
      note.incomingLinks.length === 0
    ) {
      issues.push({
        id: `graph-orphan:${note.path}`,
        ruleId: "graph-orphan",
        severity: "info",
        category: "graph",
        filePath: note.path,
        relPath: note.relPath,
        message: "Isolated note (0 outgoing and 0 incoming vault connections)",
      });
    }
  }

  return issues;
}
