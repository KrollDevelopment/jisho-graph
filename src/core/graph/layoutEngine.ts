import type {
  GraphLayoutMode,
  KnowledgeGraphData,
} from "../types";

export interface PositionedNode {
  id: string;
  clusterId: string;
  x: number;
  y: number;
  radius: number;
}

export interface PositionedCluster {
  id: string;
  label: string;
  cx: number;
  cy: number;
  /** Outer ring/nebula radius */
  radius: number;
  /** Inner radius (only set in radial orbital mode) */
  innerRadius?: number;
}

export interface KnowledgeGraphLayout {
  mode: GraphLayoutMode;
  nodes: Map<string, PositionedNode>;
  clusters: PositionedCluster[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

function nodeRadiusFor(weight: number, isMissing: boolean): number {
  if (isMissing) return 3.8;
  return 4.6 + Math.max(0, weight - 1) * 3.8;
}

/**
 * Compute deterministic 2D layout for the Knowledge Health Graph:
 *  - "constellation": golden-angle spaced cluster nebulae + spatial-grid force relaxation
 *  - "radial": concentric orbital rings ordered by cluster progression (ideal for JLPT & Frequency)
 */
export function computeKnowledgeGraphLayout(
  data: KnowledgeGraphData,
  mode: GraphLayoutMode,
): KnowledgeGraphLayout {
  if (data.nodes.length === 0) {
    return {
      mode,
      nodes: new Map(),
      clusters: [],
      bounds: { minX: -200, minY: -200, maxX: 200, maxY: 200 },
    };
  }

  return mode === "radial"
    ? computeRadialLayout(data)
    : computeConstellationLayout(data);
}

function computeRadialLayout(data: KnowledgeGraphData): KnowledgeGraphLayout {
  const nodesByCluster = new Map<string, typeof data.nodes>();
  for (const node of data.nodes) {
    const list = nodesByCluster.get(node.clusterId);
    if (list) list.push(node);
    else nodesByCluster.set(node.clusterId, [node]);
  }

  const positionedNodes = new Map<string, PositionedNode>();
  const positionedClusters: PositionedCluster[] = [];

  let currentRadius = 26;
  const bandGap = 42;

  for (let cIdx = 0; cIdx < data.clusters.length; cIdx++) {
    const cluster = data.clusters[cIdx]!;
    const clusterNodes = [...(nodesByCluster.get(cluster.id) ?? [])].sort(
      (a, b) =>
        b.health.score - a.health.score ||
        (a.freqRank ?? 999_999) - (b.freqRank ?? 999_999) ||
        a.label.localeCompare(b.label, "ja"),
    );

    const n = clusterNodes.length;
    if (n === 0) continue;

    // Estimate how wide the annulus needs to be so nodes have comfortable breathing room
    const innerR = cIdx === 0 ? 0 : currentRadius;
    const nodeSpacing = 17;
    const targetArea = n * nodeSpacing * nodeSpacing * 1.35;
    const outerR = Math.max(
      innerR + 48,
      Math.sqrt(innerR * innerR + targetArea / Math.PI),
    );

    positionedClusters.push({
      id: cluster.id,
      label: cluster.label,
      cx: 0,
      cy: 0,
      innerRadius: innerR,
      radius: outerR,
    });

    if (cIdx === 0) {
      // Inner core: phyllotaxis disk
      const scale = outerR / Math.sqrt(Math.max(1, n));
      for (let i = 0; i < n; i++) {
        const node = clusterNodes[i]!;
        const r = Math.min(outerR - 10, scale * Math.sqrt(i + 0.5) * 0.92);
        const theta = i * GOLDEN_ANGLE;
        positionedNodes.set(node.id, {
          id: node.id,
          clusterId: cluster.id,
          x: Math.cos(theta) * r,
          y: Math.sin(theta) * r,
          radius: nodeRadiusFor(node.weight, node.noteType === "missing"),
        });
      }
    } else {
      // Annular ring packed across concentric sub-tracks
      const ringThickness = Math.max(24, outerR - innerR - 18);
      const trackCount = Math.max(1, Math.round(ringThickness / 16));
      const perTrack = Math.ceil(n / trackCount);
      for (let i = 0; i < n; i++) {
        const node = clusterNodes[i]!;
        const track = Math.floor(i / perTrack);
        const posInTrack = i % perTrack;
        const trackSize = Math.min(perTrack, n - track * perTrack);
        const tFrac = trackCount === 1 ? 0.5 : track / (trackCount - 1);
        const r = innerR + 12 + tFrac * (outerR - innerR - 24);
        const jitter = (hashString(node.id) - 0.5) * 0.03;
        const angleOffset = (cIdx * 0.7 + track * 0.4) % (Math.PI * 2);
        const theta = angleOffset + (posInTrack / Math.max(1, trackSize)) * Math.PI * 2 + jitter;

        positionedNodes.set(node.id, {
          id: node.id,
          clusterId: cluster.id,
          x: Math.cos(theta) * r,
          y: Math.sin(theta) * r,
          radius: nodeRadiusFor(node.weight, node.noteType === "missing"),
        });
      }
    }

    currentRadius = outerR + bandGap;
  }

  return {
    mode: "radial",
    nodes: positionedNodes,
    clusters: positionedClusters,
    bounds: computeBounds(positionedNodes, positionedClusters),
  };
}

function computeConstellationLayout(data: KnowledgeGraphData): KnowledgeGraphLayout {
  const nodesByCluster = new Map<string, typeof data.nodes>();
  for (const node of data.nodes) {
    const list = nodesByCluster.get(node.clusterId);
    if (list) list.push(node);
    else nodesByCluster.set(node.clusterId, [node]);
  }

  // 1. Compute target radius for each cluster based on its node count
  const clusterSpecs = data.clusters
    .map((c) => {
      const count = nodesByCluster.get(c.id)?.length ?? 0;
      const radius = Math.max(46, Math.sqrt(Math.max(1, count)) * 18 + 24);
      return { cluster: c, count, radius, cx: 0, cy: 0 };
    })
    .filter((s) => s.count > 0);

  // 2. Pack cluster centers in a deterministic non-overlapping spiral
  const clusterPad = 56;
  for (let i = 0; i < clusterSpecs.length; i++) {
    const cur = clusterSpecs[i]!;
    if (i === 0) {
      cur.cx = 0;
      cur.cy = 0;
      continue;
    }

    let placed = false;
    let dist = clusterSpecs[0]!.radius + cur.radius + clusterPad;
    const baseAngle = i * GOLDEN_ANGLE;

    for (let step = 0; step < 320; step++) {
      const angle = baseAngle + step * 0.24;
      const candX = Math.cos(angle) * dist;
      const candY = Math.sin(angle) * dist;
      let overlaps = false;

      for (let j = 0; j < i; j++) {
        const other = clusterSpecs[j]!;
        const minDist = cur.radius + other.radius + clusterPad;
        const dx = candX - other.cx;
        const dy = candY - other.cy;
        if (dx * dx + dy * dy < minDist * minDist) {
          overlaps = true;
          break;
        }
      }

      if (!overlaps) {
        cur.cx = candX;
        cur.cy = candY;
        placed = true;
        break;
      }
      dist += 8;
    }

    if (!placed) {
      cur.cx = Math.cos(baseAngle) * dist;
      cur.cy = Math.sin(baseAngle) * dist;
    }
  }

  // 3. Seed node positions inside their respective cluster using phyllotaxis
  interface SimNode {
    id: string;
    clusterId: string;
    cx: number;
    cy: number;
    clusterRadius: number;
    x: number;
    y: number;
    vx: number;
    vy: number;
    radius: number;
  }

  const simNodes: SimNode[] = [];
  const simById = new Map<string, SimNode>();

  for (const spec of clusterSpecs) {
    const list = [...(nodesByCluster.get(spec.cluster.id) ?? [])].sort(
      (a, b) =>
        b.health.score - a.health.score ||
        b.weight - a.weight ||
        a.label.localeCompare(b.label, "ja"),
    );

    const n = list.length;
    const innerLimit = Math.max(16, spec.radius - 16);
    for (let i = 0; i < n; i++) {
      const node = list[i]!;
      // Brighter/higher-health nodes gently gravitate closer to their cluster core
      const frac = Math.sqrt((i + 0.5) / Math.max(1, n));
      const r = frac * innerLimit;
      const theta = i * GOLDEN_ANGLE + hashString(node.id) * 0.35;

      const sNode: SimNode = {
        id: node.id,
        clusterId: spec.cluster.id,
        cx: spec.cx,
        cy: spec.cy,
        clusterRadius: spec.radius,
        x: spec.cx + Math.cos(theta) * r,
        y: spec.cy + Math.sin(theta) * r,
        vx: 0,
        vy: 0,
        radius: nodeRadiusFor(node.weight, node.noteType === "missing"),
      };
      simNodes.push(sNode);
      simById.set(node.id, sNode);
    }
  }

  // 4. Bounded spatial-grid force relaxation for crisp spacing + gentle edge pull
  const iterations = simNodes.length > 1500 ? 22 : simNodes.length > 600 ? 36 : 55;
  const cellSize = 36;
  const sameClusterEdges = data.edges.filter((e) => {
    const a = simById.get(e.source);
    const b = simById.get(e.target);
    return Boolean(a && b && a.clusterId === b.clusterId);
  });

  for (let iter = 0; iter < iterations; iter++) {
    const cooling = 1 - iter / iterations;
    const grid = new Map<string, SimNode[]>();

    for (const n of simNodes) {
      const gx = Math.floor(n.x / cellSize);
      const gy = Math.floor(n.y / cellSize);
      const key = `${gx},${gy}`;
      const bucket = grid.get(key);
      if (bucket) bucket.push(n);
      else grid.set(key, [n]);
    }

    // Local short-range repulsion via 3x3 spatial grid neighborhood
    for (const n of simNodes) {
      const gx = Math.floor(n.x / cellSize);
      const gy = Math.floor(n.y / cellSize);

      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          const bucket = grid.get(`${gx + ox},${gy + oy}`);
          if (!bucket) continue;
          for (const other of bucket) {
            if (other === n) continue;
            const dx = n.x - other.x;
            const dy = n.y - other.y;
            const distSq = dx * dx + dy * dy;
            const minDist = n.radius + other.radius + 9;
            if (distSq < minDist * minDist) {
              const dist = Math.sqrt(distSq) || 0.1;
              const push = ((minDist - dist) / minDist) * 2.2 * cooling;
              n.vx += (dx / dist) * push;
              n.vy += (dy / dist) * push;
            }
          }
        }
      }

      // Gentle pull toward cluster center to keep constellations cohesive
      n.vx += (n.cx - n.x) * 0.025 * cooling;
      n.vy += (n.cy - n.y) * 0.025 * cooling;
    }

    // Subtle attraction along intra-cluster wikilinks & kanji links
    for (const edge of sameClusterEdges) {
      const a = simById.get(edge.source)!;
      const b = simById.get(edge.target)!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const targetLen = edge.kind === "kanji" ? 24 : 32;
      if (dist > targetLen) {
        const pull = (dist - targetLen) * 0.015 * cooling;
        const fx = (dx / dist) * pull;
        const fy = (dy / dist) * pull;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }
    }

    // Integrate & clamp within cluster nebula boundary
    for (const n of simNodes) {
      n.vx *= 0.72;
      n.vy *= 0.72;
      n.x += Math.max(-14, Math.min(14, n.vx));
      n.y += Math.max(-14, Math.min(14, n.vy));

      const dx = n.x - n.cx;
      const dy = n.y - n.cy;
      const maxR = Math.max(18, n.clusterRadius - n.radius - 6);
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > maxR) {
        n.x = n.cx + (dx / d) * maxR;
        n.y = n.cy + (dy / d) * maxR;
      }
    }
  }

  const positionedNodes = new Map<string, PositionedNode>();
  for (const n of simNodes) {
    positionedNodes.set(n.id, {
      id: n.id,
      clusterId: n.clusterId,
      x: Math.round(n.x * 10) / 10,
      y: Math.round(n.y * 10) / 10,
      radius: n.radius,
    });
  }

  const positionedClusters: PositionedCluster[] = clusterSpecs.map((s) => ({
    id: s.cluster.id,
    label: s.cluster.label,
    cx: Math.round(s.cx * 10) / 10,
    cy: Math.round(s.cy * 10) / 10,
    radius: Math.round(s.radius * 10) / 10,
  }));

  return {
    mode: "constellation",
    nodes: positionedNodes,
    clusters: positionedClusters,
    bounds: computeBounds(positionedNodes, positionedClusters),
  };
}

function computeBounds(
  nodes: Map<string, PositionedNode>,
  clusters: PositionedCluster[],
): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const c of clusters) {
    minX = Math.min(minX, c.cx - c.radius);
    minY = Math.min(minY, c.cy - c.radius);
    maxX = Math.max(maxX, c.cx + c.radius);
    maxY = Math.max(maxY, c.cy + c.radius);
  }

  for (const n of nodes.values()) {
    minX = Math.min(minX, n.x - n.radius * 3);
    minY = Math.min(minY, n.y - n.radius * 3);
    maxX = Math.max(maxX, n.x + n.radius * 3);
    maxY = Math.max(maxY, n.y + n.radius * 3);
  }

  if (!Number.isFinite(minX)) {
    return { minX: -200, minY: -200, maxX: 200, maxY: 200 };
  }
  return { minX, minY, maxX, maxY };
}
