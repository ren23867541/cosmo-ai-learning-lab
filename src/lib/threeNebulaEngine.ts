import {
  createPatternRng,
  MASTERY_PARTICLE_RGB,
  NEBULA_GPU_PARTICLE_COUNT,
  type KnowledgeParticleAnchor,
  type NebulaPatternPoint,
} from './nebulaPatterns';
import type { KnowledgeRelation, KnowledgeRelationType } from '../types/domain';
import { goldenCoprimeStride } from './nebulaLod';

export const GPU_PARTICLE_COUNT = NEBULA_GPU_PARTICLE_COUNT;
export const MAX_GPU_NODES = 24;
export const MAX_NEURAL_EDGES = 24;
export const MAX_PULSE_WAVES = 4;

export type NeuralConductionDirection = 'upstream' | 'downstream' | 'lateral';

export interface NeuralConductionEdge {
  id: string;
  sourceId: string;
  targetId: string;
  sourceIndex: number;
  targetIndex: number;
  relationType: KnowledgeRelationType;
  direction: NeuralConductionDirection;
  /** Hop distance from selected node (0 = incident edge, 1 = 2nd-hop chain, 2 = 3rd-hop chain) */
  hop: number;
  /** Staggered arrival delay in seconds for cascading gold signal conduction */
  phaseDelay: number;
  /** Normalized strength in (0, 1] controlling golden brightness and spark density */
  intensity: number;
  /** Quadratic Bézier curveness matching ECharts edge curve */
  curveness: number;
}

export interface NeuralConductionNetwork {
  selectedNodeId: string;
  edges: NeuralConductionEdge[];
  /** Node ID -> hop distance from selected node (0 = selected node itself) */
  nodeHops: Record<string, number>;
}

export interface PulseWaveSlot {
  /** World X in [-1, 1] */
  x: number;
  /** World Y in [-1, 1] */
  y: number;
  /** Elapsed time (sec) at which this pulse launched */
  startTime: number;
  /** Initial energy intensity in (0, 1.5] */
  intensity: number;
}

export interface GpuParticleBuffers {
  count: number;
  patternPos: Float32Array;
  patternColor: Float32Array;
  nodeIndex: Float32Array;
  orbitParams: Float32Array;
  vortexParams: Float32Array;
  seedParams: Float32Array;
  edgeParams: Float32Array;
  roleCounts: {
    stardust: number;
    vortex: number;
    neuralCarrier: number;
  };
}

export interface NeuralRibbonBuffers {
  positions: Float32Array;
  progress: Float32Array;
  hopDelay: Float32Array;
  intensity: Float32Array;
  side: Float32Array;
  indices: Uint32Array;
  vertexCount: number;
  edgeCount: number;
}

// MINGYUE.CV Cosmic Stardust Palette (normalized 0..1 RGB)
const STARDUST_PALETTE: ReadonlyArray<readonly [number, number, number]> = [
  [0.73, 0.90, 0.99], // #BAE6FD pale cyan
  [0.57, 0.73, 0.82], // #91B9D1 mingyue ice silver
  [0.60, 0.96, 0.89], // #99F6E4 aurora teal
  [0.78, 0.82, 1.00], // #C7D2FE luminous indigo-white
  [0.99, 0.90, 0.54], // #FDE68A warm champagne stardust
  [0.95, 0.97, 1.00], // #F2F7FF ice pearl core
];

/** Convert normalized screen coordinate [0, 1] to Three.js orthographic world [-1, 1] */
export function normToWorldX(nx: number): number {
  return nx * 2 - 1;
}

export function normToWorldY(ny: number): number {
  return 1 - ny * 2;
}

/**
 * Compute quadratic Bézier control point matching ECharts edge curveness in normalized [0, 1] screen space,
 * then return world coordinates [-1, 1] for Three.js shader alignment.
 */
export function computeQuadraticBezierWorld(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  curveness = 0.14
): {
  start: readonly [number, number];
  ctrl: readonly [number, number];
  end: readonly [number, number];
} {
  const mx = (sx + tx) * 0.5;
  const my = (sy + ty) * 0.5;
  const dx = tx - sx;
  const dy = ty - sy;
  // Matches ECharts/zrender quadratic curve normal offset
  const cx = mx + dy * curveness;
  const cy = my - dx * curveness;

  return {
    start: [normToWorldX(sx), normToWorldY(sy)],
    ctrl: [normToWorldX(cx), normToWorldY(cy)],
    end: [normToWorldX(tx), normToWorldY(ty)],
  };
}

/**
 * Compute the directed multi-hop Neural Conduction Gold Path network centered on the selected node.
 * Priority:
 *   1. Direct upstream prerequisites (leading INTO selected node)
 *   2. Direct downstream evolution edges (flowing OUT from selected node)
 *   3. Direct lateral synapses (related / confusable)
 *   4. 2nd & 3rd hop prerequisite/evolution chains for deep neural conduction cascades
 */
export function computeNeuralConductionPaths(
  selectedNodeId: string,
  relations: ReadonlyArray<KnowledgeRelation>,
  anchors: ReadonlyArray<KnowledgeParticleAnchor>,
  curveness = 0.14,
  maxEdges = MAX_NEURAL_EDGES
): NeuralConductionNetwork {
  const indexById = new Map<string, number>();
  for (let i = 0; i < anchors.length && i < MAX_GPU_NODES; i++) {
    indexById.set(anchors[i].id, i);
  }

  const nodeHops: Record<string, number> = {};
  if (!selectedNodeId || !indexById.has(selectedNodeId)) {
    return { selectedNodeId, edges: [], nodeHops };
  }

  nodeHops[selectedNodeId] = 0;

  // Build adjacency lists restricted to visible anchors
  const incoming = new Map<string, KnowledgeRelation[]>();
  const outgoing = new Map<string, KnowledgeRelation[]>();
  for (const rel of relations) {
    if (!indexById.has(rel.source_node_id) || !indexById.has(rel.target_node_id)) continue;
    const outArr = outgoing.get(rel.source_node_id) ?? [];
    outArr.push(rel);
    outgoing.set(rel.source_node_id, outArr);

    const inArr = incoming.get(rel.target_node_id) ?? [];
    inArr.push(rel);
    incoming.set(rel.target_node_id, inArr);
  }

  const pickedEdges: NeuralConductionEdge[] = [];
  const usedEdgeIds = new Set<string>();

  const pushEdge = (
    rel: KnowledgeRelation,
    direction: NeuralConductionDirection,
    hop: number
  ) => {
    if (pickedEdges.length >= maxEdges || usedEdgeIds.has(rel.id)) return;
    const sIdx = indexById.get(rel.source_node_id);
    const tIdx = indexById.get(rel.target_node_id);
    if (sIdx === undefined || tIdx === undefined) return;
    usedEdgeIds.add(rel.id);

    const relBoost = rel.relation_type === 'prerequisite' ? 1.0 : rel.relation_type === 'related' ? 0.84 : 0.78;
    const hopDecay = Math.pow(0.76, hop);

    pickedEdges.push({
      id: rel.id,
      sourceId: rel.source_node_id,
      targetId: rel.target_node_id,
      sourceIndex: sIdx,
      targetIndex: tIdx,
      relationType: rel.relation_type,
      direction,
      hop,
      phaseDelay: Number((hop * 0.42 + (direction === 'upstream' ? 0 : 0.14)).toFixed(3)),
      intensity: Number(Math.max(0.32, Math.min(1, relBoost * hopDecay * (0.72 + rel.weight * 0.28))).toFixed(3)),
      curveness,
    });
  };

  // BFS upstream prerequisite chain (depth up to 3)
  const upQueue: Array<{ id: string; hop: number }> = [{ id: selectedNodeId, hop: 0 }];
  const visitedUp = new Set<string>([selectedNodeId]);
  while (upQueue.length > 0 && pickedEdges.length < maxEdges) {
    const current = upQueue.shift()!;
    if (current.hop >= 3) continue;
    const inRels = incoming.get(current.id) ?? [];
    for (const rel of inRels) {
      const isDirect = current.hop === 0;
      if (!isDirect && rel.relation_type !== 'prerequisite') continue;
      const dir: NeuralConductionDirection =
        rel.relation_type === 'prerequisite' ? 'upstream' : 'lateral';
      pushEdge(rel, dir, current.hop);
      const prevHop = nodeHops[rel.source_node_id];
      const nextHop = current.hop + 1;
      if (prevHop === undefined || nextHop < prevHop) {
        nodeHops[rel.source_node_id] = nextHop;
      }
      if (!visitedUp.has(rel.source_node_id)) {
        visitedUp.add(rel.source_node_id);
        upQueue.push({ id: rel.source_node_id, hop: nextHop });
      }
    }
  }

  // BFS downstream evolution chain (depth up to 3)
  const downQueue: Array<{ id: string; hop: number }> = [{ id: selectedNodeId, hop: 0 }];
  const visitedDown = new Set<string>([selectedNodeId]);
  while (downQueue.length > 0 && pickedEdges.length < maxEdges) {
    const current = downQueue.shift()!;
    if (current.hop >= 3) continue;
    const outRels = outgoing.get(current.id) ?? [];
    for (const rel of outRels) {
      const isDirect = current.hop === 0;
      if (!isDirect && rel.relation_type !== 'prerequisite') continue;
      const dir: NeuralConductionDirection =
        rel.relation_type === 'prerequisite' ? 'downstream' : 'lateral';
      pushEdge(rel, dir, current.hop);
      const prevHop = nodeHops[rel.target_node_id];
      const nextHop = current.hop + 1;
      if (prevHop === undefined || nextHop < prevHop) {
        nodeHops[rel.target_node_id] = nextHop;
      }
      if (!visitedDown.has(rel.target_node_id)) {
        visitedDown.add(rel.target_node_id);
        downQueue.push({ id: rel.target_node_id, hop: nextHop });
      }
    }
  }

  // Sort so primary hop-0 gold synapses sit in the front slots
  pickedEdges.sort((a, b) => {
    if (a.hop !== b.hop) return a.hop - b.hop;
    return b.intensity - a.intensity;
  });

  return {
    selectedNodeId,
    edges: pickedEdges,
    nodeHops,
  };
}

/**
 * Push a new pulse diffusion wave into a fixed 4-slot ring buffer,
 * replacing the oldest slot cleanly.
 */
export function enqueuePulseWave(
  slots: ReadonlyArray<PulseWaveSlot>,
  x: number,
  y: number,
  nowSec: number,
  intensity = 1.0
): PulseWaveSlot[] {
  const next: PulseWaveSlot[] = slots.slice(0, MAX_PULSE_WAVES).map((s) => ({ ...s }));
  while (next.length < MAX_PULSE_WAVES) {
    next.push({ x: 0, y: 0, startTime: -999, intensity: 0 });
  }
  let oldestIdx = 0;
  let oldestTime = Infinity;
  for (let i = 0; i < next.length; i++) {
    if (next[i].startTime < oldestTime) {
      oldestTime = next[i].startTime;
      oldestIdx = i;
    }
  }
  next[oldestIdx] = {
    x: Math.max(-1.2, Math.min(1.2, x)),
    y: Math.max(-1.2, Math.min(1.2, y)),
    startTime: nowSec,
    intensity: Math.max(0.1, Math.min(1.5, intensity)),
  };
  return next;
}

/**
 * Update only the pattern position & color Float32Arrays in-place when user customizes
 * preset shape / text / uploaded image (zero GC churn on 20,000 particles).
 */
export function fillPatternBuffers(
  patternPoints: ReadonlyArray<NebulaPatternPoint>,
  usePatternColors: boolean,
  outPos: Float32Array,
  outColor: Float32Array,
  seed = 0x51a9d3
): void {
  const count = Math.floor(outPos.length / 3);
  const rand = createPatternRng(seed);
  const ptLen = patternPoints.length;
  // Golden-ratio coprime stride: a bijection when ptLen === count, and every buffer prefix
  // (LOD draw range) samples the whole pattern uniformly instead of only its first points.
  const stride = goldenCoprimeStride(ptLen);

  for (let i = 0; i < count; i++) {
    const p3 = i * 3;
    const pt = ptLen > 0 ? patternPoints[(i * stride) % ptLen] : null;
    if (pt) {
      // Micro jitter prevents overlapping singularities if fewer source points exist
      const jitter = ptLen < count ? 0.008 : 0.002;
      const wx = normToWorldX(pt.x) + (rand() - 0.5) * jitter;
      const wy = normToWorldY(pt.y) + (rand() - 0.5) * jitter;
      const wz = (rand() - 0.5) * 0.24 * (0.4 + pt.weight * 0.6);
      outPos[p3] = wx;
      outPos[p3 + 1] = wy;
      outPos[p3 + 2] = wz;

      if (usePatternColors && pt.rgb) {
        outColor[p3] = pt.rgb[0] / 255;
        outColor[p3 + 1] = pt.rgb[1] / 255;
        outColor[p3 + 2] = pt.rgb[2] / 255;
      } else {
        const pal = STARDUST_PALETTE[Math.floor(rand() * STARDUST_PALETTE.length)];
        const luma = 0.72 + pt.weight * 0.32;
        outColor[p3] = Math.min(1, pal[0] * luma);
        outColor[p3 + 1] = Math.min(1, pal[1] * luma);
        outColor[p3 + 2] = Math.min(1, pal[2] * luma);
      }
    } else {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * 0.75;
      outPos[p3] = Math.cos(a) * r;
      outPos[p3 + 1] = Math.sin(a) * r;
      outPos[p3 + 2] = (rand() - 0.5) * 0.2;
      const pal = STARDUST_PALETTE[i % STARDUST_PALETTE.length];
      outColor[p3] = pal[0];
      outColor[p3 + 1] = pal[1];
      outColor[p3 + 2] = pal[2];
    }
  }
}

/**
 * Reassign knowledge node ownership indices in-place when visible node filters or linked problem counts change.
 */
export function fillNodeAssignmentBuffer(
  anchors: ReadonlyArray<KnowledgeParticleAnchor>,
  outNodeIndex: Float32Array
): void {
  const count = outNodeIndex.length;
  const n = Math.min(anchors.length, MAX_GPU_NODES);
  if (n <= 0) {
    outNodeIndex.fill(0);
    return;
  }

  const weights = new Float32Array(n);
  let weightSum = 0;
  for (let i = 0; i < n; i++) {
    const w = 1 + Math.min(anchors[i].linkedProblemCount, 6) * 0.42;
    weights[i] = w;
    weightSum += w;
  }

  const cumulative = new Float32Array(n);
  let running = 0;
  for (let i = 0; i < n; i++) {
    running += weights[i] / weightSum;
    cumulative[i] = running;
  }

  for (let i = 0; i < count; i++) {
    // Golden-ratio low-discrepancy sequence keeps node ownership proportional inside any
    // LOD draw-range prefix (a linear (i + 0.5) / count would starve trailing nodes).
    const u = (((i + 0.5) * 0.6180339887498949) % 1 + 1) % 1;
    let owner = n - 1;
    for (let k = 0; k < n; k++) {
      if (u <= cumulative[k]) {
        owner = k;
        break;
      }
    }
    outNodeIndex[i] = owner;
  }
}

/**
 * Build complete 20,000-particle GPU attribute TypedArrays for Three.js BufferGeometry.
 * Three cooperating particle populations share the 20,000 GPU budget:
 *   - ~82% (16,400) Core stardust pattern <-> individual knowledge node particles
 *   - ~10% (2,000)  Nebula vortex spiral gas dust & mid-zoom fog wisps
 *   - ~8%  (1,600)  Neural conduction gold-path carrier sparks (blend into pattern in far view,
 *                   stream along active gold Bézier pathways in fog/near view)
 */
export function buildGpuParticleBuffers(
  patternPoints: ReadonlyArray<NebulaPatternPoint>,
  anchors: ReadonlyArray<KnowledgeParticleAnchor>,
  options: {
    count?: number;
    usePatternColors?: boolean;
    seed?: number;
  } = {}
): GpuParticleBuffers {
  const count = Math.max(256, Math.round(options.count ?? GPU_PARTICLE_COUNT));
  const seed = options.seed ?? 0x7c3e91;
  const rand = createPatternRng(seed);

  const patternPos = new Float32Array(count * 3);
  const patternColor = new Float32Array(count * 3);
  const nodeIndex = new Float32Array(count);
  const orbitParams = new Float32Array(count * 4);
  const vortexParams = new Float32Array(count * 4);
  const seedParams = new Float32Array(count * 4);
  const edgeParams = new Float32Array(count * 4);

  fillPatternBuffers(
    patternPoints,
    Boolean(options.usePatternColors),
    patternPos,
    patternColor,
    seed ^ 0x19a2f
  );
  fillNodeAssignmentBuffer(anchors, nodeIndex);

  let stardustCount = 0;
  let vortexCount = 0;
  let neuralCarrierCount = 0;

  for (let i = 0; i < count; i++) {
    const p4 = i * 4;

    // Role partition across 20,000 particles
    let role = 0.0;
    const roleMod = i % 100;
    if (roleMod >= 92) {
      role = 2.0; // 8% = 1,600 neural conduction gold carriers
      neuralCarrierCount += 1;
    } else if (roleMod >= 82) {
      role = 1.0; // 10% = 2,000 nebula vortex spiral dust
      vortexCount += 1;
    } else {
      role = 0.0; // 82% = 16,400 stardust pattern & knowledge particles
      stardustCount += 1;
    }

    // Near-view knowledge node orbit parameters (world space units)
    const isCore = rand() < 0.36;
    const orbitRadius = isCore
      ? 0.012 + rand() * 0.036
      : 0.042 + Math.pow(rand(), 0.78) * 0.095;
    const orbitAngle = rand() * Math.PI * 2;
    const orbitSpeed = (rand() > 0.5 ? 1 : -1) * (isCore ? 0.55 + rand() * 0.95 : 0.24 + rand() * 0.65);
    const eccentricity = 0.74 + rand() * 0.52;

    orbitParams[p4] = orbitRadius;
    orbitParams[p4 + 1] = orbitAngle;
    orbitParams[p4 + 2] = orbitSpeed;
    orbitParams[p4 + 3] = eccentricity;

    // Nebula vortex & mid-zoom fog swirl parameters
    const armIdx = i % 3;
    const vortexRadius = 0.08 + Math.pow(rand(), 0.62) * 1.08;
    const vortexAngle = (armIdx * Math.PI * 2) / 3 + vortexRadius * 3.8 + (rand() - 0.5) * 1.15;
    const vortexSpeed = (0.14 + (1.0 - Math.min(vortexRadius, 1.0)) * 0.42) * (0.75 + rand() * 0.5);
    const fogSpread = 0.14 + rand() * 0.48;

    vortexParams[p4] = vortexRadius;
    vortexParams[p4 + 1] = vortexAngle;
    vortexParams[p4 + 2] = vortexSpeed;
    vortexParams[p4 + 3] = fogSpread;

    // Visual size, twinkle & role flag
    const baseSize =
      role === 2.0
        ? 1.7 + rand() * 2.1
        : role === 1.0
          ? 1.3 + Math.pow(rand(), 1.2) * 2.8
          : 0.9 + Math.pow(rand(), 1.75) * 2.6;
    seedParams[p4] = baseSize;
    seedParams[p4 + 1] = 0.7 + rand() * 2.2;
    seedParams[p4 + 2] = rand() * Math.PI * 2;
    seedParams[p4 + 3] = role;

    // Neural conduction gold carrier edge parameters
    edgeParams[p4] = i % MAX_NEURAL_EDGES;
    edgeParams[p4 + 1] = rand(); // tPhase along edge [0, 1]
    edgeParams[p4 + 2] = 0.28 + rand() * 0.44; // conduction flow speed
    edgeParams[p4 + 3] = (rand() - 0.5) * 0.018; // fine synaptic ribbon thickness jitter
  }

  return {
    count,
    patternPos,
    patternColor,
    nodeIndex,
    orbitParams,
    vortexParams,
    seedParams,
    edgeParams,
    roleCounts: {
      stardust: stardustCount,
      vortex: vortexCount,
      neuralCarrier: neuralCarrierCount,
    },
  };
}

/**
 * Build triangle-strip ribbon geometry for glowing Neural Conduction Gold Path conduits.
 * Each active neural edge is tessellated into `segments` quadratic Bézier quads so the
 * fragment shader can render crisp golden synaptic fiber cores + traveling action potentials.
 */
export function buildNeuralPathRibbonBuffers(
  edges: ReadonlyArray<NeuralConductionEdge>,
  anchors: ReadonlyArray<KnowledgeParticleAnchor>,
  aspect = 1.5,
  segments = 28,
  halfWidth = 0.0095
): NeuralRibbonBuffers {
  const safeEdges = edges.slice(0, MAX_NEURAL_EDGES);
  const edgeCount = safeEdges.length;
  const vertsPerEdge = (segments + 1) * 2;
  const trisPerEdge = segments * 2;
  const totalVerts = edgeCount * vertsPerEdge;
  const totalIndices = edgeCount * trisPerEdge * 3;

  const positions = new Float32Array(totalVerts * 3);
  const progress = new Float32Array(totalVerts);
  const hopDelay = new Float32Array(totalVerts);
  const intensity = new Float32Array(totalVerts);
  const side = new Float32Array(totalVerts);
  const indices = new Uint32Array(totalIndices);

  const safeAspect = Math.max(0.35, Math.min(4.0, aspect));
  let vCursor = 0;
  let iCursor = 0;

  for (let e = 0; e < edgeCount; e++) {
    const edge = safeEdges[e];
    const src = anchors[edge.sourceIndex];
    const dst = anchors[edge.targetIndex];
    if (!src || !dst) continue;

    const bez = computeQuadraticBezierWorld(src.x, src.y, dst.x, dst.y, edge.curveness);
    const baseVertex = vCursor;

    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      const omt = 1 - t;

      // Point on quadratic Bézier curve
      const px = omt * omt * bez.start[0] + 2 * omt * t * bez.ctrl[0] + t * t * bez.end[0];
      const py = omt * omt * bez.start[1] + 2 * omt * t * bez.ctrl[1] + t * t * bez.end[1];

      // Derivative (tangent) in aspect-corrected space for uniform visual ribbon width
      const tx = 2 * omt * (bez.ctrl[0] - bez.start[0]) + 2 * t * (bez.end[0] - bez.ctrl[0]);
      const ty = 2 * omt * (bez.ctrl[1] - bez.start[1]) + 2 * t * (bez.end[1] - bez.ctrl[1]);
      const len = Math.hypot(tx * safeAspect, ty) || 1e-5;
      const nx = (-ty / len) / safeAspect;
      const ny = (tx * safeAspect) / len;

      const widthScale = halfWidth * (0.75 + edge.intensity * 0.48);

      // Left vertex (-1)
      positions[vCursor * 3] = px - nx * widthScale;
      positions[vCursor * 3 + 1] = py - ny * widthScale;
      positions[vCursor * 3 + 2] = 0.05;
      progress[vCursor] = t;
      hopDelay[vCursor] = edge.phaseDelay;
      intensity[vCursor] = edge.intensity;
      side[vCursor] = -1.0;
      vCursor += 1;

      // Right vertex (+1)
      positions[vCursor * 3] = px + nx * widthScale;
      positions[vCursor * 3 + 1] = py + ny * widthScale;
      positions[vCursor * 3 + 2] = 0.05;
      progress[vCursor] = t;
      hopDelay[vCursor] = edge.phaseDelay;
      intensity[vCursor] = edge.intensity;
      side[vCursor] = 1.0;
      vCursor += 1;
    }

    for (let s = 0; s < segments; s++) {
      const a = baseVertex + s * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices[iCursor++] = a;
      indices[iCursor++] = b;
      indices[iCursor++] = c;
      indices[iCursor++] = b;
      indices[iCursor++] = d;
      indices[iCursor++] = c;
    }
  }

  return {
    positions,
    progress,
    hopDelay,
    intensity,
    side,
    indices,
    vertexCount: vCursor,
    edgeCount,
  };
}

/** Helper to pack mastery color RGB (0..1) from anchor status */
export function getMasteryRgbNormalized(
  status: KnowledgeParticleAnchor['status']
): readonly [number, number, number] {
  const rgb = MASTERY_PARTICLE_RGB[status] ?? MASTERY_PARTICLE_RGB.unassessed;
  return [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
}

// ============================================================================
// GLSL SHADERS — Three.js GPU Pipeline
// ============================================================================

export const NEBULA_VORTEX_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.9, 1.0);
}
`;

export const NEBULA_VORTEX_FRAGMENT_SHADER = /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform float uTime;
uniform float uAspect;
uniform float uPatternWeight;
uniform float uFogWeight;
uniform float uKnowledgeWeight;
uniform float uVortexStrength;
uniform vec2 uPointer;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float val = 0.0;
  float amp = 0.54;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 3; i++) {
    val += amp * noise(p);
    p = rot * p * 2.04 + vec2(1.7, 9.2);
    amp *= 0.5;
  }
  return val;
}

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  p.x *= uAspect;
  p -= uPointer * 0.07;

  float r = length(p);
  float angle = atan(p.y, p.x);

  // Differential logarithmic spiral nebula vortex
  float swirlSpeed = 0.16 + uFogWeight * 0.24;
  float twist = 2.6 / (r + 0.34) - uTime * swirlSpeed;
  float spiralAngle = angle + twist * uVortexStrength;

  vec2 warped = vec2(cos(spiralAngle), sin(spiralAngle)) * r;
  float n1 = fbm(warped * 1.9 + vec2(uTime * 0.05, -uTime * 0.04));
  float n2 = fbm(warped * 3.1 - vec2(n1 * 1.25) + vec2(-uTime * 0.03, uTime * 0.06));

  // 3-arm galactic spiral filaments
  float arms = 0.5 + 0.5 * cos(angle * 3.0 + r * 5.2 - uTime * 0.38 + n1 * 2.4);
  float armMask = pow(arms, 1.85) * exp(-r * 1.05);

  // Volumetric fog core intensifies in mid-zoom fog corridor
  float coreGlow = exp(-r * (1.8 - uFogWeight * 0.55));
  float fogVeil = (0.55 * n1 + 0.45 * n2) * exp(-r * 0.72);

  // MINGYUE.CV Cosmic Sapphire / Indigo / Aurora Teal / Subtle Gold Core palette
  vec3 deepSpace = vec3(0.015, 0.030, 0.078);
  vec3 nebulaCyan = vec3(0.18, 0.66, 0.96);
  vec3 nebulaIndigo = vec3(0.35, 0.36, 0.92);
  vec3 auroraTeal = vec3(0.24, 0.84, 0.76);
  vec3 warmGold = vec3(0.98, 0.78, 0.34);

  vec3 col = deepSpace;
  col += nebulaIndigo * n1 * exp(-r * 0.88) * 0.28;
  col += nebulaCyan * armMask * (0.28 + n2 * 0.42) * uVortexStrength;
  col += auroraTeal * pow(n2, 2.2) * exp(-r * 1.1) * (0.20 + uFogWeight * 0.26);
  col += warmGold * coreGlow * (0.07 + 0.06 * uPatternWeight) * uVortexStrength;
  col += mix(nebulaCyan, vec3(0.57, 0.73, 0.82), 0.5) * fogVeil * uFogWeight * 0.34;

  // Subtle concentric astrolabe rings in near/far observatory
  float ring1 = exp(-pow(abs(r - 0.62) * 95.0, 2.0));
  float ring2 = exp(-pow(abs(r - 0.94) * 90.0, 2.0));
  col += vec3(0.56, 0.75, 0.88) * (ring1 * 0.05 + ring2 * 0.04) * (0.65 + uKnowledgeWeight * 0.35);

  float alpha = clamp((armMask * 0.46 + coreGlow * 0.28 + fogVeil * uFogWeight * 0.42 + n1 * 0.14) * (0.45 + 0.55 * uVortexStrength), 0.0, 0.88);
  gl_FragColor = vec4(col, alpha);
}
`;

export const PULSE_DIFFUSION_VERTEX_SHADER = /* glsl */ `
varying vec2 vWorld;
void main() {
  vWorld = position.xy;
  gl_Position = vec4(position.xy, 0.4, 1.0);
}
`;

export const PULSE_DIFFUSION_FRAGMENT_SHADER = /* glsl */ `
precision highp float;
varying vec2 vWorld;

uniform float uTime;
uniform float uAspect;
uniform vec4 uPulses[4]; // (x, y, startTime, intensity)

void main() {
  vec3 totalColor = vec3(0.0);
  float totalAlpha = 0.0;

  for (int i = 0; i < 4; i++) {
    vec4 pulse = uPulses[i];
    float age = uTime - pulse.z;
    if (age > 0.0 && age < 3.4 && pulse.w > 0.01) {
      vec2 d = vWorld - pulse.xy;
      d.x *= uAspect;
      float dist = length(d);

      // Expanding primary golden-cyan shockwave ring + trailing harmonic echo ring
      float radius1 = age * 0.68;
      float radius2 = max(0.0, (age - 0.26) * 0.56);
      float fade = exp(-age * 1.12) * smoothstep(0.0, 0.08, age) * pulse.w;

      float ring1 = exp(-pow((dist - radius1) / (0.022 + age * 0.018), 2.0));
      float ring2 = age > 0.26 ? exp(-pow((dist - radius2) / (0.032 + age * 0.02), 2.0)) * 0.58 : 0.0;

      // Soft inner energy wash behind wave front
      float wash = smoothstep(radius1, max(0.0, radius1 - 0.16), dist) * smoothstep(0.0, radius1, dist) * 0.14;

      vec3 goldCol = vec3(1.0, 0.82, 0.36);
      vec3 cyanCol = vec3(0.26, 0.78, 0.99);
      vec3 waveCol = mix(goldCol, cyanCol, clamp(age * 0.42, 0.0, 0.75));

      float energy = (ring1 * 0.52 + ring2 * 0.32 + wash) * fade;
      totalColor += waveCol * energy;
      totalAlpha += energy;
    }
  }

  if (totalAlpha < 0.002) discard;
  gl_FragColor = vec4(totalColor, clamp(totalAlpha, 0.0, 0.82));
}
`;

export const NEURAL_GOLD_PATH_VERTEX_SHADER = /* glsl */ `
attribute float aProgress;
attribute float aHopDelay;
attribute float aIntensity;
attribute float aSide;

varying float vProgress;
varying float vHopDelay;
varying float vIntensity;
varying float vSide;

void main() {
  vProgress = aProgress;
  vHopDelay = aHopDelay;
  vIntensity = aIntensity;
  vSide = aSide;
  gl_Position = vec4(position.xy, 0.2, 1.0);
}
`;

export const NEURAL_GOLD_PATH_FRAGMENT_SHADER = /* glsl */ `
precision highp float;
varying float vProgress;
varying float vHopDelay;
varying float vIntensity;
varying float vSide;

uniform float uTime;
uniform float uNeuralOpacity;
uniform float uLastPulseTime;

void main() {
  float across = abs(vSide);
  // Crisp luminous fiber core + soft golden sheath
  float core = exp(-pow(across * 3.6, 2.0));
  float sheath = exp(-pow(across * 1.45, 2.0)) * 0.42;

  // Continuous rhythmic neural conduction gold wave
  float cycleSpeed = 0.62;
  float wavePos = fract(uTime * cycleSpeed - vHopDelay * 0.55);
  float distContinuous = abs(vProgress - wavePos);
  distContinuous = min(distContinuous, 1.0 - distContinuous);
  float continuousPacket = exp(-pow(distContinuous * 10.5, 2.0));

  // Triggered high-energy gold surge right after selecting a node or firing pulse
  float surgeAge = max(0.0, uTime - uLastPulseTime - vHopDelay * 0.48);
  float surgeHead = surgeAge * 1.15;
  float surgePacket = surgeAge < 1.8
    ? exp(-pow((vProgress - surgeHead) * 7.5, 2.0)) * exp(-surgeAge * 0.85) * 1.65
    : 0.0;

  // Fade tips cleanly near node centers
  float endFade = smoothstep(0.0, 0.07, vProgress) * smoothstep(1.0, 0.93, vProgress);

  vec3 amberGold = vec3(0.97, 0.68, 0.16);
  vec3 brightGold = vec3(1.0, 0.88, 0.46);
  vec3 whiteGold = vec3(1.0, 0.98, 0.86);

  float packetEnergy = clamp(continuousPacket * 0.95 + surgePacket, 0.0, 2.0);
  vec3 col = mix(amberGold, brightGold, core);
  col = mix(col, whiteGold, clamp(packetEnergy * 0.72, 0.0, 0.95));

  float alpha = (sheath * 0.34 + core * (0.36 + packetEnergy * 0.92)) * vIntensity * endFade * uNeuralOpacity;
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col * (0.9 + packetEnergy * 0.65), clamp(alpha, 0.0, 0.98));
}
`;

export const GPU_PARTICLES_VERTEX_SHADER = /* glsl */ `
attribute vec3 aPrevPatternPos;
attribute vec3 aPatternPos;
attribute vec3 aPrevPatternColor;
attribute vec3 aPatternColor;
attribute float aNodeIndex;
attribute vec4 aOrbitParams;  // (orbitRadius, orbitAngle, orbitSpeed, eccentricity)
attribute vec4 aVortexParams; // (vortexRadius, vortexAngle, vortexSpeed, fogSpread)
attribute vec4 aSeed;         // (baseSize, twinkleSpeed, twinklePhase, role)
attribute vec4 aEdgeParams;   // (edgeSlot, tPhase, flowSpeed, lateralJitter)

uniform float uTime;
uniform float uPixelRatio;
uniform float uAspect;
uniform float uZoom;
uniform float uPatternWeight;
uniform float uFogWeight;
uniform float uKnowledgeWeight;
uniform float uMorphProgress;
uniform float uVortexStrength;
uniform float uNeuralEnabled;
uniform float uNodeCount;
uniform float uEdgeCount;
uniform vec2 uPointer;
uniform float uLodSizeComp;   // LOD point-size compensation (1.0 at full 20,000 particle tier)

uniform vec4 uNodePos[24];    // (x, y, linkedWeight, highlight: 1=selected, 0.5=neighbor)
uniform vec3 uNodeColor[24];  // mastery RGB 0..1

uniform vec2 uEdgeStart[24];
uniform vec2 uEdgeCtrl[24];
uniform vec2 uEdgeEnd[24];
uniform vec2 uEdgeMeta[24];   // (phaseDelay, intensity)

uniform vec4 uPulses[4];      // (x, y, startTime, intensity)

varying vec3 vColor;
varying float vAlpha;
varying float vFogSoftness;
varying float vFlareStrength;

void fetchNode(int idx, out vec4 nPos, out vec3 nCol) {
  if (idx < 12) {
    if (idx < 6) {
      if (idx < 3) {
        if (idx == 0) { nPos = uNodePos[0]; nCol = uNodeColor[0]; }
        else if (idx == 1) { nPos = uNodePos[1]; nCol = uNodeColor[1]; }
        else { nPos = uNodePos[2]; nCol = uNodeColor[2]; }
      } else {
        if (idx == 3) { nPos = uNodePos[3]; nCol = uNodeColor[3]; }
        else if (idx == 4) { nPos = uNodePos[4]; nCol = uNodeColor[4]; }
        else { nPos = uNodePos[5]; nCol = uNodeColor[5]; }
      }
    } else {
      if (idx < 9) {
        if (idx == 6) { nPos = uNodePos[6]; nCol = uNodeColor[6]; }
        else if (idx == 7) { nPos = uNodePos[7]; nCol = uNodeColor[7]; }
        else { nPos = uNodePos[8]; nCol = uNodeColor[8]; }
      } else {
        if (idx == 9) { nPos = uNodePos[9]; nCol = uNodeColor[9]; }
        else if (idx == 10) { nPos = uNodePos[10]; nCol = uNodeColor[10]; }
        else { nPos = uNodePos[11]; nCol = uNodeColor[11]; }
      }
    }
  } else {
    if (idx < 18) {
      if (idx < 15) {
        if (idx == 12) { nPos = uNodePos[12]; nCol = uNodeColor[12]; }
        else if (idx == 13) { nPos = uNodePos[13]; nCol = uNodeColor[13]; }
        else { nPos = uNodePos[14]; nCol = uNodeColor[14]; }
      } else {
        if (idx == 15) { nPos = uNodePos[15]; nCol = uNodeColor[15]; }
        else if (idx == 16) { nPos = uNodePos[16]; nCol = uNodeColor[16]; }
        else { nPos = uNodePos[17]; nCol = uNodeColor[17]; }
      }
    } else {
      if (idx < 21) {
        if (idx == 18) { nPos = uNodePos[18]; nCol = uNodeColor[18]; }
        else if (idx == 19) { nPos = uNodePos[19]; nCol = uNodeColor[19]; }
        else { nPos = uNodePos[20]; nCol = uNodeColor[20]; }
      } else {
        if (idx == 21) { nPos = uNodePos[21]; nCol = uNodeColor[21]; }
        else if (idx == 22) { nPos = uNodePos[22]; nCol = uNodeColor[22]; }
        else { nPos = uNodePos[23]; nCol = uNodeColor[23]; }
      }
    }
  }
}

void fetchEdge(int idx, out vec2 eStart, out vec2 eCtrl, out vec2 eEnd, out vec2 eMeta) {
  eStart = uEdgeStart[0];
  eCtrl = uEdgeCtrl[0];
  eEnd = uEdgeEnd[0];
  eMeta = uEdgeMeta[0];
  for (int i = 0; i < 24; i++) {
    if (i == idx) {
      eStart = uEdgeStart[i];
      eCtrl = uEdgeCtrl[i];
      eEnd = uEdgeEnd[i];
      eMeta = uEdgeMeta[i];
      break;
    }
  }
}

void main() {
  float role = aSeed.w;
  float morphT = smoothstep(0.0, 1.0, uMorphProgress);

  // 1. Customizable Stardust Pattern target (Far View) with smooth GPU morphing
  vec3 patPos = mix(aPrevPatternPos, aPatternPos, morphT);
  vec3 patCol = mix(aPrevPatternColor, aPatternColor, morphT);

  float breath = 1.0 + sin(uTime * 0.65) * 0.014;
  float farScale = clamp(0.88 + (uZoom - 0.35) * 0.32, 0.84, 1.24) * breath;
  vec2 farXY = patPos.xy * farScale;
  farXY.x += cos(uTime * 0.85 + aSeed.z) * 0.0045 * (1.0 - uPatternWeight * 0.35);
  farXY.y += sin(uTime * 0.78 + aSeed.z) * 0.0045 * (1.0 - uPatternWeight * 0.35);

  // 2. Nebula Vortex spiral dust position
  float vAngle = aVortexParams.y + uTime * aVortexParams.z * (0.42 + uFogWeight * 0.72) * uVortexStrength;
  float vRad = aVortexParams.x * (0.86 + uFogWeight * 0.28);
  vec2 vortexXY = vec2(cos(vAngle) * vRad / max(uAspect, 0.65), sin(vAngle) * vRad * 0.82);

  // 3. Individual Knowledge Particle orbiting its assigned knowledge node (Near View)
  int nodeIdx = int(clamp(floor(aNodeIndex + 0.5), 0.0, max(0.0, uNodeCount - 1.0)));
  vec4 nodePosData;
  vec3 nodeMasteryCol;
  fetchNode(nodeIdx, nodePosData, nodeMasteryCol);

  float isSelectedNode = step(0.85, nodePosData.w);
  float isPathNeighbor = step(0.35, nodePosData.w);
  float orbitTheta = aOrbitParams.y + uTime * aOrbitParams.z;
  float zoomOrbitScale = 0.70 + min(uZoom, 2.2) * 0.38;
  float selectedBoost = mix(1.0, 1.26, isSelectedNode);
  float rOrbit = aOrbitParams.x * zoomOrbitScale * selectedBoost;
  vec2 orbitOffset = vec2(
    cos(orbitTheta) * rOrbit / max(uAspect, 0.55),
    sin(orbitTheta) * rOrbit * aOrbitParams.w
  );
  vec2 nearXY = uNodeCount > 0.5 ? (nodePosData.xy + orbitOffset) : farXY;

  // 4. Blend Far Pattern -> Fog Vortex Dispersion -> Near Knowledge Particles
  float blendDenom = uPatternWeight + uKnowledgeWeight;
  vec2 baseXY = blendDenom > 0.001
    ? (farXY * uPatternWeight + nearXY * uKnowledgeWeight) / blendDenom
    : mix(farXY, nearXY, 0.5);

  // Vortex curl dispersion peaking in the Zoom Fog corridor
  float fogSwirlAngle = aVortexParams.y + uTime * (0.52 + aVortexParams.z * 0.95) * (0.4 + 0.6 * uVortexStrength);
  vec2 fogOffset = vec2(
    cos(fogSwirlAngle) / max(uAspect, 0.55),
    sin(fogSwirlAngle)
  ) * aVortexParams.w * uFogWeight;

  vec2 finalXY = baseXY + fogOffset;
  vec3 finalColor = mix(patCol, nodeMasteryCol, uKnowledgeWeight);
  float sizeBoost = 1.0;
  float alphaBoost = 1.0;

  // Role 1: Nebula Vortex spiral gas stardust
  if (role > 0.5 && role < 1.5) {
    float vortexBlend = (0.58 + 0.35 * uFogWeight) * uVortexStrength;
    finalXY = mix(finalXY, vortexXY, vortexBlend);
    vec3 vortexTint = mix(vec3(0.22, 0.74, 0.97), vec3(0.51, 0.55, 0.98), fract(aSeed.z * 0.318));
    finalColor = mix(finalColor, vortexTint, 0.55 * uVortexStrength);
    alphaBoost *= (0.45 + 0.45 * uFogWeight) * (0.35 + 0.65 * uVortexStrength);
  }

  // Role 2: Neural Conduction Gold Path carrier particles
  if (role > 1.5 && uNeuralEnabled > 0.5 && uEdgeCount > 0.5) {
    int edgeSlot = int(mod(floor(aEdgeParams.x + 0.5), uEdgeCount));
    vec2 eStart;
    vec2 eCtrl;
    vec2 eEnd;
    vec2 eMeta;
    fetchEdge(edgeSlot, eStart, eCtrl, eEnd, eMeta);

    float t = fract(aEdgeParams.y + uTime * aEdgeParams.z - eMeta.x * 0.35);
    float omt = 1.0 - t;
    vec2 bezPos = omt * omt * eStart + 2.0 * omt * t * eCtrl + t * t * eEnd;
    vec2 tang = 2.0 * omt * (eCtrl - eStart) + 2.0 * t * (eEnd - eCtrl);
    float tLen = max(length(tang), 0.0001);
    vec2 perp = vec2(-tang.y, tang.x) / tLen;
    vec2 neuralXY = bezPos + perp * aEdgeParams.w;

    // In Far View, neural carriers help form the customizable pattern; in Fog/Near View they blaze along gold paths
    float conduitMix = smoothstep(0.12, 0.75, uKnowledgeWeight + uFogWeight * 0.65);
    finalXY = mix(finalXY, neuralXY, conduitMix);

    vec3 goldCore = mix(vec3(0.99, 0.76, 0.22), vec3(1.0, 0.95, 0.72), smoothstep(0.45, 0.98, sin(t * 3.14159)));
    finalColor = mix(finalColor, goldCore, conduitMix);
    sizeBoost = mix(1.0, 1.38 + 0.42 * eMeta.y, conduitMix);
    alphaBoost = mix(1.0, 1.25 * eMeta.y, conduitMix);
  }

  // Subtle depth parallax from pointer movement
  float depthLayer = 0.35 + fract(aSeed.z * 1.73) * 0.65;
  finalXY += uPointer * 0.028 * depthLayer;

  // 5. Real-time Pulse Diffusion Wave interaction across all 20,000 GPU particles
  float pulseFlash = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 pulse = uPulses[i];
    float age = uTime - pulse.z;
    if (age > 0.0 && age < 3.4 && pulse.w > 0.01) {
      vec2 diff = finalXY - pulse.xy;
      vec2 diffAspect = vec2(diff.x * uAspect, diff.y);
      float dist = length(diffAspect);
      float waveRadius = age * 0.68;
      float band = exp(-pow((dist - waveRadius) / (0.045 + age * 0.022), 2.0));
      float decay = exp(-age * 1.05) * pulse.w;
      float impulse = band * decay;

      // Radial outward ripple displacement
      if (dist > 0.001) {
        vec2 pushDir = normalize(diff);
        finalXY += pushDir * impulse * 0.028;
      }
      pulseFlash += impulse;
    }
  }

  // Apply golden-cyan bioluminescent flash when pulse wave sweeps across a particle
  pulseFlash = clamp(pulseFlash, 0.0, 1.6);
  vec3 pulseTint = mix(vec3(1.0, 0.85, 0.38), vec3(0.55, 0.94, 1.0), 0.35);
  finalColor = mix(finalColor, pulseTint, clamp(pulseFlash * 0.78, 0.0, 0.92));

  // Highlight particles orbiting selected node or neural conduction neighbors
  if (isSelectedNode > 0.5 && uKnowledgeWeight > 0.35) {
    finalColor = mix(finalColor, vec3(1.0, 0.92, 0.68), 0.24 * uKnowledgeWeight);
    sizeBoost *= 1.0 + 0.26 * uKnowledgeWeight;
  } else if (isPathNeighbor > 0.5 && uKnowledgeWeight > 0.35 && uNeuralEnabled > 0.5) {
    finalColor = mix(finalColor, vec3(0.99, 0.82, 0.42), 0.16 * uKnowledgeWeight);
  }

  // Twinkle modulation
  float twinkle = 0.70 + 0.30 * sin(uTime * aSeed.y + aSeed.z);

  // Point size scales cleanly for Far stardust -> Soft Fog Bokeh -> Crisp Knowledge Particles
  float stageSizeScale =
    uPatternWeight * 0.92 +
    uFogWeight * 1.55 +
    uKnowledgeWeight * 0.88;
  float lodComp = max(1.0, uLodSizeComp);
  float pointSize = aSeed.x * max(0.70, stageSizeScale) * sizeBoost * (1.0 + pulseFlash * 0.65) * uPixelRatio * lodComp;
  gl_PointSize = clamp(pointSize, 1.15 * uPixelRatio, 9.5 * uPixelRatio * lodComp);

  float baseAlpha = (0.28 + uPatternWeight * 0.50 + uKnowledgeWeight * (0.42 + isSelectedNode * 0.24) + uFogWeight * 0.22);
  vColor = finalColor * (0.95 + pulseFlash * 0.55);
  vAlpha = clamp((baseAlpha * twinkle * alphaBoost) + pulseFlash * 0.48, 0.05, 0.98);
  vFogSoftness = clamp(uFogWeight * 0.88 + (role > 0.5 && role < 1.5 ? 0.25 : 0.0), 0.0, 1.0);
  vFlareStrength = step(0.91, fract(aSeed.z * 7.13)) * (1.0 - uFogWeight * 0.75);

  gl_Position = vec4(finalXY, patPos.z * 0.1, 1.0);
}
`;

export const GPU_PARTICLES_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

varying vec3 vColor;
varying float vAlpha;
varying float vFogSoftness;
varying float vFlareStrength;

void main() {
  vec2 uv = gl_PointCoord - vec2(0.5);
  float dist = length(uv);
  if (dist > 0.5) discard;

  // Sharp luminous star core in Far/Near view, soft glowing bokeh halo in Zoom Fog
  float sharpness = mix(5.8, 2.2, vFogSoftness);
  float core = exp(-dist * dist * sharpness * 4.2);
  float halo = smoothstep(0.5, 0.0, dist) * mix(0.32, 0.72, vFogSoftness);

  // Subtle 4-point mingyue specular cross flare on bright hero stardust
  float flare = 0.0;
  if (vFlareStrength > 0.1) {
    float crossH = exp(-abs(uv.y) * 28.0) * smoothstep(0.48, 0.0, abs(uv.x));
    float crossV = exp(-abs(uv.x) * 28.0) * smoothstep(0.48, 0.0, abs(uv.y));
    flare = (crossH + crossV) * 0.48 * vFlareStrength;
  }

  float intensity = core + halo + flare;
  vec3 outColor = vColor * (0.78 + core * 0.75) + vec3(0.95, 0.98, 1.0) * (core * 0.35 + flare * 0.5);
  float alpha = clamp(intensity * vAlpha, 0.0, 1.0);
  if (alpha < 0.01) discard;

  gl_FragColor = vec4(outColor, alpha);
}
`;
