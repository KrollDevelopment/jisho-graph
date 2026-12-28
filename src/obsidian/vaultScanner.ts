import { TFile, parseYaml, type App } from "obsidian";
import type { JishoNote, JishoPluginSettings } from "../core/types";
import { buildJishoNote, stripFrontmatter } from "../core/schema/frontmatter";
import { VaultIndex } from "../core/index/vaultIndex";

function normalizePrefix(root: string): string {
  return root.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

export function isInsideJapaneseRoot(filePath: string, root: string): boolean {
  const normRoot = normalizePrefix(root);
  if (!normRoot) return true;
  const normPath = filePath.replace(/\\/g, "/");
  return normPath === normRoot || normPath.startsWith(`${normRoot}/`);
}

export function toRelativePath(filePath: string, root: string): string {
  const normRoot = normalizePrefix(root);
  const normPath = filePath.replace(/\\/g, "/");
  if (!normRoot) return normPath;
  if (normPath.startsWith(`${normRoot}/`)) {
    return normPath.slice(normRoot.length + 1);
  }
  return normPath;
}

/**
 * Parse YAML frontmatter directly from raw markdown text so reads immediately
 * after processFrontMatter() are always disk-consistent (never stale metadataCache).
 */
function parseFrontmatterFromContent(
  rawContent: string,
  fallback?: Record<string, unknown> | null,
): Record<string, unknown> | null {
  const match = rawContent.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return null;
  const yamlText = match[1] ?? "";
  if (!yamlText.trim()) return {};
  try {
    const parsed: unknown = parseYaml(yamlText);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return fallback ? { ...fallback } : {};
  }
}

export class VaultScanner {
  readonly index = new VaultIndex();
  private app: App;
  private getSettings: () => JishoPluginSettings;
  private listeners = new Set<() => void>();
  private suspendedDepth = 0;
  private pendingFiles = new Map<string, TFile>();
  private pendingDeletes = new Set<string>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(app: App, getSettings: () => JishoPluginSettings) {
    this.app = app;
    this.getSettings = getSettings;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emitChange(): void {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch (err) {
        console.error("[jisho-graph] listener error", err);
      }
    }
  }

  isSuspended(): boolean {
    return this.suspendedDepth > 0;
  }

  /**
   * Pause incremental vault event re-indexing during bulk writes (batch linter, conversation updates).
   */
  async withSuspendedEvents<T>(fn: () => Promise<T>): Promise<T> {
    this.suspendedDepth++;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    try {
      return await fn();
    } finally {
      this.suspendedDepth = Math.max(0, this.suspendedDepth - 1);
      if (this.suspendedDepth === 0) {
        this.pendingFiles.clear();
        this.pendingDeletes.clear();
      }
    }
  }

  /**
   * Queue an incremental file update (coalesced over 150ms to prevent O(N^2) rebuild storms).
   */
  scheduleFileScan(file: TFile): void {
    if (this.suspendedDepth > 0) return;
    this.pendingDeletes.delete(file.path);
    this.pendingFiles.set(file.path, file);
    this.scheduleFlush();
  }

  scheduleDelete(path: string): void {
    if (this.suspendedDepth > 0) return;
    this.pendingFiles.delete(path);
    this.pendingDeletes.add(path);
    this.scheduleFlush();
  }

  scheduleRename(file: TFile, oldPath: string): void {
    if (this.suspendedDepth > 0) return;
    this.pendingFiles.delete(oldPath);
    this.pendingDeletes.add(oldPath);
    this.pendingFiles.set(file.path, file);
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flushPending();
    }, 150);
  }

  private async flushPending(): Promise<void> {
    if (this.suspendedDepth > 0) return;
    const files = Array.from(this.pendingFiles.values());
    const deletes = Array.from(this.pendingDeletes.values());
    this.pendingFiles.clear();
    this.pendingDeletes.clear();
    if (files.length === 0 && deletes.length === 0) return;

    const settings = this.getSettings();
    const map = new Map(this.index.getAllNotes().map((n) => [n.path, n]));

    for (const delPath of deletes) {
      map.delete(delPath);
    }

    for (const file of files) {
      if (!isInsideJapaneseRoot(file.path, settings.japaneseRoot)) {
        map.delete(file.path);
        continue;
      }
      const note = await this.readNote(file, settings, false);
      if (note) map.set(note.path, note);
    }

    this.index.rebuild(Array.from(map.values()));
    this.emitChange();
  }

  dispose(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }

  async scanAll(): Promise<void> {
    const settings = this.getSettings();
    const files = this.app.vault
      .getMarkdownFiles()
      .filter((f) => isInsideJapaneseRoot(f.path, settings.japaneseRoot));

    const notes: JishoNote[] = [];
    for (const file of files) {
      const note = await this.readNote(file, settings, true);
      if (note) notes.push(note);
    }

    this.index.rebuild(notes);
    this.emitChange();
  }

  async scanFile(file: TFile): Promise<void> {
    const settings = this.getSettings();
    if (!isInsideJapaneseRoot(file.path, settings.japaneseRoot)) {
      this.index.remove(file.path);
      this.emitChange();
      return;
    }
    // Use direct vault.read() for single-file refreshes right after writes
    const note = await this.readNote(file, settings, false);
    if (note) {
      this.index.upsert(note);
      this.emitChange();
    }
  }

  handleDelete(path: string): void {
    this.index.remove(path);
    this.emitChange();
  }

  async handleRename(file: TFile, oldPath: string): Promise<void> {
    this.index.remove(oldPath);
    await this.scanFile(file);
  }

  private async readNote(
    file: TFile,
    settings: JishoPluginSettings,
    useCache: boolean,
  ): Promise<JishoNote | null> {
    const cache = this.app.metadataCache.getFileCache(file);
    const rawContent = useCache
      ? await this.app.vault.cachedRead(file)
      : await this.app.vault.read(file);
    const bodyText = stripFrontmatter(rawContent);

    const cacheFm = cache?.frontmatter
      ? ({ ...cache.frontmatter } as Record<string, unknown>)
      : null;
    if (cacheFm && "position" in cacheFm) {
      delete cacheFm.position;
    }

    const fm = parseFrontmatterFromContent(rawContent, cacheFm);

    const tags = new Set<string>();
    if (Array.isArray(fm?.tags)) {
      for (const t of fm.tags) {
        if (typeof t === "string" && t.trim()) {
          tags.add(t.replace(/^#/, "").trim());
        }
      }
    } else if (typeof fm?.tags === "string" && fm.tags.trim()) {
      for (const t of fm.tags.split(/[,\s]+/)) {
        if (t.trim()) tags.add(t.replace(/^#/, "").trim());
      }
    }
    for (const tagCache of cache?.tags ?? []) {
      tags.add(tagCache.tag.replace(/^#/, "").trim());
    }

    const resolvedMap = this.app.metadataCache.resolvedLinks[file.path] ?? {};
    const outgoingLinks = Object.keys(resolvedMap);

    const relPath = toRelativePath(file.path, settings.japaneseRoot);
    const slashIdx = relPath.lastIndexOf("/");
    const folder = slashIdx >= 0 ? relPath.slice(0, slashIdx) : "";

    return buildJishoNote(
      {
        path: file.path,
        relPath,
        filename: file.name,
        folder,
        frontmatter: fm,
        bodyText,
        tags: Array.from(tags),
        outgoingLinks,
      },
      settings,
    );
  }

  getTopicNotes(): Array<{ path: string; title: string; linkedStudyCount: number }> {
    const studyPaths = new Set(this.index.getStudyNotes().map((n) => n.path));
    const topics: Array<{ path: string; title: string; linkedStudyCount: number }> = [];

    for (const note of this.index.getAllNotes()) {
      if (note.type !== null) continue;
      let count = 0;
      for (const link of note.outgoingLinks) {
        if (studyPaths.has(link)) count++;
      }
      if (count > 0 || note.folder.startsWith("Memory Structures")) {
        topics.push({
          path: note.path,
          title: note.basename,
          linkedStudyCount: count,
        });
      }
    }

    return topics.sort((a, b) => b.linkedStudyCount - a.linkedStudyCount || a.title.localeCompare(b.title));
  }

  getConnectedPaths(topicPath: string): Set<string> {
    const set = new Set<string>();
    const resolved = this.app.metadataCache.resolvedLinks[topicPath] ?? {};
    for (const target of Object.keys(resolved)) {
      set.add(target);
    }
    const topicNote = this.index.getByPath(topicPath);
    for (const inc of topicNote?.incomingLinks ?? []) {
      set.add(inc);
    }
    return set;
  }

  getFileByPath(path: string): TFile | null {
    const af = this.app.vault.getAbstractFileByPath(path);
    return af instanceof TFile ? af : null;
  }
}
