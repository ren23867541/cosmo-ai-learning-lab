import { describe, expect, it } from 'vitest';
import {
  buildConstellationFilaments,
  createSeededRng,
  generateNebulaStars,
  getNebulaClouds,
} from '../../components/NebulaStarfield';

describe('NebulaStarfield deterministic MINGYUE premium generator', () => {
  it('produces reproducible pseudo-random sequences from the same seed', () => {
    const a = createSeededRng(0x3c91a7);
    const b = createSeededRng(0x3c91a7);
    for (let i = 0; i < 20; i++) {
      expect(a()).toBe(b());
    }
  });

  it('generates bounded multi-layer starfields for app and graph variants', () => {
    const appStars = generateNebulaStars('app', 1280, 800);
    const graphStars = generateNebulaStars('graph', 720, 470);

    expect(appStars.length).toBeGreaterThanOrEqual(95);
    expect(appStars.length).toBeLessThanOrEqual(220);
    expect(graphStars.length).toBeGreaterThanOrEqual(88);
    expect(graphStars.length).toBeLessThanOrEqual(185);

    for (const s of [...appStars, ...graphStars]) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(1);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThanOrEqual(1);
      expect(s.radius).toBeGreaterThan(0);
      expect(s.baseAlpha).toBeGreaterThan(0);
      expect(s.baseAlpha).toBeLessThanOrEqual(1);
      expect([0, 1, 2]).toContain(s.layer);
      expect(s.rgb).toHaveLength(3);
    }

    // Both variants should include all 3 parallax depth layers
    expect(new Set(appStars.map((s) => s.layer)).size).toBe(3);
    expect(new Set(graphStars.map((s) => s.layer)).size).toBe(3);
  });

  it('provides MINGYUE volumetric nebula cloud layers and valid constellation filaments', () => {
    const appClouds = getNebulaClouds('app');
    const graphClouds = getNebulaClouds('graph');
    expect(appClouds.length).toBeGreaterThanOrEqual(4);
    expect(graphClouds.length).toBeGreaterThanOrEqual(4);

    const stars = generateNebulaStars('graph', 720, 470);
    const filaments = buildConstellationFilaments(stars);
    expect(filaments.length).toBeGreaterThan(0);
    expect(filaments.length).toBeLessThanOrEqual(14);
    for (const f of filaments) {
      expect(f.from).toBeGreaterThanOrEqual(0);
      expect(f.from).toBeLessThan(stars.length);
      expect(f.to).toBeGreaterThanOrEqual(0);
      expect(f.to).toBeLessThan(stars.length);
      expect(f.from).not.toBe(f.to);
      expect(f.alpha).toBeGreaterThan(0);
    }
  });
});
