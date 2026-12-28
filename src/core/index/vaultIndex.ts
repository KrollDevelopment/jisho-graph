import type { JishoNote, JishoNoteType } from "../types";
import {
  extractKanjiChars,
  hasKanji,
  normalizeToHiragana,
  normalizeToKatakana,
  romajiToKana,
} from "../schema/filenameParser";

export interface VaultMatchResult {
  note: JishoNote;
  matchType: "exact_jp" | "exact_kana" | "romaji_fallback";
}

export interface RelatedNotesResult {
  kanjiNotes: JishoNote[];
  sharedKanjiCompounds: Array<{ kanji: string; notes: JishoNote[] }>;
  homophones: JishoNote[];
  lookalikes: JishoNote[];
}

export class VaultIndex {
  private byPath = new Map<string, JishoNote>();
  private byJp = new Map<string, JishoNote[]>();
  private byKana = new Map<string, JishoNote[]>();
  private byRomaji = new Map<string, JishoNote[]>();
  private byKanjiChar = new Map<string, JishoNote[]>();
  private kanjiNotes = new Map<string, JishoNote>();

  rebuild(notes: JishoNote[]): void {
    this.byPath.clear();
    this.byJp.clear();
    this.byKana.clear();
    this.byRomaji.clear();
    this.byKanjiChar.clear();
    this.kanjiNotes.clear();

    for (const note of notes) {
      note.incomingLinks = [];
      this.byPath.set(note.path, note);
    }

    // Compute incoming links across indexed notes
    for (const note of notes) {
      for (const targetPath of note.outgoingLinks) {
        const target = this.byPath.get(targetPath);
        if (target) {
          target.incomingLinks.push(note.path);
        }
      }
    }

    for (const note of notes) {
      this.indexSingleNote(note);
    }
  }

  upsert(note: JishoNote): void {
    this.byPath.set(note.path, note);
    this.rebuild(Array.from(this.byPath.values()));
  }

  remove(path: string): void {
    if (this.byPath.delete(path)) {
      this.rebuild(Array.from(this.byPath.values()));
    }
  }

  private indexSingleNote(note: JishoNote): void {
    if (note.type === "kanji" && note.primaryJp.length === 1) {
      this.kanjiNotes.set(note.primaryJp, note);
    }

    for (const form of note.jp) {
      const trimmed = form.trim();
      if (!trimmed) continue;
      this.pushMap(this.byJp, trimmed, note);
      if (!hasKanji(trimmed)) {
        this.pushMap(this.byKana, normalizeToHiragana(trimmed), note);
        this.pushMap(this.byKana, normalizeToKatakana(trimmed), note);
      }
    }

    if (note.kana) {
      this.pushMap(this.byKana, note.kana, note);
      this.pushMap(this.byKana, normalizeToHiragana(note.kana), note);
      this.pushMap(this.byKana, normalizeToKatakana(note.kana), note);
    }

    if (note.romaji) {
      const lower = note.romaji.toLowerCase().trim();
      this.pushMap(this.byRomaji, lower, note);
      const converted = romajiToKana(lower);
      if (converted) {
        this.pushMap(this.byRomaji, converted, note);
        this.pushMap(this.byRomaji, converted.replace(/\s+/g, ""), note);
      }
    }

    if (note.type !== "kanji" && note.type !== "radical") {
      for (const ch of note.kanjiChars) {
        this.pushMap(this.byKanjiChar, ch, note);
      }
    }
  }

  private pushMap(map: Map<string, JishoNote[]>, key: string, note: JishoNote): void {
    if (!key) return;
    const list = map.get(key);
    if (!list) {
      map.set(key, [note]);
    } else if (!list.includes(note)) {
      list.push(note);
    }
  }

  getAllNotes(): JishoNote[] {
    return Array.from(this.byPath.values());
  }

  getStudyNotes(types?: JishoNoteType[]): JishoNote[] {
    const allowed = types ? new Set(types) : null;
    return this.getAllNotes().filter((n) => {
      if (!n.type) return false;
      if (allowed && !allowed.has(n.type)) return false;
      return true;
    });
  }

  getByPath(path: string): JishoNote | undefined {
    return this.byPath.get(path);
  }

  getKanjiNote(kanjiChar: string): JishoNote | undefined {
    return this.kanjiNotes.get(kanjiChar);
  }

  hasKanjiNote(kanjiChar: string): boolean {
    return this.kanjiNotes.has(kanjiChar);
  }

  getKanjiNoteCount(): number {
    return this.kanjiNotes.size;
  }

  getVocabCount(): number {
    return this.getAllNotes().filter(
      (n) => n.type === "vocab" || n.type === "phrase",
    ).length;
  }

  getCompoundsWithKanji(kanjiChar: string): JishoNote[] {
    return this.byKanjiChar.get(kanjiChar) ?? [];
  }

  /**
   * Match a Japanese expression (and optional kana reading) against indexed vocab/phrase/grammar notes.
   * Prefers vocab/phrase/grammar over bare single-character kanji notes unless allowKanjiFallback is set.
   */
  findWordMatch(
    word: string,
    kana?: string,
    options?: { allowKanjiFallback?: boolean },
  ): VaultMatchResult | null {
    const target = word.trim();
    if (!target) return null;
    const targetHasKanji = hasKanji(target);
    const targetHira = normalizeToHiragana(target);
    const targetKata = normalizeToKatakana(target);
    const kanaHira = kana ? normalizeToHiragana(kana) : "";
    const kanaKata = kana ? normalizeToKatakana(kana) : "";

    const pickBest = (candidates?: JishoNote[]): JishoNote | undefined => {
      if (!candidates || candidates.length === 0) return undefined;
      const nonKanji = candidates.filter(
        (n) => n.type !== "kanji" && n.type !== "radical",
      );
      if (nonKanji.length > 0) return nonKanji[0];
      return options?.allowKanjiFallback ? candidates[0] : undefined;
    };

    // 1. Direct written form match
    const directJp = pickBest(this.byJp.get(target));
    if (directJp) return { note: directJp, matchType: "exact_jp" };

    // 2. Direct kana match (for kana words or explicit kana reading)
    const kanaCandidates = [
      ...(this.byKana.get(target) ?? []),
      ...(this.byKana.get(targetHira) ?? []),
      ...(this.byKana.get(targetKata) ?? []),
    ];
    if (!targetHasKanji) {
      const directKana = pickBest(kanaCandidates);
      if (directKana) return { note: directKana, matchType: "exact_kana" };
    } else if (kanaHira) {
      // Only match by kana if the candidate doesn't conflict with a different kanji
      const matchingReading = [
        ...(this.byKana.get(kanaHira) ?? []),
        ...(this.byKana.get(kanaKata) ?? []),
      ].filter((n) => n.kanjiChars.length === 0 || n.jp.includes(target));
      const matched = pickBest(matchingReading);
      if (matched) return { note: matched, matchType: "exact_kana" };
    }

    // 3. Romaji conversion fallback
    const fallbackTargets = targetHasKanji
      ? [kanaHira, kanaKata].filter(Boolean)
      : [target, targetHira, targetKata, kanaHira, kanaKata].filter(Boolean);

    for (const ft of fallbackTargets) {
      const cands = this.byRomaji.get(ft);
      if (!cands) continue;
      const filtered = targetHasKanji
        ? cands.filter((n) => n.kanjiChars.length === 0)
        : cands;
      const best = pickBest(filtered);
      if (best) return { note: best, matchType: "romaji_fallback" };
    }

    return null;
  }

  /**
   * Find rich graph connections already in the vault for a candidate new word/kanji
   * (powers graph-grounded nihongo_connecto prompts).
   */
  findRelatedForPrompt(
    jp: string,
    kana?: string,
    excludePath?: string,
  ): RelatedNotesResult {
    const chars = extractKanjiChars(jp);
    const kanjiNotes: JishoNote[] = [];
    const sharedKanjiCompounds: Array<{ kanji: string; notes: JishoNote[] }> = [];

    for (const ch of chars) {
      const kn = this.kanjiNotes.get(ch);
      if (kn && kn.path !== excludePath) {
        kanjiNotes.push(kn);
      }
      const compounds = (this.byKanjiChar.get(ch) ?? [])
        .filter((n) => n.path !== excludePath && !n.jp.includes(jp))
        .slice(0, 6);
      if (compounds.length > 0) {
        sharedKanjiCompounds.push({ kanji: ch, notes: compounds });
      }
    }

    const readingHira = kana
      ? normalizeToHiragana(kana)
      : !hasKanji(jp)
        ? normalizeToHiragana(jp)
        : "";

    const homophones: JishoNote[] = [];
    const lookalikes: JishoNote[] = [];

    if (readingHira) {
      const sameReading = this.byKana.get(readingHira) ?? [];
      for (const n of sameReading) {
        if (n.path !== excludePath && !n.jp.includes(jp) && n.type !== "kanji") {
          homophones.push(n);
        }
      }

      // Lookalikes: share >= 2 leading mora or differ by 1 character in kana reading
      if (readingHira.length >= 2) {
        const prefix = readingHira.slice(0, 2);
        const seen = new Set(homophones.map((h) => h.path));
        for (const n of this.getAllNotes()) {
          if (n.path === excludePath || seen.has(n.path) || n.type === "kanji") continue;
          if (!n.kana) continue;
          const nHira = normalizeToHiragana(n.kana);
          if (nHira === readingHira) continue;
          if (
            (nHira.startsWith(prefix) && Math.abs(nHira.length - readingHira.length) <= 1) ||
            editDistance1(readingHira, nHira)
          ) {
            lookalikes.push(n);
            seen.add(n.path);
            if (lookalikes.length >= 6) break;
          }
        }
      }
    }

    return {
      kanjiNotes,
      sharedKanjiCompounds,
      homophones: homophones.slice(0, 6),
      lookalikes,
    };
  }
}

function editDistance1(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a === b) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else {
      edits++;
      if (edits > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else {
        i++;
        j++;
      }
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}
