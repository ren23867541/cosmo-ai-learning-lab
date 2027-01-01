import { describe, expect, it } from 'vitest';
import { createSeedProblems } from '../../data/seedData';
import {
  clearErrorLogs,
  exportErrorLogsJson,
  getErrorLogs,
  logError,
  sanitizeLogText,
} from '../errorLog';
import { generateLocalMockVariants } from '../mockVariants';
import { createSafeSupabaseClient } from '../supabaseClient';

function createMemoryStorage() {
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

describe('ErrorLog, Supabase Fallback & Mock Variant Honesty', () => {
  it('redacts emails, base64 images, and JWT tokens before persisting error logs', () => {
    const store = createMemoryStorage();
    const raw =
      'Failed for alice@school.edu with token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF123456 and data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
    const clean = sanitizeLogText(raw);
    expect(clean).not.toContain('alice@school.edu');
    expect(clean).not.toContain('eyJhbGci');
    expect(clean).not.toContain('data:image/png;base64');

    logError('unit.test', new Error(raw), { user: 'bob@example.com' }, 'error', store);
    const logs = getErrorLogs(store);
    expect(logs).toHaveLength(1);
    expect(logs[0].message).toContain('[REDACTED_EMAIL]');
    expect(logs[0].context?.user).toBe('[REDACTED_EMAIL]');

    const exported = JSON.parse(exportErrorLogsJson(store));
    expect(exported.count).toBe(1);

    clearErrorLogs(store);
    expect(getErrorLogs(store)).toHaveLength(0);
  });

  it('gracefully falls back to Local Demo Mode when Supabase env vars are missing or placeholder', () => {
    const missing = createSafeSupabaseClient('', '');
    expect(missing.client).toBeNull();
    expect(missing.status.isDemoMode).toBe(true);

    const placeholder = createSafeSupabaseClient(
      'https://your-project-id.supabase.co',
      'your-public-anon-key-placeholder'
    );
    expect(placeholder.client).toBeNull();
    expect(placeholder.status.isDemoMode).toBe(true);
  });

  it('marks all Phase 1 local mock variants honestly as MOCK_TEMPLATE and unverified_mock', () => {
    const [seed] = createSeedProblems();
    const variants = generateLocalMockVariants(seed);
    expect(variants).toHaveLength(4);
    expect(variants.map((v) => v.tier)).toEqual(['L1', 'L2', 'L3', 'L4']);
    for (const v of variants) {
      expect(v.is_mock_template).toBe(true);
      expect(v.verification_level).toBe('MOCK_TEMPLATE');
      expect(v.verification_status).toBe('unverified_mock');
      expect(v.stem).toContain('模拟模板');
    }
  });
});
