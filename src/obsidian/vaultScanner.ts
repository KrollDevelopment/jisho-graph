import { TFile, type App } from "obsidian";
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

export class VaultScanner {
  readonly index = new VaultIndex();
  private app: App;
  private getSettings: () => JishoPluginSettings;
  private listeners = new Set<() => void>();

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

  async scanAll(): Promise<void> {
    const settings = this.getSettings();
    const files = this.app.vault
      .getMarkdownFiles()
      .filter((f) => isInsideJapaneseRoot(f.path, settings.japaneseRoot));

    const notes: JishoNote[] = [];
    for (const file of files) {
      const note = await this.readNote(file, settings);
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
    const note = await this.readNote(file, settings);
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
  ): Promise<JishoNote | null> {
    const cache = this.app.metadataCache.getFileCache(file);
    const rawContent = await this.app.vault.cachedRead(file);
    const bodyText = stripFrontmatter(rawContent);

    const fm = cache?.frontmatter
      ? ({ ...cache.frontmatter } as Record<string, unknown>)
      : null;
    if (fm && "position" in fm) {
      delete fm.position;
    }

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

  /**
   * Return candidate Topic / Memory Structure notes (notes with outgoing links to study notes).
   */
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

  /**
   * Resolve the set of study note paths directly connected to (or from) a given topic note.
   */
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
