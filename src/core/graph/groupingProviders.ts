import type { GraphGroupingMode, JishoNote, LlmSettings } from "../types";

/**
 * Result returned by an extensible semantic/AI grouping provider.
 * Future embedding or classifier models only need to implement this contract
 * to plug straight into buildKnowledgeGraph() and KnowledgeGraphCanvas.
 */
export interface ClusterAssignment {
  clusterId: string;
  clusterLabel: string;
  order?: number;
  confidence?: number;
  /** Optional 2D semantic projection hint (e.g. UMAP/t-SNE coordinates) */
  semanticHint?: { x: number; y: number };
}

export interface GroupingProviderResult {
  assignments: Map<string, ClusterAssignment>;
  notice?: string;
}

export interface GroupingProvider {
  readonly id: GraphGroupingMode;
  readonly label: string;
  readonly status: "ready" | "stub";
  readonly description: string;
  assignClusters(notes: JishoNote[]): GroupingProviderResult;
}

/**
 * Future OpenAI-compatible embeddings client contract (e.g. oMLX /v1/embeddings or Ollama).
 */
export interface EmbeddingModelClient {
  readonly modelName: string;
  embedTexts(texts: string[], settings: LlmSettings): Promise<number[][]>;
}

/**
 * Future classifier / zero-shot topic tagging model contract (e.g. local LLM or ONNX classifier).
 */
export interface ClassifierModelClient {
  readonly modelName: string;
  classifyNotes(
    items: Array<{ id: string; text: string }>,
    candidateLabels: string[],
    settings: LlmSettings,
  ): Promise<Map<string, { label: string; confidence: number }>>;
}

function fallbackFolderCluster(note: JishoNote): ClusterAssignment {
  const folder = note.folder || "Root";
  return {
    clusterId: `folder:${folder}`,
    clusterLabel: folder,
  };
}

/**
 * Stub provider for future AI Embeddings clustering (e.g., oMLX/Ollama `/v1/embeddings`
 * + k-means / HDBSCAN + 2D UMAP projection). Currently falls back gracefully to folder
 * groupings while surfacing a clear status notice in the UI.
 */
export class AiEmbeddingsGroupingProvider implements GroupingProvider {
  readonly id: GraphGroupingMode = "ai_embeddings";
  readonly label = "AI Embeddings (Preview Stub)";
  readonly status = "stub" as const;
  readonly description =
    "Future semantic clustering via local embedding models (/v1/embeddings + k-means/UMAP). Currently previews using folder fallback.";

  private client?: EmbeddingModelClient;

  constructor(client?: EmbeddingModelClient) {
    this.client = client;
  }

  assignClusters(notes: JishoNote[]): GroupingProviderResult {
    const assignments = new Map<string, ClusterAssignment>();
    for (const note of notes) {
      assignments.set(note.path, fallbackFolderCluster(note));
    }

    const notice = this.client
      ? `AI Embeddings provider (${this.client.modelName}) is registered; async embedding pipeline hook is ready for activation.`
      : "AI Embeddings grouping is stubbed for future local embedding models (e.g. oMLX / Ollama /v1/embeddings). Showing folder groupings as a fallback preview.";

    return { assignments, notice };
  }
}

/**
 * Stub provider for future AI Classifier topic grouping (e.g., zero-shot LLM taxonomy
 * or local classifier model assigning semantic domains like Food, Travel, Emotions, Business).
 */
export class AiClassifierGroupingProvider implements GroupingProvider {
  readonly id: GraphGroupingMode = "ai_classifier";
  readonly label = "AI Topic Classifier (Preview Stub)";
  readonly status = "stub" as const;
  readonly description =
    "Future semantic subject classification via local LLM or classifier models (Food, Travel, Daily Life, Business, etc.). Currently previews using folder fallback.";

  private client?: ClassifierModelClient;

  constructor(client?: ClassifierModelClient) {
    this.client = client;
  }

  assignClusters(notes: JishoNote[]): GroupingProviderResult {
    const assignments = new Map<string, ClusterAssignment>();
    for (const note of notes) {
      assignments.set(note.path, fallbackFolderCluster(note));
    }

    const notice = this.client
      ? `AI Topic Classifier (${this.client.modelName}) is registered; async classification hook is ready for activation.`
      : "AI Topic Classifier grouping is stubbed for future zero-shot / classifier models. Showing folder groupings as a fallback preview.";

    return { assignments, notice };
  }
}

export function createStubGroupingProvider(
  mode: "ai_embeddings" | "ai_classifier",
): GroupingProvider {
  return mode === "ai_embeddings"
    ? new AiEmbeddingsGroupingProvider()
    : new AiClassifierGroupingProvider();
}
