// @ts-nocheck -- Node child_process used to spawn local SymPy service for real HTTP integration.
import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInitialStoreData } from '../../data/seedData';
import {
  AiGateway,
  SympyServiceAdapter,
  TaskRouter,
  type GradePayload,
  type GradeResult,
} from '../aiEngine';
import { evaluateKnowledgeNodeState } from '../mastery';
import { recordPracticeAttempt } from '../storage';

const SYMPY_PORT = 8794;
let sympyProc: ChildProcess | undefined;

beforeAll(async () => {
  sympyProc = spawn('python3', ['server/sympy_service.py'], {
    cwd: process.cwd(),
    env: { ...process.env, COSMO_SYMPY_PORT: String(SYMPY_PORT) },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${SYMPY_PORT}/health`);
      if (r.ok) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('SymPy service failed to start for domainGrade tests');
}, 30_000);

afterAll(() => {
  sympyProc?.kill();
});

function createGateway() {
  return new AiGateway({
    router: new TaskRouter({
      sympyProvider: new SympyServiceAdapter({
        endpoint: `http://127.0.0.1:${SYMPY_PORT}`,
      }),
    }),
  });
}

describe('Phase 2B Module C: Four-state real-domain grading, ledger, and mastery', () => {
  it('passes through four states over real SymPy HTTP (including ln(exp(x)) vs exp(ln(x)) contrast)', async () => {
    const gw = createGateway();

    const rCorrect = await gw.execute<GradePayload, GradeResult>(
      'grade',
      {
        user_answer: 'ln(exp(x))',
        expected_answer: 'x',
        expected_answer_sympy: 'x',
        symbols: ['x'],
      },
      { idempotency_key: 'dom-ln-exp' }
    );
    expect(rCorrect.ok).toBe(true);
    expect(rCorrect.fallback_level).toBe('L0');
    expect(rCorrect.data?.verdict).toBe('correct');
    expect(rCorrect.data?.domain_warning).toBeNull();

    const rWarn = await gw.execute<GradePayload, GradeResult>(
      'grade',
      {
        user_answer: 'exp(ln(x))',
        expected_answer: 'x',
        expected_answer_sympy: 'x',
        symbols: ['x'],
      },
      { idempotency_key: 'dom-exp-ln' }
    );
    expect(rWarn.ok).toBe(true);
    expect(rWarn.data?.verdict).toBe('correct');
    expect(rWarn.data?.domain_warning).not.toBeNull();
    expect(rWarn.data?.domain_warning?.type).toBe('domain_expanded');
    expect(rWarn.data?.domain_warning?.message).toContain('x > 0');
    expect(rWarn.data?.domain_note).toContain('x > 0');

    const rNarrowed = await gw.execute<GradePayload, GradeResult>(
      'grade',
      {
        user_answer: 'x^2 + 1',
        expected_answer: '(x^3 + x)/x',
        expected_answer_sympy: '(x^3 + x)/x',
        symbols: ['x'],
      },
      { idempotency_key: 'dom-narrowed' }
    );
    expect(rNarrowed.ok).toBe(true);
    expect(rNarrowed.data?.verdict).toBe('incorrect');
    expect(rNarrowed.data?.domain_warning).toBeNull();

    const rUncertain = await gw.execute<GradePayload, GradeResult>(
      'grade',
      {
        user_answer: '((x^2 + a)*(x - 1))/(x^2 + a)',
        expected_answer: 'x - 1',
        expected_answer_sympy: 'x - 1',
        symbols: ['x', 'a'],
      },
      { idempotency_key: 'dom-uncertain' }
    );
    expect(rUncertain.ok).toBe(true);
    expect(rUncertain.data?.verdict).toBe('uncertain');
    expect(rUncertain.data?.domain_warning).toBeNull();

    // Ledger must record domain_warning trigger for exp(ln(x)) only
    const ledger = gw.getLedger();
    const entryCorrect = ledger.find((e) => e.idempotency_key === 'dom-ln-exp');
    const entryWarn = ledger.find((e) => e.idempotency_key === 'dom-exp-ln');
    expect(entryCorrect?.domain_warning).toBeUndefined();
    expect(entryWarn?.domain_warning).toBe(true);
    expect(entryWarn?.domain_warning_type).toBe('domain_expanded');
  });

  it('supports rollback toggle enable_domain_check=false through AiGateway', async () => {
    const gw = createGateway();
    const res = await gw.execute<GradePayload, GradeResult>(
      'grade',
      {
        user_answer: '(x^2 - 1)/(x - 1)',
        expected_answer: 'x + 1',
        expected_answer_sympy: 'x + 1',
        symbols: ['x'],
        enable_domain_check: false,
      },
      { idempotency_key: 'dom-rollback' }
    );
    expect(res.ok).toBe(true);
    expect(res.data?.verdict).toBe('correct');
    expect(res.data?.domain_warning).toBeNull();
  });

  it('mastery model counts domain_warning attempts as positive correct evidence and tracks prompt count', () => {
    const now = new Date('2026-12-31T10:00:00Z');
    const store = createInitialStoreData(now);
    const problem = store.wrong_problems[0];

    const warning = {
      type: 'domain_expanded',
      message: '化简后定义域扩大，注意原式限制：x ≠ 1',
      lost_restrictions: ['x ≠ 1'],
    };

    const { next, attempt } = recordPracticeAttempt(
      store,
      {
        problem_id: problem.id,
        variant_id: 'rule-dom-warn-v1',
        tier: 'L2',
        user_answer: '(x^2 - 1)/(x - 1)',
        is_correct: true,
        grade_source: 'sympy_a',
        verification_level: 'A_SYMBOLIC',
        domain_warning: warning,
        hint_level_used: 0,
        viewed_full_solution: false,
        elapsed_seconds: 25,
      },
      now
    );

    // Warning attempt is recorded as correct (positive weight, advances review_stage, NOT wrong)
    expect(attempt.is_correct).toBe(true);
    expect(attempt.evidence_weight).toBeGreaterThan(0);
    expect(attempt.domain_warning).toEqual(warning);

    const updatedProblem = next.wrong_problems.find((p) => p.id === problem.id)!;
    expect(updatedProblem.last_attempt_correct).toBe(true);
    expect(updatedProblem.review_stage).toBe(problem.review_stage + 1);

    // Mastery point_estimate rises compared to before, and domain_warning_count is tracked
    const beforeState = evaluateKnowledgeNodeState(
      problem.knowledge_node_id,
      store.wrong_problems.filter((p) => p.knowledge_node_id === problem.knowledge_node_id),
      [],
      now
    );
    const afterState = evaluateKnowledgeNodeState(
      problem.knowledge_node_id,
      next.wrong_problems.filter((p) => p.knowledge_node_id === problem.knowledge_node_id),
      next.attempts.filter((a) => a.knowledge_node_id === problem.knowledge_node_id),
      now
    );

    expect(afterState.point_estimate).toBeGreaterThan(beforeState.point_estimate);
    expect(afterState.domain_warning_count).toBe(1);
  });
});
