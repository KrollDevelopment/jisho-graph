import { TFile, type App } from "obsidian";
import type { LintIssue } from "../core/types";
import { buildBatchFixPlan } from "../core/linter/batchPlanner";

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
  const plan = buildBatchFixPlan(issues);
  const totalOps =
    plan.frontmatterOps.length + plan.appendOps.length + plan.renameOps.length;
  let done = 0;
  let succeeded = 0;
  let failed = 0;
  const errors: string[] = [];

  // Phase 1: Frontmatter writes
  for (const op of plan.frontmatterOps) {
    try {
      const af = app.vault.getAbstractFileByPath(op.filePath);
      if (!(af instanceof TFile)) throw new Error(`File not found: ${op.filePath}`);
      await applyFrontmatterPatch(app, af, op.set, op.remove);
      succeeded++;
    } catch (err) {
      failed++;
      errors.push(`${op.relPath}: ${err instanceof Error ? err.message : String(err)}`);
    }
    done++;
    onProgress?.(done, totalOps);
  }

  // Phase 2: Body appends
  for (const op of plan.appendOps) {
    try {
      const af = app.vault.getAbstractFileByPath(op.filePath);
      if (!(af instanceof TFile)) throw new Error(`File not found: ${op.filePath}`);
      await app.vault.append(af, op.text);
      succeeded++;
    } catch (err) {
      failed++;
      errors.push(`${op.relPath}: ${err instanceof Error ? err.message : String(err)}`);
    }
    done++;
    onProgress?.(done, totalOps);
  }

  // Phase 3: Renames (always last so Phases 1 & 2 never see stale file paths)
  for (const op of plan.renameOps) {
    try {
      const af = app.vault.getAbstractFileByPath(op.filePath);
      if (!(af instanceof TFile)) throw new Error(`File not found: ${op.filePath}`);
      if (op.newPath !== op.filePath) {
        const existing = app.vault.getAbstractFileByPath(op.newPath);
        if (existing) throw new Error(`Target filename already exists: ${op.newPath}`);
        await app.fileManager.renameFile(af, op.newPath);
      }
      succeeded++;
    } catch (err) {
      failed++;
      errors.push(`${op.relPath}: ${err instanceof Error ? err.message : String(err)}`);
    }
    done++;
    onProgress?.(done, totalOps);
  }

  return { succeeded, failed, errors };
}
