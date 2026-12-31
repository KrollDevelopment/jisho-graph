import type {
  GraphGroupingMode,
  GraphLayoutMode,
  HealthLens,
} from "../types";

export interface HealthBlockOptions {
  grouping: GraphGroupingMode;
  lens: HealthLens;
  layout: GraphLayoutMode;
  dataset?: string;
  height: number;
  includeMissing: boolean;
  includeEdges: boolean;
}

function parseGroupingAlias(val: string): GraphGroupingMode | null {
  const lower = val.trim().toLowerCase();
  switch (lower) {
    case "folders":
    case "folder":
    case "subject_folders":
      return "subject_folders";
    case "topics":
    case "topic":
    case "subject_topics":
      return "subject_topics";
    case "tags":
    case "tag":
    case "subject_tags":
      return "subject_tags";
    case "jlpt":
      return "jlpt";
    case "frequency":
    case "freq":
      return "frequency";
    case "ai_embeddings":
      return "ai_embeddings";
    case "ai_classifier":
      return "ai_classifier";
    default:
      return null;
  }
}

export function parseHealthBlockOptions(source: string): HealthBlockOptions {
  const opts: HealthBlockOptions = {
    grouping: "subject_folders",
    lens: "overall",
    layout: "constellation",
    height: 360,
    includeMissing: true,
    includeEdges: true,
  };
  let explicitLayout = false;

  for (const line of source.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();

    if (key === "grouping" || key === "group") {
      const parsed = parseGroupingAlias(val);
      if (parsed) opts.grouping = parsed;
    } else if (
      key === "lens" &&
      (val === "overall" || val === "rec" || val === "prod" || val === "gap")
    ) {
      opts.lens = val;
    } else if (key === "layout" && (val === "constellation" || val === "radial")) {
      opts.layout = val;
      explicitLayout = true;
    } else if (key === "dataset") {
      opts.dataset = val;
    } else if (key === "height") {
      const h = Number.parseInt(val, 10);
      if (Number.isFinite(h) && h >= 180 && h <= 900) opts.height = h;
    } else if (key === "missing") {
      opts.includeMissing = val.toLowerCase() !== "false";
    } else if (key === "edges") {
      opts.includeEdges = val.toLowerCase() !== "false";
    }
  }

  if (!explicitLayout && (opts.grouping === "jlpt" || opts.grouping === "frequency")) {
    opts.layout = "radial";
  }

  return opts;
}
