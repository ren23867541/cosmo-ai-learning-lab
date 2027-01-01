import { describe, expect, it } from 'vitest';
import { CANONICAL_KNOWLEDGE_RELATIONS } from '../../data/knowledgeGraph';
import {
  generatePresetPatternPoints,
  NEBULA_GPU_PARTICLE_COUNT,
  type KnowledgeParticleAnchor,
} from '../nebulaPatterns';
import {
  buildGpuParticleBuffers,
  buildNeuralPathRibbonBuffers,
  computeNeuralConductionPaths,
  computeQuadraticBezierWorld,
  enqueuePulseWave,
  fillPatternBuffers,
  GPU_PARTICLE_COUNT,
  GPU_PARTICLES_FRAGMENT_SHADER,
  GPU_PARTICLES_VERTEX_SHADER,
  MAX_PULSE_WAVES,
  NEBULA_VORTEX_FRAGMENT_SHADER,
  NEBULA_VORTEX_VERTEX_SHADER,
  NEURAL_GOLD_PATH_FRAGMENT_SHADER,
  NEURAL_GOLD_PATH_VERTEX_SHADER,
  normToWorldX,
  normToWorldY,
  PULSE_DIFFUSION_FRAGMENT_SHADER,
  PULSE_DIFFUSION_VERTEX_SHADER,
} from '../threeNebulaEngine';

const SAMPLE_ANCHORS: KnowledgeParticleAnchor[] = [
  { id: 'math-deriv-01', x: 0.16, y: 0.18, status: 'consolidating', linkedProblemCount: 1 },
  { id: 'math-deriv-02', x: 0.42, y: 0.14, status: 'unassessed', linkedProblemCount: 0 },
  { id: 'math-deriv-03', x: 0.42, y: 0.28, status: 'learning', linkedProblemCount: 3, isSelected: true },
  { id: 'math-deriv-04', x: 0.72, y: 0.22, status: 'learning', linkedProblemCount: 2 },
  { id: 'math-trig-04', x: 0.72, y: 0.54, status: 'mastered', linkedProblemCount: 1 },
  { id: 'math-seq-04', x: 0.72, y: 0.78, status: 'unassessed', linkedProblemCount: 0 },
];

describe('threeNebulaEngine (20,000 GPU particles, Neural Conduction Gold Path, Pulse Diffusion, Nebula Vortex)', () => {
  it('builds deterministic 20,000-particle GPU attribute buffers with bounded stardust, vortex, and neural carrier roles', () => {
    expect(GPU_PARTICLE_COUNT).toBe(20_000);
    expect(NEBULA_GPU_PARTICLE_COUNT).toBe(20_000);

    const patternPoints = generatePresetPatternPoints('galaxy', GPU_PARTICLE_COUNT);
    expect(patternPoints).toHaveLength(20_000);

    const buffersA = buildGpuParticleBuffers(patternPoints, SAMPLE_ANCHORS, {
      count: GPU_PARTICLE_COUNT,
      usePatternColors: false,
    });
    const buffersB = buildGpuParticleBuffers(patternPoints, SAMPLE_ANCHORS, {
      count: GPU_PARTICLE_COUNT,
      usePatternColors: false,
    });

    expect(buffersA.count).toBe(20_000);
    expect(buffersA.patternPos).toHaveLength(20_000 * 3);
    expect(buffersA.patternColor).toHaveLength(20_000 * 3);
    expect(buffersA.nodeIndex).toHaveLength(20_000);
    expect(buffersA.orbitParams).toHaveLength(20_000 * 4);
    expect(buffersA.vortexParams).toHaveLength(20_000 * 4);
    expect(buffersA.seedParams).toHaveLength(20_000 * 4);
    expect(buffersA.edgeParams).toHaveLength(20_000 * 4);

    // Deterministic across runs
    expect(buffersA.patternPos[0]).toBe(buffersB.patternPos[0]);
    expect(buffersA.patternPos[19_999 * 3]).toBe(buffersB.patternPos[19_999 * 3]);

    // Verify 3-population role partition sums to 20,000
    const { stardust, vortex, neuralCarrier } = buffersA.roleCounts;
    expect(stardust + vortex + neuralCarrier).toBe(20_000);
    expect(stardust).toBe(16_400);
    expect(vortex).toBe(2_000);
    expect(neuralCarrier).toBe(1_600);

    // Spot-check finite NDC bounds & valid node ownership indices
    for (let i = 0; i < 20_000; i += 97) {
      const wx = buffersA.patternPos[i * 3];
      const wy = buffersA.patternPos[i * 3 + 1];
      const r = buffersA.patternColor[i * 3];
      const g = buffersA.patternColor[i * 3 + 1];
      const b = buffersA.patternColor[i * 3 + 2];
      expect(wx).toBeGreaterThanOrEqual(-1.1);
      expect(wx).toBeLessThanOrEqual(1.1);
      expect(wy).toBeGreaterThanOrEqual(-1.1);
      expect(wy).toBeLessThanOrEqual(1.1);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThanOrEqual(1);
      expect(g).toBeGreaterThanOrEqual(0);
      expect(g).toBeLessThanOrEqual(1);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThanOrEqual(1);
      expect(buffersA.nodeIndex[i]).toBeGreaterThanOrEqual(0);
      expect(buffersA.nodeIndex[i]).toBeLessThan(SAMPLE_ANCHORS.length);
    }
  });

  it('in-place morph buffer updater preserves custom image RGB colors', () => {
    const customPts = [
      { x: 0.25, y: 0.25, weight: 0.9, rgb: [255, 210, 80] as const },
      { x: 0.75, y: 0.75, weight: 0.8, rgb: [56, 189, 248] as const },
    ];
    const pos = new Float32Array(200 * 3);
    const col = new Float32Array(200 * 3);

    fillPatternBuffers(customPts, true, pos, col);

    expect(col[0]).toBeCloseTo(1.0, 2);
    expect(col[1]).toBeCloseTo(210 / 255, 2);
    expect(col[2]).toBeCloseTo(80 / 255, 2);
    expect(pos[0]).toBeCloseTo(normToWorldX(0.25), 1);
    expect(pos[1]).toBeCloseTo(normToWorldY(0.25), 1);
  });

  it('computes multi-hop Neural Conduction Gold Paths centered on selected node and builds ribbon geometry', () => {
    const net = computeNeuralConductionPaths(
      'math-deriv-03',
      CANONICAL_KNOWLEDGE_RELATIONS,
      SAMPLE_ANCHORS,
      0.14
    );

    expect(net.selectedNodeId).toBe('math-deriv-03');
    expect(net.nodeHops['math-deriv-03']).toBe(0);
    // Upstream prerequisite math-deriv-01 -> math-deriv-03
    expect(net.nodeHops['math-deriv-01']).toBe(1);
    // Downstream evolution math-deriv-03 -> math-deriv-04
    expect(net.nodeHops['math-deriv-04']).toBe(1);
    // Direct confusable neighbor math-deriv-03 <-> math-trig-04
    expect(net.nodeHops['math-trig-04']).toBe(1);

    expect(net.edges.length).toBeGreaterThanOrEqual(3);
    const hasUpstream = net.edges.some(
      (e) => e.sourceId === 'math-deriv-01' && e.targetId === 'math-deriv-03' && e.direction === 'upstream'
    );
    const hasDownstream = net.edges.some(
      (e) => e.sourceId === 'math-deriv-03' && e.targetId === 'math-deriv-04' && e.direction === 'downstream'
    );
    expect(hasUpstream).toBe(true);
    expect(hasDownstream).toBe(true);

    // Build GPU ribbon mesh buffers from neural edges
    const ribbons = buildNeuralPathRibbonBuffers(net.edges, SAMPLE_ANCHORS, 1.5, 20, 0.01);
    expect(ribbons.edgeCount).toBe(net.edges.length);
    expect(ribbons.vertexCount).toBe(net.edges.length * (20 + 1) * 2);
    expect(ribbons.indices.length).toBe(net.edges.length * 20 * 2 * 3);
    expect(ribbons.positions.every((v) => Number.isFinite(v))).toBe(true);
  });

  it('aligns quadratic Bézier world control points accurately and manages 4-slot Pulse Diffusion ring buffer', () => {
    const bez = computeQuadraticBezierWorld(0.2, 0.5, 0.8, 0.5, 0.14);
    expect(bez.start[0]).toBeCloseTo(-0.6, 5);
    expect(bez.start[1]).toBeCloseTo(0.0, 5);
    expect(bez.end[0]).toBeCloseTo(0.6, 5);
    expect(bez.end[1]).toBeCloseTo(0.0, 5);
    // Horizontal edge curves upward in screen y (negative screen dy => positive world y)
    expect(bez.ctrl[0]).toBeCloseTo(0.0, 5);
    expect(bez.ctrl[1]).toBeGreaterThan(0.1);

    let pulses = enqueuePulseWave([], 0.1, -0.2, 1.0, 1.1);
    expect(pulses).toHaveLength(MAX_PULSE_WAVES);
    pulses = enqueuePulseWave(pulses, 0.2, 0.3, 2.0, 1.0);
    pulses = enqueuePulseWave(pulses, -0.4, 0.1, 3.0, 0.9);
    pulses = enqueuePulseWave(pulses, 0.5, -0.5, 4.0, 1.2);
    // 5th pulse replaces oldest (startTime=1.0)
    pulses = enqueuePulseWave(pulses, 0.0, 0.0, 5.0, 1.3);
    const startTimes = pulses.map((p) => p.startTime).sort((a, b) => a - b);
    expect(startTimes).toEqual([2.0, 3.0, 4.0, 5.0]);
  });

  it('provides complete GLSL shader programs with all GPU uniforms and attributes wired', () => {
    expect(NEBULA_VORTEX_VERTEX_SHADER).toContain('vUv');
    expect(NEBULA_VORTEX_FRAGMENT_SHADER).toContain('uVortexStrength');
    expect(NEBULA_VORTEX_FRAGMENT_SHADER).toContain('uFogWeight');

    expect(PULSE_DIFFUSION_VERTEX_SHADER).toContain('vWorld');
    expect(PULSE_DIFFUSION_FRAGMENT_SHADER).toContain('uPulses[4]');

    expect(NEURAL_GOLD_PATH_VERTEX_SHADER).toContain('aHopDelay');
    expect(NEURAL_GOLD_PATH_FRAGMENT_SHADER).toContain('uLastPulseTime');

    expect(GPU_PARTICLES_VERTEX_SHADER).toContain('aPrevPatternPos');
    expect(GPU_PARTICLES_VERTEX_SHADER).toContain('aPatternPos');
    expect(GPU_PARTICLES_VERTEX_SHADER).toContain('uNodePos[24]');
    expect(GPU_PARTICLES_VERTEX_SHADER).toContain('uEdgeStart[24]');
    expect(GPU_PARTICLES_VERTEX_SHADER).toContain('uPulses[4]');
    expect(GPU_PARTICLES_VERTEX_SHADER).toContain('uVortexStrength');
    expect(GPU_PARTICLES_VERTEX_SHADER).toContain('uLodSizeComp');
    expect(GPU_PARTICLES_FRAGMENT_SHADER).toContain('vFogSoftness');
  });

  it('stratifies pattern and node-ownership prefixes so LOD draw ranges sample the full nebula uniformly', () => {
    const patternPoints = generatePresetPatternPoints('moon', GPU_PARTICLE_COUNT);
    const buffers = buildGpuParticleBuffers(patternPoints, SAMPLE_ANCHORS, {
      count: GPU_PARTICLE_COUNT,
      usePatternColors: false,
    });

    // Check that the minimal LOD prefix (first 2,500 particles) covers every anchor node
    const prefixCount = 2_500;
    const nodeHits = new Array(SAMPLE_ANCHORS.length).fill(0);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < prefixCount; i++) {
      nodeHits[buffers.nodeIndex[i]] += 1;
      const wx = buffers.patternPos[i * 3];
      const wy = buffers.patternPos[i * 3 + 1];
      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wy < minY) minY = wy;
      if (wy > maxY) maxY = wy;
    }

    for (const hits of nodeHits) {
      expect(hits).toBeGreaterThan(100);
    }
    expect(maxX - minX).toBeGreaterThan(0.8);
    expect(maxY - minY).toBeGreaterThan(0.8);
  });
});
