import React, { useEffect, useRef } from 'react';
import {
  buildKnowledgeParticleAssignments,
  computeNebulaZoomState,
  NEBULA_ZOOM_LIMITS,
  type KnowledgeParticleAnchor,
  type KnowledgeParticleAssignment,
  type NebulaPatternMode,
  type NebulaPatternPoint,
} from '../lib/nebulaPatterns';

export type NebulaVariant = 'app' | 'graph';

export interface NebulaStar {
  /** Normalized horizontal position in [0, 1] */
  x: number;
  /** Normalized vertical position in [0, 1] */
  y: number;
  /** Base star radius in CSS pixels */
  radius: number;
  /** Base opacity in (0, 1] */
  baseAlpha: number;
  /** Depth tier: 0 = distant dust, 1 = mid-field, 2 = bright hero star */
  layer: 0 | 1 | 2;
  /** RGB tuple matching MINGYUE.CV cosmic temperature palette */
  rgb: readonly [number, number, number];
  /** Individual twinkle speed (rad/s) */
  twinkleSpeed: number;
  /** Individual twinkle phase offset */
  twinklePhase: number;
  /** Slow drift speed in normalized units/sec */
  driftX: number;
  driftY: number;
  /** Whether to draw a subtle 4-point mingyue specular cross flare */
  hasFlare: boolean;
}

export interface NebulaCloudSpec {
  x: number;
  y: number;
  radiusX: number;
  radiusY: number;
  rotation: number;
  rgb: readonly [number, number, number];
  alpha: number;
}

export interface ConstellationFilament {
  from: number;
  to: number;
  alpha: number;
}

interface ShootingStar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  length: number;
  life: number;
  maxLife: number;
  rgb: readonly [number, number, number];
}

interface MorphParticle {
  x: number;
  y: number;
  r: number;
  g: number;
  b: number;
  baseSize: number;
  twinkleSpeed: number;
  twinklePhase: number;
  hasFlare: boolean;
  defaultRgb: readonly [number, number, number];
}

// MINGYUE.CV Cosmic Star Palette (Ice Silver, Pearl, Cyan, Soft Indigo, Aurora Teal, Warm Champagne)
const STAR_COLORS: ReadonlyArray<readonly [number, number, number]> = [
  [238, 244, 252], // #EEF4FC ice pearl
  [145, 185, 209], // #91B9D1 mingyue ice silver
  [186, 230, 253], // #BAE6FD pale cyan
  [199, 210, 254], // #C7D2FE luminous indigo-white
  [153, 246, 228], // #99F6E4 aurora teal mist
  [253, 230, 138], // #FDE68A rare warm starlight
];

/** Deterministic mulberry32 PRNG so the starfield composition stays artfully balanced */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Generate deterministic multi-depth stars tailored to app or knowledge graph backdrop */
export function generateNebulaStars(
  variant: NebulaVariant,
  width: number,
  height: number,
  seedOffset = 0
): NebulaStar[] {
  const safeW = Math.max(width, 280);
  const safeH = Math.max(height, 240);
  const area = safeW * safeH;

  // Area-adaptive count with tasteful caps for both mobile (390x844) and large desktop monitors
  const density = variant === 'graph' ? 1 / 2800 : 1 / 8200;
  const minCount = variant === 'graph' ? 88 : 95;
  const maxCount = variant === 'graph' ? 185 : 220;
  const count = Math.max(minCount, Math.min(maxCount, Math.round(area * density)));

  const seed = (variant === 'graph' ? 0x3c91a7 : 0x51a3f2) + seedOffset;
  const rand = createSeededRng(seed);
  const stars: NebulaStar[] = [];

  for (let i = 0; i < count; i++) {
    const tierRoll = rand();
    let layer: 0 | 1 | 2;
    if (tierRoll < 0.56) {
      layer = 0;
    } else if (tierRoll < 0.91) {
      layer = 1;
    } else {
      layer = 2;
    }

    // Slight galactic band clustering along a gentle diagonal for organic cosmic depth
    let x = rand();
    let y = rand();
    if (rand() < 0.34) {
      const bandT = rand();
      const spread = (rand() - 0.5) * 0.36;
      x = bandT;
      y = Math.min(0.98, Math.max(0.02, 0.72 - bandT * 0.44 + spread));
    }

    const colorRoll = rand();
    let rgb: readonly [number, number, number];
    if (colorRoll < 0.42) {
      rgb = STAR_COLORS[0];
    } else if (colorRoll < 0.68) {
      rgb = STAR_COLORS[1];
    } else if (colorRoll < 0.82) {
      rgb = STAR_COLORS[2];
    } else if (colorRoll < 0.92) {
      rgb = STAR_COLORS[3];
    } else if (colorRoll < 0.97) {
      rgb = STAR_COLORS[4];
    } else {
      rgb = STAR_COLORS[5];
    }

    const radius =
      layer === 0
        ? 0.45 + rand() * 0.5
        : layer === 1
          ? 0.9 + rand() * 0.65
          : 1.45 + rand() * 0.85;

    const baseAlpha =
      layer === 0
        ? 0.24 + rand() * 0.34
        : layer === 1
          ? 0.46 + rand() * 0.36
          : 0.72 + rand() * 0.26;

    const speedFactor = variant === 'graph' ? 0.0018 : 0.0012;
    const depthSpeed = layer === 0 ? 0.35 : layer === 1 ? 0.7 : 1.15;

    stars.push({
      x,
      y,
      radius,
      baseAlpha,
      layer,
      rgb,
      twinkleSpeed: 0.45 + rand() * 1.35,
      twinklePhase: rand() * Math.PI * 2,
      driftX: (rand() - 0.38) * speedFactor * depthSpeed,
      driftY: (rand() - 0.55) * speedFactor * depthSpeed * 0.65,
      hasFlare: layer === 2 && rand() < (variant === 'graph' ? 0.65 : 0.48),
    });
  }

  return stars;
}

/** Pre-composed volumetric nebula clouds tuned for MINGYUE.CV luxury dark-glass palette */
export function getNebulaClouds(variant: NebulaVariant): NebulaCloudSpec[] {
  if (variant === 'graph') {
    return [
      // Deep cyan-sapphire core behind left-upper topology
      { x: 0.22, y: 0.24, radiusX: 0.44, radiusY: 0.34, rotation: -0.32, rgb: [56, 189, 248], alpha: 0.14 },
      // Indigo cosmic veil sweeping lower-right
      { x: 0.78, y: 0.72, radiusX: 0.46, radiusY: 0.36, rotation: 0.28, rgb: [99, 102, 241], alpha: 0.16 },
      // Subtle aurora-teal wisp across center-right
      { x: 0.62, y: 0.26, radiusX: 0.32, radiusY: 0.24, rotation: -0.45, rgb: [71, 213, 192], alpha: 0.1 },
      // Deep cosmic violet outer depth
      { x: 0.36, y: 0.78, radiusX: 0.38, radiusY: 0.26, rotation: 0.2, rgb: [124, 58, 237], alpha: 0.1 },
      // Silver-ice galactic dust core
      { x: 0.48, y: 0.48, radiusX: 0.52, radiusY: 0.18, rotation: -0.42, rgb: [145, 185, 209], alpha: 0.085 },
    ];
  }

  return [
    // Upper-left cyan nebula wash
    { x: 0.16, y: 0.14, radiusX: 0.42, radiusY: 0.32, rotation: -0.25, rgb: [56, 189, 248], alpha: 0.11 },
    // Upper-right deep indigo nebula cloud
    { x: 0.84, y: 0.18, radiusX: 0.44, radiusY: 0.34, rotation: 0.3, rgb: [99, 102, 241], alpha: 0.12 },
    // Lower-center aurora teal filament
    { x: 0.52, y: 0.86, radiusX: 0.46, radiusY: 0.3, rotation: -0.18, rgb: [71, 213, 192], alpha: 0.085 },
    // Subtle violet deep-space pocket
    { x: 0.76, y: 0.66, radiusX: 0.34, radiusY: 0.26, rotation: 0.42, rgb: [124, 58, 237], alpha: 0.075 },
    // Diagonal silver-ice galactic dust ribbon
    { x: 0.46, y: 0.46, radiusX: 0.56, radiusY: 0.16, rotation: -0.36, rgb: [145, 185, 209], alpha: 0.06 },
  ];
}

/** Build sparse, ultra-delicate constellation filaments between nearby mid/hero stars in graph mode */
export function buildConstellationFilaments(
  stars: NebulaStar[],
  maxLinks = 14
): ConstellationFilament[] {
  const candidates: number[] = [];
  for (let i = 0; i < stars.length; i++) {
    if (stars[i].layer >= 1) {
      candidates.push(i);
    }
  }

  const filaments: ConstellationFilament[] = [];
  const usedPairs = new Set<string>();

  for (let a = 0; a < candidates.length && filaments.length < maxLinks; a++) {
    const idxA = candidates[a];
    const starA = stars[idxA];
    let bestIdx = -1;
    let bestDist = Infinity;

    for (let b = a + 1; b < candidates.length; b++) {
      const idxB = candidates[b];
      const starB = stars[idxB];
      const dx = starA.x - starB.x;
      const dy = starA.y - starB.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.055 && dist < 0.165 && dist < bestDist) {
        bestDist = dist;
        bestIdx = idxB;
      }
    }

    if (bestIdx !== -1) {
      const key = `${Math.min(idxA, bestIdx)}-${Math.max(idxA, bestIdx)}`;
      if (!usedPairs.has(key)) {
        usedPairs.add(key);
        filaments.push({
          from: idxA,
          to: bestIdx,
          alpha: Math.max(0.035, 0.095 - bestDist * 0.35),
        });
      }
    }
  }

  return filaments;
}

function createMorphParticles(count: number, seed = 0x883b41): MorphParticle[] {
  const rand = createSeededRng(seed);
  const particles: MorphParticle[] = [];
  for (let i = 0; i < count; i++) {
    const paletteRoll = rand();
    let defaultRgb: readonly [number, number, number];
    if (paletteRoll < 0.34) {
      defaultRgb = [186, 230, 253]; // pale cyan
    } else if (paletteRoll < 0.58) {
      defaultRgb = [145, 185, 209]; // mingyue ice silver
    } else if (paletteRoll < 0.78) {
      defaultRgb = [153, 246, 228]; // aurora teal
    } else if (paletteRoll < 0.93) {
      defaultRgb = [199, 210, 254]; // luminous indigo
    } else {
      defaultRgb = [253, 230, 138]; // warm champagne spark
    }
    particles.push({
      x: 0.5 + (rand() - 0.5) * 0.6,
      y: 0.5 + (rand() - 0.5) * 0.6,
      r: defaultRgb[0],
      g: defaultRgb[1],
      b: defaultRgb[2],
      baseSize: 1.05 + Math.pow(rand(), 1.4) * 1.85,
      twinkleSpeed: 0.75 + rand() * 1.85,
      twinklePhase: rand() * Math.PI * 2,
      hasFlare: rand() < 0.075,
      defaultRgb,
    });
  }
  return particles;
}

interface NebulaStarfieldProps {
  variant: NebulaVariant;
  className?: string;
  testId?: string;
  /** Target normalized pattern points for Far View nebula formation (graph variant) */
  patternPoints?: ReadonlyArray<NebulaPatternPoint>;
  /** Active pattern customization mode for diagnostics & color strategy */
  patternMode?: NebulaPatternMode;
  /** Whether to tint particles with sampled RGB colors from custom image */
  usePatternColors?: boolean;
  /** Live normalized screen positions & mastery metadata of visible knowledge nodes */
  knowledgeAnchors?: ReadonlyArray<KnowledgeParticleAnchor>;
  /** Continuous zoom scale controlling Far Pattern -> Particle Fog -> Individual Knowledge Particles */
  zoomLevel?: number;
  /** Currently selected knowledge node ID for particle cluster highlight */
  selectedNodeId?: string;
}

export const NebulaStarfield: React.FC<NebulaStarfieldProps> = ({
  variant,
  className = '',
  testId,
  patternPoints,
  patternMode = 'preset',
  usePatternColors = true,
  knowledgeAnchors,
  zoomLevel = NEBULA_ZOOM_LIMITS.farPreset,
  selectedNodeId,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const redrawTriggerRef = useRef<(() => void) | null>(null);

  const zoomState = computeNebulaZoomState(zoomLevel);

  // Live reactive props ref so the RAF loop morphs particles smoothly without ever restarting
  const dynamicRef = useRef<{
    patternPoints: ReadonlyArray<NebulaPatternPoint>;
    patternMode: NebulaPatternMode;
    usePatternColors: boolean;
    knowledgeAnchors: ReadonlyArray<KnowledgeParticleAnchor>;
    zoomLevel: number;
    selectedNodeId: string | undefined;
    assignments: KnowledgeParticleAssignment[];
    assignmentKey: string;
  }>({
    patternPoints: patternPoints ?? [],
    patternMode,
    usePatternColors,
    knowledgeAnchors: knowledgeAnchors ?? [],
    zoomLevel,
    selectedNodeId,
    assignments: [],
    assignmentKey: '',
  });

  // Sync dynamic props into ref on every render
  const nextPoints = patternPoints ?? [];
  const nextAnchors = knowledgeAnchors ?? [];
  const anchorSignature = nextAnchors
    .map((a) => `${a.id}:${a.status}:${a.linkedProblemCount}`)
    .join('|');
  const assignmentKey = `${nextPoints.length}::${anchorSignature}`;

  dynamicRef.current.patternPoints = nextPoints;
  dynamicRef.current.patternMode = patternMode;
  dynamicRef.current.usePatternColors = usePatternColors;
  dynamicRef.current.knowledgeAnchors = nextAnchors;
  dynamicRef.current.zoomLevel = zoomLevel;
  dynamicRef.current.selectedNodeId = selectedNodeId;

  if (variant === 'graph' && dynamicRef.current.assignmentKey !== assignmentKey) {
    const count = Math.max(nextPoints.length, 320);
    dynamicRef.current.assignments = buildKnowledgeParticleAssignments(nextAnchors, count);
    dynamicRef.current.assignmentKey = assignmentKey;
  }

  useEffect(() => {
    redrawTriggerRef.current?.();
  }, [patternPoints, patternMode, usePatternColors, knowledgeAnchors, zoomLevel, selectedNodeId]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    let reducedMotion = reducedMotionQuery?.matches ?? false;

    let width = Math.max(container.clientWidth, 1);
    let height = Math.max(container.clientHeight, 1);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    let stars = generateNebulaStars(variant, width, height);
    const clouds = getNebulaClouds(variant);
    let filaments = variant === 'graph' ? buildConstellationFilaments(stars) : [];

    // Morphing particle pool for graph variant
    let morphParticles: MorphParticle[] =
      variant === 'graph'
        ? createMorphParticles(Math.max(dynamicRef.current.patternPoints.length, 480))
        : [];
    let morphInitialized = false;

    // Smoothed subtle pointer parallax for graph observatory depth
    const pointerTarget = { x: 0, y: 0 };
    const pointerCurrent = { x: 0, y: 0 };

    // Occasional whisper-subtle shooting star
    let shootingStar: ShootingStar | null = null;
    let nextMeteorAt = variant === 'graph' ? 5.5 : 8.5;

    const syncCanvasSize = () => {
      const rect = container.getBoundingClientRect();
      const nextW = Math.max(Math.round(rect.width), 1);
      const nextH = Math.max(Math.round(rect.height), 1);
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);

      if (nextW === width && nextH === height && nextDpr === dpr && canvas.width > 0) {
        return;
      }

      const significantResize = Math.abs(nextW - width) > 48 || Math.abs(nextH - height) > 48;
      width = nextW;
      height = nextH;
      dpr = nextDpr;

      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);

      if (significantResize) {
        stars = generateNebulaStars(variant, width, height);
        filaments = variant === 'graph' ? buildConstellationFilaments(stars) : [];
      }
    };

    const drawNebulaLayer = (elapsedSec: number, fogBoost: number) => {
      const driftAngle = reducedMotion ? 0 : elapsedSec * 0.045;
      for (let i = 0; i < clouds.length; i++) {
        const cloud = clouds[i];
        const phase = i * 1.47;
        const wobbleX = reducedMotion ? 0 : Math.cos(driftAngle + phase) * 0.018;
        const wobbleY = reducedMotion ? 0 : Math.sin(driftAngle * 0.8 + phase) * 0.015;
        const cx = (cloud.x + wobbleX) * width;
        const cy = (cloud.y + wobbleY) * height;
        const rx = cloud.radiusX * width * (1 + fogBoost * 0.22);
        const ry = cloud.radiusY * height * (1 + fogBoost * 0.22);
        const maxR = Math.max(rx, ry, 1);
        const boostedAlpha = Math.min(0.36, cloud.alpha * (1 + fogBoost * 0.95));

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(cloud.rotation);
        ctx.scale(rx / maxR, ry / maxR);

        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, maxR);
        const [r, g, b] = cloud.rgb;
        grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${boostedAlpha.toFixed(4)})`);
        grad.addColorStop(0.45, `rgba(${r}, ${g}, ${b}, ${(boostedAlpha * 0.42).toFixed(4)})`);
        grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, maxR, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    };

    const drawGraphAstrolabe = (zoomAlpha: number) => {
      const cx = width * 0.5;
      const cy = height * 0.5;
      const minDim = Math.min(width, height);

      ctx.save();
      ctx.strokeStyle = `rgba(145, 185, 209, ${(0.075 * zoomAlpha).toFixed(4)})`;
      ctx.lineWidth = 1;

      // Subtle concentric telemetry rings
      ctx.setLineDash([4, 8]);
      ctx.beginPath();
      ctx.arc(cx, cy, minDim * 0.34, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = `rgba(56, 189, 248, ${(0.065 * zoomAlpha).toFixed(4)})`;
      ctx.setLineDash([2, 10]);
      ctx.beginPath();
      ctx.arc(cx, cy, minDim * 0.49, 0, Math.PI * 2);
      ctx.stroke();

      // Delicate rotated orbital ellipse echoing CosmoLogo
      ctx.setLineDash([]);
      ctx.strokeStyle = `rgba(129, 140, 248, ${(0.075 * zoomAlpha).toFixed(4)})`;
      ctx.translate(cx, cy);
      ctx.rotate(-0.34);
      ctx.beginPath();
      ctx.ellipse(0, 0, width * 0.42, height * 0.23, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    };

    const drawMorphingNebulaParticles = (elapsedSec: number, dtSec: number) => {
      const dyn = dynamicRef.current;
      const pts = dyn.patternPoints;
      if (pts.length === 0) return;

      const targetCount = pts.length;
      if (morphParticles.length !== targetCount) {
        const nextPool = createMorphParticles(targetCount);
        const copyLen = Math.min(morphParticles.length, targetCount);
        for (let i = 0; i < copyLen; i++) {
          nextPool[i].x = morphParticles[i].x;
          nextPool[i].y = morphParticles[i].y;
          nextPool[i].r = morphParticles[i].r;
          nextPool[i].g = morphParticles[i].g;
          nextPool[i].b = morphParticles[i].b;
        }
        morphParticles = nextPool;
      }

      if (dyn.assignments.length !== targetCount) {
        dyn.assignments = buildKnowledgeParticleAssignments(dyn.knowledgeAnchors, targetCount);
      }

      const zState = computeNebulaZoomState(dyn.zoomLevel);
      const { patternWeight, fogWeight, knowledgeWeight } = zState;
      const anchors = dyn.knowledgeAnchors;
      const useImageRgb = dyn.patternMode === 'image' && dyn.usePatternColors;

      // Volumetric particle fog veil peaking smoothly in mid-zoom transition
      if (fogWeight > 0.04) {
        const fogCx = width * (0.5 + pointerCurrent.x * 0.02);
        const fogCy = height * (0.5 + pointerCurrent.y * 0.02);
        const fogR = Math.max(width, height) * (0.48 + fogWeight * 0.14);
        const fogGrad = ctx.createRadialGradient(fogCx, fogCy, 0, fogCx, fogCy, fogR);
        fogGrad.addColorStop(0, `rgba(145, 185, 209, ${(fogWeight * 0.18).toFixed(4)})`);
        fogGrad.addColorStop(0.38, `rgba(56, 189, 248, ${(fogWeight * 0.12).toFixed(4)})`);
        fogGrad.addColorStop(0.72, `rgba(99, 102, 241, ${(fogWeight * 0.08).toFixed(4)})`);
        fogGrad.addColorStop(1, 'rgba(6, 12, 28, 0)');
        ctx.fillStyle = fogGrad;
        ctx.fillRect(0, 0, width, height);
      }

      const easeAlpha = reducedMotion || !morphInitialized ? 1 : 1 - Math.exp(-dtSec * 6.8);
      const colorEase = reducedMotion || !morphInitialized ? 1 : 1 - Math.exp(-dtSec * 5.2);
      const parallaxNormX = (pointerCurrent.x * 10) / Math.max(width, 1);
      const parallaxNormY = (pointerCurrent.y * 10) / Math.max(height, 1);

      // Track selected-node particles in Near View for luminous micro-cluster filaments
      const selectedCoordsX: number[] = [];
      const selectedCoordsY: number[] = [];

      // Subtle breathing scale in Far View so the nebula pattern feels alive
      const patternBreath = reducedMotion ? 1 : 1 + Math.sin(elapsedSec * 0.65) * 0.012;
      const farZoomScale = 0.88 + (dyn.zoomLevel - NEBULA_ZOOM_LIMITS.min) * 0.34;
      const clampedFarScale = Math.max(0.84, Math.min(1.24, farZoomScale));

      for (let i = 0; i < targetCount; i++) {
        const p = morphParticles[i];
        const pt = pts[i];
        const assign = dyn.assignments[i];

        // 1. Far View target: customizable shape / text / image pattern
        const patDx = (pt.x - 0.5) * clampedFarScale * patternBreath;
        const patDy = (pt.y - 0.5) * clampedFarScale * patternBreath;
        const microShimmerX = reducedMotion
          ? 0
          : Math.cos(elapsedSec * 0.85 + p.twinklePhase) * 0.0028 * (1 - patternWeight * 0.35);
        const microShimmerY = reducedMotion
          ? 0
          : Math.sin(elapsedSec * 0.78 + p.twinklePhase) * 0.0028 * (1 - patternWeight * 0.35);
        const farX = 0.5 + patDx + microShimmerX;
        const farY = 0.5 + patDy + microShimmerY;

        // 2. Near View target: individual knowledge particle orbiting its knowledge node
        const anchor = anchors[assign.ownerIndex];
        let nearX = farX;
        let nearY = farY;
        const isSelectedOwner = Boolean(anchor && anchor.id === dyn.selectedNodeId);

        if (anchor) {
          const orbitTheta = assign.orbitAngle + (reducedMotion ? 0 : elapsedSec * assign.orbitSpeed);
          const zoomOrbitScale = 0.72 + Math.min(dyn.zoomLevel, 2.2) * 0.36;
          const selectedBoost = isSelectedOwner ? 1.24 : 1;
          const rX = assign.orbitRadius * zoomOrbitScale * selectedBoost;
          const rY = rX * assign.orbitEccentricity * (width / Math.max(height, 1));
          nearX = anchor.x + Math.cos(orbitTheta) * rX;
          nearY = anchor.y + Math.sin(orbitTheta) * rY;
        }

        // 3. Mid View transition: swirling volumetric particle fog dispersion
        const blendDenom = patternWeight + knowledgeWeight;
        let baseTargetX: number;
        let baseTargetY: number;
        if (blendDenom > 0.001) {
          baseTargetX = (farX * patternWeight + nearX * knowledgeWeight) / blendDenom;
          baseTargetY = (farY * patternWeight + nearY * knowledgeWeight) / blendDenom;
        } else {
          baseTargetX = (farX + nearX) * 0.5;
          baseTargetY = (farY + nearY) * 0.5;
        }

        // Fluid vortex curl & radial expansion during particle fog phase
        const swirlPhase = assign.fogAngle + (reducedMotion ? 0 : elapsedSec * (0.45 + assign.fogDepth * 0.55));
        const fogOffsetX = Math.cos(swirlPhase) * assign.fogSpread * fogWeight;
        const fogOffsetY = Math.sin(swirlPhase) * assign.fogSpread * fogWeight;

        const targetX = baseTargetX + fogOffsetX + parallaxNormX * (0.35 + assign.fogDepth * 0.65);
        const targetY = baseTargetY + fogOffsetY + parallaxNormY * (0.35 + assign.fogDepth * 0.65);

        p.x += (targetX - p.x) * easeAlpha;
        p.y += (targetY - p.y) * easeAlpha;

        // Target particle color: pattern/image RGB in far view -> mastery RGB in near view
        const farRgb = useImageRgb && pt.rgb ? pt.rgb : p.defaultRgb;
        const nearRgb = assign.knowledgeRgb;
        const colorMix = knowledgeWeight;
        const targetR = farRgb[0] * (1 - colorMix) + nearRgb[0] * colorMix;
        const targetG = farRgb[1] * (1 - colorMix) + nearRgb[1] * colorMix;
        const targetB = farRgb[2] * (1 - colorMix) + nearRgb[2] * colorMix;

        p.r += (targetR - p.r) * colorEase;
        p.g += (targetG - p.g) * colorEase;
        p.b += (targetB - p.b) * colorEase;

        const sx = p.x * width;
        const sy = p.y * height;

        // Skip off-viewport particles cleanly
        if (sx < -28 || sx > width + 28 || sy < -28 || sy > height + 28) continue;

        const twinkle = reducedMotion
          ? 0.92
          : 0.72 + 0.28 * Math.sin(elapsedSec * p.twinkleSpeed + p.twinklePhase);
        const rInt = Math.round(p.r);
        const gInt = Math.round(p.g);
        const bInt = Math.round(p.b);

        // Particle fog bokeh halo (peaks in fog stage; soft nebula glow in far view)
        const haloStrength = fogWeight * 0.95 + patternWeight * 0.26 * pt.weight + (isSelectedOwner && knowledgeWeight > 0.4 ? 0.34 : 0);
        if (haloStrength > 0.16 && (i % 2 === 0 || fogWeight > 0.25 || isSelectedOwner)) {
          const bokehRadius =
            p.baseSize * (2.6 + fogWeight * 5.8 + (isSelectedOwner ? knowledgeWeight * 1.8 : 0));
          const haloAlpha = Math.min(
            0.34,
            (0.08 + fogWeight * 0.16 + patternWeight * 0.08) * twinkle
          );
          const halo = ctx.createRadialGradient(sx, sy, 0, sx, sy, bokehRadius);
          halo.addColorStop(0, `rgba(${rInt}, ${gInt}, ${bInt}, ${haloAlpha.toFixed(4)})`);
          halo.addColorStop(0.5, `rgba(${rInt}, ${gInt}, ${bInt}, ${(haloAlpha * 0.34).toFixed(4)})`);
          halo.addColorStop(1, `rgba(${rInt}, ${gInt}, ${bInt}, 0)`);
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(sx, sy, bokehRadius, 0, Math.PI * 2);
          ctx.fill();
        }

        // Core glowing particle point (softens in fog, sharpens into crisp knowledge particles in near view)
        const sizeScale =
          patternWeight * (0.95 + pt.weight * 0.4) +
          fogWeight * 0.78 +
          knowledgeWeight * (isSelectedOwner ? 1.28 : 0.92);
        const coreRadius = Math.max(0.65, p.baseSize * Math.max(0.65, sizeScale));
        const coreAlpha = Math.min(
          0.98,
          (0.32 + patternWeight * 0.56 * pt.weight + knowledgeWeight * (isSelectedOwner ? 0.62 : 0.44) + fogWeight * 0.18) *
            twinkle
        );

        ctx.fillStyle = `rgba(${rInt}, ${gInt}, ${bInt}, ${coreAlpha.toFixed(4)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, coreRadius, 0, Math.PI * 2);
        ctx.fill();

        // Crisp white specular core on high-energy particles in Far or Near view
        if ((patternWeight > 0.45 && pt.weight > 0.82) || (knowledgeWeight > 0.55 && isSelectedOwner)) {
          ctx.fillStyle = `rgba(244, 249, 255, ${(coreAlpha * 0.65).toFixed(4)})`;
          ctx.beginPath();
          ctx.arc(sx, sy, coreRadius * 0.46, 0, Math.PI * 2);
          ctx.fill();
        }

        // Signature 4-point diamond flare on rare luminous particles
        if (p.hasFlare && fogWeight < 0.55) {
          const flareLen = coreRadius * (3.2 + patternWeight * 1.4);
          ctx.strokeStyle = `rgba(${rInt}, ${gInt}, ${bInt}, ${(coreAlpha * 0.42).toFixed(4)})`;
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          ctx.moveTo(sx - flareLen, sy);
          ctx.lineTo(sx + flareLen, sy);
          ctx.moveTo(sx, sy - flareLen);
          ctx.lineTo(sx, sy + flareLen);
          ctx.stroke();
        }

        if (isSelectedOwner && knowledgeWeight > 0.45 && selectedCoordsX.length < 28) {
          selectedCoordsX.push(sx);
          selectedCoordsY.push(sy);
        }
      }

      // Delicate quantum filaments connecting individual knowledge particles inside the selected node
      if (selectedCoordsX.length >= 3 && knowledgeWeight > 0.45) {
        ctx.save();
        ctx.lineWidth = 0.65;
        const maxLinkDist = Math.min(width, height) * 0.12;
        for (let a = 0; a < selectedCoordsX.length; a++) {
          for (let b = a + 1; b < selectedCoordsX.length; b++) {
            const dist = Math.hypot(
              selectedCoordsX[a] - selectedCoordsX[b],
              selectedCoordsY[a] - selectedCoordsY[b]
            );
            if (dist > 8 && dist < maxLinkDist) {
              const alpha = (1 - dist / maxLinkDist) * 0.24 * knowledgeWeight;
              ctx.strokeStyle = `rgba(186, 230, 253, ${alpha.toFixed(4)})`;
              ctx.beginPath();
              ctx.moveTo(selectedCoordsX[a], selectedCoordsY[a]);
              ctx.lineTo(selectedCoordsX[b], selectedCoordsY[b]);
              ctx.stroke();
            }
          }
        }
        ctx.restore();
      }

      morphInitialized = true;
    };

    const drawFrame = (elapsedSec: number, dtSec: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const graphZoomState =
        variant === 'graph' ? computeNebulaZoomState(dynamicRef.current.zoomLevel) : null;

      // 1. Volumetric nebula washes (intensify subtly during particle fog)
      drawNebulaLayer(elapsedSec, graphZoomState?.fogWeight ?? 0);

      // 2. Architectural celestial rings on graph viewport
      if (variant === 'graph') {
        drawGraphAstrolabe(0.7 + (graphZoomState?.knowledgeWeight ?? 0) * 0.35);
      }

      // Smooth pointer parallax interpolation
      pointerCurrent.x += (pointerTarget.x - pointerCurrent.x) * Math.min(1, dtSec * 4.5);
      pointerCurrent.y += (pointerTarget.y - pointerCurrent.y) * Math.min(1, dtSec * 4.5);

      const parallaxScale = variant === 'graph' ? 8 : 0;

      // Compute current screen positions of background ambient stars
      const screenX = new Float32Array(stars.length);
      const screenY = new Float32Array(stars.length);

      for (let i = 0; i < stars.length; i++) {
        const star = stars[i];
        const nx = reducedMotion
          ? star.x
          : ((star.x + star.driftX * elapsedSec) % 1 + 1) % 1;
        const ny = reducedMotion
          ? star.y
          : ((star.y + star.driftY * elapsedSec) % 1 + 1) % 1;

        const depthFactor = star.layer === 0 ? 0.35 : star.layer === 1 ? 0.72 : 1.15;
        screenX[i] = nx * width + pointerCurrent.x * parallaxScale * depthFactor;
        screenY[i] = ny * height + pointerCurrent.y * parallaxScale * depthFactor;
      }

      // 3. Faint deep-background constellation filaments (graph variant only)
      if (variant === 'graph' && filaments.length > 0) {
        ctx.save();
        ctx.lineWidth = 0.7;
        for (let i = 0; i < filaments.length; i++) {
          const f = filaments[i];
          const x1 = screenX[f.from];
          const y1 = screenY[f.from];
          const x2 = screenX[f.to];
          const y2 = screenY[f.to];
          if (Math.abs(x1 - x2) > width * 0.32 || Math.abs(y1 - y2) > height * 0.32) continue;

          const shimmer = reducedMotion
            ? 1
            : 0.78 + 0.22 * Math.sin(elapsedSec * 0.7 + i * 1.1);
          ctx.strokeStyle = `rgba(145, 185, 209, ${(f.alpha * shimmer).toFixed(4)})`;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4. Multi-depth twinkling deep-space stars
      const bgStarDim = variant === 'graph' && dynamicRef.current.patternPoints.length > 0 ? 0.62 : 1;
      for (let i = 0; i < stars.length; i++) {
        const star = stars[i];
        const sx = screenX[i];
        const sy = screenY[i];
        const twinkle = reducedMotion
          ? 1
          : 0.68 + 0.32 * Math.sin(elapsedSec * star.twinkleSpeed + star.twinklePhase);
        const alpha = Math.min(1, star.baseAlpha * twinkle * bgStarDim);
        const [r, g, b] = star.rgb;

        if (star.layer === 2) {
          const haloR = star.radius * 4.4;
          const halo = ctx.createRadialGradient(sx, sy, 0, sx, sy, haloR);
          halo.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${(alpha * 0.45).toFixed(4)})`);
          halo.addColorStop(0.45, `rgba(${r}, ${g}, ${b}, ${(alpha * 0.14).toFixed(4)})`);
          halo.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(sx, sy, haloR, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(4)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, star.radius, 0, Math.PI * 2);
        ctx.fill();

        if (star.hasFlare) {
          const flareLen = star.radius * (variant === 'graph' ? 4.2 : 4.1);
          ctx.save();
          ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(alpha * 0.5).toFixed(4)})`;
          ctx.lineWidth = 0.75;
          ctx.beginPath();
          ctx.moveTo(sx - flareLen, sy);
          ctx.lineTo(sx + flareLen, sy);
          ctx.moveTo(sx, sy - flareLen);
          ctx.lineTo(sx, sy + flareLen);
          ctx.stroke();
          ctx.restore();
        }
      }

      // 5. Interactive Knowledge Graph Morphing Nebula Particles (Far Pattern -> Fog -> Individual Knowledge Particles)
      if (variant === 'graph') {
        drawMorphingNebulaParticles(elapsedSec, dtSec);
      }

      // 6. Occasional whisper-quiet shooting star (disabled under reduced motion)
      if (!reducedMotion && width >= 360) {
        if (!shootingStar && elapsedSec >= nextMeteorAt) {
          const fromRight = Math.sin(elapsedSec * 7.3) > 0;
          const startX = fromRight
            ? width * (0.58 + ((elapsedSec * 0.17) % 0.34))
            : width * (0.12 + ((elapsedSec * 0.23) % 0.35));
          const startY = height * (0.08 + ((elapsedSec * 0.19) % 0.28));
          const dir = fromRight ? -1 : 1;
          shootingStar = {
            x: startX,
            y: startY,
            vx: dir * (240 + (variant === 'graph' ? 40 : 80)),
            vy: 115 + (variant === 'graph' ? 20 : 40),
            length: variant === 'graph' ? 62 : 84,
            life: 0,
            maxLife: 0.95,
            rgb: fromRight ? [186, 230, 253] : [153, 246, 228],
          };
          nextMeteorAt = elapsedSec + (variant === 'graph' ? 9.5 : 13.5);
        }

        if (shootingStar) {
          shootingStar.life += dtSec;
          shootingStar.x += shootingStar.vx * dtSec;
          shootingStar.y += shootingStar.vy * dtSec;

          const progress = shootingStar.life / shootingStar.maxLife;
          if (progress >= 1) {
            shootingStar = null;
          } else {
            const fade = Math.sin(progress * Math.PI);
            const speed = Math.hypot(shootingStar.vx, shootingStar.vy) || 1;
            const tailX = shootingStar.x - (shootingStar.vx / speed) * shootingStar.length;
            const tailY = shootingStar.y - (shootingStar.vy / speed) * shootingStar.length;
            const [r, g, b] = shootingStar.rgb;
            const peakAlpha = (variant === 'graph' ? 0.42 : 0.34) * fade;

            const grad = ctx.createLinearGradient(shootingStar.x, shootingStar.y, tailX, tailY);
            grad.addColorStop(0, `rgba(238, 244, 252, ${peakAlpha.toFixed(4)})`);
            grad.addColorStop(0.35, `rgba(${r}, ${g}, ${b}, ${(peakAlpha * 0.6).toFixed(4)})`);
            grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);

            ctx.save();
            ctx.strokeStyle = grad;
            ctx.lineWidth = 1.25;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(shootingStar.x, shootingStar.y);
            ctx.lineTo(tailX, tailY);
            ctx.stroke();
            ctx.restore();
          }
        }
      }
    };

    syncCanvasSize();
    drawFrame(0, 0);

    redrawTriggerRef.current = () => {
      if (reducedMotion || document.hidden) {
        drawFrame(0, 0);
      }
    };

    let rafId: number | null = null;
    let startTime = performance.now();
    let lastTime = startTime;

    const tick = (now: number) => {
      const elapsedSec = (now - startTime) / 1000;
      const dtSec = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      drawFrame(elapsedSec, dtSec);
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (reducedMotion || document.hidden || rafId !== null) return;
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    startLoop();

    const handleVisibility = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startLoop();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    const handleReducedMotionChange = (ev: MediaQueryListEvent) => {
      reducedMotion = ev.matches;
      if (reducedMotion) {
        stopLoop();
        drawFrame(0, 0);
      } else {
        startTime = performance.now();
        startLoop();
      }
    };
    reducedMotionQuery?.addEventListener?.('change', handleReducedMotionChange);

    // Subtle pointer parallax scoped to graph shell parent
    const parallaxHost = variant === 'graph' ? container.parentElement : null;
    const handlePointerMove = (ev: PointerEvent) => {
      if (!parallaxHost || reducedMotion || ev.pointerType === 'touch') return;
      const rect = parallaxHost.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerTarget.x = ((ev.clientX - rect.left) / rect.width - 0.5) * 2;
      pointerTarget.y = ((ev.clientY - rect.top) / rect.height - 0.5) * 2;
    };
    const handlePointerLeave = () => {
      pointerTarget.x = 0;
      pointerTarget.y = 0;
    };
    if (parallaxHost) {
      parallaxHost.addEventListener('pointermove', handlePointerMove, { passive: true });
      parallaxHost.addEventListener('pointerleave', handlePointerLeave, { passive: true });
    }

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        syncCanvasSize();
        if (reducedMotion) {
          drawFrame(0, 0);
        }
      });
      resizeObserver.observe(container);
    }

    const handleWindowResize = () => {
      syncCanvasSize();
      if (reducedMotion) {
        drawFrame(0, 0);
      }
    };
    window.addEventListener('resize', handleWindowResize, { passive: true });

    return () => {
      redrawTriggerRef.current = null;
      stopLoop();
      document.removeEventListener('visibilitychange', handleVisibility);
      reducedMotionQuery?.removeEventListener?.('change', handleReducedMotionChange);
      if (parallaxHost) {
        parallaxHost.removeEventListener('pointermove', handlePointerMove);
        parallaxHost.removeEventListener('pointerleave', handlePointerLeave);
      }
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleWindowResize);
    };
  }, [variant]);

  return (
    <div
      ref={containerRef}
      className={`nebula-starfield nebula-starfield-${variant} ${className}`.trim()}
      aria-hidden="true"
      data-testid={testId ?? `nebula-starfield-${variant}`}
      data-zoom-stage={variant === 'graph' ? zoomState.stage : undefined}
      data-zoom-level={variant === 'graph' ? zoomState.zoom.toFixed(2) : undefined}
      data-pattern-mode={variant === 'graph' ? patternMode : undefined}
      data-pattern-count={variant === 'graph' ? nextPoints.length : undefined}
      data-anchor-count={variant === 'graph' ? nextAnchors.length : undefined}
    >
      <div className="nebula-veil nebula-veil-primary" />
      <div className="nebula-veil nebula-veil-secondary" />
      <div className="nebula-veil nebula-veil-aurora" />
      <canvas ref={canvasRef} className="nebula-starfield-canvas" />
    </div>
  );
};
