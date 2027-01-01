import type { MasteryStatus } from '../types/domain';

export type NebulaPatternMode = 'preset' | 'text' | 'image';

export type NebulaPresetShape = 'galaxy' | 'infinity' | 'orbit' | 'heart' | 'star' | 'dna' | 'moon';

/** Optional placement for preset patterns (e.g. off-center, aspect-correct homepage backdrop) */
export interface PresetPlacementOptions {
  /** Canvas width / height. Circular shapes stay round when provided (default 1 = no correction). */
  aspect?: number;
  /** Normalized pattern center (default 0.5, 0.5) */
  centerX?: number;
  centerY?: number;
  /** Uniform scale around the center (default 1) */
  scale?: number;
}

export type NebulaZoomStage = 'far' | 'fog' | 'near';

export type NebulaImageInvertMode = 'auto' | 'dark' | 'light';

export interface NebulaPatternPoint {
  /** Normalized horizontal coordinate in [0, 1] */
  x: number;
  /** Normalized vertical coordinate in [0, 1] */
  y: number;
  /** Visual brightness/density weight in (0, 1] */
  weight: number;
  /** Optional sampled RGB color (used in custom image mode when preserving colors) */
  rgb?: readonly [number, number, number];
}

export interface NebulaPatternConfig {
  mode: NebulaPatternMode;
  preset: NebulaPresetShape;
  text: string;
  imageDataUrl: string | null;
  imageName: string | null;
  imageThreshold: number;
  imageInvert: NebulaImageInvertMode;
  useImageColors: boolean;
}

export interface NebulaZoomState {
  zoom: number;
  stage: NebulaZoomStage;
  /** 1 at far view (tight customizable pattern), fades to 0 as zoom enters near view */
  patternWeight: number;
  /** Peaks around mid-zoom (particle fog dispersion & bokeh mist) */
  fogWeight: number;
  /** 0 at far view, rises to 1 at near view (individual knowledge particles around nodes) */
  knowledgeWeight: number;
  /** Smooth ECharts canvas opacity from embedded far anchors to crisp full graph */
  graphOpacity: number;
  /** Whether individual knowledge node labels should be emphasized */
  showNodeLabels: boolean;
  /** Human-readable Chinese label for current zoom stage */
  stageLabel: string;
  /** Brief telemetry hint for current zoom stage */
  stageHint: string;
}

export interface KnowledgeParticleAnchor {
  id: string;
  /** Normalized horizontal position in [0, 1] inside the graph canvas */
  x: number;
  /** Normalized vertical position in [0, 1] inside the graph canvas */
  y: number;
  status: MasteryStatus;
  linkedProblemCount: number;
  isSelected?: boolean;
}

export interface KnowledgeParticleAssignment {
  ownerNodeId: string;
  ownerIndex: number;
  orbitRadius: number;
  orbitAngle: number;
  orbitSpeed: number;
  orbitEccentricity: number;
  fogAngle: number;
  fogSpread: number;
  fogDepth: number;
  knowledgeRgb: readonly [number, number, number];
}

export interface SampleImageDataOptions {
  threshold?: number;
  invert?: NebulaImageInvertMode;
  preserveColors?: boolean;
  seed?: number;
  padding?: number;
}

export interface SampleImageDataResult {
  points: NebulaPatternPoint[];
  detectedLightBackground: boolean;
  activePixelCount: number;
  usedFallback: boolean;
}

export const NEBULA_PATTERN_STORAGE_KEY = 'cosmo-3-nebula-pattern-v1';

/** Default GPU particle count for the Three.js WebGL Knowledge Graph nebula */
export const NEBULA_GPU_PARTICLE_COUNT = 20_000;

/** Maximum supported pattern point count for high-density GPU stardust */
export const MAX_NEBULA_PATTERN_POINTS = 25_000;

export const NEBULA_ZOOM_LIMITS = {
  min: 0.35,
  max: 2.4,
  farPreset: 0.48,
  fogPreset: 0.88,
  nearPreset: 1.42,
} as const;

export const NEBULA_PRESET_META: ReadonlyArray<{
  id: NebulaPresetShape;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  { id: 'galaxy', label: '旋涡星系', shortLabel: '星系', description: '三臂对数螺旋星云' },
  { id: 'infinity', label: '莫比乌斯 ∞', shortLabel: '无穷 ∞', description: '数学无穷双纽线星环' },
  { id: 'orbit', label: '行星轨道', shortLabel: '轨道', description: 'COSMO 核星与倾角光环' },
  { id: 'star', label: '八芒星罗盘', shortLabel: '星芒', description: '深空天球星芒阵' },
  { id: 'heart', label: '星云之心', shortLabel: '星心', description: '参数心形粒子星雾' },
  { id: 'dna', label: '双螺旋波', shortLabel: '双螺旋', description: '知识链双螺旋结构' },
  { id: 'moon', label: '明月星辉', shortLabel: '明月', description: 'MINGYUE 明月弦光、月晕与祥云星雾' },
];

export const NEBULA_TEXT_SUGGESTIONS: ReadonlyArray<string> = [
  'COSMO',
  'MATH',
  '∑ π ∞',
  '星图',
  '明月',
];

export const DEFAULT_NEBULA_PATTERN_CONFIG: NebulaPatternConfig = {
  mode: 'preset',
  preset: 'galaxy',
  text: 'COSMO',
  imageDataUrl: null,
  imageName: null,
  imageThreshold: 0.34,
  imageInvert: 'auto',
  useImageColors: true,
};

export const MASTERY_PARTICLE_RGB: Record<MasteryStatus, readonly [number, number, number]> = {
  mastered: [71, 213, 192],      // #47d5c0 aurora teal
  consolidating: [56, 189, 248], // #38bdf8 nebula cyan
  learning: [245, 176, 65],      // #f5b041 warm amber
  unassessed: [165, 200, 224],   // #a5c8e0 ice silver
};

/** Deterministic mulberry32 PRNG */
export function createPatternRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 === edge0) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Compute continuous multi-scale semantic zoom weights:
 *   Far View (zoom < 0.72)  -> Nebula particles coalesce into the customizable pattern
 *   Fog View (0.72..1.12)   -> Volumetric particle fog dispersion & fluid migration
 *   Near View (zoom >= 1.12)-> Individual crisp knowledge particles orbiting each knowledge node
 */
export function computeNebulaZoomState(rawZoom: number): NebulaZoomState {
  const zoom = clamp(
    Number.isFinite(rawZoom) ? rawZoom : NEBULA_ZOOM_LIMITS.farPreset,
    NEBULA_ZOOM_LIMITS.min,
    NEBULA_ZOOM_LIMITS.max
  );

  // Pattern stays tight in far view and dissolves smoothly across fog range
  const patternWeight = 1 - smoothstep(0.56, 1.06, zoom);

  // Knowledge particles emerge smoothly after fog onset and lock in at near view
  const knowledgeWeight = smoothstep(0.72, 1.26, zoom);

  // Particle fog peaks right in the transition corridor (~0.88)
  const fogRise = smoothstep(0.52, 0.86, zoom);
  const fogFall = 1 - smoothstep(0.92, 1.34, zoom);
  const fogWeight = clamp(fogRise * fogFall * 1.18, 0, 1);

  // ECharts nodes remain subtly visible in far view (embedded constellation anchors)
  // and reach full crystal clarity in near view
  const graphOpacity = Number(
    (0.36 + 0.64 * smoothstep(0.58, 1.18, zoom)).toFixed(3)
  );
  const showNodeLabels = zoom >= 0.94;

  let stage: NebulaZoomStage;
  let stageLabel: string;
  let stageHint: string;

  if (zoom < 0.72) {
    stage = 'far';
    stageLabel = '远景星云图案';
    stageHint = '星云粒子聚合成定制图案 · 放大穿过粒子雾进入知识点';
  } else if (zoom < 1.12) {
    stage = 'fog';
    stageLabel = '粒子雾过渡';
    stageHint = '星云图案散化为粒子雾，正在向各知识节点聚集';
  } else {
    stage = 'near';
    stageLabel = '微观知识粒子';
    stageHint = '已解析为独立知识粒子与拓扑节点 · 点击节点溯源错题';
  }

  return {
    zoom,
    stage,
    patternWeight: Number(patternWeight.toFixed(4)),
    fogWeight: Number(fogWeight.toFixed(4)),
    knowledgeWeight: Number(knowledgeWeight.toFixed(4)),
    graphOpacity,
    showNodeLabels,
    stageLabel,
    stageHint,
  };
}

/**
 * Generate deterministic normalized [0, 1] nebula pattern points for built-in mathematical shapes.
 */
export function generatePresetPatternPoints(
  preset: NebulaPresetShape,
  count = 540,
  seed = 0x5c3a91,
  placement?: PresetPlacementOptions
): NebulaPatternPoint[] {
  const safeCount = Math.max(48, Math.min(MAX_NEBULA_PATTERN_POINTS, Math.round(count)));
  const rand = createPatternRng(seed + preset.length * 997);
  const points: NebulaPatternPoint[] = new Array(safeCount);

  for (let i = 0; i < safeCount; i++) {
    const t = i / safeCount;
    let x = 0.5;
    let y = 0.5;
    let weight = 0.75;

    if (preset === 'galaxy') {
      // 3-arm logarithmic spiral galaxy with luminous central core bar
      if (i < safeCount * 0.18) {
        const angle = rand() * Math.PI * 2;
        const r = Math.pow(rand(), 0.65) * 0.095;
        x = 0.5 + Math.cos(angle) * r * 1.18;
        y = 0.5 + Math.sin(angle) * r * 0.78;
        weight = 0.85 + rand() * 0.15;
      } else {
        const arms = 3;
        const armIdx = i % arms;
        const radius = Math.pow(rand(), 0.68) * 0.39 + 0.03;
        const swirl = radius * 6.4;
        const spread = (rand() - 0.5) * (0.045 + radius * 0.16);
        const angle = (armIdx * Math.PI * 2) / arms + swirl + spread * 2.4;
        const tilt = -0.26;
        const localX = Math.cos(angle) * radius * 1.12;
        const localY = Math.sin(angle) * radius * 0.72;
        x = 0.5 + localX * Math.cos(tilt) - localY * Math.sin(tilt) + (rand() - 0.5) * 0.022;
        y = 0.5 + localX * Math.sin(tilt) + localY * Math.cos(tilt) + (rand() - 0.5) * 0.022;
        weight = clamp(1.02 - radius * 1.45 + rand() * 0.2, 0.32, 1);
      }
    } else if (preset === 'infinity') {
      // Lemniscate of Bernoulli (∞) with volumetric ribbon thickness
      const theta = t * Math.PI * 2 + (rand() - 0.5) * 0.08;
      const denom = 1 + Math.sin(theta) * Math.sin(theta);
      const scale = 0.38;
      const lx = (scale * Math.cos(theta)) / denom;
      const ly = (scale * Math.sin(theta) * Math.cos(theta)) / denom;
      const thickness = (rand() - 0.5) * 0.048;
      const normalAngle = theta + Math.PI * 0.5;
      x = 0.5 + lx + Math.cos(normalAngle) * thickness * 0.85;
      y = 0.5 + ly * 1.32 + Math.sin(normalAngle) * thickness * 0.85;
      weight = clamp(0.68 + (1 - Math.abs(thickness) / 0.03) * 0.32, 0.35, 1);
    } else if (preset === 'orbit') {
      // Cosmo celestial planet sphere + tilted double orbital rings
      if (i < safeCount * 0.44) {
        const angle = rand() * Math.PI * 2;
        const r = Math.sqrt(rand()) * 0.165;
        x = 0.5 + Math.cos(angle) * r;
        y = 0.5 + Math.sin(angle) * r * 1.04;
        // Highlight limb + bright core
        weight = clamp(0.55 + (1 - r / 0.18) * 0.45, 0.4, 1);
      } else {
        const isOuter = i % 3 === 0;
        const angle = rand() * Math.PI * 2;
        const rx = isOuter ? 0.39 : 0.31;
        const ry = isOuter ? 0.145 : 0.105;
        const jitter = (rand() - 0.5) * 0.022;
        const lx = Math.cos(angle) * (rx + jitter);
        const ly = Math.sin(angle) * (ry + jitter * 0.7);
        const tilt = -0.34;
        x = 0.5 + lx * Math.cos(tilt) - ly * Math.sin(tilt);
        y = 0.5 + lx * Math.sin(tilt) + ly * Math.cos(tilt);
        weight = isOuter ? 0.65 + rand() * 0.25 : 0.8 + rand() * 0.2;
      }
    } else if (preset === 'heart') {
      // Parametric cosmic heart curve with luminous rim + soft interior mist
      const theta = rand() * Math.PI * 2;
      const fillRatio = i < safeCount * 0.62 ? 0.92 + rand() * 0.12 : Math.sqrt(rand()) * 0.92;
      const hx = 16 * Math.pow(Math.sin(theta), 3);
      const hy = -(
        13 * Math.cos(theta) -
        5 * Math.cos(2 * theta) -
        2 * Math.cos(3 * theta) -
        Math.cos(4 * theta)
      );
      x = 0.5 + (hx / 42) * fillRatio + (rand() - 0.5) * 0.016;
      y = 0.48 + (hy / 38) * fillRatio + (rand() - 0.5) * 0.016;
      weight = fillRatio > 0.85 ? 0.82 + rand() * 0.18 : 0.48 + rand() * 0.35;
    } else if (preset === 'star') {
      // 8-point astrolabe celestial star with inner ring
      const pointsCount = 8;
      if (i < safeCount * 0.18) {
        const angle = rand() * Math.PI * 2;
        const r = 0.12 + (rand() - 0.5) * 0.022;
        x = 0.5 + Math.cos(angle) * r;
        y = 0.5 + Math.sin(angle) * r;
        weight = 0.8 + rand() * 0.2;
      } else {
        const rayIdx = i % pointsCount;
        const baseAngle = (rayIdx * Math.PI * 2) / pointsCount - Math.PI / 2;
        const isMajor = rayIdx % 2 === 0;
        const maxLen = isMajor ? 0.39 : 0.25;
        const dist = Math.pow(rand(), 0.72) * maxLen;
        const widthSpread = (1 - dist / (maxLen + 0.04)) * 0.042;
        const perp = (rand() - 0.5) * widthSpread;
        x = 0.5 + Math.cos(baseAngle) * dist - Math.sin(baseAngle) * perp;
        y = 0.5 + Math.sin(baseAngle) * dist + Math.cos(baseAngle) * perp;
        weight = clamp(1.0 - (dist / maxLen) * 0.45, 0.45, 1);
      }
    } else if (preset === 'moon') {
      const moon = sampleMingyueMoonPoint(i / safeCount, rand);
      x = moon.x;
      y = moon.y;
      weight = moon.weight;
    } else {
      // 'dna': Tilted double helix with connecting base-pair rungs
      const u = rand();
      const s = (u - 0.5) * 0.74;
      const phase = u * Math.PI * 3.4;
      const amp = 0.145;
      let lx = s;
      let ly = 0;
      if (i % 5 === 0) {
        // Connecting rung between strand A and strand B
        const rungIdx = Math.floor(u * 14);
        const rungU = (rungIdx + 0.5) / 14;
        const rungPhase = rungU * Math.PI * 3.4;
        const yA = Math.sin(rungPhase) * amp;
        const yB = Math.sin(rungPhase + Math.PI) * amp;
        const interp = rand();
        lx = (rungU - 0.5) * 0.74;
        ly = yA + (yB - yA) * interp;
        weight = 0.58 + rand() * 0.25;
      } else {
        const strand = i % 2 === 0 ? 0 : Math.PI;
        lx = s + (rand() - 0.5) * 0.018;
        ly = Math.sin(phase + strand) * amp + (rand() - 0.5) * 0.024;
        weight = 0.74 + 0.26 * ((Math.cos(phase + strand) + 1) * 0.5);
      }
      const tilt = -0.28;
      x = 0.5 + lx * Math.cos(tilt) - ly * Math.sin(tilt);
      y = 0.5 + lx * Math.sin(tilt) + ly * Math.cos(tilt);
    }

    if (placement) {
      const aspect = placement.aspect && placement.aspect > 0 ? placement.aspect : 1;
      const scale = placement.scale ?? 1;
      x = (placement.centerX ?? 0.5) + ((x - 0.5) * scale) / aspect;
      y = (placement.centerY ?? 0.5) + (y - 0.5) * scale;
    }

    const lo = placement ? 0.01 : 0.06;
    const hi = placement ? 0.99 : 0.94;
    points[i] = {
      x: clamp(x, lo, hi),
      y: clamp(y, lo, hi),
      weight: clamp(weight, 0.25, 1),
    };
  }

  return points;
}

/** MINGYUE moon geometry in normalized pattern space (center, radius, shadow disc offset). */
export const MINGYUE_MOON_GEOMETRY = {
  cx: 0.5,
  cy: 0.46,
  radius: 0.2,
  shadowDx: 0.095,
  shadowDy: -0.045,
  shadowRadius: 0.188,
} as const;

/**
 * 明月 MINGYUE preset: luminous crescent limb + faint earthshine disc + 月晕 halo,
 * drifting 祥云 cloud wisps beneath, and sparse twinkling stars.
 * `t` in [0, 1) selects the particle population for deterministic proportions.
 */
function sampleMingyueMoonPoint(
  t: number,
  rand: () => number
): { x: number; y: number; weight: number } {
  const { cx, cy, radius, shadowDx, shadowDy, shadowRadius } = MINGYUE_MOON_GEOMETRY;

  if (t < 0.5) {
    // Bright crescent: inside the moon disc but outside the offset shadow disc
    for (let attempt = 0; attempt < 40; attempt++) {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * radius;
      const lx = Math.cos(a) * r;
      const ly = Math.sin(a) * r;
      const sx = lx - shadowDx;
      const sy = ly - shadowDy;
      const shadowDist = Math.sqrt(sx * sx + sy * sy);
      if (shadowDist > shadowRadius) {
        // Brightest along the outer limb, softer toward the terminator
        const limb = r / radius;
        const terminator = clamp((shadowDist - shadowRadius) / 0.06, 0, 1);
        return { x: cx + lx, y: cy + ly, weight: 0.62 + 0.24 * limb + 0.14 * terminator };
      }
    }
    // Fallback: outer-left limb arc (always lit)
    const a = Math.PI * (0.6 + rand() * 0.8);
    return { x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius, weight: 0.9 };
  }

  if (t < 0.58) {
    // Earthshine: faint ashen glow filling the whole disc (subtle full-moon silhouette)
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * radius * 0.98;
    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, weight: 0.26 + rand() * 0.12 };
  }

  if (t < 0.76) {
    // 月晕 lunar halo: soft gaussian-ish ring plus a thin crisp outer circle
    const a = rand() * Math.PI * 2;
    const crisp = rand() < 0.3;
    const r = crisp
      ? radius * 1.62 + (rand() - 0.5) * 0.008
      : radius * (1.08 + Math.pow(rand(), 1.6) * 0.62);
    return {
      x: cx + Math.cos(a) * r,
      y: cy + Math.sin(a) * r,
      weight: crisp ? 0.5 + rand() * 0.2 : clamp(0.62 - (r / radius - 1.08) * 0.6, 0.26, 0.62),
    };
  }

  if (t < 0.9) {
    // 祥云 cloud wisps: three layered sinusoidal bands drifting beneath the moon
    const band = Math.floor(rand() * 3);
    const u = rand();
    const span = 0.5 - band * 0.08;
    const lx = (u - 0.5) * span + (band - 1) * 0.07;
    const baseY = cy + radius * (0.72 + band * 0.32);
    const wave = Math.sin(u * Math.PI * (3 + band) + band * 1.3) * 0.018;
    const thickness = (rand() - 0.5) * 0.02 * (1 - Math.abs(u - 0.5) * 1.4);
    const edgeFade = 1 - Math.pow(Math.abs(u - 0.5) * 2, 2);
    return { x: cx + lx, y: baseY + wave + thickness, weight: 0.32 + 0.4 * edgeFade };
  }

  // Sparse star field with occasional bright sparkles
  const sparkle = rand() < 0.16;
  return {
    x: 0.08 + rand() * 0.84,
    y: 0.08 + rand() * 0.84,
    weight: sparkle ? 0.85 + rand() * 0.15 : 0.28 + rand() * 0.24,
  };
}

/** Lift dark/low-saturation RGB into luminous cosmic nebula colors */
function liftCosmicRgb(r: number, g: number, b: number): readonly [number, number, number] {
  const maxC = Math.max(r, g, b);
  if (maxC < 40) {
    return [186, 230, 253];
  }
  const boost = maxC < 175 ? 175 / maxC : 1;
  return [
    Math.min(255, Math.round(r * boost * 0.92 + 20)),
    Math.min(255, Math.round(g * boost * 0.92 + 20)),
    Math.min(255, Math.round(b * boost * 0.92 + 24)),
  ];
}

/**
 * Pure pixel-buffer sampler for custom text and custom uploaded images.
 * Works directly on RGBA Uint8ClampedArray (fully testable in Node/Vitest without DOM canvas).
 */
export function samplePointsFromImageData(
  data: Uint8ClampedArray | ReadonlyArray<number>,
  width: number,
  height: number,
  targetCount = 540,
  options: SampleImageDataOptions = {}
): SampleImageDataResult {
  const safeW = Math.max(1, Math.floor(width));
  const safeH = Math.max(1, Math.floor(height));
  const safeCount = Math.max(48, Math.min(MAX_NEBULA_PATTERN_POINTS, Math.round(targetCount)));
  const threshold = clamp(options.threshold ?? 0.32, 0.05, 0.92);
  const invertMode = options.invert ?? 'auto';
  const preserveColors = options.preserveColors ?? false;
  const padding = clamp(options.padding ?? 0.1, 0.04, 0.22);
  const rand = createPatternRng(options.seed ?? 0x91d4a7);

  // 1. Inspect border pixels to auto-detect bright/opaque backgrounds (e.g., dark logo on white paper)
  let borderCount = 0;
  let borderAlphaSum = 0;
  let borderLumaSum = 0;
  const borderStep = Math.max(1, Math.floor(Math.min(safeW, safeH) / 16));

  const inspectBorderPixel = (px: number, py: number) => {
    const idx = (py * safeW + px) * 4;
    if (idx + 3 >= data.length) return;
    const r = data[idx] / 255;
    const g = data[idx + 1] / 255;
    const b = data[idx + 2] / 255;
    const a = data[idx + 3] / 255;
    borderAlphaSum += a;
    borderLumaSum += (0.299 * r + 0.587 * g + 0.114 * b) * a;
    borderCount += 1;
  };

  for (let x = 0; x < safeW; x += borderStep) {
    inspectBorderPixel(x, 0);
    inspectBorderPixel(x, safeH - 1);
  }
  for (let y = 0; y < safeH; y += borderStep) {
    inspectBorderPixel(0, y);
    inspectBorderPixel(safeW - 1, y);
  }

  const avgBorderAlpha = borderCount > 0 ? borderAlphaSum / borderCount : 0;
  const avgBorderLuma = borderCount > 0 ? borderLumaSum / borderCount : 0;
  const detectedLightBackground = avgBorderAlpha > 0.65 && avgBorderLuma > 0.62;

  const sampleDarkForeground =
    invertMode === 'dark' || (invertMode === 'auto' && detectedLightBackground);

  // 2. Scan pixels and collect active foreground candidates
  interface PixelCandidate {
    x: number;
    y: number;
    score: number;
    rgb?: readonly [number, number, number];
  }

  const candidates: PixelCandidate[] = [];
  let minX = safeW;
  let maxX = 0;
  let minY = safeH;
  let maxY = 0;

  // Subsample large buffers lightly to keep processing < 4ms
  const stride = safeW * safeH > 90_000 ? 2 : 1;

  for (let y = 0; y < safeH; y += stride) {
    for (let x = 0; x < safeW; x += stride) {
      const idx = (y * safeW + x) * 4;
      if (idx + 3 >= data.length) continue;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3] / 255;
      if (a < 0.14) continue;

      const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const score = sampleDarkForeground ? (1 - luma) * a : luma * a;

      if (score >= threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        candidates.push({
          x,
          y,
          score,
          rgb: preserveColors ? liftCosmicRgb(r, g, b) : undefined,
        });
      }
    }
  }

  if (candidates.length === 0) {
    return {
      points: generatePresetPatternPoints('galaxy', safeCount),
      detectedLightBackground,
      activePixelCount: 0,
      usedFallback: true,
    };
  }

  // 3. Deterministic Fisher-Yates shuffle on index slice for uniform spatial sampling
  const bboxW = Math.max(1, maxX - minX + 1);
  const bboxH = Math.max(1, maxY - minY + 1);
  const span = 1 - padding * 2;
  const aspect = bboxW / bboxH;

  let drawW = span;
  let drawH = span;
  if (aspect > 1) {
    drawH = span / aspect;
  } else {
    drawW = span * aspect;
  }
  // Keep very wide text/images visually prominent (cap vertical compression gracefully)
  if (drawH < span * 0.34) {
    drawH = span * 0.34;
  }
  const offsetX = (1 - drawW) * 0.5;
  const offsetY = (1 - drawH) * 0.5;

  // Pick evenly stratified indices across candidates so every glyph/region gets balanced coverage
  const points: NebulaPatternPoint[] = new Array(safeCount);
  const totalCandidates = candidates.length;
  const step = totalCandidates / safeCount;
  const jitterX = (stride / bboxW) * drawW * 0.6;
  const jitterY = (stride / bboxH) * drawH * 0.6;

  for (let i = 0; i < safeCount; i++) {
    const baseIdx = Math.floor(i * step + rand() * Math.max(1, step));
    const picked = candidates[baseIdx % totalCandidates];
    const normX = offsetX + ((picked.x - minX) / bboxW) * drawW + (rand() - 0.5) * jitterX;
    const normY = offsetY + ((picked.y - minY) / bboxH) * drawH + (rand() - 0.5) * jitterY;

    points[i] = {
      x: clamp(normX, 0.05, 0.95),
      y: clamp(normY, 0.05, 0.95),
      weight: clamp(0.42 + picked.score * 0.58, 0.3, 1),
      rgb: picked.rgb,
    };
  }

  return {
    points,
    detectedLightBackground,
    activePixelCount: totalCandidates,
    usedFallback: false,
  };
}

/**
 * Render custom user text (English, Math symbols, Chinese) onto an offscreen canvas
 * and sample its glyph silhouette into normalized nebula particle points.
 */
export function sampleTextPatternPoints(
  rawText: string,
  targetCount = 540
): SampleImageDataResult {
  const text = rawText.trim().slice(0, 18);
  if (!text || typeof document === 'undefined') {
    return {
      points: generatePresetPatternPoints('galaxy', targetCount),
      detectedLightBackground: false,
      activePixelCount: 0,
      usedFallback: true,
    };
  }

  const canvas = document.createElement('canvas');
  const width = 480;
  const height = 220;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      points: generatePresetPatternPoints('galaxy', targetCount),
      detectedLightBackground: false,
      activePixelCount: 0,
      usedFallback: true,
    };
  }

  ctx.clearRect(0, 0, width, height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Fit font size dynamically so both 1-char symbols ("π") and longer labels ("COSMO 3.0") stay crisp
  let fontSize = 136;
  const fontFamily = '"Space Grotesk", "Inter", "Noto Sans SC", "PingFang SC", system-ui, sans-serif';
  while (fontSize > 34) {
    ctx.font = `800 ${fontSize}px ${fontFamily}`;
    const metrics = ctx.measureText(text);
    if (metrics.width <= width * 0.84) {
      break;
    }
    fontSize -= 6;
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, width / 2, height / 2);

  // Subtle stroke thickens thin glyphs/CJK strokes so far-view nebula text reads unmistakably
  ctx.lineWidth = Math.max(1.5, fontSize * 0.028);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.strokeText(text, width / 2, height / 2);

  const imageData = ctx.getImageData(0, 0, width, height);
  return samplePointsFromImageData(imageData.data, width, height, targetCount, {
    threshold: 0.2,
    invert: 'light',
    preserveColors: false,
    padding: 0.09,
    seed: 0x4b77c3 + text.length * 131,
  });
}

/**
 * Sample an uploaded image (data URL or object URL) into normalized nebula particle points.
 */
export function sampleImageUrlPatternPoints(
  dataUrl: string,
  targetCount = 540,
  options: Omit<SampleImageDataOptions, 'seed'> = {}
): Promise<SampleImageDataResult> {
  return new Promise((resolve) => {
    if (!dataUrl || typeof document === 'undefined' || typeof Image === 'undefined') {
      resolve({
        points: generatePresetPatternPoints('galaxy', targetCount),
        detectedLightBackground: false,
        activePixelCount: 0,
        usedFallback: true,
      });
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const maxDim = 220;
        const naturalW = Math.max(1, img.naturalWidth || img.width || maxDim);
        const naturalH = Math.max(1, img.naturalHeight || img.height || maxDim);
        const scale = Math.min(maxDim / naturalW, maxDim / naturalH, 1);
        const w = Math.max(16, Math.round(naturalW * scale));
        const h = Math.max(16, Math.round(naturalH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve({
            points: generatePresetPatternPoints('galaxy', targetCount),
            detectedLightBackground: false,
            activePixelCount: 0,
            usedFallback: true,
          });
          return;
        }
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        resolve(
          samplePointsFromImageData(imageData.data, w, h, targetCount, {
            ...options,
            padding: 0.08,
            seed: 0x7a21e9 + w * 17 + h * 31,
          })
        );
      } catch {
        resolve({
          points: generatePresetPatternPoints('galaxy', targetCount),
          detectedLightBackground: false,
          activePixelCount: 0,
          usedFallback: true,
        });
      }
    };
    img.onerror = () => {
      resolve({
        points: generatePresetPatternPoints('galaxy', targetCount),
        detectedLightBackground: false,
        activePixelCount: 0,
        usedFallback: true,
      });
    };
    img.src = dataUrl;
  });
}

/**
 * Downscale a user-selected image File into a compact PNG/JPEG data URL
 * suitable for fast sampling and safe localStorage persistence.
 */
export function compressImageFileToDataUrl(file: File, maxDim = 260): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('无法读取所选图片文件'));
    reader.onload = () => {
      const rawUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawUrl) {
        reject(new Error('图片读取结果为空'));
        return;
      }
      if (typeof document === 'undefined' || typeof Image === 'undefined') {
        resolve(rawUrl);
        return;
      }
      const img = new Image();
      img.onload = () => {
        try {
          const nw = Math.max(1, img.naturalWidth || img.width);
          const nh = Math.max(1, img.naturalHeight || img.height);
          const scale = Math.min(maxDim / nw, maxDim / nh, 1);
          const w = Math.max(16, Math.round(nw * scale));
          const h = Math.max(16, Math.round(nh * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          // Preserve alpha for PNG/SVG/WebP silhouettes
          const outputMime = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
          resolve(canvas.toDataURL(outputMime, 0.86));
        } catch {
          resolve(rawUrl);
        }
      };
      img.onerror = () => reject(new Error('图片解码失败，请尝试 PNG / JPG / SVG 格式'));
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Assign each nebula particle to a specific knowledge node for Near View individual
 * knowledge particle swarms, plus unique fog swirl vectors for the Mid View transition.
 */
export function buildKnowledgeParticleAssignments(
  anchors: ReadonlyArray<KnowledgeParticleAnchor>,
  particleCount: number,
  seed = 0x2f81b3
): KnowledgeParticleAssignment[] {
  const safeCount = Math.max(1, Math.round(particleCount));
  const rand = createPatternRng(seed);

  if (anchors.length === 0) {
    const empty: KnowledgeParticleAssignment[] = [];
    for (let i = 0; i < safeCount; i++) {
      empty.push({
        ownerNodeId: 'none',
        ownerIndex: 0,
        orbitRadius: 0.02 + rand() * 0.06,
        orbitAngle: rand() * Math.PI * 2,
        orbitSpeed: (rand() > 0.5 ? 1 : -1) * (0.35 + rand() * 0.9),
        orbitEccentricity: 0.78 + rand() * 0.44,
        fogAngle: rand() * Math.PI * 2,
        fogSpread: 0.08 + rand() * 0.24,
        fogDepth: rand(),
        knowledgeRgb: MASTERY_PARTICLE_RGB.unassessed,
      });
    }
    return empty;
  }

  // Weight allocation so nodes with linked wrong problems get richer particle swarms
  const weights = anchors.map((a) => 1 + Math.min(a.linkedProblemCount, 6) * 0.42);
  const weightSum = weights.reduce((acc, w) => acc + w, 0);

  const cumulative: number[] = [];
  let running = 0;
  for (const w of weights) {
    running += w / weightSum;
    cumulative.push(running);
  }

  const assignments: KnowledgeParticleAssignment[] = [];
  for (let i = 0; i < safeCount; i++) {
    // Stratified assignment across anchors ensures every node gets crisp particles
    const u = (i + 0.5) / safeCount;
    let ownerIndex = cumulative.findIndex((c) => u <= c);
    if (ownerIndex < 0) ownerIndex = anchors.length - 1;
    const anchor = anchors[ownerIndex];

    // Inner core particles + outer orbiting knowledge satellites
    const isCore = rand() < 0.36;
    const baseRadius = isCore
      ? 0.008 + rand() * 0.022
      : 0.026 + Math.pow(rand(), 0.75) * (0.044 + Math.min(anchor.linkedProblemCount, 5) * 0.005);

    assignments.push({
      ownerNodeId: anchor.id,
      ownerIndex,
      orbitRadius: baseRadius,
      orbitAngle: rand() * Math.PI * 2,
      orbitSpeed: (rand() > 0.5 ? 1 : -1) * (isCore ? 0.55 + rand() * 0.85 : 0.25 + rand() * 0.65),
      orbitEccentricity: 0.76 + rand() * 0.48,
      fogAngle: rand() * Math.PI * 2,
      fogSpread: 0.09 + rand() * 0.28,
      fogDepth: rand(),
      knowledgeRgb: MASTERY_PARTICLE_RGB[anchor.status] ?? MASTERY_PARTICLE_RGB.unassessed,
    });
  }

  return assignments;
}

export type PatternStorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function resolvePatternStorage(storage?: PatternStorageLike): PatternStorageLike | null {
  if (storage) return storage;
  if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
    try {
      return globalThis.localStorage;
    } catch {
      return null;
    }
  }
  return null;
}

const VALID_MODES = new Set<NebulaPatternMode>(['preset', 'text', 'image']);
const VALID_PRESETS = new Set<NebulaPresetShape>([
  'galaxy',
  'infinity',
  'orbit',
  'heart',
  'star',
  'dna',
  'moon',
]);
const VALID_INVERTS = new Set<NebulaImageInvertMode>(['auto', 'dark', 'light']);

export function loadNebulaPatternConfig(storage?: PatternStorageLike): NebulaPatternConfig {
  const store = resolvePatternStorage(storage);
  if (!store) return { ...DEFAULT_NEBULA_PATTERN_CONFIG };
  try {
    const raw = store.getItem(NEBULA_PATTERN_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_NEBULA_PATTERN_CONFIG };
    const parsed = JSON.parse(raw) as Partial<NebulaPatternConfig>;
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_NEBULA_PATTERN_CONFIG };
    }
    const mode = VALID_MODES.has(parsed.mode as NebulaPatternMode)
      ? (parsed.mode as NebulaPatternMode)
      : DEFAULT_NEBULA_PATTERN_CONFIG.mode;
    const preset = VALID_PRESETS.has(parsed.preset as NebulaPresetShape)
      ? (parsed.preset as NebulaPresetShape)
      : DEFAULT_NEBULA_PATTERN_CONFIG.preset;
    const text =
      typeof parsed.text === 'string' && parsed.text.trim().length > 0
        ? parsed.text.slice(0, 18)
        : DEFAULT_NEBULA_PATTERN_CONFIG.text;
    const imageDataUrl =
      typeof parsed.imageDataUrl === 'string' && parsed.imageDataUrl.startsWith('data:image/')
        ? parsed.imageDataUrl
        : null;
    const imageName = typeof parsed.imageName === 'string' ? parsed.imageName.slice(0, 80) : null;
    const imageThreshold =
      typeof parsed.imageThreshold === 'number' && Number.isFinite(parsed.imageThreshold)
        ? clamp(parsed.imageThreshold, 0.1, 0.85)
        : DEFAULT_NEBULA_PATTERN_CONFIG.imageThreshold;
    const imageInvert = VALID_INVERTS.has(parsed.imageInvert as NebulaImageInvertMode)
      ? (parsed.imageInvert as NebulaImageInvertMode)
      : DEFAULT_NEBULA_PATTERN_CONFIG.imageInvert;
    const useImageColors =
      typeof parsed.useImageColors === 'boolean'
        ? parsed.useImageColors
        : DEFAULT_NEBULA_PATTERN_CONFIG.useImageColors;

    return {
      mode: mode === 'image' && !imageDataUrl ? 'preset' : mode,
      preset,
      text,
      imageDataUrl,
      imageName,
      imageThreshold,
      imageInvert,
      useImageColors,
    };
  } catch {
    return { ...DEFAULT_NEBULA_PATTERN_CONFIG };
  }
}

export function saveNebulaPatternConfig(
  config: NebulaPatternConfig,
  storage?: PatternStorageLike
): boolean {
  const store = resolvePatternStorage(storage);
  if (!store) return false;
  try {
    store.setItem(NEBULA_PATTERN_STORAGE_KEY, JSON.stringify(config));
    return true;
  } catch {
    return false;
  }
}
