import { describe, expect, it } from 'vitest';
import { createSeedProblems, DEMO_USER_ID } from '../../data/seedData';
import {
  computeAttemptEvidenceWeight,
  computeDistinctSuccessDays,
  evaluateKnowledgeNodeState,
} from '../mastery';
import type { PracticeAttempt } from '../../types/domain';

function makeAttempt(overrides: Partial<PracticeAttempt>): PracticeAttempt {
  return {
    id: `att-${Math.random().toString(36).slice(2)}`,
    user_id: DEMO_USER_ID,
    problem_id: 'seed-problem-deriv-001',
    variant_id: 'var-1',
    knowledge_node_id: 'math-deriv-03',
    tier: 'L2',
    user_answer: '(0, 1)',
    is_correct: true,
    grade_source: 'self_checked_phase1',
    verification_level: 'MOCK_TEMPLATE',
    hint_level_used: 0,
    viewed_full_solution: false,
    elapsed_seconds: 40,
    suspicious_fast: false,
    evidence_weight: 0.6,
    created_at: '2026-12-20T08:00:00Z',
    ...overrides,
  };
}

describe('Mastery Calculation & Anti-Gaming Engine (Ch. 4)', () => {
  it('returns unassessed when node has no problems and no attempts', () => {
    const state = evaluateKnowledgeNodeState('math-conic-04', [], []);
    expect(state.status).toBe('unassessed');
    expect(state.reliability).toBe('insufficient');
  });

  it('zeros positive evidence for viewed_full_solution, suspicious_fast, and duplicate within 24h', () => {
    const viewed = computeAttemptEvidenceWeight(
      {
        variant_id: 'v1',
        tier: 'L2',
        is_correct: true,
        verification_level: 'A_SYMBOLIC',
        hint_level_used: 0,
        viewed_full_solution: true,
        elapsed_seconds: 30,
        created_at: '2026-12-20T10:00:00Z',
      },
      []
    );
    expect(viewed.weight).toBe(0);

    const fast = computeAttemptEvidenceWeight(
      {
        variant_id: 'v2',
        tier: 'L3',
        is_correct: true,
        verification_level: 'A_SYMBOLIC',
        hint_level_used: 0,
        viewed_full_solution: false,
        elapsed_seconds: 10, // L3 requires >= 15s
        created_at: '2026-12-20T10:00:00Z',
      },
      []
    );
    expect(fast.weight).toBe(0);
    expect(fast.suspiciousFast).toBe(true);

    const prior = [
      makeAttempt({
        variant_id: 'v3',
        created_at: '2026-12-20T08:00:00Z',
        evidence_weight: 1.0,
      }),
    ];
    const dup24h = computeAttemptEvidenceWeight(
      {
        variant_id: 'v3',
        tier: 'L2',
        is_correct: true,
        verification_level: 'A_SYMBOLIC',
        hint_level_used: 0,
        viewed_full_solution: false,
        elapsed_seconds: 35,
        created_at: '2026-12-20T12:00:00Z',
      },
      prior
    );
    expect(dup24h.weight).toBe(0);
    expect(dup24h.duplicateWithin24h).toBe(true);
  });

  it('enforces >= 18h gap for cross-day distinct success counts (blocks midnight gaming)', () => {
    const midnightGaming = [
      makeAttempt({ variant_id: 'v1', created_at: '2026-12-19T23:50:00Z' }),
      makeAttempt({ variant_id: 'v2', created_at: '2026-12-20T00:10:00Z' }),
    ];
    expect(computeDistinctSuccessDays(midnightGaming).count).toBe(1);

    const trueCrossDay = [
      makeAttempt({ variant_id: 'v1', created_at: '2026-12-18T10:00:00Z' }),
      makeAttempt({ variant_id: 'v2', created_at: '2026-12-19T10:00:00Z' }),
      makeAttempt({ variant_id: 'v3', created_at: '2026-12-26T10:00:00Z' }),
    ];
    const res = computeDistinctSuccessDays(trueCrossDay);
    expect(res.count).toBe(3);
    expect(res.spanDays).toBeGreaterThanOrEqual(7);
  });

  it('caps pure self-assessment / MOCK_TEMPLATE evidence at consolidating (never falsely mastered)', () => {
    const now = new Date('2026-12-20T12:00:00Z');
    const problems = createSeedProblems(now).filter((p) => p.knowledge_node_id === 'math-deriv-03');
    // 8 distinct strong mock attempts over 10 days (decayed S+ > 7.5, pointEstimate > 0.85, lowerBound > 0.72)
    const mockAttempts: PracticeAttempt[] = [
      makeAttempt({ variant_id: 'm1', tier: 'L2', evidence_weight: 1.0, created_at: '2026-12-10T10:00:00Z' }),
      makeAttempt({ variant_id: 'm2', tier: 'L2', evidence_weight: 1.0, created_at: '2026-12-12T10:00:00Z' }),
      makeAttempt({ variant_id: 'm3', tier: 'L3', evidence_weight: 1.2, created_at: '2026-12-14T10:00:00Z' }),
      makeAttempt({ variant_id: 'm4', tier: 'L3', evidence_weight: 1.2, created_at: '2026-12-15T10:00:00Z' }),
      makeAttempt({ variant_id: 'm5', tier: 'L4', evidence_weight: 1.3, created_at: '2026-12-16T10:00:00Z' }),
      makeAttempt({ variant_id: 'm6', tier: 'L4', evidence_weight: 1.3, created_at: '2026-12-18T10:00:00Z' }),
      makeAttempt({ variant_id: 'm7', tier: 'L3', evidence_weight: 1.2, created_at: '2026-12-19T10:00:00Z' }),
      makeAttempt({ variant_id: 'm8', tier: 'L4', evidence_weight: 1.3, created_at: '2026-12-20T10:00:00Z' }),
    ];

    const state = evaluateKnowledgeNodeState('math-deriv-03', problems, mockAttempts, now);
    expect(state.point_estimate).toBeGreaterThanOrEqual(0.85);
    expect(state.lower_bound).toBeGreaterThanOrEqual(0.72);
    expect(state.status).toBe('consolidating');
    expect(state.capped_by_self_assessment).toBe(true);
  });

  it('reaches mastered when cross-day, sample size, and A/B-level L2+ verification thresholds are all met', () => {
    const now = new Date('2026-12-20T12:00:00Z');
    const problems = createSeedProblems(now).filter((p) => p.knowledge_node_id === 'math-deriv-03');
    const verifiedAttempts: PracticeAttempt[] = [
      makeAttempt({
        variant_id: 'a1',
        tier: 'L2',
        verification_level: 'A_SYMBOLIC',
        grade_source: 'sympy_a',
        evidence_weight: 1.0,
        created_at: '2026-12-10T10:00:00Z',
      }),
      makeAttempt({
        variant_id: 'a2',
        tier: 'L2',
        verification_level: 'A_SYMBOLIC',
        grade_source: 'sympy_a',
        evidence_weight: 1.2,
        created_at: '2026-12-12T10:00:00Z',
      }),
      makeAttempt({
        variant_id: 'a3',
        tier: 'L3',
        verification_level: 'A_SYMBOLIC',
        grade_source: 'sympy_a',
        evidence_weight: 1.3,
        created_at: '2026-12-14T10:00:00Z',
      }),
      makeAttempt({
        variant_id: 'a4',
        tier: 'L3',
        verification_level: 'B_RULE',
        grade_source: 'rule_b',
        evidence_weight: 1.2,
        created_at: '2026-12-15T10:00:00Z',
      }),
      makeAttempt({
        variant_id: 'a5',
        tier: 'L4',
        verification_level: 'A_SYMBOLIC',
        grade_source: 'sympy_a',
        evidence_weight: 1.5,
        created_at: '2026-12-16T10:00:00Z',
      }),
      makeAttempt({
        variant_id: 'a6',
        tier: 'L2',
        verification_level: 'A_SYMBOLIC',
        grade_source: 'sympy_a',
        evidence_weight: 1.2,
        created_at: '2026-12-18T10:00:00Z',
      }),
      makeAttempt({
        variant_id: 'a7',
        tier: 'L3',
        verification_level: 'A_SYMBOLIC',
        grade_source: 'sympy_a',
        evidence_weight: 1.3,
        created_at: '2026-12-19T10:00:00Z',
      }),
      makeAttempt({
        variant_id: 'a8',
        tier: 'L4',
        verification_level: 'A_SYMBOLIC',
        grade_source: 'sympy_a',
        evidence_weight: 1.5,
        created_at: '2026-12-20T10:00:00Z',
      }),
    ];

    const state = evaluateKnowledgeNodeState('math-deriv-03', problems, verifiedAttempts, now);
    expect(state.status).toBe('mastered');
    expect(state.reliability).toBe('high');
    expect(state.capped_by_self_assessment).toBe(false);
    expect(state.ab_verified_l2_plus_count).toBeGreaterThanOrEqual(2);
  });
});
