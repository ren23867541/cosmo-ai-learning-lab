// @ts-nocheck -- Node builtins used for evidence/spawn; @types/node not installed, vitest runs this file only.
/**
 * Phase 2A Closure items 2/3/4:
 * - 16+1 knowledge-node coverage audit (rule-generated vs template-only)
 * - six logical API endpoints integration (gateway tasks + quota),
 *   verify/grade against the real local SymPy HTTP service
 * - L0-L3 fault injection with unified level definitions
 *   (plan 5.5: L0 primary, L1 hetero backup, L2 cache/local/manual,
 *    L3 quota/budget circuit only)
 * Evidence JSON is written to phase2a-closure-evidence/.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KNOWLEDGE_NODES } from '../../data/taxonomy';
import {
  AiGateway,
  FALLBACK_LEVEL_LABELS,
  QuotaManager,
  SUPPORTED_RULE_VARIANT_NODES,
  SympyServiceAdapter,
  TaskRouter,
  computeCoverageAudit,
  generateVariantWithRules,
  type AiRequest,
  type DiagnosisResult,
  type GeneratedVariantResult,
  type GradeResult,
  type OcrResult,
  type ProviderAdapter,
  type ProviderExecutionResult,
  type VerifyResult,
} from '../aiEngine';
import { generateLocalMockVariants } from '../mockVariants';
import type { WrongProblem } from '../../types/domain';

const EVIDENCE_DIR = join(process.cwd(), 'phase2a-closure-evidence');
const PHASE2B_EVIDENCE_DIR = join(process.cwd(), 'phase2b-evidence');
const SYMPY_PORT = 8792;
let sympyProc: ChildProcess | undefined;
const apiEvidence: Record<string, unknown> = {};
const faultEvidence: Record<string, unknown> = {};

beforeAll(async () => {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  sympyProc = spawn('python3', ['server/sympy_service.py'], {
    cwd: process.cwd(),
    env: { ...process.env, COSMO_SYMPY_PORT: String(SYMPY_PORT) },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${SYMPY_PORT}/health`);
      if (r.ok) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('SymPy service failed to start for closure tests');
}, 30_000);

afterAll(() => {
  sympyProc?.kill();
  writeFileSync(join(EVIDENCE_DIR, '03-api-integration.json'),
    JSON.stringify(apiEvidence, null, 2));
  writeFileSync(join(EVIDENCE_DIR, '04-fault-injection.json'),
    JSON.stringify(faultEvidence, null, 2));
});

function gatewayWithSympy(extra: ConstructorParameters<typeof AiGateway>[0] = {}) {
  return new AiGateway({
    ...extra,
    router: new TaskRouter({
      sympyProvider: new SympyServiceAdapter({
        endpoint: `http://127.0.0.1:${SYMPY_PORT}`,
      }),
    }),
  });
}

describe('Closure item 2 / Phase 2B Module B: 16+1 dual-dimension three-number coverage audit', () => {
  it('audits all 16+1 nodes with dual dimensions and three numbers (W2: 16/16 full parametric, 16/16 A/B [A11 B5], 0 template_only, 1 C-level fallback)', () => {
    mkdirSync(PHASE2B_EVIDENCE_DIR, { recursive: true });
    const audit = computeCoverageAudit(7);
    writeFileSync(
      join(PHASE2B_EVIDENCE_DIR, 'B-coverage-audit.json'),
      JSON.stringify(audit, null, 2)
    );

    expect(KNOWLEDGE_NODES).toHaveLength(17);
    expect(audit.standard_node_denominator).toBe(16);
    expect(audit.fallback_node_count).toBe(1);
    expect(audit.total_node_count).toBe(17);

    // Three mandatory numbers (denominator = 16 standard nodes)
    expect(audit.three_numbers.full_parametric_generation).toBe(16);
    expect(audit.three_numbers.ab_verified).toEqual({ total: 16, A: 11, B: 5 });
    expect(audit.three_numbers.intersection_full_rule_generated).toBe(16);

    // Generation distribution (16 standard + 1 fallback = 17)
    expect(audit.generation_distribution).toEqual({
      full_parametric: 16,
      template_only: 0,
      fallback: 1,
    });

    // Verification distribution (standard 16 & total 17)
    expect(audit.verification_distribution_standard_16).toEqual({ A: 11, B: 5, C: 0 });
    expect(audit.verification_distribution_total_17).toEqual({ A: 11, B: 5, C: 1 });

    // Cross-matrix consistency
    expect(audit.cross_matrix).toEqual({
      full_parametric_x_A: 11,
      full_parametric_x_B: 5,
      full_parametric_x_C: 0,
      template_only_x_A: 0,
      template_only_x_B: 0,
      template_only_x_C: 0,
      fallback_x_C: 1,
    });
    const matrixTotal = Object.values(audit.cross_matrix).reduce((s, v) => s + v, 0);
    expect(matrixTotal).toBe(17);

    // Full-parametric nodes must carry rule_generated origin + A/B spec
    for (const r of audit.nodes.filter((x) => x.generation_level === 'full_parametric')) {
      expect(r.origin_tag).toBe('rule_generated');
      expect(['A', 'B']).toContain(r.spec_level);
    }

    // Honest downgrade check: math-deriv-04 is B-level under 2B SymPy 6-task boundary
    const deriv04 = audit.nodes.find((n) => n.id === 'math-deriv-04')!;
    expect(deriv04.generation_level).toBe('full_parametric');
    expect(deriv04.spec_level).toBe('B');
    expect(deriv04.verification_level).toBe('B_RULE');
    expect(deriv04.honest_level_note).toBeTruthy();

    // W2 newly upgraded nodes: math-trig-04 (L1 A, L2-L4 B -> B) & math-conic-04 (all B -> B)
    const trig04 = audit.nodes.find((n) => n.id === 'math-trig-04')!;
    expect(trig04.generation_level).toBe('full_parametric');
    expect(trig04.spec_level).toBe('B');
    expect(trig04.verification_level).toBe('B_RULE');
    expect(trig04.tier_spec_levels).toEqual({ L1: 'A', L2: 'B', L3: 'B', L4: 'B' });

    const conic04 = audit.nodes.find((n) => n.id === 'math-conic-04')!;
    expect(conic04.generation_level).toBe('full_parametric');
    expect(conic04.spec_level).toBe('B');
    expect(conic04.verification_level).toBe('B_RULE');
    expect(conic04.tier_spec_levels).toEqual({ L1: 'B', L2: 'B', L3: 'B', L4: 'B' });

    // Non-covered fallback node must NOT claim rule generation
    for (const r of audit.nodes.filter((x) => x.generation_level !== 'full_parametric')) {
      expect(r.id).toBe('math-other-00');
      expect(r.origin_tag).toBe('local_template_fallback');
      expect(r.label).toContain('非规则生成覆盖');
      expect(r.spec_level).toBe('C');
    }

    const remainingTemplateOnly = audit.nodes
      .filter((r) => r.generation_level === 'template_only')
      .map((r) => r.id);
    expect(remainingTemplateOnly).toEqual([]);
    expect(audit.honest_disclosure_summary).toContain('完整参数化生成 16/16');
    expect(audit.honest_disclosure_summary).toContain('A/B 级验证 16/16（A 级 11、B 级 5）');
    expect(audit.honest_disclosure_summary).toContain('两者交集（完整规则生成）16/16');
    expect(audit.honest_disclosure_summary).not.toContain('全覆盖');
  });

  it('chapter mock templates exist for all chapters but stay labelled simulated', () => {
    const problem = {
      id: 'p-closure', knowledge_node_id: 'math-deriv-04', chapter_id: 'ch-deriv',
      error_reason_category: '概念理解偏差',
    } as unknown as WrongProblem;
    const variants = generateLocalMockVariants(problem);
    expect(variants.length).toBeGreaterThan(0);
    for (const v of variants) {
      expect(v.stem).toContain('模拟模板');
    }
  });
});

describe('Closure item 3: six API endpoints integration', () => {
  it('POST /api/ocr/recognize -> honest manual fallback (OCR not connected)', async () => {
    const gw = gatewayWithSympy();
    const res = await gw.execute<unknown, OcrResult>('ocr',
      { image_base64: 'ZmFrZQ==', mime_type: 'image/png' },
      { idempotency_key: 'closure-ocr' });
    apiEvidence['POST /api/ocr/recognize'] = res;
    expect(res.ok).toBe(false);
    expect(res.fallback_level).toBe('L2');
    expect(res.data?.raw_text).toBeNull();
    expect(res.data?.manual_input_required).toBe(true);
  });

  it('POST /api/diagnose -> local rule diagnosis labelled non-AI', async () => {
    const gw = gatewayWithSympy();
    const res = await gw.execute<unknown, DiagnosisResult>('diagnose',
      { stem: '求函数 f(x)=ln x - x 的单调区间', my_answer: '(-∞,1)', correct_answer: '(0,1)' },
      { idempotency_key: 'closure-diagnose' });
    apiEvidence['POST /api/diagnose'] = res;
    expect(res.ok).toBe(true);
    expect(res.source).toBe('local_deterministic');
    expect(res.fallback_level).toBe('L2');
    expect(res.data?.is_ai_generated).toBe(false);
  });

  it('POST /api/variants/generate -> rule variant with verification_spec', async () => {
    const gw = gatewayWithSympy();
    const res = await gw.execute<unknown, GeneratedVariantResult>('generate_variant',
      { knowledge_node_id: 'math-deriv-01', tier: 'L2', seed: 3 },
      { idempotency_key: 'closure-generate' });
    apiEvidence['POST /api/variants/generate'] = res;
    expect(res.ok).toBe(true);
    expect(res.data?.origin_tag).toBe('rule_generated');
    expect(res.data?.verification_spec.task_type).toBeTruthy();
    expect(res.data?.is_ai_generated).toBe(false);
  });

  it('POST /api/verify/sympy -> real SymPy service passes correct spec, fails wrong spec', async () => {
    const gw = gatewayWithSympy();
    const good = await gw.execute<unknown, VerifyResult>('verify', {
      verification_spec: {
        task_type: 'derivative', symbols: ['x'],
        expr: 'x^3 + 2*x^2 - 5*x + 1',
        expected_answer_sympy: '3*x^2 + 4*x - 5',
        constraints: [], level: 'A',
      },
    }, { idempotency_key: 'closure-verify-good' });
    const bad = await gw.execute<unknown, VerifyResult>('verify', {
      verification_spec: {
        task_type: 'derivative', symbols: ['x'],
        expr: 'x^3 + 2*x^2 - 5*x + 1',
        expected_answer_sympy: '3*x^2 + 2*x - 5',
        constraints: [], level: 'A',
      },
    }, { idempotency_key: 'closure-verify-bad' });
    apiEvidence['POST /api/verify/sympy'] = { good, bad };
    expect(good.fallback_level).toBe('L0');
    expect((good.data as unknown as Record<string, unknown>)?.status).toBe('passed');
    expect((bad.data as unknown as Record<string, unknown>)?.status).toBe('failed');
  });

  it('POST /api/grade -> real SymPy grading correct/incorrect/uncertain', async () => {
    const gw = gatewayWithSympy();
    const mk = (user: string, key: string) => gw.execute<unknown, GradeResult>('grade', {
      expected_answer: '4*sqrt(6)/3', expected_answer_sympy: '4*sqrt(6)/3',
      user_answer: user,
    }, { idempotency_key: key });
    const correct = await mk('4sqrt2/sqrt3', 'closure-grade-correct');
    const incorrect = await mk('2', 'closure-grade-incorrect');
    const uncertain = await mk('根号六', 'closure-grade-uncertain');
    apiEvidence['POST /api/grade'] = { correct, incorrect, uncertain };
    const verdict = (r: typeof correct) =>
      (r.data as unknown as Record<string, unknown>)?.verdict;
    expect(verdict(correct)).toBe('correct');
    expect(verdict(incorrect)).toBe('incorrect');
    expect(verdict(uncertain)).toBe('uncertain');
  });

  it('GET /api/quota -> quota manager state + ledger consistency', async () => {
    const quota = new QuotaManager({ dailyTaskLimits: { diagnose: 2 } });
    const gw = gatewayWithSympy({ quotaManager: quota });
    await gw.execute('diagnose', { stem: '题1' }, { idempotency_key: 'closure-quota-1' });
    const check = quota.checkQuota('diagnose', 'anonymous');
    const ledger = gw.getLedger();
    apiEvidence['GET /api/quota'] = { check, ledger };
    expect(check.allowed).toBe(true);
    expect(ledger).toHaveLength(1);
    expect(ledger[0].fallback_level).toBe('L2');
    expect(ledger[0].task).toBe('diagnose');
  });
});

function stubProvider(
  name: string,
  behaviour: 'timeout' | 'error500' | 'ok' | 'unconfigured',
): ProviderAdapter {
  return {
    name,
    source: 'external_model',
    supportedTasks: ['diagnose'],
    isConfigured: () => behaviour !== 'unconfigured',
    async execute<TPayload, TData>(
      _req: AiRequest<TPayload>, signal?: AbortSignal,
    ): Promise<ProviderExecutionResult<TData>> {
      if (behaviour === 'timeout') {
        await new Promise<void>((resolve) => {
          const id = setTimeout(resolve, 500);
          signal?.addEventListener('abort', () => { clearTimeout(id); resolve(); }, { once: true });
        });
        return { ok: true, data: null, source: 'external_model' };
      }
      if (behaviour === 'error500') {
        return {
          ok: false, data: null, source: 'unavailable',
          trigger: 'unavailable', error_code: 'HTTP_500',
          error_message: 'upstream 500',
        };
      }
      return {
        ok: true, source: 'external_model',
        data: {
          knowledge_node_id: 'math-deriv-03', chapter_id: 'ch-deriv',
          error_reason_category: '审题漏看定义域或约束', confidence: 0.9,
          confidence_band: 'high', evidence: ['stub'], suggestions: ['check'],
          label: '外部模型诊断（测试桩）', is_ai_generated: true,
        } as unknown as TData,
        usage: { units: 1, estimated_cost_cny: 0.01 },
      };
    },
  };
}

describe('Closure item 4: L0-L3 fault injection, unified definitions', () => {
  it('level labels match plan 5.5 definitions', () => {
    expect(FALLBACK_LEVEL_LABELS.L0).toContain('主力');
    expect(FALLBACK_LEVEL_LABELS.L1).toContain('异构备用');
    expect(FALLBACK_LEVEL_LABELS.L2).toContain('本地确定性');
    expect(FALLBACK_LEVEL_LABELS.L3).toContain('配额');
    faultEvidence.labels = FALLBACK_LEVEL_LABELS;
  });

  it('L0 timeout -> L1 hetero backup succeeds, ledger agrees', async () => {
    const gw = new AiGateway({
      router: new TaskRouter({ externalProvider: stubProvider('l0_slow', 'timeout') }),
      backupProvider: stubProvider('l1_backup', 'ok'),
      defaultTimeoutMs: 25,
    });
    const res = await gw.execute<unknown, DiagnosisResult>('diagnose',
      { stem: '单调区间' }, { idempotency_key: 'fault-l0-timeout' });
    faultEvidence['L0 timeout -> L1'] = res;
    expect(res.ok).toBe(true);
    expect(res.fallback_level).toBe('L1');
    expect(res.degrade_trail?.[0]).toMatchObject({ level: 'L0', trigger: 'timeout' });
    expect(gw.getLedger()[0].fallback_level).toBe('L1');
  });

  it('L0 500 + L1 error -> L2 local deterministic', async () => {
    const gw = new AiGateway({
      router: new TaskRouter({ externalProvider: stubProvider('l0_500', 'error500') }),
      backupProvider: stubProvider('l1_500', 'error500'),
    });
    const res = await gw.execute<unknown, DiagnosisResult>('diagnose',
      { stem: '求 ln x 单调区间', my_answer: '(-∞,1)', correct_answer: '(0,1)' },
      { idempotency_key: 'fault-l0l1-error' });
    faultEvidence['L0+L1 fail -> L2'] = res;
    expect(res.ok).toBe(true);
    expect(res.fallback_level).toBe('L2');
    expect(res.source).toBe('local_deterministic');
    expect(res.degrade_trail?.map((t) => t.level)).toEqual(['L0', 'L1']);
    expect(gw.getLedger()[0].fallback_level).toBe('L2');
  });

  it('all unconfigured -> L2 manual terminal (never L3)', async () => {
    const gw = new AiGateway();
    const res = await gw.execute<unknown, OcrResult>('ocr',
      { image_base64: 'ZmFrZQ==', mime_type: 'image/png' },
      { idempotency_key: 'fault-unconfigured' });
    faultEvidence['unconfigured -> L2 manual'] = res;
    expect(res.fallback_level).toBe('L2');
    expect(res.honest_label).not.toContain('L3');
    expect(gw.getLedger()[0].fallback_level).toBe('L2');
  });

  it('quota exhaustion and budget circuit are the only L3', async () => {
    const quota = new QuotaManager({ dailyTaskLimits: { diagnose: 1 } });
    const gw = new AiGateway({ quotaManager: quota });
    await gw.execute('diagnose', { stem: '题1' }, { idempotency_key: 'fault-quota-1' });
    const blocked = await gw.execute('diagnose', { stem: '题2' },
      { idempotency_key: 'fault-quota-2' });
    faultEvidence['quota -> L3'] = blocked;
    expect(blocked.ok).toBe(false);
    expect(blocked.fallback_level).toBe('L3');
    expect(blocked.error_code).toBe('QUOTA_EXCEEDED');
    expect(blocked.honest_label).toContain('L3');
    expect(gw.getLedger().at(-1)?.fallback_level).toBe('L3');
  });
});
