import type {
  FrequencyEntry,
  FrequencyMatch,
  GraphGroupingMode,
  HealthBand,
  HealthLens,
  JishoNote,
  JishoNoteType,
  JlptLevel,
  KnowledgeGraphCluster,
  KnowledgeGraphData,
  KnowledgeGraphEdge,
  KnowledgeGraphNode,
  SrsSettings,
} from "../types";
import type { VaultIndex } from "../index/vaultIndex";
import { matchCorpusEntries } from "../frequency/corpusMatcher";
import { normalizeToHiragana } from "../schema/filenameParser";
import { createScheduler } from "../srs/fsrsEngine";
import {
  computeMissingNodeHealth,
  computeNoteHealth,
} from "./healthScorer";
import {
  createStubGroupingProvider,
  type GroupingProvider,
} from "./groupingProviders";

export interface TopicConnectionInfo {
  path: string;
  title: string;
  connectedPaths: Set<string>;
}

export interface BuildKnowledgeGraphOptions {
  grouping: GraphGroupingMode;
  lens: HealthLens;
  srsSettings: SrsSettings;
  now?: Date;
  noteTypes?: Set<JishoNoteType>;
  includeMissing?: boolean;
  includeWikilinks?: boolean;
  includeKanjiLinks?: boolean;
  searchQuery?: string;
  topicConnections?: TopicConnectionInfo[];
  datasetEntries?: FrequencyEntry[];
  /** Optional pre-matched corpus entries (avoids re-running vault lookup on search/filter changes) */
  corpusMatches?: FrequencyMatch[];
  datasetName?: string;
  /** Optional custom grouping provider override (for AI embeddings / classifier plugins) */
  customProvider?: GroupingProvider;
}

const JLPT_ORDER: Record<JlptLevel, number> = {
  N5: 1,
  N4: 2,
  N3: 3,
  N2: 4,
  N1: 5,
};

const INTERNAL_TAGS = new Set(["shitashinda", "japanese", "vocab", "kanji", "to_learn"]);

interface MutableCluster {
  id: string;
  label: string;
  order: number;
  topicPath?: string;
  nodes: KnowledgeGraphNode[];
}

function getFrequencyBand(rank: number): { id: string; label: string; order: number } {
  if (rank <= 100) return { id: "freq:1-100", label: "Top 1–100", order: 1 };
  if (rank <= 250) return { id: "freq:101-250", label: "101–250", order: 2 };
  if (rank <= 500) return { id: "freq:251-500", label: "251–500", order: 3 };
  if (rank <= 1000) return { id: "freq:501-1000", label: "501–1,000", order: 4 };
  if (rank <= 2500) return { id: "freq:1001-2500", label: "1,001–2,500", order: 5 };
  if (rank <= 5000) return { id: "freq:2501-5000", label: "2,501–5,000", order: 6 };
  return { id: "freq:5001+", label: "5,001+", order: 7 };
}

function matchesSearch(
  query: string,
  label: string,
  kana: string,
  meaning: string,
  note?: JishoNote,
): boolean {
  if (!query) return true;
  const queryHira = normalizeToHiragana(query);
  const fields: string[] = [label, kana, meaning];
  if (note) {
    fields.push(
      note.basename,
      note.filename,
      note.romaji,
      ...note.jp,
    );
  }

  for (const field of fields) {
    if (!field) continue;
    const lower = field.toLowerCase();
    if (lower.includes(query)) return true;
    if (queryHira && normalizeToHiragana(lower).includes(queryHira)) return true;
  }
  return false;
}

function computeNodeWeight(note?: JishoNote, freqRank?: number): number {
  let w = 1.0;
  if (note) {
    const degree = note.incomingLinks.length + note.outgoingLinks.length;
    w += Math.min(0.65, degree * 0.08);
    if (note.type === "kanji") w += 0.15;
  }
  if (freqRank !== undefined && freqRank <= 1000) {
    w += Math.max(0, (1000 - freqRank) / 1000) * 0.4;
  }
  return Math.round(Math.min(2.2, w) * 100) / 100;
}

function getOrCreateCluster(
  map: Map<string, MutableCluster>,
  id: string,
  label: string,
  order: number,
  topicPath?: string,
): MutableCluster {
  let existing = map.get(id);
  if (!existing) {
    existing = { id, label, order, topicPath, nodes: [] };
    map.set(id, existing);
  }
  return existing;
}

/**
 * Build a unified KnowledgeGraphData model from VaultIndex + optional Topic/JLPT/Frequency data.
 */
export function buildKnowledgeGraph(
  index: VaultIndex,
  options: BuildKnowledgeGraphOptions,
): KnowledgeGraphData {
  const now = options.now ?? new Date();
  const scheduler = createScheduler(options.srsSettings);
  const includeMissing = options.includeMissing ?? true;
  const includeWikilinks = options.includeWikilinks ?? true;
  const includeKanjiLinks = options.includeKanjiLinks ?? true;
  const query = (options.searchQuery ?? "").trim().toLowerCase();

  const clusterMap = new Map<string, MutableCluster>();
  const nodes: KnowledgeGraphNode[] = [];
  const notePathToNodeId = new Map<string, string>();
  let notice: string | undefined;

  const filterStudyNotes = (): JishoNote[] =>
    index.getStudyNotes().filter((note) => {
      if (options.noteTypes && note.type && !options.noteTypes.has(note.type)) {
        return false;
      }
      return matchesSearch(query, note.primaryJp, note.kana, note.meaning, note);
    });

  const pushNoteNode = (
    note: JishoNote,
    cluster: MutableCluster,
    extra?: { frequencyEntry?: FrequencyEntry; jlpt?: JlptLevel; freqRank?: number },
  ) => {
    if (notePathToNodeId.has(note.path)) return;
    const id = `note:${note.path}`;
    const health = computeNoteHealth(
      note,
      options.lens,
      options.srsSettings,
      now,
      scheduler,
    );
    const freqRank = extra?.freqRank ?? note.freqRank;
    const node: KnowledgeGraphNode = {
      id,
      clusterId: cluster.id,
      label: note.primaryJp || note.basename,
      kana: note.kana,
      meaning: note.meaning || extra?.frequencyEntry?.meaning || "",
      noteType: note.type ?? "vocab",
      status: note.status,
      note,
      frequencyEntry: extra?.frequencyEntry,
      jlpt: extra?.jlpt ?? note.jlpt,
      freqRank,
      isFreeWin: false,
      health,
      weight: computeNodeWeight(note, freqRank),
    };
    nodes.push(node);
    cluster.nodes.push(node);
    notePathToNodeId.set(note.path, id);
  };

  if (options.grouping === "frequency") {
    const matches =
      options.corpusMatches ??
      matchCorpusEntries(options.datasetEntries ?? [], index, now);
    if (matches.length === 0) {
      notice =
        "No frequency dataset entries loaded. Select or download a frequency CSV in Settings or above.";
    } else {
      for (const m of matches) {
        if (!m.note && !includeMissing) continue;
        if (m.note && options.noteTypes && m.note.type && !options.noteTypes.has(m.note.type)) {
          continue;
        }
        const label = m.note?.primaryJp ?? m.entry.word;
        const kana = m.note?.kana ?? m.entry.kana;
        const meaning = m.note?.meaning || m.entry.meaning;
        if (!matchesSearch(query, label, kana, meaning, m.note)) continue;

        const band = getFrequencyBand(m.entry.rank);
        const cluster = getOrCreateCluster(clusterMap, band.id, band.label, band.order);

        if (m.note) {
          pushNoteNode(m.note, cluster, {
            frequencyEntry: m.entry,
            jlpt: m.entry.jlpt,
            freqRank: m.entry.rank,
          });
        } else {
          const id = `missing:freq:${m.entry.rank}:${m.entry.word}`;
          const node: KnowledgeGraphNode = {
            id,
            clusterId: cluster.id,
            label: m.entry.word,
            kana: m.entry.kana,
            meaning: m.entry.meaning,
            noteType: "missing",
            status: "missing",
            frequencyEntry: m.entry,
            jlpt: m.entry.jlpt,
            freqRank: m.entry.rank,
            isFreeWin: m.isFreeWin,
            health: computeMissingNodeHealth(),
            weight: computeNodeWeight(undefined, m.entry.rank),
          };
          nodes.push(node);
          cluster.nodes.push(node);
        }
      }
    }
  } else if (options.grouping === "jlpt") {
    const jlptMatches = options.corpusMatches
      ? options.corpusMatches.filter((m) => Boolean(m.entry.jlpt))
      : matchCorpusEntries(
          (options.datasetEntries ?? []).filter((e) => Boolean(e.jlpt)),
          index,
          now,
        );

    // Pre-create N5..N1 clusters when we have JLPT CSV data so progression order is crisp
    if (jlptMatches.length > 0) {
      for (const m of jlptMatches) {
        const level = m.entry.jlpt ?? m.note?.jlpt;
        if (!level) continue;
        if (!m.note && !includeMissing) continue;
        if (m.note && options.noteTypes && m.note.type && !options.noteTypes.has(m.note.type)) {
          continue;
        }

        const label = m.note?.primaryJp ?? m.entry.word;
        const kana = m.note?.kana ?? m.entry.kana;
        const meaning = m.note?.meaning || m.entry.meaning;
        if (!matchesSearch(query, label, kana, meaning, m.note)) continue;

        const cluster = getOrCreateCluster(
          clusterMap,
          `jlpt:${level}`,
          `JLPT ${level}`,
          JLPT_ORDER[level],
        );

        if (m.note) {
          pushNoteNode(m.note, cluster, {
            frequencyEntry: m.entry,
            jlpt: level,
            freqRank: m.entry.rank,
          });
        } else {
          const id = `missing:jlpt:${level}:${m.entry.rank}:${m.entry.word}`;
          const node: KnowledgeGraphNode = {
            id,
            clusterId: cluster.id,
            label: m.entry.word,
            kana: m.entry.kana,
            meaning: m.entry.meaning,
            noteType: "missing",
            status: "missing",
            frequencyEntry: m.entry,
            jlpt: level,
            freqRank: m.entry.rank,
            isFreeWin: m.isFreeWin,
            health: computeMissingNodeHealth(),
            weight: 1.0,
          };
          nodes.push(node);
          cluster.nodes.push(node);
        }
      }
    }

    // Also include vault notes carrying explicit jg_jlpt frontmatter (or show all vault notes if no JLPT CSV loaded)
    const studyNotes = filterStudyNotes();
    let anyVaultJlpt = false;
    for (const note of studyNotes) {
      if (notePathToNodeId.has(note.path)) continue;
      if (note.jlpt) {
        anyVaultJlpt = true;
        const cluster = getOrCreateCluster(
          clusterMap,
          `jlpt:${note.jlpt}`,
          `JLPT ${note.jlpt}`,
          JLPT_ORDER[note.jlpt],
        );
        pushNoteNode(note, cluster, { jlpt: note.jlpt });
      } else if (jlptMatches.length === 0) {
        const cluster = getOrCreateCluster(
          clusterMap,
          "jlpt:unassigned",
          "Unassigned JLPT",
          99,
        );
        pushNoteNode(note, cluster);
      }
    }

    if (jlptMatches.length === 0 && !anyVaultJlpt) {
      notice =
        "No JLPT CSV dataset loaded and no notes have jg_jlpt set. Click 'Download JLPT N5–N1 CSV' above to populate all five JLPT levels.";
    } else if (jlptMatches.length === 0) {
      notice =
        "Showing vault notes with jg_jlpt frontmatter. Download the JLPT N5–N1 CSV above to map unlearned JLPT vocabulary too.";
    }
  } else if (options.grouping === "subject_topics") {
    const studyNotes = filterStudyNotes();
    const topics = [...(options.topicConnections ?? [])].sort(
      (a, b) => a.connectedPaths.size - b.connectedPaths.size,
    );

    for (const note of studyNotes) {
      // Assign to the most specific (smallest) linked topic first for sharper subject clustering
      const matchedTopic = topics.find((t) => t.connectedPaths.has(note.path));
      if (matchedTopic) {
        const cluster = getOrCreateCluster(
          clusterMap,
          `topic:${matchedTopic.path}`,
          matchedTopic.title,
          10,
          matchedTopic.path,
        );
        pushNoteNode(note, cluster);
      } else {
        const cluster = getOrCreateCluster(
          clusterMap,
          "topic:unassigned",
          "Unlinked / General",
          999,
        );
        pushNoteNode(note, cluster);
      }
    }

    if (topics.length === 0) {
      notice =
        "No Topic / Memory Structure notes linking to study notes were found. Showing all notes under Unlinked / General.";
    }
  } else if (options.grouping === "subject_tags") {
    const studyNotes = filterStudyNotes();
    for (const note of studyNotes) {
      const meaningfulTags = note.tags.filter(
        (t) => !INTERNAL_TAGS.has(t.toLowerCase()),
      );
      const primaryTag = meaningfulTags[0];
      if (primaryTag) {
        const cluster = getOrCreateCluster(
          clusterMap,
          `tag:${primaryTag}`,
          `#${primaryTag}`,
          10,
        );
        pushNoteNode(note, cluster);
      } else {
        const cluster = getOrCreateCluster(
          clusterMap,
          "tag:untagged",
          "Untagged",
          999,
        );
        pushNoteNode(note, cluster);
      }
    }
  } else if (
    options.grouping === "ai_embeddings" ||
    options.grouping === "ai_classifier"
  ) {
    const studyNotes = filterStudyNotes();
    const provider =
      options.customProvider ?? createStubGroupingProvider(options.grouping);
    const result = provider.assignClusters(studyNotes);
    notice = result.notice;

    for (const note of studyNotes) {
      const assigned = result.assignments.get(note.path) ?? {
        clusterId: `folder:${note.folder || "Root"}`,
        clusterLabel: note.folder || "Root",
      };
      const cluster = getOrCreateCluster(
        clusterMap,
        assigned.clusterId,
        assigned.clusterLabel,
        assigned.order ?? 10,
      );
      pushNoteNode(note, cluster);
    }
  } else {
    // Default: "subject_folders"
    const studyNotes = filterStudyNotes();
    for (const note of studyNotes) {
      const folder = note.folder || "Root";
      const display = folder.replace(/^Vocabulary\//, "");
      const cluster = getOrCreateCluster(clusterMap, `folder:${folder}`, display, 10);
      pushNoteNode(note, cluster);
    }
  }

  // Build real graph edges (wikilinks & kanji decomposition) among included nodes
  const edges: KnowledgeGraphEdge[] = [];
  const edgeKeys = new Set<string>();

  const addEdge = (source: string, target: string, kind: KnowledgeGraphEdge["kind"]) => {
    if (source === target) return;
    const key =
      source < target
        ? `${kind}:${source}<->${target}`
        : `${kind}:${target}<->${source}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ source, target, kind });
  };

  for (const node of nodes) {
    if (!node.note) continue;
    const note = node.note;

    if (includeWikilinks) {
      for (const targetPath of note.outgoingLinks) {
        const targetId = notePathToNodeId.get(targetPath);
        if (targetId) {
          addEdge(node.id, targetId, "wikilink");
        }
      }
    }

    if (includeKanjiLinks && note.type !== "kanji" && note.type !== "radical") {
      for (const ch of note.kanjiChars) {
        const kanjiNote = index.getKanjiNote(ch);
        if (!kanjiNote) continue;
        const targetId = notePathToNodeId.get(kanjiNote.path);
        if (targetId) {
          addEdge(node.id, targetId, "kanji");
        }
      }
    }
  }

  // Compute aggregate cluster & global health stats
  const bandCounts: Record<HealthBand, number> = {
    radiant: 0,
    healthy: 0,
    fading: 0,
    dim: 0,
    unlearned: 0,
    missing: 0,
  };

  let totalHealthSum = 0;
  for (const node of nodes) {
    bandCounts[node.health.band]++;
    totalHealthSum += node.health.score;
  }

  const clusters: KnowledgeGraphCluster[] = Array.from(clusterMap.values())
    .map((c) => {
      let sum = 0;
      let knownCount = 0;
      let radiantCount = 0;
      let healthyCount = 0;
      let fadingCount = 0;
      let dimCount = 0;
      let unlearnedCount = 0;
      let missingCount = 0;
      const studyNotePaths: string[] = [];

      for (const n of c.nodes) {
        sum += n.health.score;
        if (n.note) {
          studyNotePaths.push(n.note.path);
          if (n.status !== "to_learn" && n.status !== "suspended") {
            knownCount++;
          }
        }
        switch (n.health.band) {
          case "radiant":
            radiantCount++;
            break;
          case "healthy":
            healthyCount++;
            break;
          case "fading":
            fadingCount++;
            break;
          case "dim":
            dimCount++;
            break;
          case "unlearned":
            unlearnedCount++;
            break;
          case "missing":
            missingCount++;
            break;
        }
      }

      const totalCount = c.nodes.length;
      return {
        id: c.id,
        label: c.label,
        order: c.order,
        avgHealth: totalCount > 0 ? Math.round((sum / totalCount) * 1000) / 1000 : 0,
        knownCount,
        radiantCount,
        healthyCount,
        fadingCount,
        dimCount,
        unlearnedCount,
        missingCount,
        totalCount,
        studyNotePaths,
        topicPath: c.topicPath,
      };
    })
    .sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order;
      if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount;
      return a.label.localeCompare(b.label);
    });

  const overallHealth =
    nodes.length > 0 ? Math.round((totalHealthSum / nodes.length) * 1000) / 1000 : 0;

  return {
    grouping: options.grouping,
    lens: options.lens,
    clusters,
    nodes,
    edges,
    overallHealth,
    bandCounts,
    notice,
  };
}
