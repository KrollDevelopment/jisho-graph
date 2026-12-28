import { TokenizerBuilder, type IpadicFeatures } from "@patdx/kuromoji";
import type { MorphToken } from "../types";
import { hasKana, hasKanji, normalizeToHiragana } from "../schema/filenameParser";
import { isIpadicContentWord, type JapaneseTokenizer } from "./tokenizer";

export const IPADIC_FILENAMES = [
  "base.dat.gz",
  "cc.dat.gz",
  "check.dat.gz",
  "tid.dat.gz",
  "tid_map.dat.gz",
  "tid_pos.dat.gz",
  "unk.dat.gz",
  "unk_char.dat.gz",
  "unk_compat.dat.gz",
  "unk_invoke.dat.gz",
  "unk_map.dat.gz",
  "unk_pos.dat.gz",
] as const;

export interface KuromojiBinaryLoader {
  loadArrayBuffer(filename: string): Promise<ArrayBuffer>;
}

interface RawKuromojiTokenizer {
  tokenize(text: string): IpadicFeatures[];
}

export class KuromojiTokenizer implements JapaneseTokenizer {
  readonly name = "Kuromoji (IPADIC)";
  readonly isLemmatizing = true;

  private raw: RawKuromojiTokenizer;

  private constructor(raw: RawKuromojiTokenizer) {
    this.raw = raw;
  }

  static async create(loader: KuromojiBinaryLoader): Promise<KuromojiTokenizer> {
    const builder = new TokenizerBuilder({
      loader: {
        loadArrayBuffer: (url: string) => loader.loadArrayBuffer(url),
      },
    });
    const raw = await builder.build();
    return new KuromojiTokenizer(raw);
  }

  async tokenize(text: string): Promise<MorphToken[]> {
    const features = this.raw.tokenize(text);
    const out: MorphToken[] = [];

    for (const f of features) {
      const surface = f.surface_form;
      const lemma =
        f.basic_form && f.basic_form !== "*" ? f.basic_form : surface;
      const reading =
        f.reading && f.reading !== "*"
          ? normalizeToHiragana(f.reading)
          : !hasKanji(lemma) && hasKana(lemma)
            ? normalizeToHiragana(lemma)
            : "";

      out.push({
        surface,
        lemma,
        reading,
        pos: f.pos,
        posDetail: f.pos_detail_1,
        isContentWord: isIpadicContentWord(surface, f.pos, f.pos_detail_1),
      });
    }

    return out;
  }
}
