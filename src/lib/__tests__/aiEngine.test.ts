import { describe, expect, it, vi } from 'vitest';
import {
  AiGateway,
  computeCoverageAudit,
  executeWithFallback,
  HttpModelAdapter,
  LOCAL_DIAGNOSIS_LABEL,
  LocalDeterministicProvider,
  QuotaManager,
  scanOcrRisks,
  SUPPORTED_RULE_VARIANT_NODES,
  SympyServiceAdapter,
  TaskRouter,
  verifyLevelB,
  verifyLevelC,
  type AiRequest,
  type DiagnosePayload,
  type DiagnosisResult,
  type GeneratedVariantResult,
  type GradeResult,
  type OcrResult,
  type ProviderAdapter,
  type ProviderExecutionResult,
  type VerifyResult,
} from '../aiEngine';
import type { DifficultyTier } from '../../types/domain';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Phase 2A Module B: AI Engine Four-Layer Architecture', () => {
  // 1. 网关路由与标注
  it('1. routes ocr/diagnose/generate to external and verify/grade to sympy with honest labels', async () => {
    const extFetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/diagnose')) {
        return makeJsonResponse({
          data: {
            knowledge_node_id: 'math-deriv-03',
            chapter_id: 'ch-deriv',
            error_reason_category: '审题漏看定义域或约束',
            confidence: 0.88,
            confidence_band: 'high',
            evidence: ['外部模型分析（虚构测试桩）'],
            suggestions: ['先写定义域 x>0'],
            label: '外部模型诊断',
            is_ai_generated: true,
          },
          usage: { units: 1, estimated_cost_cny: 0.03 },
        });
      }
      return makeJsonResponse({ error: 'unexpected' }, 404);
    });

    const sympyFetcher = vi.fn(async (url: string) => {
      if (url.endsWith('/verify')) {
        return makeJsonResponse({
          data: {
            level: 'A',
            verification_level: 'A_SYMBOLIC',
            status: 'passed',
            passed_checks: true,
            checks: [{ name: 'sympy_diff', passed: true, detail: '符号等价成立' }],
            errors: [],
            warnings: [],
            engine: 'sympy-1.12',
            honest_note: '已通过 SymPy 符号验算',
            latency_ms: 12,
          } satisfies VerifyResult,
        });
      }
      return makeJsonResponse({
        data: {
          verdict: 'correct',
          grade_source: 'sympy_a',
          is_certain: true,
          feedback: 'SymPy 判定表达式等价',
          fallback_self_check_required: false,
        } satisfies GradeResult,
      });
    });

    const router = new TaskRouter({
      externalProvider: new HttpModelAdapter({
        endpoint: 'https://mock-gateway.local/api/ai',
        modelName: 'mock-ext-v1',
        fetcher: extFetcher as unknown as typeof fetch,
      }),
      sympyProvider: new SympyServiceAdapter({
        endpoint: 'http://127.0.0.1:8787',
        fetcher: sympyFetcher,
      }),
    });

    expect(router.resolve('ocr').routeKind).toBe('external_or_local');
    expect(router.resolve('diagnose').routeKind).toBe('external_or_local');
    expect(router.resolve('generate_variant').routeKind).toBe('external_or_local');
    expect(router.resolve('verify').routeKind).toBe('sympy_or_local');
    expect(router.resolve('grade').routeKind).toBe('sympy_or_local');

    const gateway = new AiGateway({ router });

    const diagRes = await gateway.execute<DiagnosePayload, DiagnosisResult>('diagnose', {
      stem: '求 f(x)=ln x - x 的单调递增区间',
      my_answer: '(-∞, 1)',
      correct_answer: '(0, 1)',
    });
    expect(diagRes.ok).toBe(true);
    expect(diagRes.source).toBe('external_model');
    expect(diagRes.degraded).toBe(false);
    expect(diagRes.fallback_level).toBe('L0');
    expect(diagRes.honest_label).toContain('mock-ext-v1');
    expect(extFetcher).toHaveBeenCalledTimes(1);

    const verifyRes = await gateway.execute<unknown, VerifyResult>('verify', {
      verification_spec: {
        task_type: 'derivative',
        symbols: ['x'],
        expr: 'x^2',
        expected_answer_sympy: '2*x',
        constraints: [],
        level: 'A',
      },
    });
    expect(verifyRes.ok).toBe(true);
    expect(verifyRes.source).toBe('local_deterministic');
    expect(verifyRes.degraded).toBe(false);
    expect(verifyRes.data?.status).toBe('passed');
    expect(verifyRes.honest_label).toContain('SymPy');

    const gradeRes = await gateway.execute<unknown, GradeResult>('grade', {
      expected_answer: '2x',
      user_answer: 'x+x',
    });
    expect(gradeRes.ok).toBe(true);
    expect(gradeRes.data?.verdict).toBe('correct');
    expect(gradeRes.data?.grade_source).toBe('sympy_a');
    expect(sympyFetcher).toHaveBeenCalledTimes(2);
  });

  // 2. 未配置降级
  it('2. degrades cleanly to local_deterministic when external provider is unconfigured and never claims AI', async () => {
    const gateway = new AiGateway(); // default: no external endpoint, no sympy endpoint

    const res = await gateway.execute<DiagnosePayload, DiagnosisResult>('diagnose', {
      stem: '已知函数 $f(x) = \\ln x - x$，求单调递增区间',
      my_answer: '(-∞, 1)',
      correct_answer: '(0, 1)',
    });

    expect(res.ok).toBe(true);
    expect(res.source).toBe('local_deterministic');
    expect(res.degraded).toBe(true);
    expect(res.fallback_level).toBe('L2');
    expect(res.degrade_reason).toContain('unconfigured');
    expect(res.honest_label).toBe(LOCAL_DIAGNOSIS_LABEL);
    expect(res.data?.is_ai_generated).toBe(false);
    expect(res.data?.label).toBe('本地规则诊断·非AI');
    expect(res.usage.estimated_cost_cny).toBe(0);
  });

  // 3. 配额耗尽熔断 + 预算熔断
  it('3. trips circuit breaker on daily task quota exhaustion and daily budget limit', async () => {
    // 3a. Daily task quota exhaustion
    const quota = new QuotaManager({
      dailyTaskLimits: { diagnose: 2 },
      dailyBudgetLimitCny: 10,
    });
    const gateway = new AiGateway({ quotaManager: quota });

    const r1 = await gateway.execute('diagnose', { stem: '题1' }, { idempotency_key: 'q-1' });
    const r2 = await gateway.execute('diagnose', { stem: '题2' }, { idempotency_key: 'q-2' });
    const r3 = await gateway.execute('diagnose', { stem: '题3' }, { idempotency_key: 'q-3' });

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(r3.ok).toBe(false);
    expect(r3.source).toBe('unavailable');
    expect(r3.degraded).toBe(true);
    expect(r3.fallback_level).toBe('L3');
    expect(r3.error_code).toBe('QUOTA_EXCEEDED');
    expect(r3.usage.units).toBe(0);

    // 3b. Daily budget circuit breaker
    const paidFetcher = vi.fn(async () =>
      makeJsonResponse({
        data: {
          knowledge_node_id: 'math-deriv-01',
          chapter_id: 'ch-deriv',
          error_reason_category: '代数/符号计算失误',
          confidence: 0.8,
          confidence_band: 'high',
          evidence: ['mock'],
          suggestions: ['check'],
          label: 'external',
          is_ai_generated: true,
        },
        usage: { units: 1, estimated_cost_cny: 0.6 },
      })
    );
    const budgetQuota = new QuotaManager({
      dailyTaskLimits: { diagnose: 10 },
      dailyBudgetLimitCny: 1.0,
    });
    const budgetGateway = new AiGateway({
      quotaManager: budgetQuota,
      router: new TaskRouter({
        externalProvider: new HttpModelAdapter({
          endpoint: 'https://mock-gateway.local/api/ai',
          fetcher: paidFetcher as unknown as typeof fetch,
        }),
      }),
    });

    const b1 = await budgetGateway.execute('diagnose', { stem: 's1' }, { idempotency_key: 'b-1' });
    const b2 = await budgetGateway.execute('diagnose', { stem: 's2' }, { idempotency_key: 'b-2' });
    const b3 = await budgetGateway.execute('diagnose', { stem: 's3' }, { idempotency_key: 'b-3' });

    expect(b1.ok).toBe(true);
    expect(b2.ok).toBe(true);
    expect(b3.ok).toBe(false);
    expect(b3.error_code).toBe('BUDGET_CIRCUIT_OPEN');
    expect(b3.fallback_level).toBe('L3');
    expect(paidFetcher).toHaveBeenCalledTimes(2);
  });

  // 4. 幂等去重
  it('4. deduplicates repeated requests by idempotency_key without double-charging quota or ledger', async () => {
    let callCount = 0;
    const mockExternal: ProviderAdapter = {
      name: 'mock_external_countable',
      source: 'external_model',
      supportedTasks: ['diagnose'],
      isConfigured: () => true,
      async execute<TPayload, TData>(
        _req: AiRequest<TPayload>
      ): Promise<ProviderExecutionResult<TData>> {
        callCount += 1;
        return {
          ok: true,
          data: {
            knowledge_node_id: 'math-seq-01',
            chapter_id: 'ch-seq',
            error_reason_category: '代数/符号计算失误',
            confidence: 0.85,
            confidence_band: 'high',
            evidence: ['mock'],
            suggestions: ['verify'],
            label: 'external',
            is_ai_generated: true,
          } as unknown as TData,
          source: 'external_model',
          usage: { units: 1, estimated_cost_cny: 0.05 },
        };
      },
    };

    const quota = new QuotaManager({ dailyTaskLimits: { diagnose: 5 } });
    const gateway = new AiGateway({
      quotaManager: quota,
      router: new TaskRouter({ externalProvider: mockExternal }),
    });

    const first = await gateway.execute(
      'diagnose',
      { stem: '等差数列求和' },
      { idempotency_key: 'same-key-001', user_id: 'u-1' }
    );
    const second = await gateway.execute(
      'diagnose',
      { stem: '等差数列求和' },
      { idempotency_key: 'same-key-001', user_id: 'u-1' }
    );
    const third = await gateway.execute(
      'diagnose',
      { stem: '等差数列求和' },
      { idempotency_key: 'same-key-001', user_id: 'u-1' }
    );

    expect(callCount).toBe(1);
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(third.cached).toBe(true);
    expect(second.data).toEqual(first.data);
    expect(quota.getDailyTaskUsed('diagnose', 'u-1')).toBe(1);
    expect(quota.getDailyTotalCostCny()).toBeCloseTo(0.05, 6);
    expect(gateway.getLedger()).toHaveLength(1);
  });

  // 5. 超时降级
  it('5. degrades to L2 local_deterministic when external provider times out', async () => {
    const slowExternal: ProviderAdapter = {
      name: 'slow_external_provider',
      source: 'external_model',
      supportedTasks: ['diagnose'],
      isConfigured: () => true,
      async execute(_req, signal) {
        await new Promise<void>((resolve) => {
          const id = setTimeout(resolve, 500);
          signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(id);
              resolve();
            },
            { once: true }
          );
        });
        return {
          ok: true,
          data: null,
          source: 'external_model',
        };
      },
    };

    const gateway = new AiGateway({
      router: new TaskRouter({ externalProvider: slowExternal }),
      defaultTimeoutMs: 25,
    });

    const res = await gateway.execute<DiagnosePayload, DiagnosisResult>('diagnose', {
      stem: '求函数 $f(x) = \\ln x - x$ 的单调区间',
      my_answer: '(-∞, 1)',
      correct_answer: '(0, 1)',
    });

    expect(res.ok).toBe(true);
    expect(res.source).toBe('local_deterministic');
    expect(res.degraded).toBe(true);
    expect(res.fallback_level).toBe('L2');
    expect(res.degrade_reason).toContain('timeout');
    expect(res.honest_label).toBe(LOCAL_DIAGNOSIS_LABEL);
  });

  // 6. 诊断规则命中与低置信
  it('6. matches local diagnosis rules accurately and reports low confidence on vague inputs', async () => {
    const gateway = new AiGateway();

    // Case A: Domain omission hit (high confidence)
    const domainRes = await gateway.execute<DiagnosePayload, DiagnosisResult>('diagnose', {
      stem: '求函数 $f(x) = \\ln x - \\frac{x}{2}$ 的单调递增区间',
      knowledge_node_id: 'math-deriv-03',
      my_answer: '(-∞, 2)',
      correct_answer: '(0, 2)',
    });
    expect(domainRes.data?.error_reason_category).toBe('审题漏看定义域或约束');
    expect(domainRes.data?.confidence).toBeGreaterThanOrEqual(0.72);
    expect(domainRes.data?.confidence_band).toBe('high');
    expect(domainRes.data?.evidence.length).toBeGreaterThan(0);
    expect(domainRes.data?.label).toBe('本地规则诊断·非AI');

    // Case B: Incomplete case discussion (missing n=1 piecewise branch)
    const caseRes = await gateway.execute<DiagnosePayload, DiagnosisResult>('diagnose', {
      stem: '已知数列前 $n$ 项和 $S_n = n^2 + 1$，求通项公式 $a_n$',
      knowledge_node_id: 'math-seq-03',
      my_answer: '2n - 1',
      correct_answer: 'a_1=2; a_n=2n-1 (n>=2) 分段',
    });
    expect(caseRes.data?.error_reason_category).toBe('分类讨论不完整');
    expect(caseRes.data?.confidence).toBeGreaterThanOrEqual(0.7);

    // Case C: Sign flip calculation error
    const signRes = await gateway.execute<DiagnosePayload, DiagnosisResult>('diagnose', {
      stem: '求导函数值 $f\'(1)$',
      knowledge_node_id: 'math-deriv-01',
      my_answer: '-5',
      correct_answer: '5',
    });
    expect(signRes.data?.error_reason_category).toBe('代数/符号计算失误');
    expect(signRes.data?.confidence).toBeGreaterThanOrEqual(0.65);

    // Case D: Vague / minimal input -> low confidence honestly
    const vagueRes = await gateway.execute<DiagnosePayload, DiagnosisResult>('diagnose', {
      stem: '这道题做错了',
      my_answer: 'A',
      correct_answer: 'B',
    });
    expect(vagueRes.data?.confidence_band).toBe('low');
    expect(vagueRes.data?.confidence).toBeLessThan(0.48);
    expect(vagueRes.data?.label).toBe('本地规则诊断·非AI');
  });

  // 7. OCR 未接入不编造
  it('7. returns unavailable with manual input guide when OCR is unconfigured and never fabricates text', async () => {
    const gateway = new AiGateway();

    const res = await gateway.execute<unknown, OcrResult>('ocr', {
      image_base64: 'ZmFrZS1pbWFnZS1ieXRlcw==',
      mime_type: 'image/png',
    });

    expect(res.ok).toBe(false);
    expect(res.source).toBe('unavailable');
    expect(res.degraded).toBe(true);
    expect(res.fallback_level).toBe('L2');
    expect(res.data?.status).toBe('unavailable');
    expect(res.data?.raw_text).toBeNull();
    expect(res.data?.confidence).toBeNull();
    expect(res.data?.risk_spans).toEqual([]);
    expect(res.data?.manual_input_required).toBe(true);
    expect(res.data?.fallback_guide).toContain('手动录入');
    expect(res.usage.units).toBe(0);
    expect(res.usage.estimated_cost_cny).toBe(0);
  });

  // 8. 变式规则生成含 spec（覆盖导数/三角/数列/圆锥曲线各 >=2 考点，L1-L4）
  it('8. generates parameterized rule variants with verification_spec across all 4 chapters (>=2 nodes each) and L1-L4', async () => {
    const gateway = new AiGateway({
      quotaManager: new QuotaManager({ dailyTaskLimits: { generate_variant: 100 } }),
    });
    const tiers: DifficultyTier[] = ['L1', 'L2', 'L3', 'L4'];

    // Verify >=2 nodes per chapter
    const byChapter = new Map<string, string[]>();
    for (const nodeId of SUPPORTED_RULE_VARIANT_NODES) {
      const prefix = nodeId.split('-').slice(0, 2).join('-');
      const list = byChapter.get(prefix) ?? [];
      list.push(nodeId);
      byChapter.set(prefix, list);
    }
    expect(byChapter.get('math-deriv')?.length).toBeGreaterThanOrEqual(2);
    expect(byChapter.get('math-trig')?.length).toBeGreaterThanOrEqual(2);
    expect(byChapter.get('math-seq')?.length).toBeGreaterThanOrEqual(2);
    expect(byChapter.get('math-conic')?.length).toBeGreaterThanOrEqual(2);

    // Test every supported node across L1-L4
    for (const nodeId of SUPPORTED_RULE_VARIANT_NODES) {
      for (const tier of tiers) {
        const res = await gateway.execute<unknown, GeneratedVariantResult>('generate_variant', {
          knowledge_node_id: nodeId,
          tier,
          seed: 7,
        });

        expect(res.ok).toBe(true);
        expect(res.source).toBe('local_deterministic');
        expect(res.degraded).toBe(true);
        const v = res.data!;
        expect(v.origin_tag).toBe('rule_generated');
        expect(v.is_ai_generated).toBe(false);
        expect(v.stem.length).toBeGreaterThan(5);
        expect(v.hint.length).toBeGreaterThan(5);
        expect(v.solution.length).toBeGreaterThan(5);
        expect(v.answer.length).toBeGreaterThan(0);
        expect(v.verification_spec).toBeDefined();
        expect(v.verification_spec.task_type.length).toBeGreaterThan(0);
        expect(v.verification_spec.symbols.length).toBeGreaterThan(0);
        expect(v.verification_spec.expr.length).toBeGreaterThan(0);
        expect(['A', 'B', 'C']).toContain(v.verification_spec.level);

        // Ensure all generated KaTeX renders cleanly via C-level format check (never 'passed')
        const fmtCheck = verifyLevelC({
          stem: v.stem,
          solution: v.solution,
          answer: v.answer,
          hint: v.hint,
        });
        expect(fmtCheck.status).toBe('format_only');
        expect(fmtCheck.format_valid).toBe(true);

        // For B-level specs, verify they actually pass B-level rule verification
        if (v.verification_spec.level === 'B') {
          const bRes = verifyLevelB(v.verification_spec);
          expect(bRes.status).toBe('passed');
        }
      }
    }

    // Confirm different seeds produce different parameterized stems
    const seedA = await gateway.execute<unknown, GeneratedVariantResult>('generate_variant', {
      knowledge_node_id: 'math-deriv-01',
      tier: 'L1',
      seed: 0,
    });
    const seedB = await gateway.execute<unknown, GeneratedVariantResult>('generate_variant', {
      knowledge_node_id: 'math-deriv-01',
      tier: 'L1',
      seed: 1,
    });
    expect(seedA.data?.stem).not.toBe(seedB.data?.stem);
  });

  // 9. B 级拦截错误
  it('9. blocks invalid options, numeric tolerance mismatch, illegal triangles, out-of-range probabilities, domain violations, and bad samples in Level B', () => {
    // 9a. Duplicate options
    const dupOpts = verifyLevelB({
      task_type: 'mcq',
      symbols: ['x'],
      expr: 'x',
      expected_answer_sympy: '2',
      constraints: [],
      level: 'B',
      options: ['2', '3', ' 2 ', '4'],
    });
    expect(dupOpts.status).toBe('failed');
    expect(dupOpts.errors.some((e) => e.includes('重复'))).toBe(true);

    // 9b. Numeric tolerance exceeded
    const badNum = verifyLevelB({
      task_type: 'num',
      symbols: ['x'],
      expr: 'x',
      expected_answer_sympy: '1.5',
      constraints: [],
      level: 'B',
      numeric_expected: 1.5,
      numeric_candidate: 1.52,
      tolerance: 1e-4,
    });
    expect(badNum.status).toBe('failed');
    expect(badNum.errors.some((e) => e.includes('容差'))).toBe(true);

    // 9c. Invalid triangle (1 + 2 <= 5) & bad angle sum
    const badTri = verifyLevelB({
      task_type: 'triangle',
      symbols: ['a', 'b', 'c'],
      expr: 'a+b',
      expected_answer_sympy: '3',
      constraints: [],
      level: 'B',
      triangle_sides: [1, 2, 5],
      triangle_angles_deg: [60, 60, 70],
    });
    expect(badTri.status).toBe('failed');
    expect(badTri.errors.length).toBeGreaterThanOrEqual(2);

    // 9d. Probability out of [0, 1] and sum != 1
    const badProb = verifyLevelB({
      task_type: 'prob',
      symbols: ['p'],
      expr: 'p',
      expected_answer_sympy: '1.2',
      constraints: [],
      level: 'B',
      probability_values: [0.4, 1.2, -0.1],
      probability_must_sum_to_one: true,
    });
    expect(badProb.status).toBe('failed');
    expect(badProb.errors.some((e) => e.includes('概率'))).toBe(true);

    // 9e. Domain violation & parameter sampling mismatch
    const badSample = verifyLevelB({
      task_type: 'sampling',
      symbols: ['x'],
      expr: '2*x + 1',
      expected_answer_sympy: '2*x + 1',
      constraints: ['x > 0'],
      domain: 'x > 0',
      level: 'B',
      sample_points: [
        { inputs: { x: -1 }, expected: -1 }, // violates domain x > 0
        { inputs: { x: 2 }, expected: 99 }, // wrong value (should be 5)
      ],
    });
    expect(badSample.status).toBe('failed');
    expect(badSample.errors.some((e) => e.includes('定义域'))).toBe(true);
    expect(badSample.errors.some((e) => e.includes('不匹配'))).toBe(true);

    // 9f. Valid Level B passes
    const validB = verifyLevelB({
      task_type: 'valid_b',
      symbols: ['x'],
      expr: '2*x + 1',
      expected_answer_sympy: '2*x + 1',
      constraints: ['x > 0'],
      level: 'B',
      options: ['3', '5', '7', '9'],
      triangle_sides: [3, 4, 5],
      probability_values: [0.25, 0.75],
      probability_must_sum_to_one: true,
      sample_points: [
        { inputs: { x: 1 }, expected: 3 },
        { inputs: { x: 2 }, expected: 5 },
      ],
    });
    expect(validB.status).toBe('passed');
    expect(validB.errors).toEqual([]);
  });

  // 10. C 级不标 passed
  it('10. enforces Level C status is strictly format_only (never passed) and rejects empty solution or broken KaTeX', () => {
    const validC = verifyLevelC({
      stem: '证明：当 $x > 0$ 时，$e^x > 1 + x$。',
      solution: '构造函数 $g(x) = e^x - x - 1$，求导得 $g\'(x) = e^x - 1 > 0$，故单调递增。',
      answer: '证明见解析步骤',
    });

    expect(validC.status).toBe('format_only');
    expect(validC.status).not.toBe('passed');
    expect(validC.format_valid).toBe(true);
    expect(validC.passed_checks).toBe(false);
    expect(validC.verification_level).toBe('C_HUMAN_REVIEW');

    // Empty solution -> rejected
    const emptySol = verifyLevelC({
      stem: '求函数 $f(x) = x^2$ 的最小值。',
      solution: '   ',
      answer: '0',
    });
    expect(emptySol.status).toBe('failed');
    expect(emptySol.status).not.toBe('passed');
    expect(emptySol.errors.some((e) => e.includes('解析为空'))).toBe(true);

    // Broken KaTeX (unclosed $ and unsafe command) -> rejected
    const badLatex = verifyLevelC({
      stem: '已知 $\\frac{1}{x 未闭合公式',
      solution: '包含非法指令 $\\href{javascript:alert(1)}{click}$',
      answer: '1',
    });
    expect(badLatex.status).toBe('failed');
    expect(badLatex.status).not.toBe('passed');
    expect(badLatex.errors.some((e) => e.includes('KaTeX'))).toBe(true);
  });

  // 11. OCR 风险扫描命中
  it('11. detects unmatched brackets, l/1/I, 0/O, nested scripts, and LaTeX warnings accurately', () => {
    const risky =
      '求 f(O) + 2l - x^2^3 + $ \\frac{1} + \\unknownCmd + (x+1';
    const spans = scanOcrRisks(risky);
    const categories = new Set(spans.map((s) => s.category));

    expect(categories.has('unmatched_bracket')).toBe(true);
    expect(categories.has('ambiguous_l1I')).toBe(true);
    expect(categories.has('ambiguous_0O')).toBe(true);
    expect(categories.has('nested_script')).toBe(true);
    expect(categories.has('latex_warning')).toBe(true);

    // Clean LaTeX should not raise false alarms
    const clean = '已知函数 $f(x) = \\ln x + \\frac{1}{x} - 2$，求其在 $(0, +\\infty)$ 上的极值。';
    const cleanSpans = scanOcrRisks(clean);
    expect(cleanSpans).toEqual([]);
  });

  // 12. 账本记录与序列化
  it('12. records usage ledger entries with latency/cost/source and supports JSON serialization roundtrip', async () => {
    const fixedDate = new Date('2026-12-20T09:00:00Z');
    const quota = new QuotaManager({
      nowProvider: () => fixedDate,
      dailyTaskLimits: { diagnose: 10, generate_variant: 10 },
    });
    const gateway = new AiGateway({ quotaManager: quota });

    await gateway.execute(
      'diagnose',
      { stem: '已知 $f(x) = \\ln x - x$', my_answer: '(-∞, 1)', correct_answer: '(0, 1)' },
      { idempotency_key: 'ledger-1', user_id: 'student-a' }
    );
    await gateway.execute(
      'generate_variant',
      { knowledge_node_id: 'math-seq-01', tier: 'L2', seed: 3 },
      { idempotency_key: 'ledger-2', user_id: 'student-a' }
    );

    const entries = gateway.getLedger();
    expect(entries).toHaveLength(2);
    expect(entries[0].task).toBe('diagnose');
    expect(entries[0].source).toBe('local_deterministic');
    expect(entries[0].date).toBe('2026-12-20');
    expect(entries[0].units).toBe(1);
    expect(entries[0].estimated_cost_cny).toBe(0);
    expect(entries[0].latency_ms).toBeGreaterThanOrEqual(0);
    expect(entries[1].task).toBe('generate_variant');

    // Serialize & deserialize roundtrip preserves ledger and idempotency cache
    const serialized = gateway.serializeLedger();
    const restored = QuotaManager.deserialize(serialized, { nowProvider: () => fixedDate });
    expect(restored.getLedger()).toHaveLength(2);
    expect(restored.getDailyTaskUsed('diagnose', 'student-a')).toBe(1);
    expect(restored.getCachedResponse('ledger-1', 'student-a')?.cached).toBe(true);
  });

  // 13. HTTP 适配器骨架：未配置 unavailable、5xx 重试 1 次、401 不重试
  it('13. handles HttpModelAdapter unconfigured status, single retry on 5xx, and no retry on 401', async () => {
    const unconfigured = new HttpModelAdapter();
    expect(unconfigured.isConfigured()).toBe(false);
    const unconfRes = await unconfigured.execute({
      idempotency_key: 'k-unconf',
      task: 'diagnose',
      payload: {},
    });
    expect(unconfRes.ok).toBe(false);
    expect(unconfRes.source).toBe('unavailable');
    expect(unconfRes.error_code).toBe('ENDPOINT_UNCONFIGURED');
    expect(unconfRes.trigger).toBe('unconfigured');

    // Retry once on 503 then succeed
    let attempts503 = 0;
    const flakyFetcher = vi.fn(async () => {
      attempts503 += 1;
      if (attempts503 === 1) {
        return makeJsonResponse({ error: 'busy' }, 503);
      }
      return makeJsonResponse({ data: { ok: true }, usage: { units: 1, estimated_cost_cny: 0.01 } });
    });
    const retryAdapter = new HttpModelAdapter({
      endpoint: 'https://mock-gateway.local/api/ai',
      maxRetries: 1,
      fetcher: flakyFetcher as unknown as typeof fetch,
    });
    const retryRes = await retryAdapter.execute({
      idempotency_key: 'k-retry',
      task: 'diagnose',
      payload: {},
    });
    expect(retryRes.ok).toBe(true);
    expect(attempts503).toBe(2);

    // No retry on 401 auth error
    const authFetcher = vi.fn(async () => makeJsonResponse({ error: 'unauthorized' }, 401));
    const authAdapter = new HttpModelAdapter({
      endpoint: 'https://mock-gateway.local/api/ai',
      maxRetries: 1,
      fetcher: authFetcher as unknown as typeof fetch,
    });
    const authRes = await authAdapter.execute({
      idempotency_key: 'k-auth',
      task: 'diagnose',
      payload: {},
    });
    expect(authRes.ok).toBe(false);
    expect(authRes.error_code).toBe('HTTP_AUTH_ERROR');
    expect(authFetcher).toHaveBeenCalledTimes(1);
  });

  // 14. 降级链 L0 -> L1(异构备用) -> L2(缓存/本地/手动终局) 全触发验证；L3 仅配额/预算熔断（见用例3）
  it('14. walks L0 -> L1 -> L2 fallback chain with manual terminal at L2 across unconfigured, error, unavailable, and timeout triggers', async () => {
    const outcome = await executeWithFallback<string>({
      task: 'generate_variant',
      timeoutMs: 30,
      handlers: {
        L0: {
          name: 'ext_l0',
          isConfigured: () => false, // trigger: unconfigured
          execute: async () => ({ ok: true, data: 'l0', source: 'external_model' }),
        },
        L1: {
          name: 'backup_l1',
          execute: async () => {
            throw new Error('backup provider crash'); // trigger: error
          },
        },
        L2: {
          name: 'cache_l2',
          execute: async () => ({
            ok: false,
            data: null,
            source: 'unavailable',
            trigger: 'unavailable',
            error_message: 'cache miss',
          }),
        },
        terminal: () => ({
          ok: false,
          data: null,
          source: 'unavailable',
          provider_name: 'manual_l2',
          honest_label: 'L2 手动/自评降级',
          usage: { units: 0, estimated_cost_cny: 0 },
          reason: 'manual fallback',
        }),
      },
    });

    expect(outcome.fallback_level).toBe('L2');
    expect(outcome.degraded).toBe(true);
    expect(outcome.source).toBe('unavailable');
    expect(outcome.degrade_trail.map((t) => `${t.level}:${t.trigger}`)).toEqual([
      'L0:unconfigured',
      'L1:error',
      'L2:unavailable',
    ]);

    // Verify L2 cache fallback succeeds when L0 times out and L1 is unavailable
    const l2Outcome = await executeWithFallback<string>({
      task: 'generate_variant',
      timeoutMs: 20,
      handlers: {
        L0: {
          name: 'ext_timeout',
          execute: async (signal) => {
            await new Promise<void>((resolve) => {
              const id = setTimeout(resolve, 300);
              signal.addEventListener('abort', () => {
                clearTimeout(id);
                resolve();
              });
            });
            return { ok: true, data: 'late', source: 'external_model' };
          },
        },
        L1: {
          name: 'backup_unavailable',
          execute: async () => ({
            ok: false,
            data: null,
            source: 'unavailable',
            trigger: 'unavailable',
          }),
        },
        L2: {
          name: 'template_cache',
          execute: async () => ({
            ok: true,
            data: 'cached-template-variant',
            source: 'local_deterministic',
            honest_label: 'L2 缓存模板',
          }),
        },
        terminal: () => ({
          ok: false,
          data: null,
          source: 'unavailable',
          provider_name: 'manual',
          honest_label: 'L2 手动/自评降级',
          usage: { units: 0, estimated_cost_cny: 0 },
        }),
      },
    });

    expect(l2Outcome.ok).toBe(true);
    expect(l2Outcome.fallback_level).toBe('L2');
    expect(l2Outcome.degraded).toBe(true);
    expect(l2Outcome.data).toBe('cached-template-variant');
    expect(l2Outcome.degrade_trail[0].trigger).toBe('timeout');
  });

  // 15. LocalDeterministicProvider 单独执行校验
  it('15. LocalDeterministicProvider never grades ambiguous expressions as wrong (returns uncertain)', async () => {
    const provider = new LocalDeterministicProvider();
    const res = await provider.execute<unknown, GradeResult>({
      idempotency_key: 'g-uncertain',
      task: 'grade',
      payload: {
        expected_answer: '\\frac{\\sqrt{3}}{2}x + 1',
        user_answer: '0.5*sqrt(3)*x + 1',
      },
    });

    expect(res.ok).toBe(true);
    expect(res.data?.verdict).toBe('uncertain');
    expect(res.data?.fallback_self_check_required).toBe(true);
    expect(res.data?.grade_source).toBe('self_checked_fallback');
  });

  // 16. Phase 2B 模块 B 双维度三数覆盖审计一致性
  it('16. computes dual-dimension three-number coverage audit consistently with SUPPORTED_RULE_VARIANT_NODES', () => {
    const audit = computeCoverageAudit(7);
    expect(audit.standard_node_denominator).toBe(16);
    expect(audit.fallback_node_count).toBe(1);
    expect(audit.total_node_count).toBe(17);
    expect(audit.three_numbers.full_parametric_generation).toBe(SUPPORTED_RULE_VARIANT_NODES.length);
    expect(audit.three_numbers.ab_verified.total).toBe(
      audit.three_numbers.ab_verified.A + audit.three_numbers.ab_verified.B
    );
    expect(audit.three_numbers.intersection_full_rule_generated).toBeLessThanOrEqual(
      Math.min(
        audit.three_numbers.full_parametric_generation,
        audit.three_numbers.ab_verified.total
      )
    );
    expect(
      audit.generation_distribution.full_parametric +
        audit.generation_distribution.template_only +
        audit.generation_distribution.fallback
    ).toBe(audit.total_node_count);
    expect(
      audit.verification_distribution_total_17.A +
        audit.verification_distribution_total_17.B +
        audit.verification_distribution_total_17.C
    ).toBe(audit.total_node_count);
  });
});
