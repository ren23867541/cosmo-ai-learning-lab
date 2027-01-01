import { KNOWLEDGE_NODES } from '../data/taxonomy';
import type {
  DifficultyTier,
  MasteryStatus,
  PracticeAttempt,
  ReliabilityLevel,
  UserKnowledgeState,
  VerificationLevel,
  WrongProblem,
} from '../types/domain';

const ALPHA_0 = 1.5;
const BETA_0 = 1.5;
const MIN_CROSS_DAY_MS = 18 * 60 * 60 * 1000; // 18 hours
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export const TIER_WEIGHTS: Record<DifficultyTier, number> = {
  L1: 0.8,
  L2: 1.0,
  L3: 1.3,
  L4: 1.5,
};

export const HINT_WEIGHTS: Record<0 | 1 | 2, number> = {
  0: 1.0,
  1: 0.7,
  2: 0.4,
};

export const VERIFY_WEIGHTS: Record<VerificationLevel, number> = {
  A_SYMBOLIC: 1.0,
  B_RULE: 0.9,
  C_HUMAN_REVIEW: 0.6,
  MOCK_TEMPLATE: 0.6,
};

export function getMinElapsedSeconds(tier: DifficultyTier): number {
  return tier === 'L3' || tier === 'L4' ? 15 : 8;
}

export function isSuspiciousFast(tier: DifficultyTier, elapsedSeconds: number): boolean {
  return elapsedSeconds < getMinElapsedSeconds(tier);
}

/**
 * 计算单次作答证据权重（COSMO 3.0 第 4.1 & 4.5 节）
 */
export function computeAttemptEvidenceWeight(
  attempt: Pick<
    PracticeAttempt,
    | 'variant_id'
    | 'tier'
    | 'is_correct'
    | 'verification_level'
    | 'hint_level_used'
    | 'viewed_full_solution'
    | 'elapsed_seconds'
    | 'created_at'
  >,
  priorNodeAttempts: PracticeAttempt[]
): { weight: number; suspiciousFast: boolean; duplicateWithin24h: boolean } {
  const suspiciousFast = attempt.is_correct && isSuspiciousFast(attempt.tier, attempt.elapsed_seconds);
  const currentTime = new Date(attempt.created_at).getTime();

  const wTier = TIER_WEIGHTS[attempt.tier];
  const wVerify = VERIFY_WEIGHTS[attempt.verification_level];

  // Negative evidence: errors are never hidden by hints/short intervals (min 0.8)
  if (!attempt.is_correct) {
    return {
      weight: Number(Math.max(0.8, wTier * wVerify).toFixed(3)),
      suspiciousFast: false,
      duplicateWithin24h: false,
    };
  }

  // Viewed full solution before submitting -> zero positive evidence
  if (attempt.viewed_full_solution) {
    return { weight: 0, suspiciousFast, duplicateWithin24h: false };
  }

  // Suspiciously fast submission -> zero positive evidence
  if (suspiciousFast) {
    return { weight: 0, suspiciousFast: true, duplicateWithin24h: false };
  }

  // Same variant correct within 24h -> zero positive evidence (anti-gaming)
  const sameVariantCorrects = priorNodeAttempts.filter(
    (p) => p.variant_id === attempt.variant_id && p.is_correct
  );
  const duplicateWithin24h = sameVariantCorrects.some((p) => {
    const dt = currentTime - new Date(p.created_at).getTime();
    return dt >= 0 && dt < TWENTY_FOUR_HOURS_MS;
  });
  if (duplicateWithin24h) {
    return { weight: 0, suspiciousFast: false, duplicateWithin24h: true };
  }

  // Same variant correct within 7 days -> 0.2x attenuation
  const repeatedWithin7d = sameVariantCorrects.some((p) => {
    const dt = currentTime - new Date(p.created_at).getTime();
    return dt >= TWENTY_FOUR_HOURS_MS && dt < SEVEN_DAYS_MS;
  });

  // Spacing factor from last valid positive attempt on same knowledge node
  const lastValidSuccess = [...priorNodeAttempts]
    .filter((p) => p.is_correct && p.evidence_weight > 0)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];

  let wSpacing = 1.0;
  if (lastValidSuccess) {
    const dtMs = Math.max(0, currentTime - new Date(lastValidSuccess.created_at).getTime());
    const dtDays = dtMs / (24 * 60 * 60 * 1000);
    if (dtMs < MIN_CROSS_DAY_MS) {
      wSpacing = 0.4;
    } else if (dtDays < 3) {
      wSpacing = 1.0;
    } else if (dtDays < 7) {
      wSpacing = 1.2;
    } else {
      wSpacing = 1.4;
    }
  }

  const wHint = HINT_WEIGHTS[attempt.hint_level_used];
  const baseWeight = wTier * wHint * wVerify * wSpacing;
  const finalWeight = repeatedWithin7d ? baseWeight * 0.2 : baseWeight;

  return {
    weight: Number(finalWeight.toFixed(3)),
    suspiciousFast: false,
    duplicateWithin24h: false,
  };
}

/**
 * 统计有效跨日成功天数（须满足不同自然日且相邻有效成功间隔 >= 18h）
 */
export function computeDistinctSuccessDays(validSuccessAttempts: PracticeAttempt[]): {
  count: number;
  spanDays: number;
} {
  if (validSuccessAttempts.length === 0) return { count: 0, spanDays: 0 };

  const sorted = [...validSuccessAttempts].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );

  const acceptedTimestamps: number[] = [];
  let lastDayKey = '';

  for (const item of sorted) {
    const ts = new Date(item.created_at).getTime();
    const dayKey = new Date(ts).toISOString().slice(0, 10);
    if (acceptedTimestamps.length === 0) {
      acceptedTimestamps.push(ts);
      lastDayKey = dayKey;
    } else {
      const prevTs = acceptedTimestamps[acceptedTimestamps.length - 1];
      if (dayKey !== lastDayKey && ts - prevTs >= MIN_CROSS_DAY_MS) {
        acceptedTimestamps.push(ts);
        lastDayKey = dayKey;
      }
    }
  }

  const spanDays =
    acceptedTimestamps.length >= 2
      ? (acceptedTimestamps[acceptedTimestamps.length - 1] - acceptedTimestamps[0]) /
        (24 * 60 * 60 * 1000)
      : 0;

  return { count: acceptedTimestamps.length, spanDays };
}

/**
 * Beta(alpha, beta) 90% 单侧置信下界近似（正态分位数 z=1.28155 近似，防小样本虚高）
 */
export function approximateBetaLowerBound(alpha: number, beta: number): number {
  const mean = alpha / (alpha + beta);
  const variance = (alpha * beta) / ((alpha + beta) ** 2 * (alpha + beta + 1));
  const std = Math.sqrt(variance);
  const lower = mean - 1.28155 * std;
  return Number(Math.max(0, Math.min(1, lower)).toFixed(4));
}

export function evaluateKnowledgeNodeState(
  knowledgeNodeId: string,
  problemsForNode: WrongProblem[],
  attemptsForNode: PracticeAttempt[],
  now = new Date()
): UserKnowledgeState {
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  if (problemsForNode.length === 0 && attemptsForNode.length === 0) {
    return {
      knowledge_node_id: knowledgeNodeId,
      status: 'unassessed',
      reliability: 'insufficient',
      point_estimate: 0.5,
      lower_bound: approximateBetaLowerBound(ALPHA_0, BETA_0),
      effective_sample_count: 0,
      effective_weight_sum: 0,
      distinct_success_days: 0,
      ab_verified_l2_plus_count: 0,
      domain_warning_count: 0,
      capped_by_self_assessment: false,
      updated_at: nowIso,
    };
  }

  const sortedAttempts = [...attemptsForNode].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );

  // Filter effective attempts (positive attempts with weight > 0, or any negative attempt)
  const effectiveAttempts = sortedAttempts.filter(
    (a) => !a.is_correct || (a.evidence_weight > 0 && !a.viewed_full_solution && !a.suspicious_fast)
  );

  // Distinct problem/variant items for sample threshold (exclude same variant repeated within 7d)
  const distinctItemIds = new Set<string>();
  const validSuccessAttempts: PracticeAttempt[] = [];
  const abVerifiedL2PlusIds = new Set<string>();

  for (const a of effectiveAttempts) {
    distinctItemIds.add(a.variant_id);
    if (a.is_correct) {
      validSuccessAttempts.push(a);
      const isAB =
        a.verification_level === 'A_SYMBOLIC' || a.verification_level === 'B_RULE';
      const isL2Plus = a.tier === 'L2' || a.tier === 'L3' || a.tier === 'L4';
      if (isAB && isL2Plus) {
        abVerifiedL2PlusIds.add(a.variant_id);
      }
    }
  }

  const { count: distinctSuccessDays, spanDays } = computeDistinctSuccessDays(validSuccessAttempts);

  // Forgetting time-decay half-life tau_k
  const tauDays = distinctSuccessDays >= 3 ? 30 : distinctSuccessDays === 2 ? 14 : 7;

  let weightedPositive = 0;
  let weightedTotal = 0;

  for (const a of effectiveAttempts) {
    const dtDays = Math.max(0, (nowMs - new Date(a.created_at).getTime()) / (24 * 60 * 60 * 1000));
    const decay = Math.exp(-dtDays / tauDays);
    const w = a.evidence_weight * decay;
    weightedTotal += w;
    if (a.is_correct) {
      weightedPositive += w;
    }
  }

  const alpha = ALPHA_0 + weightedPositive;
  const beta = BETA_0 + Math.max(0, weightedTotal - weightedPositive);
  const pointEstimate = Number((alpha / (alpha + beta)).toFixed(4));
  const lowerBound = approximateBetaLowerBound(alpha, beta);
  const sampleCount = distinctItemIds.size;
  const effectiveWeightSum = Number(weightedTotal.toFixed(3));
  const abCount = abVerifiedL2PlusIds.size;

  // Reliability level (Ch. 4.3)
  let reliability: ReliabilityLevel = 'insufficient';
  if (sampleCount < 3 || effectiveWeightSum < 2.0) {
    reliability = 'insufficient';
  } else if (sampleCount < 5 || distinctSuccessDays < 2) {
    reliability = 'low';
  } else if (sampleCount >= 8 && distinctSuccessDays >= 3 && abCount >= 2) {
    reliability = 'high';
  } else {
    reliability = 'medium';
  }

  // Recent attempt checks
  const recentOne = effectiveAttempts[effectiveAttempts.length - 1];
  const recentTwo = effectiveAttempts.slice(-2);
  const lastTwoCorrect = recentTwo.length === 2 && recentTwo.every((a) => a.is_correct);
  const lastTwoWrong = recentTwo.length === 2 && recentTwo.every((a) => !a.is_correct);

  // State machine (Ch. 4.4)
  let status: MasteryStatus = 'learning';
  let cappedBySelfAssessment = false;

  const meetsConsolidating =
    sampleCount >= 3 &&
    effectiveWeightSum >= 2.2 &&
    distinctSuccessDays >= 2 &&
    pointEstimate >= 0.65 &&
    lowerBound >= 0.5 &&
    Boolean(recentOne?.is_correct) &&
    !lastTwoWrong;

  const meetsMasteredCore =
    sampleCount >= 6 &&
    effectiveWeightSum >= 4.5 &&
    distinctSuccessDays >= 3 &&
    spanDays >= 7 &&
    pointEstimate >= 0.85 &&
    lowerBound >= 0.72 &&
    lastTwoCorrect;

  if (meetsMasteredCore) {
    if (abCount >= 2) {
      status = 'mastered';
    } else {
      // C-level / Phase 1 mock self-assessment cannot independently reach 'mastered'
      status = 'consolidating';
      cappedBySelfAssessment = true;
    }
  } else if (meetsConsolidating) {
    status = 'consolidating';
  } else {
    status = 'learning';
  }

  const domainWarningCount = attemptsForNode.filter((a) => Boolean(a.domain_warning)).length;

  return {
    knowledge_node_id: knowledgeNodeId,
    status,
    reliability,
    point_estimate: pointEstimate,
    lower_bound: lowerBound,
    effective_sample_count: sampleCount,
    effective_weight_sum: effectiveWeightSum,
    distinct_success_days: distinctSuccessDays,
    ab_verified_l2_plus_count: abCount,
    domain_warning_count: domainWarningCount,
    capped_by_self_assessment: cappedBySelfAssessment,
    updated_at: nowIso,
  };
}

export function evaluateAllKnowledgeStates(
  problems: WrongProblem[],
  attempts: PracticeAttempt[],
  now = new Date()
): Record<string, UserKnowledgeState> {
  const result: Record<string, UserKnowledgeState> = {};

  for (const node of KNOWLEDGE_NODES) {
    const nodeProblems = problems.filter((p) => p.knowledge_node_id === node.id);
    const nodeAttempts = attempts.filter((a) => a.knowledge_node_id === node.id);
    result[node.id] = evaluateKnowledgeNodeState(node.id, nodeProblems, nodeAttempts, now);
  }

  return result;
}

export const MASTERY_STATUS_META: Record<
  MasteryStatus,
  { label: string; shortLabel: string; tone: 'neutral' | 'blue' | 'amber' | 'teal' }
> = {
  unassessed: { label: '未评估', shortLabel: '未评估', tone: 'neutral' },
  learning: { label: '学习中', shortLabel: '学习中', tone: 'amber' },
  consolidating: { label: '待巩固', shortLabel: '待巩固', tone: 'blue' },
  mastered: { label: '已掌握', shortLabel: '已掌握', tone: 'teal' },
};

export const RELIABILITY_META: Record<ReliabilityLevel, { label: string; hint: string }> = {
  insufficient: {
    label: '证据不足',
    hint: '有效独立练习少于 3 题或权重不足，不判定待巩固/已掌握',
  },
  low: {
    label: '低可靠',
    hint: '样本偏少或尚未满足跨日复练（≥18h），数值仅供参考',
  },
  medium: {
    label: '中可靠',
    hint: '已具备基础跨日复练证据，继续巩固高阶变式',
  },
  high: {
    label: '高可靠',
    hint: '已满足跨日、样本量与 A/B 级独立验证门槛',
  },
};
