# Changelog

All notable changes to Jisho Graph will be documented in this file.

## [Unreleased]

### Added
- **Knowledge Health Map**: HiDPI HTML5 Canvas constellation and radial orbital visualizer driven by FSRS retrievability, stability, and refresh recency, with Folder, Topic/MOC, Tag, JLPT (`N5`–`N1`), Frequency, and stubbed AI grouping modes.
- **Live `jisho-health` Markdown Codeblock**: Embed interactive mini Knowledge Health Maps directly inside Obsidian notes.
- **Recognition Parser**: Paste Japanese text from articles, books, or `.srt`/`.ass`/`.txt` subtitles (or load the active note) to apply one-click `rec` (`JP → EN`) FSRS updates to existing notes and batch-create prioritized vocabulary and kanji notes.
- **Built-in Dataset Downloads & Active Dataset Selector**: One-click vault downloads for **JLPT N5–N1 Complete** and **OpenSubtitles Japanese Top 5,000**, plus multi-dataset management in Settings.
- **Cluster & On-Demand Node Study Launch**: Launch filtered FSRS study sessions directly from Knowledge Health Map clusters or individual nodes.
- **Type-Based Default Note Folders**: Newly created notes default to their type/subtype category folder rather than `Vocabulary/To Learn` (tracking learning state via `jg_status: to_learn`).
- **Native Back & Forward Navigation**: All Jisho Graph views integrate with Obsidian's per-leaf Back/Forward navigation history, restoring active filters, study deck parameters, scroll position, and Text Analyzer drafts across view and note transitions.

### Changed
- Production and dev bundles now output `main.js`, `styles.css`, and `manifest.json` to `dist/`.
- Health Map search includes note filenames/titles, kana, romaji, and meanings, with debounced filtering and memoized corpus matching.

### Fixed
- Trackpad pinch-to-zoom, touch pinch midpoint panning, and viewport-centered zoom buttons on the Knowledge Health Map canvas.
- OpenSubtitles enrichment now skips the target dataset, prioritizes JLPT datasets, and merges missing `kana`/`meaning`/`jlpt` fields across installed datasets.
- Batched note creation from Recognition Parser now suspends incremental vault events and performs a single rescan instead of rebuilding the index per note.
- Strict `normalizeJlptLevel` parsing to avoid false positives on unrelated numbers or multi-tag strings.
- Removed lookbehind regex in Recognition sentence splitting for broader mobile WebView compatibility.
- Accurate Recall Gap (`gap` lens) summary labels/colors, async dataset load race guard, `radical`/`kana` type filter toggles, and topic-filter clearing in Study View.
- Health Map initial camera fitting now waits for real container width measurements, Enter-to-jump reliably focuses the first search match, JLPT auto-selection prioritizes `jlpt-all` over other datasets declaring a `jlpt` column, and custom dataset IDs avoid collisions after deletions.
- Back/Forward scroll restoration now targets each view's `.jg-root` scroll container, and Text Analyzer ephemeral draft restoration resets cleared fields cleanly across transitions.
- Batch vault mutations (`createNotesBatch`, `applyConversationUpdates`, and lint fixes) now always rescan the vault index and flush completed revlog entries even if an error occurs mid-batch.

## [0.1.0]

### Added
- Initial release with `jg_*` flat frontmatter schema, dual-direction FSRS (`ts-fsrs`) study view, vault linter & repair workbench, visual frequency grids (`jisho-grid`), conversation review parser, text difficulty scorer, and local LLM prompt generator.
