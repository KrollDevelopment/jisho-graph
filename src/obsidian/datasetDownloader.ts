import { TFile, requestUrl, type App } from "obsidian";
import type {
  FrequencyDatasetConfig,
  FrequencyEntry,
  JishoPluginSettings,
  JlptLevel,
} from "../core/types";
import {
  BUILTIN_REMOTE_DATASETS,
  buildDatasetConfigForBuiltin,
  convertFrequencyWordListToCsv,
  mergeEnrichmentEntries,
  mergeOpenAnkiJlptCsvs,
  type BuiltinDatasetKind,
} from "../core/frequency/datasetBuilder";
import { parseFrequencyCsv } from "../core/frequency/csvParser";

export interface DatasetDownloadResult {
  config: FrequencyDatasetConfig;
  path: string;
  entryCount: number;
}

async function ensureFolder(app: App, folderPath: string): Promise<void> {
  const parts = folderPath.replace(/\\/g, "/").split("/").filter(Boolean);
  let current = "";
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    if (!app.vault.getAbstractFileByPath(current)) {
      await app.vault.createFolder(current);
    }
  }
}

async function writeVaultTextFile(app: App, fullPath: string, content: string): Promise<void> {
  const slashIdx = fullPath.lastIndexOf("/");
  if (slashIdx > 0) {
    await ensureFolder(app, fullPath.slice(0, slashIdx));
  }
  const existing = app.vault.getAbstractFileByPath(fullPath);
  if (existing instanceof TFile) {
    await app.vault.modify(existing, content);
  } else {
    await app.vault.create(fullPath, content);
  }
}

async function loadExistingJlptEnrichment(
  app: App,
  settings: JishoPluginSettings,
  excludeDatasetId: string,
): Promise<Map<string, FrequencyEntry>> {
  const prioritized = [...settings.frequencyDatasets]
    .filter((ds) => ds.id !== excludeDatasetId)
    .sort((a, b) => {
      const score = (d: FrequencyDatasetConfig) =>
        d.id === "jlpt-all" ? 2 : d.jlptCol ? 1 : 0;
      return score(b) - score(a);
    });

  const entryLists: FrequencyEntry[][] = [];
  for (const ds of prioritized) {
    const af = app.vault.getAbstractFileByPath(ds.path);
    if (!(af instanceof TFile)) continue;
    const text = await app.vault.cachedRead(af);
    entryLists.push(parseFrequencyCsv(text, ds));
  }
  return mergeEnrichmentEntries(entryLists);
}

/**
 * Download an open-source JLPT or Japanese Frequency dataset directly into the vault
 * (under `<japaneseRoot>/Datasets/`) and register/update its FrequencyDatasetConfig.
 */
export async function downloadBuiltinDataset(
  app: App,
  settings: JishoPluginSettings,
  kind: BuiltinDatasetKind,
  onProgress?: (status: string) => void,
): Promise<DatasetDownloadResult> {
  const descriptor = BUILTIN_REMOTE_DATASETS.find((d) => d.id === kind);
  if (!descriptor) {
    throw new Error(`Unknown dataset kind: ${kind}`);
  }

  const root = settings.japaneseRoot.replace(/\/+$/, "");
  const datasetsFolder = root ? `${root}/Datasets` : "Datasets";
  const targetPath = `${datasetsFolder}/${descriptor.defaultFilename}`;

  let csvText = "";
  let entryCount = 0;

  if (kind === "jlpt-all") {
    const downloaded: Array<{ jlpt: JlptLevel; csvText: string }> = [];
    for (let i = 0; i < descriptor.urls.length; i++) {
      const item = descriptor.urls[i]!;
      const level = item.jlpt!;
      onProgress?.(`Downloading JLPT ${level} (${i + 1}/${descriptor.urls.length})...`);
      const res = await requestUrl({ url: item.url, method: "GET" });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Failed downloading JLPT ${level} (HTTP ${res.status})`);
      }
      downloaded.push({ jlpt: level, csvText: res.text });
    }
    onProgress?.("Merging N5–N1 CSV...");
    const merged = mergeOpenAnkiJlptCsvs(downloaded);
    csvText = merged.csvText;
    entryCount = merged.count;
  } else {
    onProgress?.("Downloading OpenSubtitles Japanese frequency list...");
    const primaryUrl = descriptor.urls[0]!.url;
    let rawText = "";
    try {
      const res = await requestUrl({ url: primaryUrl, method: "GET" });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`HTTP ${res.status}`);
      }
      rawText = res.text;
    } catch {
      // Fallback to 2016 corpus path if 2018 URL is unreachable
      const fallbackUrl =
        "https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2016/ja/ja_50k.txt";
      const res = await requestUrl({ url: fallbackUrl, method: "GET" });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Failed downloading OpenSubtitles frequency list (HTTP ${res.status})`);
      }
      rawText = res.text;
    }

    onProgress?.("Normalizing & enriching Top 5,000 entries...");
    const enrichmentMap = await loadExistingJlptEnrichment(app, settings, kind);
    const converted = convertFrequencyWordListToCsv(rawText, {
      limit: 5000,
      enrichmentMap,
    });
    csvText = converted.csvText;
    entryCount = converted.count;
  }

  if (entryCount === 0) {
    throw new Error("Downloaded file contained no valid Japanese entries.");
  }

  await writeVaultTextFile(app, targetPath, csvText);

  const config = buildDatasetConfigForBuiltin(kind, targetPath);
  const existingIdx = settings.frequencyDatasets.findIndex((d) => d.id === config.id);
  if (existingIdx >= 0) {
    settings.frequencyDatasets[existingIdx] = config;
  } else {
    settings.frequencyDatasets.push(config);
  }

  const activeDs = settings.frequencyDatasets.find(
    (d) => d.id === settings.activeDatasetId,
  );
  const activeExists =
    Boolean(activeDs) &&
    app.vault.getAbstractFileByPath(activeDs!.path) instanceof TFile;
  if (!activeExists) {
    settings.activeDatasetId = config.id;
  }

  return { config, path: targetPath, entryCount };
}
