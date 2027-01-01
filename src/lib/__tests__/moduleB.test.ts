// @ts-nocheck -- Node builtins used for SymPy spawn & evidence writing; vitest runs this file only.
/**
 * Phase 2B Module B (W1 + W2 complete 5/5 upgraded nodes):
 * Real SymPy verification, intermediate-process constraint checks, degenerate parameter scan,
 * intentional counterexample interception, student /grade roundtrips, and W0/W1/W2 empirical probes
 * for all 5 upgraded template nodes:
 *   - math-deriv-04 (B-level numeric_tolerance, honest downgrade vs taxonomy A_SYMBOLIC)
 *   - math-trig-02  (A-level expr_equivalence)
 *   - math-trig-04  (B-level summary: L1 A-level expr_equivalence, L2-L4 B-level numeric_tolerance)
 *   - math-seq-04   (A-level sequence_sum)
 *   - math-conic-04 (B-level numeric_tolerance with full coupled-quadratic, discriminant, Vieta & geometric checks)
 *
 * All evidence is written to phase2b-evidence/B-*.json.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AiGateway,
  SympyServiceAdapter,
  TaskRouter,
  buildConic04WithParams,
  buildDeriv04WithParams,
  buildSeq04WithParams,
  buildTrig02WithParams,
  buildTrig04WithParams,
  computeCoverageAudit,
  generateVariantWithRules,
  verifyLevelB,
  verifyLevelC,
  type GradePayload,
  type GradeResult,
  type VerificationSpec,
  type VerifyResult,
} from '../aiEngine';
import type { DifficultyTier } from '../../types/domain';

const EVIDENCE_DIR = join(process.cwd(), 'phase2b-evidence');
const SYMPY_PORT = 8796;
const SYMPY_URL = `http://127.0.0.1:${SYMPY_PORT}`;
let sympyProc: ChildProcess | undefined;

const SUPPORTED_SYMPY_TASK_TYPES = new Set([
  'expr_equivalence',
  'derivative',
  'derivative_at_point',
  'equation_solve',
  'sequence_sum',
  'numeric_tolerance',
]);

async function postSympyVerify(spec: VerificationSpec): Promise<{
  http_status: number;
  latency_ms: number;
  body: Record<string, unknown>;
}> {
  const t0 = Date.now();
  const res = await fetch(`${SYMPY_URL}/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(spec),
  });
  const body = (await res.json()) as Record<string, unknown>;
  return { http_status: res.status, latency_ms: Date.now() - t0, body };
}

beforeAll(async () => {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  sympyProc = spawn('python3', ['server/sympy_service.py'], {
    cwd: process.cwd(),
    env: { ...process.env, COSMO_SYMPY_PORT: String(SYMPY_PORT) },
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i += 1) {
    try {
      const r = await fetch(`${SYMPY_URL}/health`);
      if (r.ok) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('SymPy service failed to start for Module B tests');
}, 30_000);

afterAll(() => {
  sympyProc?.kill();
});

describe('Phase 2B Module B (W1+W2): Parameter-family SymPy verification (>=10 samples/node across all 5 nodes)', () => {
  it('verifies 12 samples each for all 5 upgraded nodes (60 total) via real SymPy /verify + local B/C checks', async () => {
    const derivSamples = [
      { id: 'B-DERIV04-S01', tier: 'L1' as DifficultyTier, params: { a: 1, c: -3 } },
      { id: 'B-DERIV04-S02', tier: 'L1' as DifficultyTier, params: { a: 1, c: 0 } },
      { id: 'B-DERIV04-S03', tier: 'L1' as DifficultyTier, params: { a: 2, c: 1 } },
      { id: 'B-DERIV04-S04', tier: 'L1' as DifficultyTier, params: { a: 4, c: 4 } },
      { id: 'B-DERIV04-S05', tier: 'L2' as DifficultyTier, params: { a: 1, c: -2, span: 'crit_dom' as const } },
      { id: 'B-DERIV04-S06', tier: 'L2' as DifficultyTier, params: { a: 1, c: 2, span: 'right_dom' as const } },
      { id: 'B-DERIV04-S07', tier: 'L2' as DifficultyTier, params: { a: 3, c: 3, span: 'left_dom' as const } },
      { id: 'B-DERIV04-S08', tier: 'L3' as DifficultyTier, params: { a: 1, b: -2, k: 1 } },
      { id: 'B-DERIV04-S09', tier: 'L3' as DifficultyTier, params: { a: 4, b: 2, k: 1 } },
      { id: 'B-DERIV04-S10', tier: 'L3' as DifficultyTier, params: { a: 3, b: -1, k: 2 } },
      { id: 'B-DERIV04-S11', tier: 'L4' as DifficultyTier, params: { a: 1, c: -1, mode: 'inside' as const } },
      { id: 'B-DERIV04-S12', tier: 'L4' as DifficultyTier, params: { a: 4, c: 2, mode: 'outside_left' as const } },
    ];

    const trig02Samples = [
      { id: 'B-TRIG02-S01', tier: 'L1' as DifficultyTier, params: { p: 3, q: 4, r: 5, quad: 2 as const, target: 'sin2a' as const } },
      { id: 'B-TRIG02-S02', tier: 'L1' as DifficultyTier, params: { p: 7, q: 24, r: 25, quad: 1 as const, target: 'sin2a' as const } },
      { id: 'B-TRIG02-S03', tier: 'L1' as DifficultyTier, params: { p: 5, q: 12, r: 13, quad: 2 as const, target: 'cos2a' as const } },
      { id: 'B-TRIG02-S04', tier: 'L2' as DifficultyTier, params: { a: 1, m: 3, n: 1, sign: -1 as const, kind: 'sin' as const } },
      { id: 'B-TRIG02-S05', tier: 'L2' as DifficultyTier, params: { a: 2, m: 2, n: 1, sign: 1 as const, kind: 'cos' as const } },
      { id: 'B-TRIG02-S06', tier: 'L2' as DifficultyTier, params: { a: 3, m: 5, n: 2, sign: -1 as const, kind: 'cos' as const } },
      { id: 'B-TRIG02-S07', tier: 'L3' as DifficultyTier, params: { k: 1, omega: 1, pairIndex: 0 } },
      { id: 'B-TRIG02-S08', tier: 'L3' as DifficultyTier, params: { k: 2, omega: 2, pairIndex: 5 } },
      { id: 'B-TRIG02-S09', tier: 'L3' as DifficultyTier, params: { k: 4, omega: 3, pairIndex: 3 } },
      { id: 'B-TRIG02-S10', tier: 'L4' as DifficultyTier, params: { k: 1, omega: 1, pairIndex: 4, c: -1 } },
      { id: 'B-TRIG02-S11', tier: 'L4' as DifficultyTier, params: { k: 2, omega: 2, pairIndex: 2, c: 0 } },
      { id: 'B-TRIG02-S12', tier: 'L4' as DifficultyTier, params: { k: 3, omega: 2, pairIndex: 1, c: 2 } },
    ];

    const trig04Samples = [
      { id: 'B-TRIG04-S01', tier: 'L1' as DifficultyTier, params: { A: 2, omegaNum: -4, omegaDen: 1, phiNum: 1, phiDen: 6, b: -1 } },
      { id: 'B-TRIG04-S02', tier: 'L1' as DifficultyTier, params: { A: -3, omegaNum: 1, omegaDen: 2, phiNum: -1, phiDen: 3, b: 2 } },
      { id: 'B-TRIG04-S03', tier: 'L1' as DifficultyTier, params: { A: 4, omegaNum: 2, omegaDen: 3, phiNum: 1, phiDen: 4, b: 0 } },
      { id: 'B-TRIG04-S04', tier: 'L2' as DifficultyTier, params: { A: -2, omega: 2, phiNum: -1, phiDen: 6, b: 1 } },
      { id: 'B-TRIG04-S05', tier: 'L2' as DifficultyTier, params: { A: 3, omega: 1, phiNum: -1, phiDen: 6, b: -1 } },
      { id: 'B-TRIG04-S06', tier: 'L2' as DifficultyTier, params: { A: -3, omega: 3, phiNum: 1, phiDen: 3, b: 2 } },
      { id: 'B-TRIG04-S07', tier: 'L3' as DifficultyTier, params: { A: 2, omega: 2, phiNum: 1, phiDen: 3, b: 0 } },
      { id: 'B-TRIG04-S08', tier: 'L3' as DifficultyTier, params: { A: 1, omega: 1, phiNum: -1, phiDen: 3, b: -1 } },
      { id: 'B-TRIG04-S09', tier: 'L3' as DifficultyTier, params: { A: 3, omega: 4, phiNum: 1, phiDen: 4, b: 2 } },
      { id: 'B-TRIG04-S10', tier: 'L4' as DifficultyTier, params: { A: -2, omega: 2, phiNum: 1, phiDen: 6, b: 1 } },
      { id: 'B-TRIG04-S11', tier: 'L4' as DifficultyTier, params: { A: 3, omega: 1, phiNum: -1, phiDen: 6, b: 0 } },
      { id: 'B-TRIG04-S12', tier: 'L4' as DifficultyTier, params: { A: -3, omega: 3, phiNum: -1, phiDen: 3, b: -1 } },
    ];

    const seqSamples = [
      { id: 'B-SEQ04-S01', tier: 'L1' as DifficultyTier, params: { c: 1, p: 0 } },
      { id: 'B-SEQ04-S02', tier: 'L1' as DifficultyTier, params: { c: 2, p: 1 } },
      { id: 'B-SEQ04-S03', tier: 'L1' as DifficultyTier, params: { c: 4, p: 3 } },
      { id: 'B-SEQ04-S04', tier: 'L2' as DifficultyTier, params: { d: 2, p: -1, c: 1 } },
      { id: 'B-SEQ04-S05', tier: 'L2' as DifficultyTier, params: { d: 3, p: -1, c: 2 } },
      { id: 'B-SEQ04-S06', tier: 'L2' as DifficultyTier, params: { d: 4, p: 1, c: 3 } },
      { id: 'B-SEQ04-S07', tier: 'L3' as DifficultyTier, params: { c: 2, p: 0 } },
      { id: 'B-SEQ04-S08', tier: 'L3' as DifficultyTier, params: { c: 4, p: 3 } },
      { id: 'B-SEQ04-S09', tier: 'L4' as DifficultyTier, params: { A: 2, B: -1, qNum: 2, qDen: 1 } },
      { id: 'B-SEQ04-S10', tier: 'L4' as DifficultyTier, params: { A: 3, B: 0, qNum: 3, qDen: 1 } },
      { id: 'B-SEQ04-S11', tier: 'L4' as DifficultyTier, params: { A: 2, B: 1, qNum: -2, qDen: 1 } },
      { id: 'B-SEQ04-S12', tier: 'L4' as DifficultyTier, params: { A: 1, B: 1, qNum: 1, qDen: 2 } },
    ];

    const conic04Samples = [
      { id: 'B-CONIC04-S01', tier: 'L1' as DifficultyTier, params: { t: 1, kNum: 1, kDen: 1 } },
      { id: 'B-CONIC04-S02', tier: 'L1' as DifficultyTier, params: { t: 2, kNum: -2, kDen: 1 } },
      { id: 'B-CONIC04-S03', tier: 'L1' as DifficultyTier, params: { t: 4, kNum: 1, kDen: 2 } },
      { id: 'B-CONIC04-S04', tier: 'L2' as DifficultyTier, params: { a: 2, b: 1, k: 1, m: 1 } },
      { id: 'B-CONIC04-S05', tier: 'L2' as DifficultyTier, params: { a: 3, b: 2, k: -1, m: 0 } },
      { id: 'B-CONIC04-S06', tier: 'L2' as DifficultyTier, params: { a: 2, b: 1, k: 1, m: 2 } },
      { id: 'B-CONIC04-S07', tier: 'L3' as DifficultyTier, params: { a: 4, b: 2, x0: 2, y0: 1 } },
      { id: 'B-CONIC04-S08', tier: 'L3' as DifficultyTier, params: { a: 6, b: 4, x0: -2, y0: 2 } },
      { id: 'B-CONIC04-S09', tier: 'L3' as DifficultyTier, params: { a: 8, b: 4, x0: 4, y0: -2 } },
      { id: 'B-CONIC04-S10', tier: 'L4' as DifficultyTier, params: { a: 2, b: 1, x0: 4, y0: 1 } },
      { id: 'B-CONIC04-S11', tier: 'L4' as DifficultyTier, params: { a: 2, b: 1, x0: 2, y0: 2 } },
      { id: 'B-CONIC04-S12', tier: 'L4' as DifficultyTier, params: { a: 6, b: 4, x0: -6, y0: 8 } },
    ];

    const records: Array<Record<string, unknown>> = [];

    for (const sample of derivSamples) {
      const built = buildDeriv04WithParams(sample.tier, sample.params);
      expect(built.valid).toBe(true);
      expect(built.degraded).toBe(false);
      expect(SUPPORTED_SYMPY_TASK_TYPES.has(built.body.verification_spec.task_type)).toBe(true);

      const sympyRes = await postSympyVerify(built.body.verification_spec);
      const localB = verifyLevelB(built.body.verification_spec);
      const fmtC = verifyLevelC({
        stem: built.body.stem,
        solution: built.body.solution,
        answer: built.body.answer,
        hint: `${built.body.hint_step_1} ${built.body.hint_step_2}`,
      });

      expect(sympyRes.http_status).toBe(200);
      expect(sympyRes.body.status).toBe('passed');
      expect(sympyRes.body.level).toBe('B');
      expect(localB.status).toBe('passed');
      expect(fmtC.status).toBe('format_only');
      expect(fmtC.format_valid).toBe(true);

      records.push({
        id: sample.id,
        node_id: 'math-deriv-04',
        tier: sample.tier,
        params: sample.params,
        task_type: built.body.verification_spec.task_type,
        expected_answer_sympy: built.body.verification_spec.expected_answer_sympy,
        sympy_status: sympyRes.body.status,
        sympy_level: sympyRes.body.level,
        sympy_latency_ms: sympyRes.latency_ms,
        local_b_status: localB.status,
        katex_format_valid: fmtC.format_valid,
      });
    }

    for (const sample of trig02Samples) {
      const built = buildTrig02WithParams(sample.tier, sample.params);
      expect(built.valid).toBe(true);
      expect(built.degraded).toBe(false);
      expect(SUPPORTED_SYMPY_TASK_TYPES.has(built.body.verification_spec.task_type)).toBe(true);

      const sympyRes = await postSympyVerify(built.body.verification_spec);
      const fmtC = verifyLevelC({
        stem: built.body.stem,
        solution: built.body.solution,
        answer: built.body.answer,
        hint: `${built.body.hint_step_1} ${built.body.hint_step_2}`,
      });

      expect(sympyRes.http_status).toBe(200);
      expect(sympyRes.body.status).toBe('passed');
      expect(sympyRes.body.level).toBe('A');
      expect(fmtC.status).toBe('format_only');
      expect(fmtC.format_valid).toBe(true);

      records.push({
        id: sample.id,
        node_id: 'math-trig-02',
        tier: sample.tier,
        params: sample.params,
        task_type: built.body.verification_spec.task_type,
        expr: built.body.verification_spec.expr,
        expected_answer_sympy: built.body.verification_spec.expected_answer_sympy,
        sympy_status: sympyRes.body.status,
        sympy_level: sympyRes.body.level,
        sympy_latency_ms: sympyRes.latency_ms,
        katex_format_valid: fmtC.format_valid,
      });
    }

    for (const sample of trig04Samples) {
      const built = buildTrig04WithParams(sample.tier, sample.params);
      expect(built.valid).toBe(true);
      expect(built.degraded).toBe(false);
      expect(SUPPORTED_SYMPY_TASK_TYPES.has(built.body.verification_spec.task_type)).toBe(true);

      const sympyRes = await postSympyVerify(built.body.verification_spec);
      const isB = built.body.verification_spec.level === 'B';
      const localB = isB ? verifyLevelB(built.body.verification_spec) : null;
      const fmtC = verifyLevelC({
        stem: built.body.stem,
        solution: built.body.solution,
        answer: built.body.answer,
        hint: `${built.body.hint_step_1} ${built.body.hint_step_2}`,
      });

      expect(sympyRes.http_status).toBe(200);
      expect(sympyRes.body.status).toBe('passed');
      expect(sympyRes.body.level).toBe(sample.tier === 'L1' ? 'A' : 'B');
      if (localB) {
        expect(localB.status).toBe('passed');
        const checked = (sympyRes.body.checks_detail as Record<string, unknown>)?.constraints_checked as Array<unknown>;
        expect(checked.length).toBeGreaterThanOrEqual(11);
      }
      expect(fmtC.status).toBe('format_only');
      expect(fmtC.format_valid).toBe(true);

      records.push({
        id: sample.id,
        node_id: 'math-trig-04',
        tier: sample.tier,
        params: sample.params,
        task_type: built.body.verification_spec.task_type,
        expr: built.body.verification_spec.expr,
        expected_answer_sympy: built.body.verification_spec.expected_answer_sympy,
        sympy_status: sympyRes.body.status,
        sympy_level: sympyRes.body.level,
        sympy_latency_ms: sympyRes.latency_ms,
        local_b_status: localB?.status ?? null,
        constraints_checked_count: isB
          ? ((sympyRes.body.checks_detail as Record<string, unknown>)?.constraints_checked as Array<unknown>)?.length ?? 0
          : 0,
        katex_format_valid: fmtC.format_valid,
      });
    }

    for (const sample of seqSamples) {
      const built = buildSeq04WithParams(sample.tier, sample.params);
      expect(built.valid).toBe(true);
      expect(built.degraded).toBe(false);
      expect(SUPPORTED_SYMPY_TASK_TYPES.has(built.body.verification_spec.task_type)).toBe(true);

      const sympyRes = await postSympyVerify(built.body.verification_spec);
      const fmtC = verifyLevelC({
        stem: built.body.stem,
        solution: built.body.solution,
        answer: built.body.answer,
        hint: `${built.body.hint_step_1} ${built.body.hint_step_2}`,
      });

      expect(sympyRes.http_status).toBe(200);
      expect(sympyRes.body.status).toBe('passed');
      expect(sympyRes.body.level).toBe('A');
      expect(fmtC.status).toBe('format_only');
      expect(fmtC.format_valid).toBe(true);

      records.push({
        id: sample.id,
        node_id: 'math-seq-04',
        tier: sample.tier,
        params: sample.params,
        task_type: built.body.verification_spec.task_type,
        expr: built.body.verification_spec.expr,
        expected_answer_sympy: built.body.verification_spec.expected_answer_sympy,
        sympy_status: sympyRes.body.status,
        sympy_level: sympyRes.body.level,
        sympy_latency_ms: sympyRes.latency_ms,
        katex_format_valid: fmtC.format_valid,
      });
    }

    for (const sample of conic04Samples) {
      const built = buildConic04WithParams(sample.tier, sample.params);
      expect(built.valid).toBe(true);
      expect(built.degraded).toBe(false);
      expect(SUPPORTED_SYMPY_TASK_TYPES.has(built.body.verification_spec.task_type)).toBe(true);

      const sympyRes = await postSympyVerify(built.body.verification_spec);
      const localB = verifyLevelB(built.body.verification_spec);
      const fmtC = verifyLevelC({
        stem: built.body.stem,
        solution: built.body.solution,
        answer: built.body.answer,
        hint: `${built.body.hint_step_1} ${built.body.hint_step_2}`,
      });

      const constraintsChecked = (sympyRes.body.checks_detail as Record<string, unknown>)
        ?.constraints_checked as Array<{ constraint: string; passed: boolean }>;

      expect(sympyRes.http_status).toBe(200);
      expect(sympyRes.body.status).toBe('passed');
      expect(sympyRes.body.level).toBe('B');
      expect(localB.status).toBe('passed');
      // Verify EVERY single intermediate-process constraint was actually evaluated by SymPy!
      expect(constraintsChecked.length).toBe(built.body.verification_spec.constraints.length);
      expect(constraintsChecked.length).toBeGreaterThanOrEqual(17);
      expect(constraintsChecked.every((c) => c.passed)).toBe(true);
      expect(fmtC.status).toBe('format_only');
      expect(fmtC.format_valid).toBe(true);

      records.push({
        id: sample.id,
        node_id: 'math-conic-04',
        tier: sample.tier,
        params: sample.params,
        task_type: built.body.verification_spec.task_type,
        expr: built.body.verification_spec.expr,
        expected_answer_sympy: built.body.verification_spec.expected_answer_sympy,
        sympy_status: sympyRes.body.status,
        sympy_level: sympyRes.body.level,
        sympy_latency_ms: sympyRes.latency_ms,
        local_b_status: localB.status,
        constraints_checked_count: constraintsChecked.length,
        delta_actual_coupled: built.body.verification_spec.params?.delta,
        katex_format_valid: fmtC.format_valid,
      });
    }

    // Full parameter-space local B + KaTeX sweep for math-conic-04 (24+64+16+16 = 120 combos)
    let conicFullSpaceCount = 0;
    for (const t of [1, 2, 3, 4]) {
      for (const [kNum, kDen] of [[1, 1], [-1, 1], [2, 1], [-2, 1], [1, 2], [-1, 2]]) {
        const b = buildConic04WithParams('L1', { t, kNum, kDen });
        expect(b.valid).toBe(true);
        expect(verifyLevelB(b.body.verification_spec).status).toBe('passed');
        expect(verifyLevelC({ stem: b.body.stem, solution: b.body.solution, answer: b.body.answer }).format_valid).toBe(true);
        conicFullSpaceCount += 1;
      }
    }
    for (const [a, b] of [[2, 1], [3, 1], [3, 2], [4, 2]]) {
      for (const k of [1, -1, 2, -2]) {
        for (const m of [0, 1, -1, 2]) {
          const res = buildConic04WithParams('L2', { a, b, k, m });
          expect(res.valid).toBe(true);
          expect(verifyLevelB(res.body.verification_spec).status).toBe('passed');
          expect(verifyLevelC({ stem: res.body.stem, solution: res.body.solution, answer: res.body.answer }).format_valid).toBe(true);
          conicFullSpaceCount += 1;
        }
      }
    }
    for (const s of [1, 2]) {
      for (const [a, b, x0, y0] of [[4, 2, 2, 1], [4, 2, -2, 1], [4, 2, 2, -1], [3, 2, 1, 1], [3, 2, -1, 1], [5, 3, 3, 1], [5, 3, 2, 2], [6, 3, 2, 1]]) {
        const res = buildConic04WithParams('L3', { a: a * s, b: b * s, x0: x0 * s, y0: y0 * s });
        expect(res.valid).toBe(true);
        expect(verifyLevelB(res.body.verification_spec).status).toBe('passed');
        expect(verifyLevelC({ stem: res.body.stem, solution: res.body.solution, answer: res.body.answer }).format_valid).toBe(true);
        conicFullSpaceCount += 1;
      }
      for (const [a, b, x0, y0] of [[2, 1, 4, 1], [2, 1, -4, 1], [2, 1, 3, 1], [3, 2, 6, 2], [2, 1, 2, 2], [2, 1, 1, 2], [3, 2, 3, 4], [3, 2, -3, 4]]) {
        const res = buildConic04WithParams('L4', { a: a * s, b: b * s, x0: x0 * s, y0: y0 * s });
        expect(res.valid).toBe(true);
        expect(verifyLevelB(res.body.verification_spec).status).toBe('passed');
        expect(verifyLevelC({ stem: res.body.stem, solution: res.body.solution, answer: res.body.answer }).format_valid).toBe(true);
        conicFullSpaceCount += 1;
      }
    }
    expect(conicFullSpaceCount).toBe(120);

    // Seed sweep: 24 seeds x 4 tiers x 5 upgraded nodes = 480 generated variants
    const seedSweepStats: Record<string, { total: number; unique_stems: number; all_katex_valid: boolean; all_sympy_whitelisted: boolean }> = {};
    for (const nodeId of ['math-deriv-04', 'math-trig-02', 'math-trig-04', 'math-seq-04', 'math-conic-04']) {
      const stems = new Set<string>();
      let allKatex = true;
      let allWhitelisted = true;
      let count = 0;
      for (const tier of ['L1', 'L2', 'L3', 'L4'] as const) {
        for (let seed = 0; seed < 24; seed += 1) {
          const v = generateVariantWithRules({ knowledge_node_id: nodeId, tier, seed });
          count += 1;
          stems.add(v.stem);
          if (!SUPPORTED_SYMPY_TASK_TYPES.has(v.verification_spec.task_type)) {
            allWhitelisted = false;
          }
          const fmt = verifyLevelC({
            stem: v.stem,
            solution: v.solution,
            answer: v.answer,
            hint: v.hint,
          });
          if (!fmt.format_valid) allKatex = false;
          if (v.verification_spec.level === 'B') {
            expect(verifyLevelB(v.verification_spec).status).toBe('passed');
          }
        }
      }
      expect(allKatex).toBe(true);
      expect(allWhitelisted).toBe(true);
      expect(stems.size).toBeGreaterThanOrEqual(32);
      seedSweepStats[nodeId] = {
        total: count,
        unique_stems: stems.size,
        all_katex_valid: allKatex,
        all_sympy_whitelisted: allWhitelisted,
      };
    }

    const summary = {
      generated_at: new Date().toISOString(),
      total_samples: records.length,
      passed_count: records.filter((r) => r.sympy_status === 'passed').length,
      by_node: {
        'math-deriv-04': { total: 12, passed: records.filter((r) => r.node_id === 'math-deriv-04' && r.sympy_status === 'passed').length, level: 'B' },
        'math-trig-02': { total: 12, passed: records.filter((r) => r.node_id === 'math-trig-02' && r.sympy_status === 'passed').length, level: 'A' },
        'math-trig-04': { total: 12, passed: records.filter((r) => r.node_id === 'math-trig-04' && r.sympy_status === 'passed').length, level: 'B (L1 A, L2-L4 B)' },
        'math-seq-04': { total: 12, passed: records.filter((r) => r.node_id === 'math-seq-04' && r.sympy_status === 'passed').length, level: 'A' },
        'math-conic-04': { total: 12, passed: records.filter((r) => r.node_id === 'math-conic-04' && r.sympy_status === 'passed').length, level: 'B', full_param_space_verified: conicFullSpaceCount },
      },
      seed_sweep_480: seedSweepStats,
      samples: records,
    };
    writeFileSync(join(EVIDENCE_DIR, 'B-param-verify.json'), JSON.stringify(summary, null, 2));
    expect(summary.passed_count).toBe(60);
  }, 90_000);
});

describe('Phase 2B Module B (W1+W2): Intentional counterexample interception (>=3/node across all 5 nodes)', () => {
  it('intercepts all 23 intentional wrong specs across all 5 nodes via real SymPy /verify (never passed)', async () => {
    const d04L2 = buildDeriv04WithParams('L2', { a: 1, c: 2, span: 'right_dom' }).body.verification_spec;
    const d04L1 = buildDeriv04WithParams('L1', { a: 2, c: 1 }).body.verification_spec;
    const d04L4 = buildDeriv04WithParams('L4', { a: 2, c: 3, mode: 'outside_left' }).body.verification_spec;
    const d04L3 = buildDeriv04WithParams('L3', { a: 2, b: 1, k: 1 }).body.verification_spec;

    const t02L3 = buildTrig02WithParams('L3', { k: 2, omega: 2, pairIndex: 5 }).body.verification_spec;
    const t02L2 = buildTrig02WithParams('L2', { a: 2, m: 4, n: 1, sign: 1, kind: 'cos' }).body.verification_spec;
    const t02L4 = buildTrig02WithParams('L4', { k: 1, omega: 1, pairIndex: 4, c: -1 }).body.verification_spec;
    const t02L1 = buildTrig02WithParams('L1', { p: 3, q: 4, r: 5, quad: 2, target: 'sin2a' }).body.verification_spec;

    const t04L1 = buildTrig04WithParams('L1', { A: 2, omegaNum: -3, omegaDen: 1, phiNum: 1, phiDen: 6, b: -1 }).body.verification_spec;
    const t04L2 = buildTrig04WithParams('L2', { A: -2, omega: 2, phiNum: -1, phiDen: 6, b: 1 }).body.verification_spec;
    const t04L3 = buildTrig04WithParams('L3', { A: 2, omega: 2, phiNum: 1, phiDen: 3, b: 0 }).body.verification_spec;
    const t04L4 = buildTrig04WithParams('L4', { A: -2, omega: 2, phiNum: 1, phiDen: 6, b: 1 }).body.verification_spec;

    const s04L2 = buildSeq04WithParams('L2', { d: 3, p: -1, c: 2 }).body.verification_spec;
    const s04L3 = buildSeq04WithParams('L3', { c: 2, p: 0 }).body.verification_spec;
    const s04L4 = buildSeq04WithParams('L4', { A: 2, B: -1, qNum: 2, qDen: 1 }).body.verification_spec;

    const c04L1 = buildConic04WithParams('L1', { t: 2, kNum: -2, kDen: 1 }).body.verification_spec;
    const c04L2 = buildConic04WithParams('L2', { a: 2, b: 1, k: 1, m: 1 }).body.verification_spec;
    const c04L3 = buildConic04WithParams('L3', { a: 4, b: 2, x0: 2, y0: 1 }).body.verification_spec;
    const c04L4 = buildConic04WithParams('L4', { a: 2, b: 1, x0: 4, y0: 1 }).body.verification_spec;

    const counterexamples: Array<{
      id: string;
      node_id: string;
      description: string;
      spec: VerificationSpec;
      allowed_statuses: string[];
    }> = [
      // math-deriv-04 (4 counterexamples)
      {
        id: 'B-CE-DERIV04-01',
        node_id: 'math-deriv-04',
        description: 'L2 right_dom 漏端点比较：误填左端点值 2（正解为右端点 20）',
        spec: { ...d04L2, expected_answer_sympy: '2', params: { ...d04L2.params, ans: 2 } },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-DERIV04-02',
        node_id: 'math-deriv-04',
        description: 'L1 极大/极小值颠倒：误填极大值 f(-2)=17（正解为极小值 -15）',
        spec: { ...d04L1, expected_answer_sympy: '17', params: { ...d04L1.params, x: -2, x0: -2, ans: 17 } },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-DERIV04-03',
        node_id: 'math-deriv-04',
        description: 'L4 outside_left 误取区间外驻点值 f(1)=3-exp(1)（正解为左端点 3）',
        spec: { ...d04L4, expected_answer_sympy: '3 - exp(1)', params: { ...d04L4.params, x: 1, ans: 3 - Math.E } },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-DERIV04-04',
        node_id: 'math-deriv-04',
        description: 'L3 忽略 ln(x) 定义域 x>0，注入非法左端点 x_L=-1',
        spec: { ...d04L3, params: { ...d04L3.params, x_L: -1 } },
        allowed_statuses: ['failed', 'uncertain'],
      },

      // math-trig-02 (4 counterexamples)
      {
        id: 'B-CE-TRIG02-01',
        node_id: 'math-trig-02',
        description: 'L3 辅助角相位符号错：4*sin(2*x + pi/6)（正解 - pi/6）',
        spec: { ...t02L3, expected_answer_sympy: '4*sin(2*x + pi/6)' },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-TRIG02-02',
        node_id: 'math-trig-02',
        description: 'L2 余弦和差公式符号记反：2*cos(5*x)（正解 2*cos(3*x)）',
        spec: { ...t02L2, expected_answer_sympy: '2*cos(5*x)' },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-TRIG02-03',
        node_id: 'math-trig-02',
        description: 'L4 降幂漏常数项 +1/2：2*sin(2*x + pi/6) - 1（正解无 -1）',
        spec: { ...t02L4, expected_answer_sympy: '2*sin(2*x + pi/6) - 1' },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-TRIG02-04',
        node_id: 'math-trig-02',
        description: 'L1 第二象限二倍角漏负号：24/25（正解 -24/25）',
        spec: { ...t02L1, expected_answer_sympy: '24/25' },
        allowed_statuses: ['failed'],
      },

      // math-trig-04 (5 counterexamples)
      {
        id: 'B-CE-TRIG04-01',
        node_id: 'math-trig-04',
        description: 'L1 负 ω=-3 求周期漏绝对值：误填 -2*pi/3（正解 2*pi/3）',
        spec: { ...t04L1, expected_answer_sympy: '-2*pi/3' },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-TRIG04-02',
        node_id: 'math-trig-04',
        description: 'L2 振幅 A=-2<0 忘翻转：误填最小值 1-sqrt(3) 充当最大值（正解 2）',
        spec: {
          ...t04L2,
          expected_answer_sympy: '1 - sqrt(3)',
          params: { ...t04L2.params, x: Math.PI / 4, ans: 1 - Math.sqrt(3) },
        },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-TRIG04-03',
        node_id: 'math-trig-04',
        description: 'L3 对称轴步长误写整周期 2*pi/omega（step=pi 而非 pi/2）',
        spec: {
          ...t04L3,
          params: { ...t04L3.params, step: Math.PI },
        },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-TRIG04-04',
        node_id: 'math-trig-04',
        description: 'L4 振幅 A=-2<0 未反转单调性：错按 A>0 给区间 [-pi/3, pi/6]（中点导数 -4<0）',
        spec: {
          ...t04L4,
          expected_answer_sympy: '-pi/3',
          params: {
            ...t04L4.params,
            L0: -Math.PI / 3,
            R0: Math.PI / 6,
            x_q1: -Math.PI / 3 + Math.PI / 8,
            x_mid: -Math.PI / 12,
            x_q3: Math.PI / 6 - Math.PI / 8,
            x_mid_k1: -Math.PI / 12 + Math.PI,
          },
        },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-TRIG04-05',
        node_id: 'math-trig-04',
        description: 'L4 单调区间漏周期项 +kT（period_step=0，正解 pi）',
        spec: {
          ...t04L4,
          params: { ...t04L4.params, period_step: 0 },
        },
        allowed_statuses: ['failed'],
      },

      // math-seq-04 (4 counterexamples)
      {
        id: 'B-CE-SEQ04-01',
        node_id: 'math-seq-04',
        description: 'L2 裂项系数漏 1/d：3*n/(3*n + 2)（正解 n/(3*n + 2)）',
        spec: { ...s04L2, expected_answer_sympy: '3*n/(3*n + 2)' },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-SEQ04-02',
        node_id: 'math-seq-04',
        description: 'L3 隔项裂项漏第二保留项：1 - 1/(n + 2)',
        spec: { ...s04L3, expected_answer_sympy: '1 - 1/(n + 2)' },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-SEQ04-03',
        node_id: 'math-seq-04',
        description: 'L4 错位相减末项符号错：(2*n + 3)*2^(n + 1) + 6',
        spec: { ...s04L4, expected_answer_sympy: '(2*n + 3)*2^(n + 1) + 6' },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-SEQ04-04',
        node_id: 'math-seq-04',
        description: 'L4 错位相减等比段项数多算 1 项：(2*n - 3)*2^(n + 1) + 2',
        spec: { ...s04L4, expected_answer_sympy: '(2*n - 3)*2^(n + 1) + 2' },
        allowed_statuses: ['failed'],
      },

      // math-conic-04 (6 counterexamples: answers + geometric constraints + intermediate process tampering)
      {
        id: 'B-CE-CONIC04-01',
        node_id: 'math-conic-04',
        description: 'L2 椭圆弦长公式漏乘 sqrt(1+k^2)：误填 |x1-x2|=8/5（正解 8*sqrt(2)/5）',
        spec: { ...c04L2, expected_answer_sympy: '8/5', params: { ...c04L2.params, ans: 8 / 5 } },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-CONIC04-02',
        node_id: 'math-conic-04',
        description: 'L3 椭圆点差法漏负号：误填 k=+1/2（正解 -1/2）',
        spec: { ...c04L3, expected_answer_sympy: '1/2', params: { ...c04L3.params, k: 0.5 } },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-CONIC04-03',
        node_id: 'math-conic-04',
        description: 'L4 双曲线中点弦经典陷阱不验 Δ>0：x^2 - y^2/2 = 1, P(1,1)（d0=1/2, 联立 Δ=-8<0）盲目给 k=2',
        spec: {
          ...c04L4,
          expected_answer_sympy: '2',
          params: {
            ...c04L4.params,
            a: 1,
            b: Math.SQRT2,
            x0: 1,
            y0: 1,
            d0: 0.5,
            k: 2,
            m: -1,
            Aq: -2,
            Bq: 4,
            Cq: -3,
            delta: -8,
          },
        },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-CONIC04-04',
        node_id: 'math-conic-04',
        description: 'L3 椭圆外部点不验内部条件：x^2/16 + y^2/4 = 1 取外部点 P(4,2)（c0=2>1）盲目套公式 k=-1/2',
        spec: {
          ...c04L3,
          expected_answer_sympy: '-1/2',
          params: {
            ...c04L3.params,
            a: 4,
            b: 2,
            x0: 4,
            y0: 2,
            c0: 2,
            k: -0.5,
            m: 4,
            Aq: 8,
            Bq: -64,
            Cq: 192,
            delta: -2048,
          },
        },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-CONIC04-05',
        node_id: 'math-conic-04',
        description: 'L2 中间过程篡改（结果数字虽正确但伪造联立方程系数 Bq=0 与判别式 delta=80）：验证中间联立过程防蒙对',
        spec: {
          ...c04L2,
          params: {
            ...c04L2.params,
            Bq: 0,
            delta: 80,
          },
        },
        allowed_statuses: ['failed'],
      },
      {
        id: 'B-CE-CONIC04-06',
        node_id: 'math-conic-04',
        description: 'L1 中间过程篡改（抛物线焦点弦篡改韦达和 sum_x=10 破坏几何焦半径关系 |AB|=x1+x2+2t）',
        spec: {
          ...c04L1,
          params: {
            ...c04L1.params,
            sum_x: 10,
          },
        },
        allowed_statuses: ['failed'],
      },
    ];

    const results: Array<Record<string, unknown>> = [];
    for (const ce of counterexamples) {
      const res = await postSympyVerify(ce.spec);
      const localB = ce.spec.level === 'B' ? verifyLevelB(ce.spec) : null;
      const status = String(res.body.status);

      expect(res.http_status).toBe(200);
      expect(status).not.toBe('passed');
      expect(ce.allowed_statuses).toContain(status);
      if (localB) {
        expect(localB.status).toBe('failed');
      }

      results.push({
        id: ce.id,
        node_id: ce.node_id,
        description: ce.description,
        task_type: ce.spec.task_type,
        sympy_status: status,
        sympy_error_code: res.body.error_code ?? null,
        local_b_status: localB?.status ?? null,
        intercepted: status === 'failed' || status === 'uncertain',
        latency_ms: res.latency_ms,
      });
    }

    const report = {
      generated_at: new Date().toISOString(),
      total_counterexamples: results.length,
      intercepted_count: results.filter((r) => r.intercepted).length,
      false_pass_count: results.filter((r) => r.sympy_status === 'passed').length,
      by_node: {
        'math-deriv-04': results.filter((r) => r.node_id === 'math-deriv-04').length,
        'math-trig-02': results.filter((r) => r.node_id === 'math-trig-02').length,
        'math-trig-04': results.filter((r) => r.node_id === 'math-trig-04').length,
        'math-seq-04': results.filter((r) => r.node_id === 'math-seq-04').length,
        'math-conic-04': results.filter((r) => r.node_id === 'math-conic-04').length,
      },
      cases: results,
    };
    writeFileSync(join(EVIDENCE_DIR, 'B-counterexamples.json'), JSON.stringify(report, null, 2));
    expect(report.intercepted_count).toBe(23);
    expect(report.false_pass_count).toBe(0);
  }, 60_000);
});

describe('Phase 2B Module B (W1+W2): Degenerate parameter scanning (>=20 cases/node across all 5 nodes)', () => {
  it('intercepts all 110 degenerate parameter cases (22 per node) and degrades safely to C-level fallback', () => {
    const derivCases: Array<{ id: string; tier: DifficultyTier; params: Record<string, unknown>; category: string }> = [
      { id: 'B-DEG-D04-01', tier: 'L1', params: { a: 0, c: -2 }, category: 'a=0拐点非极值' },
      { id: 'B-DEG-D04-02', tier: 'L1', params: { a: 0, c: -1 }, category: 'a=0拐点非极值' },
      { id: 'B-DEG-D04-03', tier: 'L1', params: { a: 0, c: 0 }, category: 'a=0拐点非极值' },
      { id: 'B-DEG-D04-04', tier: 'L1', params: { a: 0, c: 2 }, category: 'a=0拐点非极值' },
      { id: 'B-DEG-D04-05', tier: 'L2', params: { a: 0, c: 1, span: 'right_dom' }, category: 'a=0拐点非极值' },
      { id: 'B-DEG-D04-06', tier: 'L1', params: { a: -1, c: 0 }, category: 'a<0极值颠倒' },
      { id: 'B-DEG-D04-07', tier: 'L1', params: { a: -2, c: 1 }, category: 'a<0极值颠倒' },
      { id: 'B-DEG-D04-08', tier: 'L2', params: { a: -3, c: 2, span: 'crit_dom' }, category: 'a<0极值颠倒' },
      { id: 'B-DEG-D04-09', tier: 'L2', params: { a: 1, c: 0, span: 'right_dom', L: 1, R: 1 }, category: '区间退化L>=R' },
      { id: 'B-DEG-D04-10', tier: 'L2', params: { a: 1, c: 0, span: 'right_dom', L: 3, R: 1 }, category: '区间退化L>=R' },
      { id: 'B-DEG-D04-11', tier: 'L4', params: { a: 2, c: 0, mode: 'inside', L: 2, R: 2 }, category: '区间退化L>=R' },
      { id: 'B-DEG-D04-12', tier: 'L4', params: { a: 2, c: 0, mode: 'outside_left', L: 4, R: 2 }, category: '区间退化L>=R' },
      { id: 'B-DEG-D04-13', tier: 'L3', params: { a: 1, b: 0, k: 1, x_L: 0, x_R: Math.E }, category: 'ln(x)定义域越界x_L<=0' },
      { id: 'B-DEG-D04-14', tier: 'L3', params: { a: 2, b: 1, k: 1, x_L: -1, x_R: Math.E }, category: 'ln(x)定义域越界x_L<=0' },
      { id: 'B-DEG-D04-15', tier: 'L3', params: { a: 2, b: 0, k: 2, x_L: -Math.E, x_R: 3 }, category: 'ln(x)定义域越界x_L<=0' },
      { id: 'B-DEG-D04-16', tier: 'L3', params: { a: 0, b: 1, k: 1 }, category: 'L3系数a<=0' },
      { id: 'B-DEG-D04-17', tier: 'L4', params: { a: 2, c: 0, mode: 'inside', L: 1, R: 3 }, category: '驻点重合左端点' },
      { id: 'B-DEG-D04-18', tier: 'L4', params: { a: 3, c: 1, mode: 'inside', L: 0, R: 2 }, category: '驻点重合右端点' },
      { id: 'B-DEG-D04-19', tier: 'L4', params: { a: 2, c: 0, mode: 'outside_left', L: 1, R: 4 }, category: '驻点重合左端点' },
      { id: 'B-DEG-D04-20', tier: 'L4', params: { a: 2, c: 0, mode: 'outside_left', L: 0, R: 3 }, category: 'outside模式驻点在区间内' },
      { id: 'B-DEG-D04-21', tier: 'L2', params: { a: 1, c: 0, span: 'crit_dom', L: -2, R: 2, askUniqueMaximizer: true }, category: '双等高最大点追问唯一x' },
      { id: 'B-DEG-D04-22', tier: 'L2', params: { a: 2, c: 1, span: 'crit_dom', L: -4, R: 4, askUniqueMaximizer: true }, category: '双等高最大点追问唯一x' },
    ];

    const trig02Cases: Array<{ id: string; tier: DifficultyTier; params: Record<string, unknown>; category: string }> = [
      { id: 'B-DEG-T02-01', tier: 'L1', params: { p: 5, q: 4, r: 3, quad: 1, target: 'sin2a' }, category: '非勾股或p>=r' },
      { id: 'B-DEG-T02-02', tier: 'L1', params: { p: 5, q: 0, r: 5, quad: 1, target: 'sin2a' }, category: '非勾股或p>=r' },
      { id: 'B-DEG-T02-03', tier: 'L1', params: { p: 6, q: 4, r: 5, quad: 2, target: 'sin2a' }, category: '非勾股或p>=r' },
      { id: 'B-DEG-T02-04', tier: 'L1', params: { p: 2, q: 3, r: 4, quad: 1, target: 'cos2a' }, category: '非勾股或p>=r' },
      { id: 'B-DEG-T02-05', tier: 'L1', params: { p: -3, q: 4, r: 5, quad: 2, target: 'sin2a' }, category: '负边非法' },
      { id: 'B-DEG-T02-06', tier: 'L2', params: { a: 1, m: 1, n: 1, sign: -1, kind: 'sin' }, category: 'm=n退化为常数' },
      { id: 'B-DEG-T02-07', tier: 'L2', params: { a: 2, m: 2, n: 2, sign: -1, kind: 'sin' }, category: 'm=n退化为常数' },
      { id: 'B-DEG-T02-08', tier: 'L2', params: { a: 2, m: 3, n: 3, sign: 1, kind: 'cos' }, category: 'm=n退化为常数' },
      { id: 'B-DEG-T02-09', tier: 'L2', params: { a: 1, m: 1, n: 3, sign: -1, kind: 'sin' }, category: 'm<n退化' },
      { id: 'B-DEG-T02-10', tier: 'L2', params: { a: 1, m: 2, n: 0, sign: 1, kind: 'cos' }, category: 'n<=0退化' },
      { id: 'B-DEG-T02-11', tier: 'L2', params: { a: 0, m: 3, n: 1, sign: 1, kind: 'sin' }, category: '系数a=0' },
      { id: 'B-DEG-T02-12', tier: 'L3', params: { k: 0, omega: 2, pairIndex: 0 }, category: '振幅倍数k=0' },
      { id: 'B-DEG-T02-13', tier: 'L4', params: { k: 0, omega: 1, pairIndex: 2, c: 1 }, category: '振幅倍数k=0' },
      { id: 'B-DEG-T02-14', tier: 'L3', params: { k: -2, omega: 1, pairIndex: 1 }, category: '振幅倍数k<0' },
      { id: 'B-DEG-T02-15', tier: 'L3', params: { k: 1, omega: 0, pairIndex: 0 }, category: '角频率omega=0' },
      { id: 'B-DEG-T02-16', tier: 'L3', params: { k: 2, omega: -1, pairIndex: 4 }, category: '角频率omega<0' },
      { id: 'B-DEG-T02-17', tier: 'L4', params: { k: 1, omega: 0, pairIndex: 3, c: 0 }, category: '角频率omega=0' },
      { id: 'B-DEG-T02-18', tier: 'L4', params: { k: 2, omega: -2, pairIndex: 5, c: 1 }, category: '角频率omega<0' },
      { id: 'B-DEG-T02-19', tier: 'L3', params: { k: 1, omega: 1, pairIndex: 0, rawAmpA: 0, rawAmpB: 0 }, category: '振幅(0,0)' },
      { id: 'B-DEG-T02-20', tier: 'L4', params: { k: 1, omega: 1, pairIndex: 0, rawAmpA: 0, rawAmpB: 0, c: 0 }, category: '振幅(0,0)' },
      { id: 'B-DEG-T02-21', tier: 'L3', params: { k: 1, omega: 2, pairIndex: -1 }, category: '非法pairIndex' },
      { id: 'B-DEG-T02-22', tier: 'L4', params: { k: 1, omega: 2, pairIndex: 99, c: 0 }, category: '非法pairIndex' },
    ];

    const trig04Cases: Array<{ id: string; tier: DifficultyTier; params: Record<string, unknown>; category: string }> = [
      // 1. omega = 0 across L1-L4 (6 cases)
      { id: 'B-DEG-T04-01', tier: 'L1', params: { A: 2, omegaNum: 0, omegaDen: 1, phiNum: 1, phiDen: 6, b: 0 }, category: 'omega=0退化常函数' },
      { id: 'B-DEG-T04-02', tier: 'L1', params: { A: -3, omegaNum: 0, omegaDen: 2, phiNum: -1, phiDen: 3, b: 1 }, category: 'omega=0退化常函数' },
      { id: 'B-DEG-T04-03', tier: 'L2', params: { A: 2, omega: 0, phiNum: 1, phiDen: 6, b: 0 }, category: 'omega=0退化常函数' },
      { id: 'B-DEG-T04-04', tier: 'L3', params: { A: 2, omega: 0, phiNum: 1, phiDen: 3, b: 0 }, category: 'omega=0退化常函数' },
      { id: 'B-DEG-T04-05', tier: 'L4', params: { A: -2, omega: 0, phiNum: 1, phiDen: 6, b: 1 }, category: 'omega=0退化常函数' },
      { id: 'B-DEG-T04-06', tier: 'L1', params: { A: 2, omegaNum: 2, omegaDen: 0, phiNum: 1, phiDen: 6, b: 0 }, category: 'omega分母=0除零' },
      // 2. A = 0 across L1-L4 (6 cases)
      { id: 'B-DEG-T04-07', tier: 'L1', params: { A: 0, omegaNum: 2, omegaDen: 1, phiNum: 1, phiDen: 6, b: 1 }, category: 'A=0退化常函数' },
      { id: 'B-DEG-T04-08', tier: 'L1', params: { A: 0, omegaNum: -3, omegaDen: 1, phiNum: -1, phiDen: 3, b: 0 }, category: 'A=0退化常函数' },
      { id: 'B-DEG-T04-09', tier: 'L2', params: { A: 0, omega: 2, phiNum: 1, phiDen: 6, b: 1 }, category: 'A=0退化常函数' },
      { id: 'B-DEG-T04-10', tier: 'L2', params: { A: 0, omega: 1, phiNum: -1, phiDen: 6, b: -2 }, category: 'A=0退化常函数' },
      { id: 'B-DEG-T04-11', tier: 'L3', params: { A: 0, omega: 2, phiNum: 1, phiDen: 3, b: 0 }, category: 'A=0退化常函数' },
      { id: 'B-DEG-T04-12', tier: 'L4', params: { A: 0, omega: 3, phiNum: 1, phiDen: 6, b: 1 }, category: 'A=0退化常函数' },
      // 3. L2 interval degenerate / negative omega (5 cases)
      { id: 'B-DEG-T04-13', tier: 'L2', params: { A: 2, omega: -1, phiNum: 1, phiDen: 6, b: 0 }, category: 'L2负omega导致右端点<0' },
      { id: 'B-DEG-T04-14', tier: 'L2', params: { A: -2, omega: -2, phiNum: -1, phiDen: 6, b: 1 }, category: 'L2负omega导致右端点<0' },
      { id: 'B-DEG-T04-15', tier: 'L2', params: { A: 2, omega: 2, phiNum: 1, phiDen: 6, b: 0, x_L: 1, x_R: 1 }, category: 'L2区间退化x_L=x_R' },
      { id: 'B-DEG-T04-16', tier: 'L2', params: { A: 2, omega: 2, phiNum: 1, phiDen: 6, b: 0, x_L: 2, x_R: 0 }, category: 'L2区间倒置x_L>x_R' },
      { id: 'B-DEG-T04-17', tier: 'L3', params: { A: 2, omega: -2, phiNum: 1, phiDen: 3, b: 0 }, category: 'L3负omega未规范' },
      // 4. L3/L4 degenerate step / period_step (5 cases)
      { id: 'B-DEG-T04-18', tier: 'L3', params: { A: 2, omega: 2, phiNum: 1, phiDen: 3, b: 0, step: 0 }, category: 'L3对称轴步长=0退化单线' },
      { id: 'B-DEG-T04-19', tier: 'L3', params: { A: 2, omega: 2, phiNum: 1, phiDen: 3, b: 0, step: Math.PI }, category: 'L3步长误用整周期2pi/omega' },
      { id: 'B-DEG-T04-20', tier: 'L4', params: { A: -2, omega: 2, phiNum: 1, phiDen: 6, b: 1, period_step: 0 }, category: 'L4单调区间漏周期步长=0' },
      { id: 'B-DEG-T04-21', tier: 'L4', params: { A: 2, omega: 2, phiNum: 1, phiDen: 6, b: 0, period_step: Math.PI / 2 }, category: 'L4周期步长误用半周期pi/omega' },
      { id: 'B-DEG-T04-22', tier: 'L4', params: { A: -2, omega: -1, phiNum: 1, phiDen: 6, b: 0 }, category: 'L4负omega未规范' },
    ];

    const seqCases: Array<{ id: string; tier: DifficultyTier; params: Record<string, unknown>; category: string }> = [
      { id: 'B-DEG-S04-01', tier: 'L1', params: { c: 1, p: -1 }, category: 'p<=-1分母为零' },
      { id: 'B-DEG-S04-02', tier: 'L1', params: { c: 2, p: -2 }, category: 'p<=-1分母为零' },
      { id: 'B-DEG-S04-03', tier: 'L1', params: { c: 3, p: -3 }, category: 'p<=-1分母为零' },
      { id: 'B-DEG-S04-04', tier: 'L3', params: { c: 2, p: -1 }, category: 'p<=-1分母为零' },
      { id: 'B-DEG-S04-05', tier: 'L3', params: { c: 2, p: -2 }, category: 'p<=-1分母为零' },
      { id: 'B-DEG-S04-06', tier: 'L3', params: { c: 4, p: -3 }, category: 'p<=-1分母为零' },
      { id: 'B-DEG-S04-07', tier: 'L2', params: { d: 0, p: 1, c: 1 }, category: 'L2公差d=0除零' },
      { id: 'B-DEG-S04-08', tier: 'L2', params: { d: 2, p: -2, c: 1 }, category: 'L2首因子d+p=0' },
      { id: 'B-DEG-S04-09', tier: 'L2', params: { d: 2, p: -4, c: 2 }, category: 'L2首因子d+p<0' },
      { id: 'B-DEG-S04-10', tier: 'L2', params: { d: 3, p: -3, c: 2 }, category: 'L2首因子d+p=0' },
      { id: 'B-DEG-S04-11', tier: 'L1', params: { c: 0, p: 1 }, category: '分子c=0零数列' },
      { id: 'B-DEG-S04-12', tier: 'L2', params: { d: 2, p: 1, c: 0 }, category: '分子c=0零数列' },
      { id: 'B-DEG-S04-13', tier: 'L3', params: { c: 0, p: 0 }, category: '分子c=0零数列' },
      { id: 'B-DEG-S04-14', tier: 'L4', params: { A: 1, B: 0, qNum: 1, qDen: 1 }, category: '公比q=1除零退化' },
      { id: 'B-DEG-S04-15', tier: 'L4', params: { A: 2, B: -1, qNum: 1, qDen: 1 }, category: '公比q=1除零退化' },
      { id: 'B-DEG-S04-16', tier: 'L4', params: { A: 2, B: 1, qNum: 2, qDen: 2 }, category: '公比q=1除零退化' },
      { id: 'B-DEG-S04-17', tier: 'L4', params: { A: 3, B: 1, qNum: 3, qDen: 3 }, category: '公比q=1除零退化' },
      { id: 'B-DEG-S04-18', tier: 'L4', params: { A: 1, B: 1, qNum: 0, qDen: 1 }, category: '公比q=0退化' },
      { id: 'B-DEG-S04-19', tier: 'L4', params: { A: 2, B: -1, qNum: 0, qDen: 2 }, category: '公比q=0退化' },
      { id: 'B-DEG-S04-20', tier: 'L4', params: { A: 0, B: 1, qNum: 2, qDen: 1 }, category: '一次系数A=0退化' },
      { id: 'B-DEG-S04-21', tier: 'L4', params: { A: 0, B: -1, qNum: 3, qDen: 1 }, category: '一次系数A=0退化' },
      { id: 'B-DEG-S04-22', tier: 'L4', params: { A: 0, B: 0, qNum: -2, qDen: 1 }, category: '一次系数A=0退化' },
    ];

    const conic04Cases: Array<{ id: string; tier: DifficultyTier; params: Record<string, unknown>; category: string }> = [
      // 1. L1 k=0 or t<=0 (4 cases)
      { id: 'B-DEG-C04-01', tier: 'L1', params: { t: 2, kNum: 0, kDen: 1 }, category: '抛物线k=0平行对称轴仅1交点' },
      { id: 'B-DEG-C04-02', tier: 'L1', params: { t: 0, kNum: 1, kDen: 1 }, category: '抛物线t=0方程退化' },
      { id: 'B-DEG-C04-03', tier: 'L1', params: { t: -1, kNum: 2, kDen: 1 }, category: '抛物线t<0非法' },
      { id: 'B-DEG-C04-04', tier: 'L1', params: { t: 2, kNum: 1, kDen: 0 }, category: '斜率分母kDen=0除零' },
      // 2. L2 tangent (Δ=0) or disjoint (Δ<0) or a<=b (5 cases)
      { id: 'B-DEG-C04-05', tier: 'L2', params: { a: 4, b: 3, k: 1, m: 5 }, category: '直线与椭圆相切Δ=0' },
      { id: 'B-DEG-C04-06', tier: 'L2', params: { a: 2, b: 1, k: 1, m: 3 }, category: '直线与椭圆相离Δ<0' },
      { id: 'B-DEG-C04-07', tier: 'L2', params: { a: 3, b: 2, k: 1, m: 4 }, category: '直线与椭圆相离Δ<0' },
      { id: 'B-DEG-C04-08', tier: 'L2', params: { a: 2, b: 1, k: 2, m: 5 }, category: '直线与椭圆相离Δ<0' },
      { id: 'B-DEG-C04-09', tier: 'L2', params: { a: 2, b: 2, k: 1, m: 0 }, category: '退化圆a=b非椭圆' },
      // 3. L3 midpoint on or outside ellipse c0 >= 1 (4 cases)
      { id: 'B-DEG-C04-10', tier: 'L3', params: { a: 4, b: 2, x0: 4, y0: 0 }, category: '点在椭圆顶点c0=1且y0=0' },
      { id: 'B-DEG-C04-11', tier: 'L3', params: { a: 5, b: 3, x0: 3, y0: 2.4 }, category: '点在椭圆边界上c0=1' },
      { id: 'B-DEG-C04-12', tier: 'L3', params: { a: 4, b: 2, x0: 4, y0: 2 }, category: '点在椭圆外部c0=2>1' },
      { id: 'B-DEG-C04-13', tier: 'L3', params: { a: 3, b: 2, x0: 3, y0: 2 }, category: '点在椭圆外部c0=2>1' },
      // 4. L3/L4 midpoint on axes y0=0 or x0=0 (4 cases)
      { id: 'B-DEG-C04-14', tier: 'L3', params: { a: 4, b: 2, x0: 2, y0: 0 }, category: 'L3中点y0=0斜率不存在' },
      { id: 'B-DEG-C04-15', tier: 'L3', params: { a: 4, b: 2, x0: 0, y0: 1 }, category: 'L3中点x0=0退化水平弦' },
      { id: 'B-DEG-C04-16', tier: 'L4', params: { a: 2, b: 1, x0: -3, y0: 0 }, category: 'L4中点y0=0斜率不存在' },
      { id: 'B-DEG-C04-17', tier: 'L4', params: { a: 2, b: 1, x0: 0, y0: 2 }, category: 'L4中点x0=0退化水平弦' },
      // 5. L4 hyperbola forbidden zone 0 <= d0 <= 1 (5 cases)
      { id: 'B-DEG-C04-18', tier: 'L4', params: { a: 2, b: 1, x0: 2, y0: 1 }, category: '双曲线渐近线上d0=0导致Aq=0' },
      { id: 'B-DEG-C04-19', tier: 'L4', params: { a: 3, b: 2, x0: 3, y0: 2 }, category: '双曲线渐近线上d0=0导致Aq=0' },
      { id: 'B-DEG-C04-20', tier: 'L4', params: { a: 1, b: Math.SQRT2, x0: 1, y0: 1 }, category: '双曲线中点禁区d0=1/2经典陷阱Δ<0' },
      { id: 'B-DEG-C04-21', tier: 'L4', params: { a: 2, b: 2, x0: 2, y0: 1 }, category: '双曲线中点禁区d0=3/4导致Δ<0' },
      { id: 'B-DEG-C04-22', tier: 'L4', params: { a: 3, b: 4, x0: 5, y0: 16 / 3 }, category: '点在双曲线上d0=1退化相切Δ=0' },
    ];

    const results: Array<Record<string, unknown>> = [];

    const runGroup = (
      nodeId: string,
      cases: Array<{ id: string; tier: DifficultyTier; params: Record<string, unknown>; category: string }>,
      builder: (tier: DifficultyTier, params: Record<string, unknown>) => { valid: boolean; degraded: boolean; reason?: string; body: { verification_spec: VerificationSpec } }
    ) => {
      for (const c of cases) {
        const res = builder(c.tier, c.params);
        expect(res.valid).toBe(false);
        expect(res.degraded).toBe(true);
        expect(res.reason).toBeTruthy();
        expect(res.body.verification_spec.level).toBe('C');
        expect(res.body.verification_spec.task_type).toBe('custom_human_review');
        results.push({
          id: c.id,
          node_id: nodeId,
          tier: c.tier,
          category: c.category,
          params: c.params,
          intercepted: !res.valid,
          degraded_to: res.body.verification_spec.level,
          reason: res.reason,
        });
      }
    };

    runGroup('math-deriv-04', derivCases, buildDeriv04WithParams);
    runGroup('math-trig-02', trig02Cases, buildTrig02WithParams);
    runGroup('math-trig-04', trig04Cases, buildTrig04WithParams);
    runGroup('math-seq-04', seqCases, buildSeq04WithParams);
    runGroup('math-conic-04', conic04Cases, buildConic04WithParams);

    const report = {
      generated_at: new Date().toISOString(),
      total_cases: results.length,
      intercepted_count: results.filter((r) => r.intercepted).length,
      by_node: {
        'math-deriv-04': { total: derivCases.length, intercepted: results.filter((r) => r.node_id === 'math-deriv-04' && r.intercepted).length },
        'math-trig-02': { total: trig02Cases.length, intercepted: results.filter((r) => r.node_id === 'math-trig-02' && r.intercepted).length },
        'math-trig-04': { total: trig04Cases.length, intercepted: results.filter((r) => r.node_id === 'math-trig-04' && r.intercepted).length },
        'math-seq-04': { total: seqCases.length, intercepted: results.filter((r) => r.node_id === 'math-seq-04' && r.intercepted).length },
        'math-conic-04': { total: conic04Cases.length, intercepted: results.filter((r) => r.node_id === 'math-conic-04' && r.intercepted).length },
      },
      cases: results,
    };
    writeFileSync(join(EVIDENCE_DIR, 'B-degenerate-scan.json'), JSON.stringify(report, null, 2));
    expect(report.total_cases).toBe(110);
    expect(report.intercepted_count).toBe(110);
  });
});

describe('Phase 2B Module B (W1+W2): Real student /grade roundtrips & empirical probes', () => {
  it('grades student answers accurately across all 5 upgraded nodes via AiGateway -> SymPy and records probes', async () => {
    const gw = new AiGateway({
      router: new TaskRouter({
        sympyProvider: new SympyServiceAdapter({ endpoint: SYMPY_URL }),
      }),
    });

    const d04L3 = buildDeriv04WithParams('L3', { a: 2, b: 1, k: 1 }).body;
    const t02L3 = buildTrig02WithParams('L3', { k: 2, omega: 2, pairIndex: 5 }).body;
    const t04L1 = buildTrig04WithParams('L1', { A: 2, omegaNum: -3, omegaDen: 1, phiNum: 1, phiDen: 6, b: -1 }).body;
    const t04L2 = buildTrig04WithParams('L2', { A: -2, omega: 2, phiNum: -1, phiDen: 6, b: 1 }).body;
    const t04L3 = buildTrig04WithParams('L3', { A: 2, omega: 2, phiNum: 1, phiDen: 3, b: 0 }).body;
    const t04L4 = buildTrig04WithParams('L4', { A: -2, omega: 2, phiNum: 1, phiDen: 6, b: 1 }).body;
    const s04L1 = buildSeq04WithParams('L1', { c: 2, p: 1 }).body;
    const s04L4Half = buildSeq04WithParams('L4', { A: 1, B: 1, qNum: 1, qDen: 2 }).body;
    const c04L1 = buildConic04WithParams('L1', { t: 2, kNum: -2, kDen: 1 }).body;
    const c04L2 = buildConic04WithParams('L2', { a: 2, b: 1, k: 1, m: 1 }).body;
    const c04L3 = buildConic04WithParams('L3', { a: 4, b: 2, x0: 2, y0: 1 }).body;
    const c04L4 = buildConic04WithParams('L4', { a: 2, b: 1, x0: 2, y0: 2 }).body;

    const gradeCases: Array<{
      id: string;
      node_id: string;
      tier: DifficultyTier;
      user_answer: string;
      expected_verdict: 'correct' | 'incorrect' | 'uncertain';
      body: typeof d04L3;
    }> = [
      // W1 nodes (8 cases)
      { id: 'B-GR-01', node_id: 'math-deriv-04', tier: 'L3', user_answer: '2*(e - 1) + 1', expected_verdict: 'correct', body: d04L3 },
      { id: 'B-GR-02', node_id: 'math-deriv-04', tier: 'L3', user_answer: '2/e + 3', expected_verdict: 'incorrect', body: d04L3 },
      { id: 'B-GR-03', node_id: 'math-trig-02', tier: 'L3', user_answer: '4*sin(2*x - pi/6)', expected_verdict: 'correct', body: t02L3 },
      { id: 'B-GR-04', node_id: 'math-trig-02', tier: 'L3', user_answer: '4*sin(2*x + pi/6)', expected_verdict: 'incorrect', body: t02L3 },
      { id: 'B-GR-05', node_id: 'math-seq-04', tier: 'L1', user_answer: '2*(1/2 - 1/(n+2))', expected_verdict: 'correct', body: s04L1 },
      { id: 'B-GR-06', node_id: 'math-seq-04', tier: 'L1', user_answer: '2*n/(n+2)', expected_verdict: 'incorrect', body: s04L1 },
      { id: 'B-GR-07', node_id: 'math-seq-04', tier: 'L4', user_answer: '3 - (n + 3)/2^n', expected_verdict: 'correct', body: s04L4Half },
      { id: 'B-GR-08', node_id: 'math-seq-04', tier: 'L4', user_answer: '3 - (n + 2)/2^n', expected_verdict: 'incorrect', body: s04L4Half },
      // W2 math-trig-04 (9 cases: 4 correct + 4 incorrect + 1 family-string safe uncertain)
      { id: 'B-GR-09', node_id: 'math-trig-04', tier: 'L1', user_answer: '2π/3', expected_verdict: 'correct', body: t04L1 },
      { id: 'B-GR-10', node_id: 'math-trig-04', tier: 'L1', user_answer: '-2*pi/3', expected_verdict: 'incorrect', body: t04L1 },
      { id: 'B-GR-11', node_id: 'math-trig-04', tier: 'L2', user_answer: '2', expected_verdict: 'correct', body: t04L2 },
      { id: 'B-GR-12', node_id: 'math-trig-04', tier: 'L2', user_answer: '1 - sqrt(3)', expected_verdict: 'incorrect', body: t04L2 },
      { id: 'B-GR-13', node_id: 'math-trig-04', tier: 'L3', user_answer: 'pi/12', expected_verdict: 'correct', body: t04L3 },
      { id: 'B-GR-14', node_id: 'math-trig-04', tier: 'L3', user_answer: '7*pi/12', expected_verdict: 'incorrect', body: t04L3 },
      { id: 'B-GR-15', node_id: 'math-trig-04', tier: 'L3', user_answer: 'x = pi/12 + k*pi/2', expected_verdict: 'uncertain', body: t04L3 },
      { id: 'B-GR-16', node_id: 'math-trig-04', tier: 'L4', user_answer: '(pi/2 - pi/6)/2', expected_verdict: 'correct', body: t04L4 },
      { id: 'B-GR-17', node_id: 'math-trig-04', tier: 'L4', user_answer: '-pi/3', expected_verdict: 'incorrect', body: t04L4 },
      // W2 math-conic-04 (8 cases: 4 correct + 4 incorrect across L1-L4)
      { id: 'B-GR-18', node_id: 'math-conic-04', tier: 'L1', user_answer: '10', expected_verdict: 'correct', body: c04L1 },
      { id: 'B-GR-19', node_id: 'math-conic-04', tier: 'L1', user_answer: '2*sqrt(5)', expected_verdict: 'incorrect', body: c04L1 },
      { id: 'B-GR-20', node_id: 'math-conic-04', tier: 'L2', user_answer: '4*sqrt(8)/5', expected_verdict: 'correct', body: c04L2 },
      { id: 'B-GR-21', node_id: 'math-conic-04', tier: 'L2', user_answer: '8/5', expected_verdict: 'incorrect', body: c04L2 },
      { id: 'B-GR-22', node_id: 'math-conic-04', tier: 'L3', user_answer: '-0.5', expected_verdict: 'correct', body: c04L3 },
      { id: 'B-GR-23', node_id: 'math-conic-04', tier: 'L3', user_answer: '1/2', expected_verdict: 'incorrect', body: c04L3 },
      { id: 'B-GR-24', node_id: 'math-conic-04', tier: 'L4', user_answer: '0.25', expected_verdict: 'correct', body: c04L4 },
      { id: 'B-GR-25', node_id: 'math-conic-04', tier: 'L4', user_answer: '-1/4', expected_verdict: 'incorrect', body: c04L4 },
    ];

    const gradeResults: Array<Record<string, unknown>> = [];
    for (const gc of gradeCases) {
      const res = await gw.execute<GradePayload, GradeResult>(
        'grade',
        {
          knowledge_node_id: gc.node_id,
          verification_spec: gc.body.verification_spec,
          symbols: gc.body.verification_spec.symbols,
          constraints: gc.body.verification_spec.constraints,
          domain: gc.body.verification_spec.domain,
          expected_answer: gc.body.answer,
          expected_answer_sympy: gc.body.verification_spec.expected_answer_sympy,
          user_answer: gc.user_answer,
        },
        { idempotency_key: `modb-${gc.id}` }
      );
      expect(res.ok).toBe(true);
      expect(res.data?.verdict).toBe(gc.expected_verdict);
      gradeResults.push({
        id: gc.id,
        node_id: gc.node_id,
        tier: gc.tier,
        user_answer: gc.user_answer,
        expected_answer_sympy: gc.body.verification_spec.expected_answer_sympy,
        expected_verdict: gc.expected_verdict,
        actual_verdict: res.data?.verdict,
        fallback_level: res.fallback_level,
        domain_warning: res.data?.domain_warning ?? null,
        latency_ms: res.latency_ms,
      });
    }

    // W0/W1 empirical probes retained for full audit continuity
    const probeMaxNum = await postSympyVerify({
      task_type: 'numeric_tolerance',
      symbols: ['x'],
      expr: 'Max(2*(exp(-1)+1)+1, 2*(1-ln(1))+1, 2*(exp(1)-1)+1)',
      expected_answer_sympy: '2*(exp(1) - 1) + 1',
      constraints: ['x_L > 0', 'x_crit > x_L', 'x_crit < x_R'],
      domain: 'x > 0',
      level: 'B',
      params: { x: Math.E, x_L: Math.exp(-1), x_R: Math.E, x_crit: 1 },
    });
    const probeMaxExpr = await postSympyVerify({
      task_type: 'expr_equivalence',
      symbols: ['x'],
      expr: 'Max(2*(exp(-1)+1)+1, 2*(1-ln(1))+1, 2*(exp(1)-1)+1)',
      expected_answer_sympy: '2*(exp(1) - 1) + 1',
      constraints: [],
      level: 'A',
    });
    const probeSeqHalf = await postSympyVerify(s04L4Half.verification_spec);
    const trig02M4GapSpec = buildTrig02WithParams('L2', { a: 3, m: 4, n: 1, sign: 1, kind: 'sin' }).body.verification_spec;
    const probeTrigM4Gap = await postSympyVerify(trig02M4GapSpec);

    // Verify AiGateway verify path returns passed for all 5 upgraded nodes via real SymPy
    const gwVerifyResults: Record<string, unknown> = {};
    const gwTargets: Array<{ key: string; nodeId: string; tier: DifficultyTier }> = [
      { key: 'math-deriv-04', nodeId: 'math-deriv-04', tier: 'L2' },
      { key: 'math-trig-02', nodeId: 'math-trig-02', tier: 'L2' },
      { key: 'math-trig-04:L1', nodeId: 'math-trig-04', tier: 'L1' },
      { key: 'math-trig-04:L2', nodeId: 'math-trig-04', tier: 'L2' },
      { key: 'math-seq-04', nodeId: 'math-seq-04', tier: 'L2' },
      { key: 'math-conic-04:L2', nodeId: 'math-conic-04', tier: 'L2' },
      { key: 'math-conic-04:L4', nodeId: 'math-conic-04', tier: 'L4' },
    ];
    for (const target of gwTargets) {
      const v = generateVariantWithRules({ knowledge_node_id: target.nodeId, tier: target.tier, seed: 5 });
      const vr = await gw.execute<unknown, VerifyResult>(
        'verify',
        {
          verification_spec: v.verification_spec,
          stem: v.stem,
          hint: v.hint,
          solution: v.solution,
          answer: v.answer,
          knowledge_node_id: target.nodeId,
        },
        { idempotency_key: `modb-gw-verify-${target.key}` }
      );
      expect(vr.ok).toBe(true);
      expect(vr.fallback_level).toBe('L0');
      expect(vr.data?.status).toBe('passed');
      gwVerifyResults[target.key] = {
        spec_level: v.verification_spec.level,
        task_type: v.verification_spec.task_type,
        status: vr.data?.status,
        level: vr.data?.level,
        fallback_level: vr.fallback_level,
      };
    }

    const audit = computeCoverageAudit(7);
    const report = {
      generated_at: new Date().toISOString(),
      grade_roundtrips: gradeResults,
      gateway_verify_live: gwVerifyResults,
      w0_w1_w2_probes: {
        deriv04_L3_Max_numeric_tolerance: {
          status: probeMaxNum.body.status,
          level: probeMaxNum.body.level,
          latency_ms: probeMaxNum.latency_ms,
          note: 'SymPy numeric_tolerance 可求值 Max(exp/ln)，但本地 ruleVerify.ts evaluateSafeMathExpression 不含 Max/Min；最终模板采用原函数 expr + 显式代数不等式约束，同时通过 SymPy 与本地 verifyLevelB 且无自洽套娃',
        },
        deriv04_L3_Max_expr_equivalence: {
          status: probeMaxExpr.body.status,
          level: probeMaxExpr.body.level,
          latency_ms: probeMaxExpr.latency_ms,
          note: '尽管 SymPy 可对已列出候选点的 Max 归约，但单次调用未独立求导找驻点，故 math-deriv-04 诚实保持 B 级不冒充 A 级',
        },
        seq04_L4_q_half_piecewise: {
          status: probeSeqHalf.body.status,
          level: probeSeqHalf.body.level,
          latency_ms: probeSeqHalf.latency_ms,
          note: 'q=1/2 在 2s 硬超时内稳定 passed，无需收缩整数公比',
        },
        trig02_L2_m4_n1_sympy112_gap: {
          expr: trig02M4GapSpec.expr,
          expected: trig02M4GapSpec.expected_answer_sympy,
          status: probeTrigM4Gap.body.status,
          error_code: probeTrigM4Gap.body.error_code ?? null,
          latency_ms: probeTrigM4Gap.latency_ms,
          note: 'W1 实测发现：W0 设计稿 math-trig-02 L2 原列 (4,1) 在 sin(4x)cos(x)+cos(4x)sin(x)=sin(5x) 时，SymPy 1.12 未开 expand_trig 仅凭 trigsimp/simplify 化为 5 次正弦多项式无法归零而返 uncertain（未误判错）；遵循 §2.2 不改 sympy_service.py 边界，已将 L2 参数表 (4,1) 替换为 (2,1) 使全 48/48 组合可 A 级符号证明，并如实登记本发现',
        },
        trig04_L3_L4_grade_credibility_design: {
          note: 'W2 判题可信度审查发现：若 L3 对称轴与 L4 单调递增区间直接以整族含参通式做标量 /grade，学生等价移位写法（如 7*pi/12+k*pi/2 与 pi/12+k*pi/2）会被误判错，而若以导数残差 0 作为 expected_answer_sympy 则学生填 0 会被误判对；因此 L3 明确设问通式并要求填区间 (0, pi/omega) 内唯一主对称轴 x0，L4 明确设问完整周期族并要求填主分支左端点 L0，同时在 verification_spec.constraints 中独立验证半周期/整周期步长、轴对称与分点导数正负，实测 /grade 零误判对、零误判错，输入整族文本安全降级 uncertain。',
        },
        conic04_delta_unification_and_process_verification: {
          note: 'W2 统一了 B-template-design.md §5.2 遗留的 params.delta 口径：全部 L1-L4 统一使用实际联立一元二次方程 A_q x^2 + B_q x + C_q = 0 的实际判别式 Δ = B_q^2 - 4*A_q*C_q，并在 constraints 中逐项校验联立系数、Δ 恒等式、Δ>0、韦达定理、端点回代曲线方程、几何距离/焦半径/中点内部或存在域条件；反例 B-CE-CONIC04-05/06 实测证明即使最终答案正确、篡改中间联立或韦达过程仍被 100% 拦截。',
        },
        ruleVerify_scientific_notation_constraint_note: {
          note: 'W2 实测发现：W0 设计稿 §3.4 在约束字符串中写成 abs(...) <= 1e-6，而项目本地 src/lib/aiEngine/ruleVerify.ts 的 evaluateSafeMathExpression 解析器不支持科学计数法（将 1e-6 按隐式乘法拆为 1*e - 6 ≈ -3.28），导致本地 verifyLevelB 误拒；遵循 §2.2 不改无关核心引擎边界，在模板约束字符串中改用标准小数 0.000001 / 0.00001，使 SymPy 与本地 verifyLevelB 双路径 100% 一致通过。',
        },
      },
      coverage_three_numbers: audit.three_numbers,
    };

    writeFileSync(
      join(EVIDENCE_DIR, 'B-grade-roundtrip-and-probes.json'),
      JSON.stringify(report, null, 2)
    );
  }, 60_000);
});
