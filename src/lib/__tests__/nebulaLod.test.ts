import { describe, expect, it } from 'vitest';
import {
  computeLodDrawCount,
  computeLodPointSizeCompensation,
  getLodTier,
  goldenCoprimeStride,
  NEBULA_LOD_TIERS,
  NebulaLodController,
  parseLodOverride,
  selectInitialLodTier,
} from '../nebulaLod';
import {
  computeMingyuePlacement,
  computeScrollFogZoom,
} from '../../components/MingyueHomeBackdrop';
import { NEBULA_ZOOM_LIMITS } from '../nebulaPatterns';

describe('nebulaLod adaptive LOD system', () => {
  it('defines strictly decreasing particle budgets in multiples of 100', () => {
    for (let i = 0; i < NEBULA_LOD_TIERS.length; i++) {
      const tier = NEBULA_LOD_TIERS[i];
      expect(tier.particleBudget % 100).toBe(0);
      expect(tier.maxPixelRatio).toBeGreaterThan(0);
      if (i > 0) {
        expect(tier.particleBudget).toBeLessThan(NEBULA_LOD_TIERS[i - 1].particleBudget);
      }
    }
  });

  it('selects initial LOD tier from software WebGL, cores, memory, pixel fill-rate, and budget cap', () => {
    expect(
      selectInitialLodTier({
        isSoftwareWebGl: true,
        devicePixelRatio: 2,
        viewportWidth: 1920,
        viewportHeight: 1080,
        hardwareConcurrency: 16,
        deviceMemory: 16,
      })
    ).toBe('low');

    expect(
      selectInitialLodTier({
        isSoftwareWebGl: false,
        devicePixelRatio: 1,
        viewportWidth: 1280,
        viewportHeight: 800,
        hardwareConcurrency: 8,
        deviceMemory: 8,
      })
    ).toBe('ultra');

    // Constrained device + high DPR degrades cleanly
    expect(
      selectInitialLodTier({
        isSoftwareWebGl: false,
        devicePixelRatio: 2,
        viewportWidth: 1920,
        viewportHeight: 1080,
        hardwareConcurrency: 4,
        deviceMemory: 4,
      })
    ).toBe('minimal');

    // Explicit maxParticleBudget caps decorative backdrops (e.g. high <= 14,000)
    expect(
      selectInitialLodTier({
        isSoftwareWebGl: false,
        devicePixelRatio: 1,
        viewportWidth: 1280,
        viewportHeight: 800,
        hardwareConcurrency: 8,
        deviceMemory: 8,
        maxParticleBudget: getLodTier('high').particleBudget,
      })
    ).toBe('high');
  });

  it('parses URL ?lod= overrides safely', () => {
    expect(parseLodOverride('?lod=medium')).toBe('medium');
    expect(parseLodOverride('?foo=1&lod=ULTRA')).toBe('ultra');
    expect(parseLodOverride('?lod=auto')).toBeNull();
    expect(parseLodOverride('?lod=unknown')).toBeNull();
    expect(parseLodOverride('')).toBeNull();
    expect(parseLodOverride(null)).toBeNull();
  });

  it('reduces draw count in fog corridor and compensates point size smoothly', () => {
    const farCount = computeLodDrawCount('ultra', { fogWeight: 0 }, 20_000);
    const fogCount = computeLodDrawCount('ultra', { fogWeight: 1 }, 20_000);
    expect(farCount).toBe(20_000);
    expect(fogCount).toBeLessThan(farCount);
    expect(fogCount % 100).toBe(0);
    expect(fogCount).toBe(15_600);

    const minimalFog = computeLodDrawCount('minimal', { fogWeight: 1 }, 20_000);
    expect(minimalFog).toBeGreaterThanOrEqual(1_000);
    expect(minimalFog % 100).toBe(0);

    expect(computeLodPointSizeCompensation(20_000, 20_000)).toBe(1);
    const lowComp = computeLodPointSizeCompensation(5_000, 20_000);
    const minComp = computeLodPointSizeCompensation(2_500, 20_000);
    expect(lowComp).toBeGreaterThan(1);
    expect(minComp).toBeGreaterThan(lowComp);
    expect(minComp).toBeLessThanOrEqual(1.6);
  });

  it('adapts tier with warmup, hitch rejection, degrade/upgrade hysteresis, and anti-oscillation ceiling', () => {
    const ctrl = new NebulaLodController({
      initialTier: 'high',
      maxTier: 'ultra',
      minTier: 'minimal',
      targetFrameMs: 20,
      warmupFrames: 5,
      degradeAfterMs: 300,
      upgradeAfterMs: 400,
    });

    // Hitches (> 250ms) and warmup frames never trigger immediate changes
    expect(ctrl.recordFrame(400)).toBeNull();
    for (let i = 0; i < 5; i++) {
      expect(ctrl.recordFrame(45)).toBeNull();
    }
    expect(ctrl.tier).toBe('high');

    // Sustained headroom upgrades from high -> ultra
    let upgraded: string | null = null;
    for (let i = 0; i < 60 && !upgraded; i++) {
      upgraded = ctrl.recordFrame(14);
    }
    expect(upgraded).toBe('ultra');
    expect(ctrl.tier).toBe('ultra');

    // Immediate overload after upgrade degrades back to high and locks ceiling at high
    let degraded: string | null = null;
    for (let i = 0; i < 40 && !degraded; i++) {
      degraded = ctrl.recordFrame(35);
    }
    expect(degraded).toBe('high');
    expect(ctrl.tier).toBe('high');
    expect(ctrl.ceiling).toBe('high');

    // Subsequent sustained headroom will not bounce back above ceiling
    for (let i = 0; i < 80; i++) {
      expect(ctrl.recordFrame(12)).toBeNull();
    }
    expect(ctrl.tier).toBe('high');
  });

  it('computes goldenCoprimeStride as a full-period permutation coprime with n', () => {
    for (const n of [17, 100, 540, 20_000]) {
      const stride = goldenCoprimeStride(n);
      expect(stride).toBeGreaterThanOrEqual(1);
      expect(stride).toBeLessThan(n);
      // Verify gcd(stride, n) === 1
      let a = stride;
      let b = n;
      while (b) [a, b] = [b, a % b];
      expect(a).toBe(1);
    }
  });
});

describe('MingyueHomeBackdrop responsive placement & scroll-fog mapping', () => {
  it('places the MINGYUE moon responsively across desktop, tablet, and portrait mobile viewports', () => {
    const desktop = computeMingyuePlacement(1440, 900);
    expect(desktop.aspect).toBeCloseTo(1.6, 3);
    expect(desktop.centerX).toBe(0.72);
    expect(desktop.scale).toBe(1.0);

    const tablet = computeMingyuePlacement(820, 900);
    expect(tablet.centerX).toBe(0.64);
    expect(tablet.scale).toBe(0.92);

    const mobile = computeMingyuePlacement(390, 844);
    expect(mobile.aspect).toBeCloseTo(390 / 844, 3);
    expect(mobile.centerX).toBe(0.6);
    expect(mobile.centerY).toBe(0.22);
    expect(mobile.scale).toBe(0.78);
  });

  it('maps homepage scroll offset monotonically from far moon pattern to particle fog', () => {
    const atTop = computeScrollFogZoom(0);
    const midScroll = computeScrollFogZoom(360);
    const deepScroll = computeScrollFogZoom(720);
    const pastEnd = computeScrollFogZoom(2000);

    expect(atTop).toBe(NEBULA_ZOOM_LIMITS.farPreset);
    expect(midScroll).toBeGreaterThan(atTop);
    expect(deepScroll).toBeGreaterThan(midScroll);
    expect(deepScroll).toBe(0.84);
    expect(pastEnd).toBe(deepScroll);
    expect(computeScrollFogZoom(-100)).toBe(atTop);
  });
});
