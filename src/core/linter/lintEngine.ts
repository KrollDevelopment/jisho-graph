import type {
  JishoPluginSettings,
  LintCategory,
  LintIssue,
  LintSeverity,
} from "../types";
import type { VaultIndex } from "../index/vaultIndex";
import { runFrontmatterRules } from "./frontmatterRules";
import { runNamingRules } from "./namingRules";
import { runGraphRules } from "./graphRules";

export interface LintSummary {
  total: number;
  errors: number;
  warnings: number;
  infos: number;
  fixable: number;
  byCategory: Record<LintCategory, number>;
  byRule: Record<string, number>;
}

export interface LintReport {
  issues: LintIssue[];
  summary: LintSummary;
  scannedNotes: number;
}

const SEVERITY_ORDER: Record<LintSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
};

export function runVaultLint(
  index: VaultIndex,
  settings: JishoPluginSettings,
): LintReport {
  const notes = index.getStudyNotes();
  const issues: LintIssue[] = [
    ...runFrontmatterRules(notes, index, settings),
    ...runNamingRules(notes),
    ...runGraphRules(notes, index, settings),
  ];

  issues.sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) return sevDiff;
    return a.relPath.localeCompare(b.relPath);
  });

  const byCategory: Record<LintCategory, number> = {
    frontmatter: 0,
    naming: 0,
    graph: 0,
  };
  const byRule: Record<string, number> = {};
  let errors = 0;
  let warnings = 0;
  let infos = 0;
  let fixable = 0;

  for (const issue of issues) {
    byCategory[issue.category]++;
    byRule[issue.ruleId] = (byRule[issue.ruleId] ?? 0) + 1;
    if (issue.severity === "error") errors++;
    else if (issue.severity === "warning") warnings++;
    else infos++;
    if (issue.fix) fixable++;
  }

  return {
    issues,
    summary: {
      total: issues.length,
      errors,
      warnings,
      infos,
      fixable,
      byCategory,
      byRule,
    },
    scannedNotes: notes.length,
  };
}
