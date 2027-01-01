import { describe, expect, it } from 'vitest';
import { KNOWLEDGE_CHAPTERS, KNOWLEDGE_NODES, getNodesByChapter } from '../../data/taxonomy';
import { evaluateAllKnowledgeStates } from '../mastery';
import {
  STORAGE_KEY,
  addWrongProblem,
  computeKnowledgeSummaryFacts,
  deleteProblemImageOnly,
  deleteWrongProblem,
  exportStoreToJson,
  filterProblems,
  getDueReviewProblems,
  loadStore,
  mergeImportedData,
  parseImportJson,
  recordPracticeAttempt,
  saveStore,
  updateWrongProblem,
  type StorageLike,
} from '../storage';

function createMemoryStorage(): StorageLike & { dump: () => Record<string, string> } {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

describe('Taxonomy & Storage Data Layer', () => {
  it('contains exactly 16 core math knowledge nodes (4 per chapter) plus 1 fallback node', () => {
    expect(KNOWLEDGE_CHAPTERS).toHaveLength(5);
    expect(getNodesByChapter('ch-deriv')).toHaveLength(4);
    expect(getNodesByChapter('ch-trig')).toHaveLength(4);
    expect(getNodesByChapter('ch-seq')).toHaveLength(4);
    expect(getNodesByChapter('ch-conic')).toHaveLength(4);
    expect(getNodesByChapter('ch-other')).toHaveLength(1);
    expect(KNOWLEDGE_NODES).toHaveLength(17);
  });

  it('initializes localStorage under cosmo-3-phase1 with 2 fictional demo seed problems', () => {
    const mem = createMemoryStorage();
    const store = loadStore(mem, new Date('2026-12-20T08:00:00Z'));

    expect(store.wrong_problems).toHaveLength(2);
    expect(store.wrong_problems.every((p) => p.is_demo_seed)).toBe(true);
    expect(store.wrong_problems.every((p) => p.stem.includes('示例'))).toBe(true);
    expect(mem.getItem(STORAGE_KEY)).not.toBeNull();
  });

  it('supports add, edit (bumping stem_version), image-only delete, and cascading problem delete', () => {
    const mem = createMemoryStorage();
    const initial = loadStore(mem, new Date('2026-12-20T08:00:00Z'));

    const { next: afterAdd, created } = addWrongProblem(
      initial,
      {
        knowledge_node_id: 'math-trig-02',
        stem: '化简 sin2x + cos2x',
        my_answer: '2sin(2x)',
        correct_answer: '√2 sin(2x + π/4)',
        error_reason_category: '公式/定理记错或漏条件',
        error_reason_detail: '辅助角系数忘记开平方',
        difficulty: 'L2',
        image_preview_data_url: 'data:image/png;base64,AAAA',
      },
      new Date('2026-12-20T09:00:00Z')
    );

    expect(afterAdd.wrong_problems).toHaveLength(3);
    expect(created.chapter_id).toBe('ch-trig');
    expect(created.stem_version).toBe(1);

    const afterEdit = updateWrongProblem(afterAdd, created.id, {
      stem: '化简 √3 sin2x + cos2x',
    });
    const edited = afterEdit.wrong_problems.find((p) => p.id === created.id)!;
    expect(edited.stem_version).toBe(2);

    const afterImgDel = deleteProblemImageOnly(afterEdit, created.id);
    const imgDeleted = afterImgDel.wrong_problems.find((p) => p.id === created.id)!;
    expect(imgDeleted.image_preview_data_url).toBeNull();
    expect(imgDeleted.image_deleted_at).not.toBeNull();

    const { next: withAttempt } = recordPracticeAttempt(
      afterImgDel,
      {
        problem_id: created.id,
        variant_id: 'mock-var-1',
        tier: 'L2',
        user_answer: '2sin(2x+π/6)',
        is_correct: true,
        hint_level_used: 0,
        viewed_full_solution: false,
        elapsed_seconds: 25,
      },
      new Date('2026-12-20T10:00:00Z')
    );
    expect(withAttempt.attempts).toHaveLength(1);

    const afterDelete = deleteWrongProblem(withAttempt, created.id);
    expect(afterDelete.wrong_problems.some((p) => p.id === created.id)).toBe(false);
    expect(afterDelete.attempts).toHaveLength(0);
    expect(saveStore(afterDelete, mem)).toBe(true);
  });

  it('filters problems accurately by query, chapter, node, and mastery status', () => {
    const mem = createMemoryStorage();
    const store = loadStore(mem, new Date('2026-12-20T08:00:00Z'));
    const states = evaluateAllKnowledgeStates(store.wrong_problems, store.attempts);

    expect(
      filterProblems(store.wrong_problems, states, {
        query: '对数',
        chapterId: 'all',
        knowledgeNodeId: 'all',
        masteryStatus: 'all',
      })
    ).toHaveLength(1);

    expect(
      filterProblems(store.wrong_problems, states, {
        query: '',
        chapterId: 'ch-seq',
        knowledgeNodeId: 'all',
        masteryStatus: 'learning',
      })
    ).toHaveLength(1);

    expect(
      filterProblems(store.wrong_problems, states, {
        query: '',
        chapterId: 'all',
        knowledgeNodeId: 'all',
        masteryStatus: 'mastered',
      })
    ).toHaveLength(0);
  });

  it('returns due review problems capped at 5 and computes factual summary counts', () => {
    const now = new Date('2026-12-20T08:00:00Z');
    const mem = createMemoryStorage();
    let store = loadStore(mem, now);

    // Seed 1 is due, seed 2 is in +2 days
    expect(getDueReviewProblems(store.wrong_problems, now, 5)).toHaveLength(1);

    // Add 6 more problems due in the past
    for (let i = 0; i < 6; i += 1) {
      const { next, created } = addWrongProblem(
        store,
        {
          knowledge_node_id: 'math-conic-01',
          stem: `测试解析几何错题 #${i}`,
          my_answer: '',
          correct_answer: '',
          error_reason_category: '代数/符号计算失误',
          error_reason_detail: '',
          difficulty: 'L1',
        },
        new Date('2026-12-10T08:00:00Z')
      );
      store = next;
      expect(created.next_review_at).toBeTruthy();
    }

    const due = getDueReviewProblems(store.wrong_problems, now, 5);
    expect(due).toHaveLength(5);

    const facts = computeKnowledgeSummaryFacts(store.wrong_problems, store.attempts, now);
    expect(facts.totalProblems).toBe(8);
    expect(facts.recent7dIndependentAttempts).toBe(0);
    expect(facts.consolidatingOrMasteredNodes).toBe(0);
  });

  it('exports JSON and performs preview-based incremental import without silent overwrite', () => {
    const mem = createMemoryStorage();
    const storeA = loadStore(mem, new Date('2026-12-20T08:00:00Z'));
    const { next: storeB } = addWrongProblem(storeA, {
      knowledge_node_id: 'math-other-00',
      stem: '导入测试新题：立体几何线面垂直判定',
      my_answer: '漏写两直线相交',
      correct_answer: '须垂直于平面内两条相交直线',
      error_reason_category: '公式/定理记错或漏条件',
      error_reason_detail: '',
      difficulty: 'L2',
    });

    const exported = exportStoreToJson(storeB);
    const preview = parseImportJson(exported, storeA);
    expect(preview.valid).toBe(true);
    expect(preview.newProblemCount).toBe(1);
    expect(preview.duplicateProblemCount).toBe(2);

    const merged = mergeImportedData(storeA, preview);
    expect(merged.wrong_problems).toHaveLength(3);

    const badPreview = parseImportJson('{"foo": 123}', storeA);
    expect(badPreview.valid).toBe(false);
  });

  it('maintains 100% data consistency across localStorage export -> clear -> import round-trip', () => {
    const mem = createMemoryStorage();
    const t0 = new Date('2026-12-20T08:00:00Z');
    let store = loadStore(mem, t0);

    const { next: s1, created } = addWrongProblem(
      store,
      {
        knowledge_node_id: 'math-deriv-03',
        stem: '求函数 $f(x) = x^2 - 2\\ln x$ 的单调递减区间',
        my_answer: '$(-1, 1)$',
        correct_answer: '$(0, 1)$',
        error_reason_category: '审题漏看定义域或约束',
        error_reason_detail: '忽略 $\\ln x$ 定义域 $x > 0$',
        difficulty: 'L2',
        image_preview_data_url: 'data:image/png;base64,iVBORw0KGgo=',
      },
      t0
    );
    const { next: s2 } = recordPracticeAttempt(
      s1,
      {
        problem_id: created.id,
        variant_id: 'mock-var-roundtrip',
        tier: 'L2',
        user_answer: '(0, 1)',
        is_correct: true,
        hint_level_used: 0,
        viewed_full_solution: false,
        elapsed_seconds: 30,
      },
      new Date('2026-12-20T09:00:00Z')
    );
    store = s2;
    saveStore(store, mem);

    // 1. Export full JSON snapshot
    const snapshotJson = exportStoreToJson(store);
    const beforeProblemIds = store.wrong_problems.map((p) => p.id).sort();
    const beforeAttemptIds = store.attempts.map((a) => a.id).sort();

    // 2. Simulate full clear of localStorage & empty store
    mem.removeItem(STORAGE_KEY);
    const clearedStore = {
      ...store,
      wrong_problems: [],
      attempts: [],
      disputed_variant_ids: [],
    };
    saveStore(clearedStore, mem);
    const reloadedEmpty = loadStore(mem, t0);
    expect(reloadedEmpty.wrong_problems).toHaveLength(0);
    expect(reloadedEmpty.attempts).toHaveLength(0);

    // 3. Re-import exported JSON into cleared store and persist
    const preview = parseImportJson(snapshotJson, reloadedEmpty, t0);
    expect(preview.valid).toBe(true);
    expect(preview.newProblemCount).toBe(store.wrong_problems.length);
    const restored = mergeImportedData(reloadedEmpty, preview, t0);
    saveStore(restored, mem);

    // 4. Reload from localStorage and verify exact consistency
    const verified = loadStore(mem, t0);
    expect(verified.wrong_problems.map((p) => p.id).sort()).toEqual(beforeProblemIds);
    expect(verified.attempts.map((a) => a.id).sort()).toEqual(beforeAttemptIds);

    const restoredCreated = verified.wrong_problems.find((p) => p.id === created.id)!;
    expect(restoredCreated.stem).toBe(created.stem);
    expect(restoredCreated.my_answer).toBe(created.my_answer);
    expect(restoredCreated.correct_answer).toBe(created.correct_answer);
    expect(restoredCreated.image_preview_data_url).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(restoredCreated.review_stage).toBe(1);
  });
});
