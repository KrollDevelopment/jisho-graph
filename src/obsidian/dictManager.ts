import { requestUrl, type App } from "obsidian";
import {
  IPADIC_FILENAMES,
  KuromojiTokenizer,
} from "../core/nlp/kuromojiTokenizer";
import {
  SegmenterFallbackTokenizer,
  type JapaneseTokenizer,
} from "../core/nlp/tokenizer";
import type { RevlogEntry } from "../core/types";
import { parseRevlogJsonl, serializeRevlogEntry } from "../core/srs/revlog";

async function gunzipArrayBuffer(compressed: ArrayBuffer): Promise<ArrayBuffer> {
  if (typeof DecompressionStream !== "undefined") {
    const ds = new DecompressionStream("gzip");
    const stream = new Blob([compressed]).stream().pipeThrough(ds);
    return new Response(stream).arrayBuffer();
  }
  throw new Error(
    "This environment lacks DecompressionStream('gzip'); falling back to Intl.Segmenter.",
  );
}

export class PluginDataManager {
  private app: App;
  private pluginDir: string;
  private cachedTokenizer: JapaneseTokenizer | null = null;
  private cachedTokenizerIsKuromoji = false;

  constructor(app: App, pluginId: string) {
    this.app = app;
    this.pluginDir = `${app.vault.configDir}/plugins/${pluginId}`;
  }

  getDictDir(): string {
    return `${this.pluginDir}/dict`;
  }

  getRevlogPath(): string {
    return `${this.pluginDir}/revlog.jsonl`;
  }

  async isDictionaryInstalled(): Promise<boolean> {
    const dir = this.getDictDir();
    for (const filename of IPADIC_FILENAMES) {
      const exists = await this.app.vault.adapter.exists(`${dir}/${filename}`);
      if (!exists) return false;
    }
    return true;
  }

  async downloadDictionary(
    baseUrl: string,
    onProgress?: (done: number, total: number, filename: string) => void,
  ): Promise<void> {
    const dir = this.getDictDir();
    const adapter = this.app.vault.adapter;
    if (!(await adapter.exists(dir))) {
      await adapter.mkdir(dir);
    }

    const cleanBase = baseUrl.replace(/\/+$/, "");
    for (let i = 0; i < IPADIC_FILENAMES.length; i++) {
      const filename = IPADIC_FILENAMES[i]!;
      onProgress?.(i, IPADIC_FILENAMES.length, filename);
      const res = await requestUrl({
        url: `${cleanBase}/${filename}`,
        method: "GET",
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Failed downloading ${filename} (HTTP ${res.status})`);
      }
      await adapter.writeBinary(`${dir}/${filename}`, res.arrayBuffer);
    }

    onProgress?.(IPADIC_FILENAMES.length, IPADIC_FILENAMES.length, "done");
    // Reset tokenizer cache so next analysis uses Kuromoji
    this.cachedTokenizer = null;
    this.cachedTokenizerIsKuromoji = false;
  }

  async getTokenizer(preferKuromoji: boolean): Promise<JapaneseTokenizer> {
    if (this.cachedTokenizer && (!preferKuromoji || this.cachedTokenizerIsKuromoji)) {
      return this.cachedTokenizer;
    }

    if (preferKuromoji && (await this.isDictionaryInstalled())) {
      try {
        const dictDir = this.getDictDir();
        const adapter = this.app.vault.adapter;
        const tokenizer = await KuromojiTokenizer.create({
          loadArrayBuffer: async (filename: string) => {
            const cleanName = filename.split("/").pop() ?? filename;
            const raw = await adapter.readBinary(`${dictDir}/${cleanName}`);
            return gunzipArrayBuffer(raw);
          },
        });
        this.cachedTokenizer = tokenizer;
        this.cachedTokenizerIsKuromoji = true;
        return tokenizer;
      } catch (err) {
        console.warn("[jisho-graph] Failed loading Kuromoji IPADIC, falling back to Intl.Segmenter:", err);
      }
    }

    const fallback = new SegmenterFallbackTokenizer();
    this.cachedTokenizer = fallback;
    this.cachedTokenizerIsKuromoji = false;
    return fallback;
  }

  async appendRevlog(entry: RevlogEntry): Promise<void> {
    await this.appendRevlogBatch([entry]);
  }

  async appendRevlogBatch(entries: RevlogEntry[]): Promise<void> {
    if (entries.length === 0) return;
    const adapter = this.app.vault.adapter;
    const revlogPath = this.getRevlogPath();
    const chunk = entries.map((e) => serializeRevlogEntry(e)).join("\n") + "\n";
    if (await adapter.exists(revlogPath)) {
      await adapter.append(revlogPath, chunk);
    } else {
      await adapter.write(revlogPath, chunk);
    }
  }

  async loadRevlog(): Promise<RevlogEntry[]> {
    const adapter = this.app.vault.adapter;
    const revlogPath = this.getRevlogPath();
    if (!(await adapter.exists(revlogPath))) return [];
    const text = await adapter.read(revlogPath);
    return parseRevlogJsonl(text);
  }
}
