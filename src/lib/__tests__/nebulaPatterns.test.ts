import { describe, expect, it } from 'vitest';
import {
  buildKnowledgeParticleAssignments,
  computeNebulaZoomState,
  DEFAULT_NEBULA_PATTERN_CONFIG,
  generatePresetPatternPoints,
  loadNebulaPatternConfig,
  MASTERY_PARTICLE_RGB,
  MINGYUE_MOON_GEOMETRY,
  NEBULA_GPU_PARTICLE_COUNT,
  NEBULA_PRESET_META,
  NEBULA_ZOOM_LIMITS,
  samplePointsFromImageData,
  saveNebulaPatternConfig,
  type KnowledgeParticleAnchor,
  type NebulaPatternConfig,
} from '../nebulaPatterns';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('nebulaPatterns multi-scale zoom & customizable pattern engine', () => {
  it('computes smooth Far -> Particle Fog -> Near Individual Knowledge Particle zoom states', () => {
    const far = computeNebulaZoomState(NEBULA_ZOOM_LIMITS.farPreset);
    expect(far.stage).toBe('far');
    expect(far.patternWeight).toBe(1);
    expect(far.knowledgeWeight).toBe(0);
    expect(far.fogWeight).toBeLessThan(0.1);
    expect(far.showNodeLabels).toBe(false);
    expect(far.graphOpacity).toBeLessThan(0.5);

    const fog = computeNebulaZoomState(NEBULA_ZOOM_LIMITS.fogPreset);
    expect(fog.stage).toBe('fog');
    expect(fog.fogWeight).toBeGreaterThan(0.75);
    expect(fog.patternWeight).toBeGreaterThan(0);
    expect(fog.patternWeight).toBeLessThan(1);
    expect(fog.knowledgeWeight).toBeGreaterThan(0);
    expect(fog.knowledgeWeight).toBeLessThan(1);

    const near = computeNebulaZoomState(NEBULA_ZOOM_LIMITS.nearPreset);
    expect(near.stage).toBe('near');
    expect(near.patternWeight).toBe(0);
    expect(near.knowledgeWeight).toBe(1);
    expect(near.fogWeight).toBe(0);
    expect(near.showNodeLabels).toBe(true);
    expect(near.graphOpacity).toBe(1);

    // Clamping and non-finite fallback
    expect(computeNebulaZoomState(-5).zoom).toBe(NEBULA_ZOOM_LIMITS.min);
    expect(computeNebulaZoomState(99).zoom).toBe(NEBULA_ZOOM_LIMITS.max);
    expect(computeNebulaZoomState(Number.NaN).stage).toBe('far');
  });

  it('generates bounded, deterministic, distinct points for all preset shapes', () => {
    const centroids: Array<{ id: string; meanX: number; meanY: number; spreadX: number }> = [];

    for (const presetMeta of NEBULA_PRESET_META) {
      const a = generatePresetPatternPoints(presetMeta.id, 300);
      const b = generatePresetPatternPoints(presetMeta.id, 300);
      expect(a).toHaveLength(300);
      expect(a).toEqual(b);

      let sumX = 0;
      let sumY = 0;
      for (const p of a) {
        expect(p.x).toBeGreaterThanOrEqual(0.06);
        expect(p.x).toBeLessThanOrEqual(0.94);
        expect(p.y).toBeGreaterThanOrEqual(0.06);
        expect(p.y).toBeLessThanOrEqual(0.94);
        expect(p.weight).toBeGreaterThan(0);
        expect(p.weight).toBeLessThanOrEqual(1);
        sumX += p.x;
        sumY += p.y;
      }
      const meanX = sumX / a.length;
      const meanY = sumY / a.length;
      const spreadX = Math.sqrt(
        a.reduce((acc, p) => acc + (p.x - meanX) ** 2, 0) / a.length
      );
      centroids.push({ id: presetMeta.id, meanX, meanY, spreadX });
    }

    // Verify different shapes have non-identical point distributions
    const galaxy = generatePresetPatternPoints('galaxy', 120);
    const infinity = generatePresetPatternPoints('infinity', 120);
    const dna = generatePresetPatternPoints('dna', 120);
    expect(galaxy).not.toEqual(infinity);
    expect(infinity).not.toEqual(dna);
    expect(centroids.every((c) => c.spreadX > 0.08)).toBe(true);

    // Supports high-density 20,000 GPU stardust sampling cleanly
    const highDensity = generatePresetPatternPoints('galaxy', NEBULA_GPU_PARTICLE_COUNT);
    expect(highDensity).toHaveLength(20_000);
  });

  it('generates the MINGYUE moon preset with responsive aspect-corrected off-center placement', () => {
    const centered = generatePresetPatternPoints('moon', 600, 0x6d1e7a);
    const placed = generatePresetPatternPoints('moon', 600, 0x6d1e7a, {
      aspect: 1.6,
      centerX: 0.72,
      centerY: 0.34 + (MINGYUE_MOON_GEOMETRY.cy - 0.5) * -1.0,
      scale: 1.0,
    });

    expect(placed).toHaveLength(600);
    // Crescent population (first 50%) should shift right/up to the placed center and narrow horizontally by aspect
    const crescentCentered = centered.slice(0, 300);
    const crescentPlaced = placed.slice(0, 300);
    const meanXCentered = crescentCentered.reduce((s, p) => s + p.x, 0) / crescentCentered.length;
    const meanXPlaced = crescentPlaced.reduce((s, p) => s + p.x, 0) / crescentPlaced.length;
    const meanYPlaced = crescentPlaced.reduce((s, p) => s + p.y, 0) / crescentPlaced.length;

    expect(meanXPlaced).toBeGreaterThan(meanXCentered + 0.14);
    expect(meanYPlaced).toBeLessThan(0.42);
    for (const p of placed) {
      expect(p.x).toBeGreaterThanOrEqual(0.01);
      expect(p.x).toBeLessThanOrEqual(0.99);
      expect(p.y).toBeGreaterThanOrEqual(0.01);
      expect(p.y).toBeLessThanOrEqual(0.99);
    }
  });

  it('samples bright foreground pixels from transparent/dark image buffer and preserves colors', () => {
    const w = 40;
    const h = 40;
    const rgba = new Uint8ClampedArray(w * h * 4);

    // Draw a bright cyan-teal horizontal bar in the center (y=16..23, x=8..31)
    for (let y = 16; y <= 23; y++) {
      for (let x = 8; x <= 31; x++) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 40;
        rgba[idx + 1] = 220;
        rgba[idx + 2] = 250;
        rgba[idx + 3] = 255;
      }
    }

    const res = samplePointsFromImageData(rgba, w, h, 200, {
      threshold: 0.25,
      invert: 'auto',
      preserveColors: true,
    });

    expect(res.usedFallback).toBe(false);
    expect(res.detectedLightBackground).toBe(false);
    expect(res.activePixelCount).toBe(24 * 8);
    expect(res.points).toHaveLength(200);
    for (const pt of res.points) {
      expect(pt.x).toBeGreaterThanOrEqual(0.05);
      expect(pt.x).toBeLessThanOrEqual(0.95);
      expect(pt.y).toBeGreaterThanOrEqual(0.05);
      expect(pt.y).toBeLessThanOrEqual(0.95);
      expect(pt.rgb).toBeDefined();
      expect(pt.rgb![2]).toBeGreaterThan(pt.rgb![0]); // blue/cyan channel dominates red
    }
  });

  it('auto-detects white backgrounds and samples dark foreground sketches cleanly', () => {
    const w = 36;
    const h = 36;
    const rgba = new Uint8ClampedArray(w * h * 4);

    // Fill entire canvas with opaque white background
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 255;
      rgba[i * 4 + 1] = 255;
      rgba[i * 4 + 2] = 255;
      rgba[i * 4 + 3] = 255;
    }

    // Draw a dark central square (x=12..23, y=12..23)
    for (let y = 12; y <= 23; y++) {
      for (let x = 12; x <= 23; x++) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 15;
        rgba[idx + 1] = 20;
        rgba[idx + 2] = 35;
        rgba[idx + 3] = 255;
      }
    }

    const res = samplePointsFromImageData(rgba, w, h, 160, {
      threshold: 0.35,
      invert: 'auto',
    });

    expect(res.detectedLightBackground).toBe(true);
    expect(res.usedFallback).toBe(false);
    expect(res.activePixelCount).toBe(12 * 12);
    expect(res.points).toHaveLength(160);
  });

  it('falls back gracefully to galaxy pattern when image buffer has no active foreground pixels', () => {
    const empty = new Uint8ClampedArray(20 * 20 * 4);
    const res = samplePointsFromImageData(empty, 20, 20, 120);
    expect(res.usedFallback).toBe(true);
    expect(res.activePixelCount).toBe(0);
    expect(res.points).toHaveLength(120);
  });

  it('assigns particles to knowledge node anchors weighted by linked problems and mastery color', () => {
    const anchors: KnowledgeParticleAnchor[] = [
      { id: 'node-mastered', x: 0.25, y: 0.3, status: 'mastered', linkedProblemCount: 0 },
      { id: 'node-learning', x: 0.75, y: 0.7, status: 'learning', linkedProblemCount: 5 },
    ];

    const assignments = buildKnowledgeParticleAssignments(anchors, 240);
    expect(assignments).toHaveLength(240);

    const masteredCount = assignments.filter((a) => a.ownerNodeId === 'node-mastered').length;
    const learningCount = assignments.filter((a) => a.ownerNodeId === 'node-learning').length;
    expect(masteredCount).toBeGreaterThan(0);
    expect(learningCount).toBeGreaterThan(masteredCount);

    const sampleMastered = assignments.find((a) => a.ownerNodeId === 'node-mastered')!;
    const sampleLearning = assignments.find((a) => a.ownerNodeId === 'node-learning')!;
    expect(sampleMastered.knowledgeRgb).toEqual(MASTERY_PARTICLE_RGB.mastered);
    expect(sampleLearning.knowledgeRgb).toEqual(MASTERY_PARTICLE_RGB.learning);

    // Empty anchor list still returns valid fog vectors
    const emptyAssignments = buildKnowledgeParticleAssignments([], 48);
    expect(emptyAssignments).toHaveLength(48);
  });

  it('persists and sanitizes custom nebula pattern configs in storage', () => {
    const mem = createMemoryStorage();
    expect(loadNebulaPatternConfig(mem)).toEqual(DEFAULT_NEBULA_PATTERN_CONFIG);

    const customText: NebulaPatternConfig = {
      ...DEFAULT_NEBULA_PATTERN_CONFIG,
      mode: 'text',
      text: '∑ π COSMO',
    };
    expect(saveNebulaPatternConfig(customText, mem)).toBe(true);
    expect(loadNebulaPatternConfig(mem)).toEqual(customText);

    const customImage: NebulaPatternConfig = {
      ...DEFAULT_NEBULA_PATTERN_CONFIG,
      mode: 'image',
      imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      imageName: 'nebula-mask.png',
      imageThreshold: 0.45,
      imageInvert: 'dark',
      useImageColors: false,
    };
    saveNebulaPatternConfig(customImage, mem);
    expect(loadNebulaPatternConfig(mem)).toEqual(customImage);

    // Invalid image mode without data URL gracefully falls back to preset mode
    mem.setItem(
      'cosmo-3-nebula-pattern-v1',
      JSON.stringify({ mode: 'image', preset: 'orbit', imageDataUrl: null })
    );
    const sanitized = loadNebulaPatternConfig(mem);
    expect(sanitized.mode).toBe('preset');
    expect(sanitized.preset).toBe('orbit');
  });
});
