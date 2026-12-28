import { TFile, type App } from "obsidian";
import type { LintIssue } from "../core/types";

export interface BatchFixResult {
  succeeded: number;
  failed: number;
  errors: string[];
}

export async function applyFrontmatterPatch(
  app: App,
  file: TFile,
  setFields: Record<string, unknown>,
  removeFields?: string[],
): Promise<void> {
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(setFields)) {
      if (value === undefined) {
        delete fm[key];
      } else {
        fm[key] = value;
      }
    }
    for (const key of removeFields ?? []) {
      delete fm[key];
    }
  });
}

export async function applyLintFix(app: App, issue: LintIssue): Promise<void> {
  if (!issue.fix) return;
  const af = app.vault.getAbstractFileByPath(issue.filePath);
  if (!(af instanceof TFile)) {
    throw new Error(`File not found: ${issue.filePath}`);
  }

  switch (issue.fix.kind) {
    case "frontmatter":
      await applyFrontmatterPatch(app, af, issue.fix.set, issue.fix.remove);
      break;
    case "rename": {
      const existing = app.vault.getAbstractFileByPath(issue.fix.newPath);
      if (existing) {
        throw new Error(`Target filename already exists: ${issue.fix.newPath}`);
      }
      await app.fileManager.renameFile(af, issue.fix.newPath);
      break;
    }
    case "append_body":
      await app.vault.append(af, issue.fix.text);
      break;
  }
}

export async function applyBatchLintFixes(
  app: App,
  issues: LintIssue[],
  onProgress?: (done: number, total: number) => void,
): Promise<BatchFixResult> {
  const fixable = issues.filter((i) => Boolean(i.fix));
  let succeeded = 0;
  let failed = 0;
  const errors: string[] = [];

  for (let idx = 0; idx < fixable.length; idx++) {
    const issue = fixable[idx]!;
    try {
      await applyLintFix(app, issue);
      succeeded++;
    } catch (err) {
      failed++;
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${issue.relPath}: ${msg}`);
    }
    onProgress?.(idx + 1, fixable.length);
  }

  return { succeeded, failed, errors };
}
