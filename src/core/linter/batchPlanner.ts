import type { LintFix, LintIssue } from "../types";

export interface OrderedBatchPlan {
  frontmatterOps: Array<{
    filePath: string;
    relPath: string;
    set: Record<string, unknown>;
    remove: string[];
    issueCount: number;
  }>;
  appendOps: Array<{
    filePath: string;
    relPath: string;
    text: string;
  }>;
  renameOps: Array<{
    filePath: string;
    relPath: string;
    newPath: string;
  }>;
}

/**
 * Pure planner that orders & coalesces batch lint fixes so:
 * 1. Multiple frontmatter fixes on the same note merge into one atomic write.
 * 2. Frontmatter and body appends always execute BEFORE renames (avoiding stale filePath).
 * 3. Multiple rename fixes on the same note coalesce cleanly (stripping double .md and extra spaces together).
 */
export function buildBatchFixPlan(issues: LintIssue[]): OrderedBatchPlan {
  const fmMap = new Map<
    string,
    {
      filePath: string;
      relPath: string;
      set: Record<string, unknown>;
      remove: Set<string>;
      issueCount: number;
    }
  >();
  const appendOps: OrderedBatchPlan["appendOps"] = [];
  const renameGroups = new Map<
    string,
    { filePath: string; relPath: string; targets: string[] }
  >();

  for (const issue of issues) {
    const fix: LintFix | undefined = issue.fix;
    if (!fix) continue;

    if (fix.kind === "frontmatter") {
      const existing = fmMap.get(issue.filePath);
      if (existing) {
        Object.assign(existing.set, fix.set);
        for (const r of fix.remove ?? []) existing.remove.add(r);
        existing.issueCount++;
      } else {
        fmMap.set(issue.filePath, {
          filePath: issue.filePath,
          relPath: issue.relPath,
          set: { ...fix.set },
          remove: new Set(fix.remove ?? []),
          issueCount: 1,
        });
      }
    } else if (fix.kind === "append_body") {
      appendOps.push({
        filePath: issue.filePath,
        relPath: issue.relPath,
        text: fix.text,
      });
    } else if (fix.kind === "rename") {
      const group = renameGroups.get(issue.filePath);
      if (group) {
        group.targets.push(fix.newPath);
      } else {
        renameGroups.set(issue.filePath, {
          filePath: issue.filePath,
          relPath: issue.relPath,
          targets: [fix.newPath],
        });
      }
    }
  }

  const renameOps: OrderedBatchPlan["renameOps"] = [];
  for (const group of renameGroups.values()) {
    let chosen = group.targets[group.targets.length - 1]!;
    if (group.targets.length > 1) {
      const slashIdx = chosen.lastIndexOf("/");
      const dir = slashIdx >= 0 ? chosen.slice(0, slashIdx + 1) : "";
      const base = (slashIdx >= 0 ? chosen.slice(slashIdx + 1) : chosen)
        .replace(/(\.md)+$/i, "")
        .replace(/\s{2,}/g, " ")
        .trim();
      chosen = `${dir}${base}.md`;
    }
    renameOps.push({
      filePath: group.filePath,
      relPath: group.relPath,
      newPath: chosen,
    });
  }

  return {
    frontmatterOps: Array.from(fmMap.values()).map((e) => ({
      filePath: e.filePath,
      relPath: e.relPath,
      set: e.set,
      remove: Array.from(e.remove),
      issueCount: e.issueCount,
    })),
    appendOps,
    renameOps,
  };
}
