<script lang="ts">
  import { onMount } from "svelte";
  import type {
    KnowledgeGraphData,
    KnowledgeGraphNode,
  } from "../../core/types";
  import type {
    KnowledgeGraphLayout,
    PositionedCluster,
    PositionedNode,
  } from "../../core/graph/layoutEngine";

  let {
    data,
    layout,
    selectedNodeId = null,
    height = 540,
    compact = false,
    onSelectNode,
    onSelectCluster,
  }: {
    data: KnowledgeGraphData;
    layout: KnowledgeGraphLayout;
    selectedNodeId?: string | null;
    height?: number;
    compact?: boolean;
    onSelectNode?: (node: KnowledgeGraphNode | null) => void;
    onSelectCluster?: (clusterId: string) => void;
  } = $props();

  let containerEl = $state<HTMLDivElement | null>(null);
  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let width = $state(640);
  let viewportHeight = $state(540);

  // Camera state (world -> screen: sx = wx * scale + tx)
  const MIN_SCALE = 0.12;
  const MAX_SCALE = 6;
  let scale = 1;
  let tx = 0;
  let ty = 0;
  let hasInitializedCamera = false;
  let hasMeasuredWidth = false;

  // Pointer / gesture state
  let isDragging = false;
  let dragMoved = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragOrigTx = 0;
  let dragOrigTy = 0;
  let activePointers = new Map<number, { x: number; y: number }>();
  let pinchStartDist = 0;
  let pinchStartScale = 1;
  let prevPinchMidX = 0;
  let prevPinchMidY = 0;

  let hoveredNode = $state<KnowledgeGraphNode | null>(null);
  let hoverScreenX = $state(0);
  let hoverScreenY = $state(0);

  // Fast lookup structures rebuilt when data changes
  const nodeMap = $derived.by(() => {
    const m = new Map<string, KnowledgeGraphNode>();
    for (const n of data.nodes) m.set(n.id, n);
    return m;
  });

  const clusterMap = $derived.by(() => {
    const m = new Map<string, (typeof data.clusters)[number]>();
    for (const c of data.clusters) m.set(c.id, c);
    return m;
  });

  const adjacencyMap = $derived.by(() => {
    const adj = new Map<string, Set<string>>();
    for (const e of data.edges) {
      let s = adj.get(e.source);
      if (!s) {
        s = new Set();
        adj.set(e.source, s);
      }
      s.add(e.target);

      let t = adj.get(e.target);
      if (!t) {
        t = new Set();
        adj.set(e.target, t);
      }
      t.add(e.source);
    }
    return adj;
  });

  // Pre-rendered offscreen glow sprites keyed by color + quantized intensity
  const spriteCache = new Map<string, HTMLCanvasElement>();

  function getGlowSprite(colorHex: string, glow: number): HTMLCanvasElement {
    const bucket = Math.max(1, Math.min(10, Math.round(glow * 10)));
    const key = `${colorHex}:${bucket}`;
    const cached = spriteCache.get(key);
    if (cached) return cached;

    const size = 64;
    const off = document.createElement("canvas");
    off.width = size;
    off.height = size;
    const ctx = off.getContext("2d");
    if (ctx) {
      const half = size / 2;
      const intensity = bucket / 10;
      const rgb = hexToRgb(colorHex);
      const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${Math.min(0.95, 0.35 + intensity * 0.6)})`);
      grad.addColorStop(0.32, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${0.18 + intensity * 0.32})`);
      grad.addColorStop(0.7, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${0.04 + intensity * 0.08})`);
      grad.addColorStop(1, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    spriteCache.set(key, off);
    return off;
  }

  function hexToRgb(hex: string): { r: number; g: number; b: number } {
    const clean = hex.replace("#", "");
    if (clean.length !== 6) return { r: 100, g: 116, b: 139 };
    return {
      r: Number.parseInt(clean.slice(0, 2), 16),
      g: Number.parseInt(clean.slice(2, 4), 16),
      b: Number.parseInt(clean.slice(4, 6), 16),
    };
  }

  function clusterHealthColor(avgHealth: number): string {
    if (avgHealth >= 0.72) return "#34d399";
    if (avgHealth >= 0.48) return "#38bdf8";
    if (avgHealth >= 0.25) return "#fbbf24";
    return "#64748b";
  }

  function worldToScreen(wx: number, wy: number): { x: number; y: number } {
    return { x: wx * scale + tx, y: wy * scale + ty };
  }

  function screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return { x: (sx - tx) / scale, y: (sy - ty) / scale };
  }

  let rafHandle: number | null = null;
  function scheduleDraw() {
    if (rafHandle !== null) return;
    rafHandle = requestAnimationFrame(() => {
      rafHandle = null;
      draw();
    });
  }

  export function fitToView(padding = 48) {
    const b = layout.bounds;
    const bw = Math.max(80, b.maxX - b.minX);
    const bh = Math.max(80, b.maxY - b.minY);
    const availW = Math.max(120, width - padding * 2);
    const availH = Math.max(120, viewportHeight - padding * 2);
    scale = Math.max(MIN_SCALE, Math.min(2.4, Math.min(availW / bw, availH / bh)));
    const midX = (b.minX + b.maxX) / 2;
    const midY = (b.minY + b.maxY) / 2;
    tx = width / 2 - midX * scale;
    ty = viewportHeight / 2 - midY * scale;
    if (hasMeasuredWidth) {
      hasInitializedCamera = true;
    }
    scheduleDraw();
  }

  export function focusCluster(clusterId: string) {
    const c = layout.clusters.find((cl) => cl.id === clusterId);
    if (!c) return;
    const targetDiameter = Math.max(90, c.radius * 2.4);
    const minDim = Math.min(width, viewportHeight);
    scale = Math.max(0.25, Math.min(2.8, (minDim * 0.78) / targetDiameter));
    tx = width / 2 - c.cx * scale;
    ty = viewportHeight / 2 - c.cy * scale;
    scheduleDraw();
  }

  export function focusNode(nodeId: string) {
    const p = layout.nodes.get(nodeId);
    if (!p) return;
    scale = Math.max(scale, 1.5);
    tx = width / 2 - p.x * scale;
    ty = viewportHeight / 2 - p.y * scale;
    scheduleDraw();
  }

  function findNodeAtScreen(sx: number, sy: number): PositionedNode | null {
    const world = screenToWorld(sx, sy);
    let best: PositionedNode | null = null;
    let bestDistSq = Infinity;
    const hitPad = Math.max(6, 10 / scale);

    for (const p of layout.nodes.values()) {
      const dx = world.x - p.x;
      const dy = world.y - p.y;
      const hitR = p.radius + hitPad;
      const dSq = dx * dx + dy * dy;
      if (dSq <= hitR * hitR && dSq < bestDistSq) {
        best = p;
        bestDistSq = dSq;
      }
    }
    return best;
  }

  function findClusterAtScreen(sx: number, sy: number): PositionedCluster | null {
    const world = screenToWorld(sx, sy);
    for (const c of layout.clusters) {
      const dx = world.x - c.cx;
      const dy = world.y - c.cy;
      const d = Math.sqrt(dx * dx + dy * dy);
      const inner = c.innerRadius ?? 0;
      if (d >= inner && d <= c.radius) return c;
    }
    return null;
  }

  function draw() {
    const canvas = canvasEl;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(1, Math.floor(width * dpr));
    const targetH = Math.max(1, Math.floor(viewportHeight * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Deep dark space backdrop so glowing nodes pop vividly
    const bgGrad = ctx.createRadialGradient(
      width * 0.5,
      viewportHeight * 0.45,
      20,
      width * 0.5,
      viewportHeight * 0.5,
      Math.max(width, viewportHeight) * 0.8,
    );
    bgGrad.addColorStop(0, "#111827");
    bgGrad.addColorStop(1, "#090d16");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, viewportHeight);

    const activeFocusId = hoveredNode?.id ?? selectedNodeId;
    const activeNeighbors = activeFocusId
      ? (adjacencyMap.get(activeFocusId) ?? new Set<string>())
      : null;

    // 2. Cluster nebulae & orbital rings
    for (const cPos of layout.clusters) {
      const cMeta = clusterMap.get(cPos.id);
      if (!cMeta) continue;
      const center = worldToScreen(cPos.cx, cPos.cy);
      const rScreen = cPos.radius * scale;
      if (
        center.x + rScreen < -60 ||
        center.x - rScreen > width + 60 ||
        center.y + rScreen < -60 ||
        center.y - rScreen > viewportHeight + 60
      ) {
        continue;
      }

      const rgb = hexToRgb(clusterHealthColor(cMeta.avgHealth));

      if (layout.mode === "radial") {
        // Concentric glowing ring band
        ctx.beginPath();
        ctx.arc(center.x, center.y, rScreen, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${0.18 + cMeta.avgHealth * 0.25})`;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 6]);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        // Subtle nebula aura scaled by cluster average health
        const nebGrad = ctx.createRadialGradient(
          center.x,
          center.y,
          rScreen * 0.1,
          center.x,
          center.y,
          rScreen * 1.05,
        );
        const auraAlpha = 0.03 + cMeta.avgHealth * 0.09;
        nebGrad.addColorStop(0, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${auraAlpha})`);
        nebGrad.addColorStop(1, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0)`);
        ctx.fillStyle = nebGrad;
        ctx.beginPath();
        ctx.arc(center.x, center.y, rScreen * 1.05, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.arc(center.x, center.y, rScreen, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${0.14 + cMeta.avgHealth * 0.18})`;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // 3. Knowledge edges (wikilinks & kanji decomposition)
    if (data.edges.length > 0) {
      for (const edge of data.edges) {
        const a = layout.nodes.get(edge.source);
        const b = layout.nodes.get(edge.target);
        if (!a || !b) continue;

        const isHighlighted =
          Boolean(activeFocusId) &&
          (edge.source === activeFocusId || edge.target === activeFocusId);

        if (activeFocusId && !isHighlighted && data.edges.length > 400) {
          continue;
        }

        const sa = worldToScreen(a.x, a.y);
        const sb = worldToScreen(b.x, b.y);
        if (
          Math.max(sa.x, sb.x) < -20 ||
          Math.min(sa.x, sb.x) > width + 20 ||
          Math.max(sa.y, sb.y) < -20 ||
          Math.min(sa.y, sb.y) > viewportHeight + 20
        ) {
          continue;
        }

        ctx.beginPath();
        ctx.moveTo(sa.x, sa.y);
        ctx.lineTo(sb.x, sb.y);
        if (isHighlighted) {
          ctx.strokeStyle =
            edge.kind === "kanji"
              ? "rgba(250, 204, 21, 0.72)"
              : "rgba(56, 189, 248, 0.78)";
          ctx.lineWidth = 1.6;
        } else {
          ctx.strokeStyle =
            edge.kind === "kanji"
              ? "rgba(148, 163, 184, 0.10)"
              : "rgba(148, 163, 184, 0.14)";
          ctx.lineWidth = 0.85;
        }
        ctx.stroke();
      }
    }

    // 4. Additive glow pass (radiant, healthy, and fading stars)
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const p of layout.nodes.values()) {
      const node = nodeMap.get(p.id);
      if (!node || node.health.glow <= 0.04) continue;

      const sp = worldToScreen(p.x, p.y);
      const glowRadius = Math.max(8, p.radius * scale * (1.8 + node.health.glow * 2.4));
      if (
        sp.x + glowRadius < 0 ||
        sp.x - glowRadius > width ||
        sp.y + glowRadius < 0 ||
        sp.y - glowRadius > viewportHeight
      ) {
        continue;
      }

      const isDimmedByFocus =
        Boolean(activeFocusId) &&
        p.id !== activeFocusId &&
        !activeNeighbors?.has(p.id);

      const sprite = getGlowSprite(node.health.colorHex, node.health.glow);
      ctx.globalAlpha = isDimmedByFocus ? 0.22 : 0.92;
      ctx.drawImage(
        sprite,
        sp.x - glowRadius,
        sp.y - glowRadius,
        glowRadius * 2,
        glowRadius * 2,
      );
    }
    ctx.restore();

    // 5. Crisp node cores
    for (const p of layout.nodes.values()) {
      const node = nodeMap.get(p.id);
      if (!node) continue;
      const sp = worldToScreen(p.x, p.y);
      const r = Math.max(2.1, p.radius * scale);
      if (
        sp.x + r + 8 < 0 ||
        sp.x - r - 8 > width ||
        sp.y + r + 8 < 0 ||
        sp.y - r - 8 > viewportHeight
      ) {
        continue;
      }

      const isSelected = p.id === selectedNodeId;
      const isHovered = p.id === hoveredNode?.id;
      const isNeighbor = Boolean(activeNeighbors?.has(p.id));
      const isDimmedByFocus =
        Boolean(activeFocusId) && !isSelected && !isHovered && !isNeighbor;

      ctx.save();
      ctx.globalAlpha = isDimmedByFocus ? 0.24 : 1;

      if (node.health.band === "missing") {
        // Unadded corpus/JLPT word: dim hollow circle (+ gold Free Win ring)
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(30, 41, 59, 0.55)";
        ctx.fill();
        ctx.strokeStyle = node.isFreeWin
          ? "rgba(250, 204, 21, 0.72)"
          : "rgba(100, 116, 139, 0.42)";
        ctx.lineWidth = node.isFreeWin ? 1.4 : 0.9;
        if (!node.isFreeWin) ctx.setLineDash([2, 2]);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
        ctx.fillStyle = node.health.colorHex;
        ctx.fill();

        // Bright specular center on well-learned radiant notes
        if (node.health.band === "radiant" && r >= 3.2) {
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, r * 0.42, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
          ctx.fill();
        }
      }

      if (isSelected || isHovered) {
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, r + 3.5, 0, Math.PI * 2);
        ctx.strokeStyle = isSelected ? "#ffffff" : "rgba(255, 255, 255, 0.8)";
        ctx.lineWidth = isSelected ? 2 : 1.4;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 6. Cluster labels
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const cPos of layout.clusters) {
      const cMeta = clusterMap.get(cPos.id);
      if (!cMeta) continue;
      const center = worldToScreen(cPos.cx, cPos.cy);
      const rScreen = cPos.radius * scale;
      if (rScreen < 14) continue;

      const labelY =
        layout.mode === "radial"
          ? center.y - rScreen + 12
          : center.y - rScreen - 10;
      const pct = Math.round(cMeta.avgHealth * 100);
      const text = `${cMeta.label} · ${pct}%`;

      ctx.font = compact
        ? "600 10.5px var(--font-interface, sans-serif)"
        : "600 12px var(--font-interface, sans-serif)";
      const textW = ctx.measureText(text).width;
      const pillW = textW + 12;
      const pillH = compact ? 18 : 20;

      ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
      roundRect(ctx, center.x - pillW / 2, labelY - pillH / 2, pillW, pillH, 9);
      ctx.fill();
      ctx.strokeStyle = clusterHealthColor(cMeta.avgHealth);
      ctx.lineWidth = 0.85;
      ctx.stroke();

      ctx.fillStyle = "#e2e8f0";
      ctx.fillText(text, center.x, labelY + 0.5);
    }
    ctx.restore();

    // 7. Dynamic LOD Japanese labels when zoomed in or focused
    const showDetailedLabels = scale >= 0.95 || data.nodes.length <= 70;
    if (showDetailedLabels || activeFocusId) {
      ctx.save();
      ctx.font = "600 11.5px var(--font-interface, sans-serif)";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const occupied: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];

      // Viewport-cull first, then prioritize focused, neighbor, and brightest nodes for collision-free labels
      const labelCandidates: Array<{
        p: PositionedNode;
        node: KnowledgeGraphNode;
        sp: { x: number; y: number };
      }> = [];
      for (const p of layout.nodes.values()) {
        const node = nodeMap.get(p.id);
        if (!node) continue;
        const isFocused = p.id === selectedNodeId || p.id === hoveredNode?.id;
        const isNeighbor = Boolean(activeNeighbors?.has(p.id));
        if (!isFocused && !isNeighbor) {
          if (!showDetailedLabels) continue;
          if (scale < 1.35 && node.health.band === "missing") continue;
        }
        const sp = worldToScreen(p.x, p.y);
        if (sp.x < -10 || sp.x > width + 10 || sp.y < -10 || sp.y > viewportHeight + 10) {
          continue;
        }
        labelCandidates.push({ p, node, sp });
      }

      labelCandidates.sort((a, b) => {
        const prio = (id: string, score: number) =>
          (id === selectedNodeId || id === hoveredNode?.id ? 10 : 0) +
          (activeNeighbors?.has(id) ? 5 : 0) +
          score;
        return prio(b.p.id, b.node.health.score) - prio(a.p.id, a.node.health.score);
      });

      let drawn = 0;
      const maxLabels = compact ? 40 : 120;
      for (const { p, node, sp } of labelCandidates) {
        if (drawn >= maxLabels) break;
        const lx = sp.x + Math.max(4, p.radius * scale) + 5;
        const ly = sp.y;
        const tw = ctx.measureText(node.label).width;
        const box = { x1: lx - 2, y1: ly - 7, x2: lx + tw + 4, y2: ly + 7 };
        const collides = occupied.some(
          (o) => !(box.x2 < o.x1 || box.x1 > o.x2 || box.y2 < o.y1 || box.y1 > o.y2),
        );
        if (collides && p.id !== selectedNodeId && p.id !== hoveredNode?.id) {
          continue;
        }
        occupied.push(box);
        drawn++;

        ctx.fillStyle = "rgba(9, 13, 22, 0.72)";
        ctx.fillRect(lx - 2, ly - 7, tw + 4, 14);
        ctx.fillStyle =
          node.health.band === "missing"
            ? "#94a3b8"
            : node.health.band === "radiant"
              ? "#ecfdf5"
              : "#f1f5f9";
        ctx.fillText(node.label, lx, ly + 0.5);
      }
      ctx.restore();
    }

    ctx.restore();
  }

  function roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function getCanvasCoords(e: PointerEvent | WheelEvent | MouseEvent): { x: number; y: number } {
    const rect = canvasEl?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function zoomAt(sx: number, sy: number, factor: number) {
    const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale * factor));
    const ratio = nextScale / scale;
    if (ratio === 1) return;
    tx = sx - (sx - tx) * ratio;
    ty = sy - (sy - ty) * ratio;
    scale = nextScale;
    scheduleDraw();
  }

  function handlePointerDown(e: PointerEvent) {
    canvasEl?.setPointerCapture(e.pointerId);
    const pos = getCanvasCoords(e);
    activePointers.set(e.pointerId, pos);

    if (activePointers.size === 2) {
      const pts = Array.from(activePointers.values());
      pinchStartDist = Math.max(
        24,
        Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y),
      );
      pinchStartScale = scale;
      prevPinchMidX = (pts[0]!.x + pts[1]!.x) / 2;
      prevPinchMidY = (pts[0]!.y + pts[1]!.y) / 2;
      isDragging = false;
      return;
    }

    isDragging = true;
    dragMoved = false;
    dragStartX = pos.x;
    dragStartY = pos.y;
    dragOrigTx = tx;
    dragOrigTy = ty;
  }

  function handlePointerMove(e: PointerEvent) {
    const pos = getCanvasCoords(e);
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, pos);
    }

    if (activePointers.size === 2) {
      const pts = Array.from(activePointers.values());
      const dist = Math.max(
        24,
        Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y),
      );
      const midX = (pts[0]!.x + pts[1]!.x) / 2;
      const midY = (pts[0]!.y + pts[1]!.y) / 2;

      tx += midX - prevPinchMidX;
      ty += midY - prevPinchMidY;
      prevPinchMidX = midX;
      prevPinchMidY = midY;

      const dampedRatio = Math.pow(dist / pinchStartDist, 0.7);
      const nextScale = Math.max(
        MIN_SCALE,
        Math.min(MAX_SCALE, pinchStartScale * dampedRatio),
      );
      const factor = nextScale / scale;
      tx = midX - (midX - tx) * factor;
      ty = midY - (midY - ty) * factor;
      scale = nextScale;
      scheduleDraw();
      return;
    }

    if (isDragging) {
      const dx = pos.x - dragStartX;
      const dy = pos.y - dragStartY;
      if (Math.hypot(dx, dy) > 4) dragMoved = true;
      tx = dragOrigTx + dx;
      ty = dragOrigTy + dy;
      scheduleDraw();
      return;
    }

    const hit = findNodeAtScreen(pos.x, pos.y);
    const nextHover = hit ? (nodeMap.get(hit.id) ?? null) : null;
    if (nextHover?.id !== hoveredNode?.id) {
      hoveredNode = nextHover;
      scheduleDraw();
    }
    if (nextHover) {
      hoverScreenX = pos.x;
      hoverScreenY = pos.y;
    }
  }

  function handlePointerUp(e: PointerEvent) {
    activePointers.delete(e.pointerId);
    const wasDragging = isDragging;
    const moved = dragMoved;
    isDragging = false;

    if (wasDragging && !moved) {
      const pos = getCanvasCoords(e);
      const hit = findNodeAtScreen(pos.x, pos.y);
      if (hit) {
        onSelectNode?.(nodeMap.get(hit.id) ?? null);
      } else {
        onSelectNode?.(null);
      }
      scheduleDraw();
    }
  }

  function handleDoubleClick(e: MouseEvent) {
    const pos = getCanvasCoords(e);
    const hitNode = findNodeAtScreen(pos.x, pos.y);
    if (hitNode) {
      focusNode(hitNode.id);
      return;
    }
    const hitCluster = findClusterAtScreen(pos.x, pos.y);
    if (hitCluster) {
      focusCluster(hitCluster.id);
      onSelectCluster?.(hitCluster.id);
    }
  }

  function handleWheel(e: WheelEvent) {
    e.preventDefault();
    if (e.deltaY === 0) return;

    // Normalize wheel delta to pixels across mice, trackpads, and pinch-to-zoom gestures
    let deltaPx = e.deltaY;
    if (e.deltaMode === 1) {
      deltaPx *= 16;
    } else if (e.deltaMode === 2) {
      deltaPx *= viewportHeight;
    }

    // Clamp per-event bursts so zoom remains smooth and controllable
    const clampedDelta = Math.max(-80, Math.min(80, deltaPx));

    // Trackpad pinch gestures fire high-frequency wheel events with ctrlKey=true;
    // scale smoothly in proportion to delta magnitude instead of a fixed step per event.
    const sensitivity = e.ctrlKey ? 0.0045 : 0.0015;
    const zoomFactor = Math.exp(-clampedDelta * sensitivity);
    const pos = getCanvasCoords(e);
    zoomAt(pos.x, pos.y, zoomFactor);
  }

  onMount(() => {
    viewportHeight = height;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width <= 0) return;
      width = Math.max(240, rect.width);
      viewportHeight = height;
      hasMeasuredWidth = true;
      if (!hasInitializedCamera) {
        fitToView();
      } else {
        scheduleDraw();
      }
    });
    if (containerEl) {
      const initialRect = containerEl.getBoundingClientRect();
      if (initialRect.width > 0) {
        width = Math.max(240, initialRect.width);
        hasMeasuredWidth = true;
      }
      ro.observe(containerEl);
    }
    return () => {
      ro.disconnect();
      if (rafHandle !== null) cancelAnimationFrame(rafHandle);
    };
  });

  // Refit smoothly when layout mode or grouping changes; redraw on selection/data changes
  let lastLayoutKey = "";
  $effect(() => {
    const key = `${data.grouping}:${layout.mode}:${layout.clusters.length}:${data.nodes.length}`;
    void selectedNodeId;
    if (key !== lastLayoutKey) {
      lastLayoutKey = key;
      fitToView();
    } else {
      scheduleDraw();
    }
  });
</script>

<div
  class="jg-graph-stage"
  style="height: {height}px;"
  bind:this={containerEl}
>
  <canvas
    bind:this={canvasEl}
    class="jg-graph-canvas"
    style="width: {width}px; height: {height}px; cursor: {hoveredNode ? 'pointer' : 'grab'};"
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={handlePointerUp}
    onpointercancel={handlePointerUp}
    onpointerleave={() => {
      hoveredNode = null;
      isDragging = false;
      activePointers.clear();
      scheduleDraw();
    }}
    ondblclick={handleDoubleClick}
    onwheel={handleWheel}
  ></canvas>

  {#if hoveredNode}
    <div
      class="jg-graph-tooltip"
      style="left: {Math.min(width - 230, Math.max(10, hoverScreenX + 14))}px; top: {Math.min(height - 96, Math.max(10, hoverScreenY + 14))}px;"
    >
      <div class="jg-row" style="justify-content: space-between; gap: 8px;">
        <strong>{hoveredNode.label}</strong>
        <span class="jg-pill" style="background: rgba(255,255,255,0.08); color: {hoveredNode.health.colorHex};">
          {hoveredNode.health.band === "missing"
            ? "Missing"
            : `${Math.round(hoveredNode.health.score * 100)}%`}
        </span>
      </div>
      {#if hoveredNode.kana && hoveredNode.kana !== hoveredNode.label}
        <div class="jg-muted" style="font-size: 0.76rem;">{hoveredNode.kana}</div>
      {/if}
      {#if hoveredNode.meaning}
        <div style="font-size: 0.8rem; margin-top: 2px;">{hoveredNode.meaning}</div>
      {/if}
      <div class="jg-muted" style="font-size: 0.72rem; margin-top: 3px;">
        {#if hoveredNode.health.band === "missing"}
          {hoveredNode.isFreeWin ? "Free Win (kanji known) · Click to create" : "Not in vault · Click to create"}
        {:else if hoveredNode.health.daysSinceRefresh !== null}
          Last refreshed {hoveredNode.health.daysSinceRefresh}d ago{hoveredNode.health.isOverdue ? " · Overdue" : ""}
        {:else}
          Status: {hoveredNode.status}
        {/if}
      </div>
    </div>
  {/if}

  <div class="jg-graph-overlay-controls">
    <button
      type="button"
      class="jg-btn jg-btn-sm"
      title="Fit graph to view"
      onclick={() => fitToView()}
    >
      Fit
    </button>
    <button
      type="button"
      class="jg-btn jg-btn-sm"
      title="Zoom in"
      onclick={() => zoomAt(width / 2, viewportHeight / 2, 1.25)}
    >
      +
    </button>
    <button
      type="button"
      class="jg-btn jg-btn-sm"
      title="Zoom out"
      onclick={() => zoomAt(width / 2, viewportHeight / 2, 1 / 1.25)}
    >
      −
    </button>
  </div>
</div>
