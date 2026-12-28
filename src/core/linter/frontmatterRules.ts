import type { JishoNote, JishoPluginSettings, LintIssue } from "../types";
import {
  VALID_JLPT,
  VALID_NOTE_TYPES,
  VALID_SRS_STATES,
  VALID_STATUSES,
  buildIdentityFrontmatterPatch,
} from "../schema/frontmatter";
import { parseNoteFilename } from "../schema/filenameParser";
import type { VaultIndex } from "../index/vaultIndex";

function isValidIsoDate(val: unknown): boolean {
  if (typeof val !== "string") return false;
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?Z?)?$/.test(val.trim())) {
    return false;
  }
  return !Number.isNaN(Date.parse(val));
}

export function runFrontmatterRules(
  notes: JishoNote[],
  _index: VaultIndex,
  settings: JishoPluginSettings,
): LintIssue[] {
  const issues: LintIssue[] = [];
  const dupMap = new Map<string, JishoNote[]>();

  for (const note of notes) {
    // Only lint notes that belong to a recognized study type (mapped folder or explicit jg_type)
    if (!note.type) continue;

    const fm = note.rawFrontmatter;
    const identityPatch = buildIdentityFrontmatterPatch(note, settings);
    const patchKeys = Object.keys(identityPatch);

    // Rule 1: Missing frontmatter entirely
    if (!note.hasFrontmatter) {
      issues.push({
        id: `fm-missing:${note.path}`,
        ruleId: "fm-missing",
        severity: "error",
        category: "frontmatter",
        filePath: note.path,
        relPath: note.relPath,
        message: "Missing YAML frontmatter block",
        details:
          patchKeys.length > 0
            ? `Will populate: ${patchKeys.join(", ")}`
            : "Add jg_* frontmatter metadata",
        fix:
          patchKeys.length > 0
            ? {
                kind: "frontmatter",
                set: identityPatch,
                description: `Initialize jg_* frontmatter (${patchKeys.join(", ")})`,
              }
            : undefined,
      });
    } else if (patchKeys.length > 0) {
      // Rule 2: Missing required jg_* identity properties
      issues.push({
        id: `fm-missing-identity:${note.path}`,
        ruleId: "fm-missing-identity",
        severity: "warning",
        category: "frontmatter",
        filePath: note.path,
        relPath: note.relPath,
        message: `Missing jg_* metadata: ${patchKeys.join(", ")}`,
        fix: {
          kind: "frontmatter",
          set: identityPatch,
          description: `Populate ${patchKeys.join(", ")}`,
        },
      });
    }

    // Rule 3: Invalid enum values in explicit frontmatter
    if (
      typeof fm.jg_type === "string" &&
      fm.jg_type.trim() !== "" &&
      !VALID_NOTE_TYPES.has(fm.jg_type.trim() as never)
    ) {
      issues.push({
        id: `fm-invalid-type:${note.path}`,
        ruleId: "fm-invalid-type",
        severity: "error",
        category: "frontmatter",
        filePath: note.path,
        relPath: note.relPath,
        message: `Invalid jg_type "${fm.jg_type}"`,
        details: "Expected one of: vocab, kanji, radical, grammar, kana, phrase",
        fix: {
          kind: "frontmatter",
          set: { jg_type: note.type },
          description: `Set jg_type to "${note.type}"`,
        },
      });
    }

    if (
      typeof fm.jg_status === "string" &&
      fm.jg_status.trim() !== "" &&
      !VALID_STATUSES.has(fm.jg_status.trim() as never)
    ) {
      issues.push({
        id: `fm-invalid-status:${note.path}`,
        ruleId: "fm-invalid-status",
        severity: "warning",
        category: "frontmatter",
        filePath: note.path,
        relPath: note.relPath,
        message: `Invalid jg_status "${fm.jg_status}"`,
        details: "Expected one of: to_learn, learning, familiar, known, suspended",
        fix: {
          kind: "frontmatter",
          set: { jg_status: note.status },
          description: `Set jg_status to "${note.status}"`,
        },
      });
    }

    if (
      typeof fm.jg_jlpt === "string" &&
      fm.jg_jlpt.trim() !== "" &&
      !VALID_JLPT.has(fm.jg_jlpt.trim().toUpperCase() as never)
    ) {
      issues.push({
        id: `fm-invalid-jlpt:${note.path}`,
        ruleId: "fm-invalid-jlpt",
        severity: "warning",
        category: "frontmatter",
        filePath: note.path,
        relPath: note.relPath,
        message: `Invalid jg_jlpt "${fm.jg_jlpt}" (expected N5–N1)`,
      });
    }

    // Rule 4: Frontmatter jg_jp vs filename drift
    if (fm.jg_jp !== undefined && note.type !== "grammar") {
      const parsed = parseNoteFilename(note.filename);
      const overlap = parsed.jp.some((p) => note.jp.includes(p));
      if (parsed.jp.length > 0 && note.jp.length > 0 && !overlap) {
        issues.push({
          id: `fm-jp-drift:${note.path}`,
          ruleId: "fm-jp-drift",
          severity: "warning",
          category: "frontmatter",
          filePath: note.path,
          relPath: note.relPath,
          message: `Frontmatter jg_jp (${note.jp.join(", ")}) differs from filename (${parsed.jp.join(", ")})`,
        });
      }
    }

    // Rule 5: Validate SRS tracks if present
    for (const dir of ["rec", "prod"] as const) {
      const prefix = dir === "rec" ? "jg_rec_" : "jg_prod_";
      const hasAny = Object.keys(fm).some((k) => k.startsWith(prefix));
      if (!hasAny) continue;

      const brokenFields: string[] = [];
      const rawState = fm[`${prefix}state`];
      if (rawState !== undefined && !VALID_SRS_STATES.has(String(rawState) as never)) {
        brokenFields.push(`${prefix}state`);
      }
      const rawDue = fm[`${prefix}due`];
      if (rawDue !== undefined && !isValidIsoDate(rawDue)) {
        brokenFields.push(`${prefix}due`);
      }
      const rawLast = fm[`${prefix}last`];
      if (rawLast !== undefined && rawLast !== null && rawLast !== "" && !isValidIsoDate(rawLast)) {
        brokenFields.push(`${prefix}last`);
      }
      for (const numKey of ["interval", "stability", "difficulty", "reps", "lapses"]) {
        const val = fm[`${prefix}${numKey}`];
        if (val !== undefined && (typeof val !== "number" || !Number.isFinite(val) || val < 0)) {
          brokenFields.push(`${prefix}${numKey}`);
        }
      }

      if (brokenFields.length > 0) {
        issues.push({
          id: `fm-invalid-srs-${dir}:${note.path}`,
          ruleId: "fm-invalid-srs",
          severity: "error",
          category: "frontmatter",
          filePath: note.path,
          relPath: note.relPath,
          message: `Malformed ${dir.toUpperCase()} SRS fields: ${brokenFields.join(", ")}`,
        });
      }
    }

    // Collect duplicate key for vocab/phrase
    if ((note.type === "vocab" || note.type === "phrase") && note.primaryJp) {
      const dupKey = `${note.primaryJp}::${note.kana}`;
      const list = dupMap.get(dupKey);
      if (list) list.push(note);
      else dupMap.set(dupKey, [note]);
    }
  }

  // Rule 6: Duplicate vocabulary entries
  for (const [, group] of dupMap) {
    if (group.length < 2) continue;
    const paths = group.map((n) => n.relPath).join(", ");
    for (const note of group) {
      issues.push({
        id: `fm-duplicate-word:${note.path}`,
        ruleId: "fm-duplicate-word",
        severity: "warning",
        category: "frontmatter",
        filePath: note.path,
        relPath: note.relPath,
        message: `Duplicate entry for "${note.primaryJp}" (${note.kana || "no kana"})`,
        details: `Conflicting notes: ${paths}`,
      });
    }
  }

  return issues;
}
