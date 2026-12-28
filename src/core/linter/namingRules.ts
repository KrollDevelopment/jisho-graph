import type { JishoNote, LintIssue } from "../types";
import {
  formatConventionFilename,
  hasKanji,
  isSingleKanji,
  parseNoteFilename,
} from "../schema/filenameParser";

function replaceFilenameInPath(fullPath: string, newFilename: string): string {
  const idx = fullPath.lastIndexOf("/");
  return idx >= 0 ? `${fullPath.slice(0, idx + 1)}${newFilename}` : newFilename;
}

export function runNamingRules(notes: JishoNote[]): LintIssue[] {
  const issues: LintIssue[] = [];

  for (const note of notes) {
    if (!note.type) continue;
    const parsed = parseNoteFilename(note.filename);

    // Rule 1: Double .md.md extension
    if (parsed.hasDoubleMdExt) {
      const cleanFilename = `${parsed.rawBasename}.md`;
      issues.push({
        id: `name-double-md:${note.path}`,
        ruleId: "name-double-md",
        severity: "error",
        category: "naming",
        filePath: note.path,
        relPath: note.relPath,
        message: `Double markdown extension in filename "${note.filename}"`,
        fix: {
          kind: "rename",
          newPath: replaceFilenameInPath(note.path, cleanFilename),
          description: `Rename to "${cleanFilename}"`,
        },
      });
    }

    // Rule 2: Extra consecutive or leading/trailing whitespace
    if (parsed.hasExtraWhitespace) {
      const normalizedBase = parsed.rawBasename.replace(/\s{2,}/g, " ").trim();
      const cleanFilename = `${normalizedBase}.md`;
      issues.push({
        id: `name-extra-whitespace:${note.path}`,
        ruleId: "name-extra-whitespace",
        severity: "warning",
        category: "naming",
        filePath: note.path,
        relPath: note.relPath,
        message: `Extra whitespace in filename "${note.filename}"`,
        fix: {
          kind: "rename",
          newPath: replaceFilenameInPath(note.path, cleanFilename),
          description: `Rename to "${cleanFilename}"`,
        },
      });
    }

    // Rule 3: Kanji / radical folder files must be single ideographs
    if (note.type === "kanji" || note.type === "radical") {
      if (!isSingleKanji(parsed.rawBasename)) {
        issues.push({
          id: `name-kanji-single-char:${note.path}`,
          ruleId: "name-kanji-single-char",
          severity: "warning",
          category: "naming",
          filePath: note.path,
          relPath: note.relPath,
          message: `Kanji/radical note "${note.filename}" should be named with a single kanji character`,
        });
      }
      continue;
    }

    // Skip strict vocab filename formatting for Grammar / Kana / multi-word Essential Phrases notes
    if (note.type === "grammar" || note.type === "kana") continue;

    // Rule 4: Standard vocab separator convention ("romaji - 漢字.md" or "romaji - kana - 漢字.md")
    if (note.type === "vocab") {
      if (!parsed.hasSeparator) {
        const suggested =
          note.romaji && note.primaryJp && note.romaji !== note.primaryJp
            ? formatConventionFilename({
                type: note.type,
                jp: note.primaryJp,
                kana: note.kana,
                romaji: note.romaji,
                kanaOnly: note.kanaOnly,
              })
            : null;
        issues.push({
          id: `name-missing-separator:${note.path}`,
          ruleId: "name-missing-separator",
          severity: "warning",
          category: "naming",
          filePath: note.path,
          relPath: note.relPath,
          message: `Filename "${note.filename}" missing "romaji - 漢字" separator`,
          fix:
            suggested && suggested !== note.filename
              ? {
                  kind: "rename",
                  newPath: replaceFilenameInPath(note.path, suggested),
                  description: `Rename to "${suggested}"`,
                }
              : undefined,
        });
      } else if (parsed.parts.length > 3) {
        issues.push({
          id: `name-too-many-parts:${note.path}`,
          ruleId: "name-too-many-parts",
          severity: "warning",
          category: "naming",
          filePath: note.path,
          relPath: note.relPath,
          message: `Filename "${note.filename}" has ${parsed.parts.length} hyphenated parts (expected 2 or 3)`,
        });
      }

      // Rule 5: Kana-heavy words with kanji should use 3-part format ("romaji - kana - 漢字.md")
      if (
        note.kanaOnly &&
        hasKanji(note.primaryJp) &&
        note.kana &&
        note.romaji &&
        parsed.parts.length === 2
      ) {
        const suggested = formatConventionFilename({
          type: "vocab",
          jp: note.primaryJp,
          kana: note.kana,
          romaji: note.romaji,
          kanaOnly: true,
        });
        if (suggested !== note.filename) {
          issues.push({
            id: `name-kana-heavy-format:${note.path}`,
            ruleId: "name-kana-heavy-format",
            severity: "info",
            category: "naming",
            filePath: note.path,
            relPath: note.relPath,
            message: `Kana-heavy word "${note.primaryJp}" is missing middle kana segment in filename`,
            fix: {
              kind: "rename",
              newPath: replaceFilenameInPath(note.path, suggested),
              description: `Rename to "${suggested}"`,
            },
          });
        }
      }
    }
  }

  return issues;
}
