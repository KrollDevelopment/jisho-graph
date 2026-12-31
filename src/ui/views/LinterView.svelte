<script lang="ts">
  import { onMount, untrack } from "svelte";
  import type { JishoPluginBridge } from "../context";
  import type { LintCategory, LintIssue, LintSeverity } from "../../core/types";
  import { runVaultLint, type LintReport } from "../../core/linter/lintEngine";
  import type { LinterViewState } from "../../core/navigation/viewState";

  let {
    bridge,
    initialState,
    onStateChange,
  }: {
    bridge: JishoPluginBridge;
    initialState?: LinterViewState;
    onStateChange?: (state: LinterViewState) => void;
  } = $props();

  let report = $state<LintReport | null>(null);
  let categoryFilter = $state<"all" | LintCategory>(
    untrack(() => initialState?.categoryFilter ?? "all"),
  );
  let severityFilter = $state<"all" | LintSeverity>(
    untrack(() => initialState?.severityFilter ?? "all"),
  );
  let ruleFilter = $state<string>(untrack(() => initialState?.ruleFilter ?? "all"));
  let fixableOnly = $state(untrack(() => Boolean(initialState?.fixableOnly)));
  let searchQuery = $state(untrack(() => initialState?.searchQuery ?? ""));
  let fixing = $state(false);
  let fixProgress = $state<{ done: number; total: number } | null>(null);
  let confirmBatch = $state(false);
  let visibleLimit = $state(150);

  $effect(() => {
    onStateChange?.({
      categoryFilter,
      severityFilter,
      ruleFilter,
      ...(fixableOnly ? { fixableOnly: true } : {}),
      ...(searchQuery ? { searchQuery } : {}),
    });
  });

  function refresh() {
    report = runVaultLint(bridge.getIndex(), bridge.getSettings());
    confirmBatch = false;
  }

  onMount(() => {
    refresh();
    return bridge.onIndexChange(() => {
      if (!fixing) refresh();
    });
  });

  const availableRules = $derived.by(() => {
    if (!report) return [];
    return Object.entries(report.summary.byRule).sort((a, b) => b[1] - a[1]);
  });

  const filteredIssues = $derived.by(() => {
    if (!report) return [];
    const q = searchQuery.trim().toLowerCase();
    return report.issues.filter((i) => {
      if (categoryFilter !== "all" && i.category !== categoryFilter) return false;
      if (severityFilter !== "all" && i.severity !== severityFilter) return false;
      if (ruleFilter !== "all" && i.ruleId !== ruleFilter) return false;
      if (fixableOnly && !i.fix) return false;
      if (
        q &&
        !i.relPath.toLowerCase().includes(q) &&
        !i.message.toLowerCase().includes(q) &&
        !i.ruleId.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  });

  const fixableFiltered = $derived(filteredIssues.filter((i) => Boolean(i.fix)));

  async function fixOne(issue: LintIssue) {
    if (!issue.fix || fixing) return;
    fixing = true;
    try {
      await bridge.applyFix(issue);
      bridge.notify(`Fixed: ${issue.relPath}`);
    } catch (err) {
      bridge.notify(`Fix failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      fixing = false;
      refresh();
    }
  }

  async function fixAllFiltered() {
    if (fixableFiltered.length === 0 || fixing) return;
    fixing = true;
    confirmBatch = false;
    fixProgress = { done: 0, total: fixableFiltered.length };
    try {
      const res = await bridge.applyBatchFixes(fixableFiltered, (done, total) => {
        fixProgress = { done, total };
      });
      bridge.notify(
        `Applied ${res.succeeded} fix(es)${res.failed > 0 ? ` (${res.failed} failed)` : ""}.`,
      );
    } finally {
      fixing = false;
      fixProgress = null;
      refresh();
    }
  }
</script>

<div class="jg-root">
  <div class="jg-header">
    <h2>Vault Linter & Frontmatter Repair</h2>
    <div class="jg-row">
      <button class="jg-btn" onclick={refresh} disabled={fixing}>Rescan Vault</button>
      {#if fixableFiltered.length > 0}
        {#if !confirmBatch}
          <button
            class="jg-btn jg-btn-primary"
            disabled={fixing}
            onclick={() => (confirmBatch = true)}
          >
            Auto-Fix Filtered ({fixableFiltered.length})
          </button>
        {:else}
          <button class="jg-btn jg-btn-primary" disabled={fixing} onclick={fixAllFiltered}>
            Confirm Fix {fixableFiltered.length} Note(s)
          </button>
          <button class="jg-btn" onclick={() => (confirmBatch = false)}>Cancel</button>
        {/if}
      {/if}
    </div>
  </div>

  {#if fixProgress}
    <div class="jg-card" style="margin-bottom: 12px;">
      <strong>Applying fixes: {fixProgress.done} / {fixProgress.total}</strong>
    </div>
  {/if}

  {#if report}
    <div class="jg-grid-4">
      <div class="jg-card">
        <div class="jg-stat-label">Scanned Notes</div>
        <div class="jg-stat-value">{report.scannedNotes}</div>
      </div>
      <div class="jg-card">
        <div class="jg-stat-label">Errors</div>
        <div class="jg-stat-value" style="color: #f87171;">{report.summary.errors}</div>
      </div>
      <div class="jg-card">
        <div class="jg-stat-label">Warnings</div>
        <div class="jg-stat-value" style="color: #fbbf24;">{report.summary.warnings}</div>
      </div>
      <div class="jg-card">
        <div class="jg-stat-label">Auto-Fixable</div>
        <div class="jg-stat-value" style="color: #34d399;">{report.summary.fixable}</div>
      </div>
    </div>

    <div class="jg-card" style="margin-bottom: 12px;">
      <div class="jg-row">
        <select class="jg-select" bind:value={categoryFilter}>
          <option value="all">All Categories ({report.summary.total})</option>
          <option value="frontmatter">Frontmatter ({report.summary.byCategory.frontmatter})</option>
          <option value="naming">Naming ({report.summary.byCategory.naming})</option>
          <option value="graph">Graph Links ({report.summary.byCategory.graph})</option>
        </select>

        <select class="jg-select" bind:value={severityFilter}>
          <option value="all">All Severities</option>
          <option value="error">Errors</option>
          <option value="warning">Warnings</option>
          <option value="info">Info</option>
        </select>

        <select class="jg-select" bind:value={ruleFilter}>
          <option value="all">All Rules</option>
          {#each availableRules as [ruleId, count] (ruleId)}
            <option value={ruleId}>{ruleId} ({count})</option>
          {/each}
        </select>

        <input
          class="jg-input"
          style="flex: 1; min-width: 180px;"
          placeholder="Filter by filename or message..."
          bind:value={searchQuery}
        />

        <label class="jg-row jg-muted" style="gap: 4px; cursor: pointer;">
          <input type="checkbox" bind:checked={fixableOnly} />
          Fixable Only
        </label>
      </div>
    </div>

    {#if filteredIssues.length === 0}
      <div class="jg-card jg-empty">
        No issues match the current filter. Vault metadata looks clean!
      </div>
    {:else}
      <div class="jg-card">
        <div class="jg-table-wrap">
          <table class="jg-table">
            <thead>
              <tr>
                <th>Severity</th>
                <th>Note</th>
                <th>Issue &amp; Suggested Repair</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {#each filteredIssues.slice(0, visibleLimit) as issue (issue.id)}
                <tr>
                  <td>
                    <span class="jg-pill jg-pill-{issue.severity}">{issue.severity}</span>
                    <div class="jg-muted" style="font-size: 0.72rem; margin-top: 2px;">
                      {issue.ruleId}
                    </div>
                  </td>
                  <td>
                    <button class="jg-link" onclick={() => bridge.openNote(issue.filePath)}>
                      {issue.relPath}
                    </button>
                  </td>
                  <td>
                    <div>{issue.message}</div>
                    {#if issue.fix}
                      <div class="jg-muted" style="font-size: 0.8rem; margin-top: 2px;">
                        Auto-fix: {issue.fix.description}
                      </div>
                    {:else if issue.details}
                      <div class="jg-muted" style="font-size: 0.8rem; margin-top: 2px;">
                        {issue.details}
                      </div>
                    {/if}
                  </td>
                  <td>
                    {#if issue.fix}
                      <button
                        class="jg-btn jg-btn-sm jg-btn-primary"
                        disabled={fixing}
                        onclick={() => fixOne(issue)}
                      >
                        Fix
                      </button>
                    {:else}
                      <button
                        class="jg-btn jg-btn-sm"
                        onclick={() => bridge.openNote(issue.filePath)}
                      >
                        Open
                      </button>
                    {/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>

        {#if filteredIssues.length > visibleLimit}
          <div style="text-align: center; margin-top: 12px;">
            <button class="jg-btn" onclick={() => (visibleLimit += 200)}>
              Show More ({filteredIssues.length - visibleLimit} remaining)
            </button>
          </div>
        {/if}
      </div>
    {/if}
  {/if}
</div>
