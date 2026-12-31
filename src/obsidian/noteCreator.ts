import { TFile, stringifyYaml, type App } from "obsidian";
import type { JishoNoteType, JishoPluginSettings, JishoStatus } from "../core/types";
import {
  formatConventionFilename,
  kanaToRomajiSafe,
  resolveDefaultFolder,
} from "../core/schema/filenameParser";

export { resolveDefaultFolder };

export interface CreateStudyNoteInput {
  type: JishoNoteType;
  subtype?: string;
  folder: string; // Subfolder relative to japaneseRoot, e.g. "Vocabulary/Nouns"
  jp: string;
  kana?: string;
  romaji?: string;
  meaning: string;
  kanaOnly?: boolean;
  status?: JishoStatus;
  freqRank?: number;
  exampleSentenceJp?: string;
  exampleSentenceEn?: string;
  extraBody?: string;
}

async function ensureFolderExists(app: App, folderPath: string): Promise<void> {
  const parts = folderPath.replace(/\\/g, "/").split("/").filter(Boolean);
  let current = "";
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    const existing = app.vault.getAbstractFileByPath(current);
    if (!existing) {
      await app.vault.createFolder(current);
    }
  }
}

export async function createStudyNoteWithStatus(
  app: App,
  settings: JishoPluginSettings,
  input: CreateStudyNoteInput,
): Promise<{ file: TFile; created: boolean }> {
  const root = settings.japaneseRoot.replace(/\/+$/, "");
  const sub = input.folder.replace(/^\/+|\/+$/g, "");
  const targetFolder = [root, sub].filter(Boolean).join("/");

  const kana = (input.kana ?? "").trim();
  const romaji = (input.romaji ?? (kana ? kanaToRomajiSafe(kana) : "")).trim();
  const filename = formatConventionFilename({
    type: input.type,
    jp: input.jp,
    kana,
    romaji,
    kanaOnly: input.kanaOnly,
  });

  const fullPath = targetFolder ? `${targetFolder}/${filename}` : filename;
  const existing = app.vault.getAbstractFileByPath(fullPath);
  if (existing instanceof TFile) {
    return { file: existing, created: false };
  }

  if (targetFolder) {
    await ensureFolderExists(app, targetFolder);
  }

  const fm: Record<string, unknown> = {
    jg_type: input.type,
  };
  if (input.subtype) fm.jg_subtype = input.subtype;
  fm.jg_jp = input.jp.trim();
  if (kana && input.type !== "kanji" && input.type !== "radical") fm.jg_kana = kana;
  if (romaji && input.type !== "kanji" && input.type !== "radical") fm.jg_romaji = romaji;
  if (input.meaning.trim()) fm.jg_meaning = input.meaning.trim();
  if (input.kanaOnly) fm.jg_kana_only = true;
  fm.jg_status = input.status ?? "learning";
  if (input.freqRank !== undefined) fm.jg_freq_rank = input.freqRank;

  const yamlBlock = `---\n${stringifyYaml(fm).trim()}\n---\n`;
  const bodyLines: string[] = [];

  if (input.extraBody?.trim()) {
    bodyLines.push(input.extraBody.trim());
  } else {
    bodyLines.push(input.meaning.trim());
    if (input.exampleSentenceJp) {
      bodyLines.push("");
      bodyLines.push("## Example");
      bodyLines.push(`> ${input.exampleSentenceJp}`);
      if (input.exampleSentenceEn) {
        bodyLines.push(`> *${input.exampleSentenceEn}*`);
      }
    }
  }

  const content = `${yamlBlock}${bodyLines.join("\n")}\n`;
  const file = await app.vault.create(fullPath, content);
  return { file, created: true };
}

export async function createStudyNote(
  app: App,
  settings: JishoPluginSettings,
  input: CreateStudyNoteInput,
): Promise<TFile> {
  const { file } = await createStudyNoteWithStatus(app, settings, input);
  return file;
}
