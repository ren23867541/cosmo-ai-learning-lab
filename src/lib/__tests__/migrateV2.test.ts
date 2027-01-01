import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_IMAGE_DATA_URL_BYTES,
  migrateV2Json,
  migrateV2Payload,
  V2MigrationError,
} from '../migrateV2';
import { loadStore, mergeImportedData, parseImportJson, type StorageLike } from '../storage';
import {
  COSMO_V2_EXPORT_FIXTURE,
  LEGACY_V1_ARRAY_FIXTURE,
  TINY_PNG_DATA_URL,
} from './fixtures/cosmoV2Fixtures';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

describe('COSMO 2.0 & wrong-problem-v1 Migration (migrateV2)', () => {
  it('migrates COSMO 2.0 export envelope losslessly with node mapping, Base64 image, review_stage, and history', () => {
    const res = migrateV2Json(JSON.stringify(COSMO_V2_EXPORT_FIXTURE), {
      userId: 'user-test-v2',
      now: new Date('2026-12-20T06:00:00Z'),
    });

    expect(res.sourceFormat).toBe('cosmo-v2');
    expect(res.stats.inputCount).toBe(5);
    expect(res.stats.migratedCount).toBe(5);
    expect(res.stats.mappedToCoreNodeCount).toBe(4);
    expect(res.stats.fallbackNodeCount).toBe(1);
    expect(res.stats.preservedImageCount).toBe(1);
    expect(res.stats.migratedAttemptCount).toBe(3);

    // 1. Conic chord length -> math-conic-04 + lossless Base64 image + 2 history attempts
    const p101 = res.problems.find((p) => p.id === 'v2-101')!;
    expect(p101.subject).toBe('高中数学');
    expect(p101.knowledge_node_id).toBe('math-conic-04');
    expect(p101.chapter_id).toBe('ch-conic');
    expect(p101.image_preview_data_url).toBe(TINY_PNG_DATA_URL);
    expect(p101.review_stage).toBe(2);
    expect(p101.last_attempt_correct).toBe(true);
    expect(p101.last_practiced_at).toBe(new Date(1766100000000).toISOString());
    expect(p101.error_reason_category).toBe('解题思路断层');

    const p101Attempts = res.attempts.filter((a) => a.problem_id === 'v2-101');
    expect(p101Attempts).toHaveLength(2);
    expect(p101Attempts[0].tier).toBe('L2'); // latest attempt (level 1 -> L2)
    expect(p101Attempts[0].is_correct).toBe(true);
    expect(p101Attempts[1].tier).toBe('L1'); // earlier attempt (level 0 -> L1)
    expect(p101Attempts[1].is_correct).toBe(false);

    // 2. Deriv / Seq / Trig mappings
    expect(res.problems.find((p) => p.id === 'v2-102')!.knowledge_node_id).toBe('math-deriv-04');
    expect(res.problems.find((p) => p.id === 'v2-103')!.knowledge_node_id).toBe('math-seq-04');
    expect(res.problems.find((p) => p.id === 'v2-104')!.knowledge_node_id).toBe('math-trig-02');

    // 3. Non-math subject -> math-other-00 fallback while preserving subject & demo seed flag
    const p105 = res.problems.find((p) => p.id === 'v2-105')!;
    expect(p105.subject).toBe('物理');
    expect(p105.knowledge_node_id).toBe('math-other-00');
    expect(p105.is_demo_seed).toBe(true);
    expect(p105.error_reason_detail).toContain('电磁感应 · 感应电动势');
  });

  it('migrates raw localStorage cosmo-v2 array directly', () => {
    const res = migrateV2Json(JSON.stringify(COSMO_V2_EXPORT_FIXTURE.items));
    expect(res.sourceFormat).toBe('cosmo-v2');
    expect(res.problems).toHaveLength(5);
  });

  it('migrates legacy wrong-problem-v1 format (note field, missing id/my/correct/history)', () => {
    const res = migrateV2Json(JSON.stringify(LEGACY_V1_ARRAY_FIXTURE), {
      now: new Date('2026-12-20T06:00:00Z'),
    });

    expect(res.sourceFormat).toBe('wrong-problem-v1');
    expect(res.problems).toHaveLength(2);
    expect(res.problems[0].stem).toContain('法向量夹角');
    expect(res.problems[0].knowledge_node_id).toBe('math-other-00'); // 立体几何 fallback
    expect(res.problems[0].error_reason_category).toBe('概念理解偏差');
    expect(res.problems[0].review_stage).toBe(2);
    expect(res.problems[1].knowledge_node_id).toBe('math-seq-01');
  });

  it('handles boundary cases: empty array, missing fields, unknown subject/point, duplicate IDs, oversized image', () => {
    // Empty array & empty envelope
    expect(migrateV2Json('[]').problems).toHaveLength(0);
    expect(migrateV2Json(JSON.stringify({ version: 'cosmo-v2', items: [] })).problems).toHaveLength(0);

    // Oversized image (> cap), duplicate IDs, missing fields, unknown subject/point
    const hugeImage = `data:image/png;base64,${'A'.repeat(2048)}`;
    const edgePayload = [
      {}, // all fields missing
      {
        id: 'dup-1',
        subject: '天文竞赛',
        point: '开普勒第三定律',
        question: '未知学科与考点题',
        image: hugeImage,
      },
      {
        id: 'dup-1',
        subject: '数学',
        point: '未知数学冷门考点',
        question: '重复 ID 的第二道题',
      },
    ];

    const res = migrateV2Payload(edgePayload, {
      maxImageBytes: 1024, // deliberately low cap to exercise oversized branch cleanly
    });

    expect(res.problems).toHaveLength(3);
    expect(res.problems[0].stem).toBe('（2.0 迁移：原题面为空）');
    expect(res.problems[0].knowledge_node_id).toBe('math-other-00');

    // Oversized image stripped with warning, text preserved
    expect(res.problems[1].image_preview_data_url).toBeNull();
    expect(res.problems[1].stem).toBe('未知学科与考点题');
    expect(res.problems[1].knowledge_node_id).toBe('math-other-00');
    expect(res.stats.oversizedImageCount).toBe(1);

    // Duplicate ID renamed without dropping item
    expect(res.problems[1].id).toBe('v2-dup-1');
    expect(res.problems[2].id).toBe('v2-dup-1-dup-2');
    expect(res.stats.duplicateIdCount).toBe(1);
    expect(res.warnings.length).toBeGreaterThanOrEqual(3);
    expect(DEFAULT_MAX_IMAGE_DATA_URL_BYTES).toBe(5 * 1024 * 1024);
  });

  it('throws controlled V2MigrationError on corrupt JSON or unsupported payload shape', () => {
    expect(() => migrateV2Json('{broken json')).toThrow(V2MigrationError);
    try {
      migrateV2Json('{broken json');
    } catch (err) {
      expect(err).toBeInstanceOf(V2MigrationError);
      expect((err as V2MigrationError).code).toBe('INVALID_JSON');
    }

    expect(() => migrateV2Json('{"unrelated": 42}')).toThrow(V2MigrationError);
    try {
      migrateV2Json('{"unrelated": 42}');
    } catch (err) {
      expect(err).toBeInstanceOf(V2MigrationError);
      expect((err as V2MigrationError).code).toBe('UNSUPPORTED_FORMAT');
    }
  });

  it('integrates with Knowledge JSON preview import without silently overwriting existing 3.0 data', () => {
    const mem = createMemoryStorage();
    const store3 = loadStore(mem, new Date('2026-12-20T06:00:00Z'));
    expect(store3.wrong_problems).toHaveLength(2);

    const preview1 = parseImportJson(JSON.stringify(COSMO_V2_EXPORT_FIXTURE), store3);
    expect(preview1.valid).toBe(true);
    expect(preview1.sourceFormat).toBe('cosmo-v2');
    expect(preview1.newProblemCount).toBe(5);
    expect(preview1.duplicateProblemCount).toBe(0);
    expect(preview1.incomingAttempts).toHaveLength(3);

    const merged = mergeImportedData(store3, preview1);
    expect(merged.wrong_problems).toHaveLength(7); // 2 existing + 5 migrated, zero overwrite
    expect(merged.attempts).toHaveLength(store3.attempts.length + 3); // existing + 3 migrated attempts

    // Re-importing same 2.0 JSON detects all 5 as duplicates
    const preview2 = parseImportJson(JSON.stringify(COSMO_V2_EXPORT_FIXTURE), merged);
    expect(preview2.valid).toBe(true);
    expect(preview2.newProblemCount).toBe(0);
    expect(preview2.duplicateProblemCount).toBe(5);
  });
});
