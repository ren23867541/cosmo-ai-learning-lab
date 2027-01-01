/**
 * Level-of-Detail (LOD) system for the Three.js GPU particle nebula.
 *
 * The GPU particle buffers are always allocated at full capacity (20,000) and laid out so
 * that ANY prefix of the buffer is a stratified sample of the whole nebula:
 *   - particle roles are interleaved (i % 100)
 *   - pattern points are mapped with a golden-ratio coprime stride
 *   - knowledge-node ownership uses a golden-ratio low-discrepancy sequence
 * LOD therefore only needs `geometry.setDrawRange(0, drawCount)` — no buffer rebuilds,
 * no GC churn — and particle point sizes are gently compensated so sparser tiers keep
 * the same visual coverage.
 *
 * Three inputs decide the live draw count:
 *   1. Initial device tier (software WebGL, cores, memory, fill-rate of viewport)
 *   2. Zoom stage (the fog corridor uses large soft bokeh points → highest overdraw)
 *   3. Runtime adaptive controller (EMA frame time with hysteresis & anti-oscillation ceiling)
 */

export type NebulaLodTierId = 'ultra' | 'high' | 'medium' | 'low' | 'minimal';

export interface NebulaLodTier {
  id: NebulaLodTierId;
  label: string;
  /** Maximum particles drawn at this tier (multiple of 100 to preserve role interleave) */
  particleBudget: number;
  /** Device pixel ratio cap for the WebGL drawing buffer at this tier */
  maxPixelRatio: number;
}

export const NEBULA_LOD_TIERS: ReadonlyArray<NebulaLodTier> = [
  { id: 'ultra', label: '超清', particleBudget: 20_000, maxPixelRatio: 1.5 },
  { id: 'high', label: '高清', particleBudget: 14_000, maxPixelRatio: 1.25 },
  { id: 'medium', label: '均衡', particleBudget: 9_000, maxPixelRatio: 1 },
  { id: 'low', label: '流畅', particleBudget: 5_000, maxPixelRatio: 1 },
  { id: 'minimal', label: '极简', particleBudget: 2_500, maxPixelRatio: 0.85 },
];

export const NEBULA_LOD_TIER_IDS: ReadonlyArray<NebulaLodTierId> = NEBULA_LOD_TIERS.map((t) => t.id);

const ROLE_INTERLEAVE_PERIOD = 100;
const MIN_DRAW_COUNT = 1_000;

export function getLodTier(id: NebulaLodTierId): NebulaLodTier {
  return NEBULA_LOD_TIERS.find((t) => t.id === id) ?? NEBULA_LOD_TIERS[0];
}

export function getLodTierIndex(id: NebulaLodTierId): number {
  const idx = NEBULA_LOD_TIER_IDS.indexOf(id);
  return idx < 0 ? 0 : idx;
}

function clampIndex(idx: number): number {
  return Math.max(0, Math.min(NEBULA_LOD_TIERS.length - 1, idx));
}

export interface NebulaLodEnvironment {
  isSoftwareWebGl: boolean;
  devicePixelRatio: number;
  viewportWidth: number;
  viewportHeight: number;
  hardwareConcurrency?: number;
  /** navigator.deviceMemory in GB (Chromium only) */
  deviceMemory?: number;
  /** Optional cap on particle budget (e.g. decorative backgrounds) */
  maxParticleBudget?: number;
}

/**
 * Pick the starting LOD tier from static device capabilities. Returns the highest-quality
 * tier expected to sustain smooth frame pacing; the adaptive controller refines it live.
 */
export function selectInitialLodTier(env: NebulaLodEnvironment): NebulaLodTierId {
  let idx = 0;

  if (env.isSoftwareWebGl) {
    idx = getLodTierIndex('low');
  } else {
    const cores = env.hardwareConcurrency ?? 8;
    const memory = env.deviceMemory ?? 8;
    if (cores <= 4) idx += 1;
    if (cores <= 2) idx += 1;
    if (memory <= 4) idx += 1;
    if (memory <= 2) idx += 1;

    // Fill-rate pressure: physical pixels the additive point sprites must shade
    const dpr = Math.max(0.5, Math.min(env.devicePixelRatio || 1, 3));
    const physicalPixels = Math.max(1, env.viewportWidth) * Math.max(1, env.viewportHeight) * dpr * dpr;
    if (physicalPixels > 6_000_000) idx += 2;
    else if (physicalPixels > 3_000_000) idx += 1;
  }

  if (env.maxParticleBudget !== undefined) {
    while (idx < NEBULA_LOD_TIERS.length - 1 && NEBULA_LOD_TIERS[idx].particleBudget > env.maxParticleBudget) {
      idx += 1;
    }
  }

  return NEBULA_LOD_TIERS[clampIndex(idx)].id;
}

/**
 * Parse `?lod=ultra|high|medium|low|minimal|auto` from a URL search string.
 * Returns `null` when absent or invalid (meaning: automatic selection).
 */
export function parseLodOverride(search: string | null | undefined): NebulaLodTierId | null {
  if (!search) return null;
  try {
    const value = new URLSearchParams(search).get('lod')?.trim().toLowerCase();
    if (value && (NEBULA_LOD_TIER_IDS as ReadonlyArray<string>).includes(value)) {
      return value as NebulaLodTierId;
    }
  } catch {
    // Ignore malformed query strings
  }
  return null;
}

/**
 * Live GPU draw count for a tier under the current multi-scale zoom state.
 * The fog corridor renders enlarged soft bokeh sprites (≈1.55× size) with heavy overdraw,
 * so it trims up to 22% of the budget; far-pattern and near-knowledge views use the full budget.
 */
export function computeLodDrawCount(
  tierId: NebulaLodTierId,
  zoomState: { fogWeight: number },
  capacity: number
): number {
  const tier = getLodTier(tierId);
  const budget = Math.min(capacity, tier.particleBudget);
  const fog = Math.max(0, Math.min(1, zoomState.fogWeight || 0));
  const scaled = budget * (1 - 0.22 * fog);
  const snapped = Math.floor(scaled / ROLE_INTERLEAVE_PERIOD) * ROLE_INTERLEAVE_PERIOD;
  return Math.max(Math.min(MIN_DRAW_COUNT, capacity), Math.min(capacity, snapped));
}

/**
 * Point size compensation so sparser tiers retain similar luminous area coverage.
 * Quarter-power keeps shapes crisp (pure sqrt would blur the far-view pattern).
 */
export function computeLodPointSizeCompensation(drawCount: number, capacity: number): number {
  if (drawCount <= 0 || capacity <= 0) return 1;
  return Math.max(1, Math.min(1.6, Math.pow(capacity / drawCount, 0.25)));
}

export interface NebulaLodControllerOptions {
  initialTier: NebulaLodTierId;
  /** Best tier the controller may upgrade to */
  maxTier?: NebulaLodTierId;
  /** Worst tier the controller may degrade to */
  minTier?: NebulaLodTierId;
  /** Target frame time in ms (default 1000/50 ≈ 20ms) */
  targetFrameMs?: number;
  /** Frames ignored after start / tier change before judging (default 24) */
  warmupFrames?: number;
  /** Sustained over-budget time before degrading (default 1400ms) */
  degradeAfterMs?: number;
  /** Sustained headroom time before upgrading (default 5000ms) */
  upgradeAfterMs?: number;
}

/**
 * Runtime adaptive LOD controller. Pure & deterministic — feed frame deltas, it returns a new
 * tier when quality should change. Includes warmup, hysteresis, hitch rejection and an
 * anti-oscillation ceiling: if an upgrade is quickly followed by a degrade, the controller
 * never attempts that higher tier again for this session.
 */
export class NebulaLodController {
  private tierIdx: number;
  private readonly bestIdx: number;
  private worstIdx: number;
  private ceilingIdx: number;
  private readonly targetFrameMs: number;
  private readonly warmupFrames: number;
  private readonly degradeAfterMs: number;
  private readonly upgradeAfterMs: number;

  private emaMs = 0;
  private framesSinceChange = 0;
  private overBudgetMs = 0;
  private headroomMs = 0;
  private msSinceUpgrade = Number.POSITIVE_INFINITY;
  private lastChangeWasUpgrade = false;

  constructor(options: NebulaLodControllerOptions) {
    this.bestIdx = getLodTierIndex(options.maxTier ?? 'ultra');
    this.worstIdx = Math.max(this.bestIdx, getLodTierIndex(options.minTier ?? 'minimal'));
    this.tierIdx = Math.max(this.bestIdx, Math.min(this.worstIdx, getLodTierIndex(options.initialTier)));
    this.ceilingIdx = this.bestIdx;
    this.targetFrameMs = options.targetFrameMs ?? 1000 / 50;
    this.warmupFrames = options.warmupFrames ?? 24;
    this.degradeAfterMs = options.degradeAfterMs ?? 1400;
    this.upgradeAfterMs = options.upgradeAfterMs ?? 5000;
  }

  get tier(): NebulaLodTierId {
    return NEBULA_LOD_TIERS[this.tierIdx].id;
  }

  get averageFrameMs(): number {
    return this.emaMs;
  }

  get ceiling(): NebulaLodTierId {
    return NEBULA_LOD_TIERS[this.ceilingIdx].id;
  }

  /** Record one frame delta (ms). Returns the new tier id if quality changed, otherwise null. */
  recordFrame(dtMs: number): NebulaLodTierId | null {
    // Reject hitches (tab switches, GC pauses, breakpoints) and invalid samples
    if (!Number.isFinite(dtMs) || dtMs <= 0 || dtMs > 250) return null;

    this.msSinceUpgrade += dtMs;
    this.framesSinceChange += 1;
    this.emaMs = this.emaMs === 0 ? dtMs : this.emaMs + (dtMs - this.emaMs) * 0.1;
    if (this.framesSinceChange <= this.warmupFrames) return null;

    if (this.emaMs > this.targetFrameMs * 1.25) {
      this.overBudgetMs += dtMs;
      this.headroomMs = 0;
    } else if (this.emaMs < this.targetFrameMs * 0.9) {
      // RAF is vsync-capped (~16.7ms @60Hz), so "headroom" means sustaining >= ~55fps
      this.headroomMs += dtMs;
      this.overBudgetMs = 0;
    } else {
      this.overBudgetMs = Math.max(0, this.overBudgetMs - dtMs);
      this.headroomMs = Math.max(0, this.headroomMs - dtMs);
    }

    if (this.overBudgetMs >= this.degradeAfterMs && this.tierIdx < this.worstIdx) {
      // Anti-oscillation: an upgrade that immediately failed caps quality below it
      if (this.lastChangeWasUpgrade && this.msSinceUpgrade < 6000) {
        this.ceilingIdx = Math.max(this.ceilingIdx, this.tierIdx + 1);
      }
      return this.applyChange(this.tierIdx + 1, false);
    }

    if (this.headroomMs >= this.upgradeAfterMs && this.tierIdx > Math.max(this.bestIdx, this.ceilingIdx)) {
      return this.applyChange(this.tierIdx - 1, true);
    }

    return null;
  }

  private applyChange(nextIdx: number, isUpgrade: boolean): NebulaLodTierId {
    this.tierIdx = clampIndex(nextIdx);
    this.framesSinceChange = 0;
    this.overBudgetMs = 0;
    this.headroomMs = 0;
    this.emaMs = 0;
    this.lastChangeWasUpgrade = isUpgrade;
    if (isUpgrade) this.msSinceUpgrade = 0;
    return this.tier;
  }
}

/** Smallest positive integer >= ~0.618·n that is coprime with n (golden-ratio stride). */
export function goldenCoprimeStride(n: number): number {
  const len = Math.max(1, Math.floor(n));
  if (len <= 2) return 1;
  const gcd = (a: number, b: number): number => {
    while (b) [a, b] = [b, a % b];
    return a;
  };
  let s = Math.max(1, Math.round(len * 0.6180339887));
  while (gcd(s, len) !== 1) s += 1;
  return s % len || 1;
}
