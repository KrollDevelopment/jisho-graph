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
4. **Interactive Visual Vocabulary Lists & Frequency Grids**:
   - Live replacement for static frequency scripts (works out of the box with `netflix_frequency.csv` and custom CSVs).
   - Toggleable color modes (**SRS Mastery Heatmap**, **Vault Presence**, **Production Gap**), **Free-Win** highlighting (missing words whose constituent kanji you already know), High-Leverage Kanji ranking, and embeddable live ` ```jisho-grid``` ` Markdown codeblocks.
5. **Japanese NLP, Recognition & Conversation Review Updaters, Difficulty Scorer & LLM Prompts**:
   - Offline morphological lemmatization via **Kuromoji IPADIC** (with `Intl.Segmenter` fallback).
   - **Recognition Parser**: Paste Japanese text from videos (`.srt` / `.ass` / `.txt`), articles, or books (or load the active note) to apply one-click `rec` (`JP → EN`) SRS updates to existing vault notes (with optional constituent Kanji note updates) and get prioritized suggestions for new Vocabulary (with corpus meanings, Free Win badges, and batch `+ To Learn` creation) and Kanji notes.
   - **Conversation Parser**: Speaker-aware parsing (`User` → `prod`, `AI`/Partner → `rec`) with automatic `Advice and Corrections` flagging and one-click SRS updates.
   - **Media / Text Comprehensibility Analyzer**: Paste text or load `.srt` / `.ass` / `.txt` subtitle files to compute running word %, unique lemma %, kanji %, **"+N words to reach 95%"**, and an inline color-coded annotated reader.
   - **Prompt Generator**: Copy-to-clipboard + direct local **oMLX (`http://localhost:8000/v1`)** / Ollama / LM Studio OpenAI-compatible support for Conversation Practice, Graph-Grounded `nihongo_connecto`, and i+1 Graded Stories.

## Development

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Production builds output `main.js`, `styles.css`, and `manifest.json` to `dist/`.

To auto-deploy dev builds into your Obsidian Testing vault on save, create `.env` from `.env.example`:

```bash
OBSIDIAN_PLUGIN_DIR=/Users/chriskroll/Obsidian/Testing/.obsidian/plugins/jisho-graph
pnpm dev
```

## Live Frequency Grid Codeblock

Embed an interactive grid inside any Obsidian note:

````markdown
```jisho-grid
dataset: netflix-1k
mode: mastery
cols: 40
limit: 1000
```
````
