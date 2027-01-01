import { describe, expect, it } from 'vitest';
import {
  assertSupabaseDataLayerGate,
  createLocalDataLayer,
  SUPABASE_DATA_LAYER_GATE_STATUS,
} from '../dataLayer';
import { STORAGE_KEY, type StorageLike } from '../storage';
import { evaluateAllKnowledgeStates } from '../mastery';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe('Unified Data Layer (WrongProblemRepository & AttemptRepository)', () => {
  it('1. supports WrongProblemRepository CRUD with ocr_status and error_reason_source persistence', () => {
    const mem = createMemoryStorage();
    const t0 = new Date('2026-12-20T08:00:00Z');
    const dl = createLocalDataLayer(mem, t0);

    expect(dl.backend).toBe('local_storage');
    expect(dl.problems.list()).toHaveLength(2); // 2 fictional demo seeds

    const created = dl.problems.create(
      {
        knowledge_node_id: 'math-deriv-03',
        stem: '求函数 $f(x) = \\ln x - x$ 的单调区间',
        my_answer: '$(-\\infty, 1)$',
        correct_answer: '$(0, 1)$',
        error_reason_category: '审题漏看定义域或约束',
        error_reason_detail: '漏写 x>0',
        error_reason_source: 'ai_inferred',
        ocr_status: 'user_confirmed',
        difficulty: 'L2',
        image_preview_data_url: 'data:image/png;base64,AAAA',
      },
      t0
    );

    expect(created.ocr_status).toBe('user_confirmed');
    expect(created.error_reason_source).toBe('ai_inferred');
    expect(dl.problems.getById(created.id)?.stem).toBe(created.stem);

    // Update error reason -> switches error_reason_source to user_edited
    const updated = dl.problems.update(
      created.id,
      {
        error_reason_category: '概念理解偏差',
        error_reason_source: 'user_edited',
      },
      new Date('2026-12-20T08:05:00Z')
    );
    expect(updated?.error_reason_category).toBe('概念理解偏差');
    expect(updated?.error_reason_source).toBe('user_edited');

    // Image-only delete preserves stem
    const afterImgDel = dl.problems.deleteImageOnly(created.id);
    expect(afterImgDel?.image_preview_data_url).toBeNull();
    expect(afterImgDel?.image_deleted_at).not.toBeNull();

    // Reload from same storage verifies persistence under cosmo-3-phase1
    expect(mem.getItem(STORAGE_KEY)).not.toBeNull();
    const reloaded = createLocalDataLayer(mem, t0);
    expect(reloaded.problems.getById(created.id)?.ocr_status).toBe('user_confirmed');
    expect(reloaded.problems.getById(created.id)?.error_reason_source).toBe('user_edited');

    // Remove deletes problem
    expect(dl.problems.remove(created.id)).toBe(true);
    expect(dl.problems.getById(created.id)).toBeNull();
    expect(dl.problems.remove('non-existent-id')).toBe(false);
  });

  it('2. records attempts via AttemptRepository with grade_source, verification_level, and review progression', () => {
    const mem = createMemoryStorage();
    const t0 = new Date('2026-12-20T08:00:00Z');
    const dl = createLocalDataLayer(mem, t0);

    const created = dl.problems.create(
      {
        knowledge_node_id: 'math-trig-03',
        stem: '在三角形 ABC 中已知两边一角求第三边',
        my_answer: '8',
        correct_answer: '7',
        error_reason_category: '公式/定理记错或漏条件',
        error_reason_detail: '余弦定理符号错误',
        difficulty: 'L2',
      },
      t0
    );

    const res = dl.attempts.record(
      {
        problem_id: created.id,
        variant_id: 'rule-var-l2',
        tier: 'L2',
        user_answer: '7',
        is_correct: true,
        grade_source: 'self_checked_fallback',
        verification_level: 'C_HUMAN_REVIEW',
        hint_level_used: 0,
        viewed_full_solution: false,
        elapsed_seconds: 25,
      },
      new Date('2026-12-20T08:10:00Z')
    );

    expect(res.notice).toBeNull();
    expect(res.attempt.grade_source).toBe('self_checked_fallback');
    expect(res.attempt.verification_level).toBe('C_HUMAN_REVIEW');
    expect(res.attempt.evidence_weight).toBeGreaterThan(0);

    expect(dl.attempts.listByProblem(created.id)).toHaveLength(1);
    expect(dl.attempts.listByKnowledgeNode('math-trig-03')).toHaveLength(1);
    expect(dl.problems.getById(created.id)?.review_stage).toBe(1);

    // Deleting the problem cascades to its attempts
    dl.problems.remove(created.id);
    expect(dl.attempts.listByProblem(created.id)).toHaveLength(0);
  });

  it('3. filters problems via WrongProblemRepository and computes due reviews accurately', () => {
    const mem = createMemoryStorage();
    const now = new Date('2026-12-20T08:00:00Z');
    const dl = createLocalDataLayer(mem, now);

    const snapshot = dl.getSnapshot();
    const states = evaluateAllKnowledgeStates(snapshot.wrong_problems, snapshot.attempts, now);

    const seqFiltered = dl.problems.list(
      {
        query: '',
        chapterId: 'ch-seq',
        knowledgeNodeId: 'all',
        masteryStatus: 'learning',
      },
      states
    );
    expect(seqFiltered).toHaveLength(1);
    expect(seqFiltered[0].chapter_id).toBe('ch-seq');

    const due = dl.problems.listDueForReview(now, 5);
    expect(due.length).toBeGreaterThanOrEqual(1);
    expect(due.length).toBeLessThanOrEqual(5);
  });

  it('4. tracks disputed variants and enforces cloud Supabase gate status honestly', () => {
    const mem = createMemoryStorage();
    const dl = createLocalDataLayer(mem, new Date('2026-12-20T08:00:00Z'));

    const d1 = dl.markVariantDisputed('rule-prob-1-l1');
    const d2 = dl.markVariantDisputed('rule-prob-1-l1'); // idempotent
    expect(d1).toEqual(['rule-prob-1-l1']);
    expect(d2).toEqual(['rule-prob-1-l1']);

    // Cloud Supabase repository remains strictly gated until cloud verification completes
    expect(SUPABASE_DATA_LAYER_GATE_STATUS.ready).toBe(false);
    expect(SUPABASE_DATA_LAYER_GATE_STATUS.alignedTables).toContain('public.wrong_problems');
    expect(SUPABASE_DATA_LAYER_GATE_STATUS.alignedTables).toContain('public.attempts');
    expect(() => assertSupabaseDataLayerGate()).toThrow(/DATA_LAYER_GATED/);
  });
});
