import { TFile, stringifyYaml, type App } from "obsidian";
import type { JishoNoteType, JishoPluginSettings, JishoStatus } from "../core/types";
import {
  formatConventionFilename,
  kanaToRomajiSafe,
} from "../core/schema/filenameParser";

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

export async function createStudyNote(
  app: App,
  settings: JishoPluginSettings,
  input: CreateStudyNoteInput,
): Promise<TFile> {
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
    return existing;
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
  return app.vault.create(fullPath, content);
}

/**
 * Pick a sensible default subfolder for a given note type / subtype based on settings.
 */
export function resolveDefaultFolder(
  settings: JishoPluginSettings,
  type: JishoNoteType,
  subtype?: string,
  toLearn = false,
): string {
  if (toLearn) {
    const toLearnMapping = settings.folderMappings.find((m) => m.defaultStatus === "to_learn");
    if (toLearnMapping) return toLearnMapping.folder;
  }
  if (subtype) {
    const exact = settings.folderMappings.find(
      (m) => m.type === type && m.subtype === subtype,
    );
    if (exact) return exact.folder;
  }
  const byType = settings.folderMappings.find((m) => m.type === type);
  return byType?.folder ?? "Vocabulary/Nouns";
}
