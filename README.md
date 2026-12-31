# Jisho Graph (`jisho-graph`)

A local-first, graph-aware **Obsidian** plugin for studying Japanese directly inside your vault — desktop & mobile (`isDesktopOnly: false`).

## Features

1. **Flat, Properties-Native `jg_*` Frontmatter Schema**: Track vocabulary, kanji, radicals, grammar, kana, and phrases right inside each note without breaking Obsidian Properties or Bases.
2. **Dual-Direction FSRS Spaced Repetition (`ts-fsrs`)**:
   - **Recognition (`JP → EN`)**: `jg_rec_*`
   - **Production / Active Recall (`EN → JP`)**: `jg_prod_*`
   - **Asymmetric Recall Gap Deck**: Surfaces words you recognize easily but haven't mastered actively conjuring.
   - Renders your actual Obsidian note connections, kanji breakdowns, and mnemonics directly on card reveal, with touch-friendly mobile controls and `ja-JP` TTS audio.
3. **Vault Linter & Frontmatter Repair Workbench**: Audits frontmatter completeness, filename conventions (`romaji - 漢字.md`, `romaji - kana - 漢字.md`, single-char kanji, double `.md.md`, extra spaces), and missing kanji decomposition links — with one-click individual or batch safe auto-fix.
4. **Interactive Knowledge Health Map, Visual Vocabulary Lists & Frequency Grids**:
   - **Knowledge Health Map** (HiDPI HTML5 Canvas constellation & radial orbital visualizer): well-learned and recently refreshed notes glow brightly via FSRS retrievability, stability, and refresh recency while fading, overdue, unlearned, and missing notes appear dim.
   - Switch between **Subject Matter** groupings (**Folders** default, **Topic / MOC Notes**, **Tags**, plus stubbed hooks for future **AI Embeddings** & **AI Topic Classifier**), **JLPT Level (`N5`–`N1`)**, and **Frequency Lists**, with click-to-inspect FSRS details and **Study Cluster** launch.
   - One-click online dataset downloads in Settings or the Health Map for **JLPT N5–N1 Complete** (`jamsinclair/open-anki-jlpt-decks`) and **OpenSubtitles Japanese Top 5,000** (`hermitdave/FrequencyWords`), plus multi-dataset management for bring-your-own CSVs (such as `netflix_frequency.csv`).
   - Live embeddable ` ```jisho-health``` ` mini constellation and ` ```jisho-grid``` ` frequency grid Markdown codeblocks, Free-Win highlighting, and High-Leverage Kanji ranking.
5. **Japanese NLP, Recognition & Conversation Review Updaters, Difficulty Scorer & LLM Prompts**:
   - Offline morphological lemmatization via **Kuromoji IPADIC** (with `Intl.Segmenter` fallback).
   - **Recognition Parser**: Paste Japanese text from videos (`.srt` / `.ass` / `.txt`), articles, or books (or load the active note) to apply one-click `rec` (`JP → EN`) SRS updates to existing vault notes (with optional constituent Kanji note updates) and get prioritized suggestions for new Vocabulary (with corpus meanings, Free Win badges, and batch `+ To Learn` creation) and Kanji notes.
   - **Conversation Parser**: Speaker-aware parsing (`User` → `prod`, `AI`/Partner → `rec`) with automatic `Advice and Corrections` flagging and one-click SRS updates.
   - **Media / Text Comprehensibility Analyzer**: Paste text or load `.srt` / `.ass` / `.txt` subtitle files to compute running word %, unique lemma %, kanji %, **"+N words to reach 95%"**, and an inline color-coded annotated reader.
   - **Prompt Generator**: Copy-to-clipboard + direct local **oMLX (`http://localhost:8000/v1`)** / Ollama / LM Studio OpenAI-compatible support for Conversation Practice, Graph-Grounded `nihongo_connecto`, and i+1 Graded Stories.
6. **Native Obsidian Back & Forward Navigation**: All plugin views participate in Obsidian's per-leaf Back/Forward history stack, preserving view filters, study decks, scroll positions, and Text Analyzer drafts when jumping between views and notes.

## Development

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Production builds output `main.js`, `styles.css`, and `manifest.json` to `dist/`.

To auto-deploy dev builds into an Obsidian testing vault on save, create `.env` from `.env.example`:

```bash
OBSIDIAN_PLUGIN_DIR=/path/to/YourVault/.obsidian/plugins/jisho-graph
pnpm dev
```

## Live Markdown Codeblocks

Embed an interactive **Knowledge Health Map** constellation inside any Obsidian note:

````markdown
```jisho-health
grouping: jlpt
lens: overall
layout: radial
dataset: jlpt-all
height: 360
missing: true
edges: true
```
````

Supported `jisho-health` options:
- `grouping` (or `group`): `folders` (default), `topics`, `tags`, `jlpt`, `frequency` (or `freq`), `ai_embeddings`, `ai_classifier`
- `lens`: `overall` (default), `rec`, `prod`, `gap`
- `layout`: `constellation` or `radial` (defaults to `radial` for `jlpt`/`frequency`, `constellation` otherwise)
- `dataset`: dataset ID (optional; auto-selects a JLPT-capable dataset for `grouping: jlpt`)
- `height`: `180`–`900` pixels (default `360`)
- `missing`: `true` / `false` (default `true`)
- `edges`: `true` / `false` (default `true`)

Embed an interactive **Frequency Grid** inside any Obsidian note:

````markdown
```jisho-grid
dataset: netflix-1k
mode: mastery
cols: 40
limit: 1000
```
````

## Data Sources & Attribution

Optional third-party datasets and dictionaries downloaded on demand inside Obsidian:
- **Kuromoji IPADIC** (`@patdx/kuromoji` / `kuromoji@0.1.2`): Offline Japanese morphological lemmatization dictionary.
- **JLPT N5–N1 Vocabulary**: [jamsinclair/open-anki-jlpt-decks](https://github.com/jamsinclair/open-anki-jlpt-decks).
- **OpenSubtitles Japanese Top 5,000**: [hermitdave/FrequencyWords](https://github.com/hermitdave/FrequencyWords) (CC BY-SA 4.0).
