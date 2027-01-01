import { KNOWLEDGE_NODES } from '../../data/taxonomy';
import type { DifficultyTier, VerificationLevel } from '../../types/domain';
import {
  generateVariantWithRules,
  SUPPORTED_RULE_VARIANT_NODES,
} from './providers/localDeterministic';
import type { VerificationSpecLevel } from './types';

export type GenerationLevel = 'full_parametric' | 'template_only' | 'fallback';

export interface NodeCoverageAuditRow {
  id: string;
  name: string;
  is_fallback: boolean;
  primary_verification_level: VerificationLevel;
  generation_level: GenerationLevel;
  /** Bucket-principle node summary verification level (minimum across L1–L4) */
  verification_level: VerificationLevel;
  spec_level: VerificationSpecLevel;
  tier_spec_levels: Record<DifficultyTier, VerificationSpecLevel>;
  sympy_task_types: string[];
  origin_tag: 'rule_generated' | 'external_model' | 'local_template_fallback';
  label: string;
  honest_level_note?: string;
}

export interface CoverageAuditReport {
  schema_version: 'coverage-audit-v2b';
  generated_at: string;
  standard_node_denominator: number;
  fallback_node_count: number;
  total_node_count: number;
  /**
   * 必报三数（分母固定为 16 个标准考点，不含 math-other-00 兜底）：
   * ① 完整参数化生成数
   * ② A/B 级验证数（含 A、B 各自数量）
   * ③ 两者交集数（完整规则生成）
   */
  three_numbers: {
    full_parametric_generation: number;
    ab_verified: {
      total: number;
      A: number;
      B: number;
    };
    intersection_full_rule_generated: number;
  };
  generation_distribution: {
    full_parametric: number;
    template_only: number;
    fallback: number;
  };
  verification_distribution_standard_16: {
    A: number;
    B: number;
    C: number;
  };
  verification_distribution_total_17: {
    A: number;
    B: number;
    C: number;
  };
  cross_matrix: {
    full_parametric_x_A: number;
    full_parametric_x_B: number;
    full_parametric_x_C: number;
    template_only_x_A: number;
    template_only_x_B: number;
    template_only_x_C: number;
    fallback_x_C: number;
  };
  honest_disclosure_summary: string;
  nodes: NodeCoverageAuditRow[];
}

const TIERS: readonly DifficultyTier[] = ['L1', 'L2', 'L3', 'L4'];
const LEVEL_RANK: Record<VerificationSpecLevel, number> = { C: 0, B: 1, A: 2 };

function minSpecLevel(levels: VerificationSpecLevel[]): VerificationSpecLevel {
  return levels.reduce<VerificationSpecLevel>(
    (acc, cur) => (LEVEL_RANK[cur] < LEVEL_RANK[acc] ? cur : acc),
    'A'
  );
}

function specLevelToVerificationLevel(level: VerificationSpecLevel): VerificationLevel {
  if (level === 'A') return 'A_SYMBOLIC';
  if (level === 'B') return 'B_RULE';
  return 'C_HUMAN_REVIEW';
}

/**
 * 计算 Phase 2B 双维度三数覆盖审计（以真实生成结果为准，按木桶原则汇总 L1–L4 最低验证等级）。
 */
export function computeCoverageAudit(seed = 7): CoverageAuditReport {
  const supported = new Set<string>(SUPPORTED_RULE_VARIANT_NODES);

  const nodes: NodeCoverageAuditRow[] = KNOWLEDGE_NODES.map((node) => {
    const tierVariants = TIERS.map((tier) =>
      generateVariantWithRules({ knowledge_node_id: node.id, tier, seed })
    );
    const tierSpecLevels = Object.fromEntries(
      TIERS.map((tier, idx) => [tier, tierVariants[idx].verification_spec.level])
    ) as Record<DifficultyTier, VerificationSpecLevel>;

    const specLevel = minSpecLevel(Object.values(tierSpecLevels));
    const verificationLevel = specLevelToVerificationLevel(specLevel);
    const sympyTaskTypes = Array.from(
      new Set(tierVariants.map((v) => v.verification_spec.task_type))
    );

    const allRuleGenerated =
      supported.has(node.id) && tierVariants.every((v) => v.origin_tag === 'rule_generated');
    const generationLevel: GenerationLevel = node.is_fallback
      ? 'fallback'
      : allRuleGenerated
        ? 'full_parametric'
        : 'template_only';

    const rep = tierVariants[1]; // L2 representative
    const row: NodeCoverageAuditRow = {
      id: node.id,
      name: node.name,
      is_fallback: node.is_fallback,
      primary_verification_level: node.primary_verification_level,
      generation_level: generationLevel,
      verification_level: verificationLevel,
      spec_level: specLevel,
      tier_spec_levels: tierSpecLevels,
      sympy_task_types: sympyTaskTypes,
      origin_tag: rep.origin_tag,
      label: rep.label,
    };

    if (
      !node.is_fallback &&
      generationLevel === 'full_parametric' &&
      verificationLevel !== node.primary_verification_level
    ) {
      row.honest_level_note = `taxonomy 主等级为 ${node.primary_verification_level}，在 2B 不改 SymPy 6 类任务边界下诚实汇总为 ${specLevel} 级`;
    }

    return row;
  });

  const standardNodes = nodes.filter((n) => !n.is_fallback);
  const fallbackNodes = nodes.filter((n) => n.is_fallback);

  const fullParametricNodes = standardNodes.filter((n) => n.generation_level === 'full_parametric');
  const templateOnlyNodes = standardNodes.filter((n) => n.generation_level === 'template_only');

  const stdA = standardNodes.filter((n) => n.spec_level === 'A').length;
  const stdB = standardNodes.filter((n) => n.spec_level === 'B').length;
  const stdC = standardNodes.filter((n) => n.spec_level === 'C').length;
  const fbC = fallbackNodes.filter((n) => n.spec_level === 'C').length;

  const intersectionCount = fullParametricNodes.filter(
    (n) => n.spec_level === 'A' || n.spec_level === 'B'
  ).length;

  const crossMatrix = {
    full_parametric_x_A: fullParametricNodes.filter((n) => n.spec_level === 'A').length,
    full_parametric_x_B: fullParametricNodes.filter((n) => n.spec_level === 'B').length,
    full_parametric_x_C: fullParametricNodes.filter((n) => n.spec_level === 'C').length,
    template_only_x_A: templateOnlyNodes.filter((n) => n.spec_level === 'A').length,
    template_only_x_B: templateOnlyNodes.filter((n) => n.spec_level === 'B').length,
    template_only_x_C: templateOnlyNodes.filter((n) => n.spec_level === 'C').length,
    fallback_x_C: fbC,
  };

  const denom = standardNodes.length;
  const templateIds = templateOnlyNodes.map((n) => n.id);
  const templateSuffix = templateIds.length > 0 ? `（${templateIds.join('、')}）` : '';

  const honestDisclosureSummary =
    `${denom} 个高中数学标准考点（另含 ${fallbackNodes.length} 个 C 级兜底考点，共 ${nodes.length} 节点）：` +
    `完整参数化生成 ${fullParametricNodes.length}/${denom}；` +
    `A/B 级验证 ${stdA + stdB}/${denom}（A 级 ${stdA}、B 级 ${stdB}）；` +
    `两者交集（完整规则生成）${intersectionCount}/${denom}。` +
    `生成分布：完整参数化 ${fullParametricNodes.length}、模板 ${templateOnlyNodes.length}${templateSuffix}、兜底 ${fallbackNodes.length}；` +
    `验证分布（${nodes.length} 节点）：A 级 ${stdA}、B 级 ${stdB}、C 级 ${stdC + fbC}。`;

  return {
    schema_version: 'coverage-audit-v2b',
    generated_at: new Date().toISOString(),
    standard_node_denominator: denom,
    fallback_node_count: fallbackNodes.length,
    total_node_count: nodes.length,
    three_numbers: {
      full_parametric_generation: fullParametricNodes.length,
      ab_verified: {
        total: stdA + stdB,
        A: stdA,
        B: stdB,
      },
      intersection_full_rule_generated: intersectionCount,
    },
    generation_distribution: {
      full_parametric: fullParametricNodes.length,
      template_only: templateOnlyNodes.length,
      fallback: fallbackNodes.length,
    },
    verification_distribution_standard_16: {
      A: stdA,
      B: stdB,
      C: stdC,
    },
    verification_distribution_total_17: {
      A: stdA,
      B: stdB,
      C: stdC + fbC,
    },
    cross_matrix: crossMatrix,
    honest_disclosure_summary: honestDisclosureSummary,
    nodes,
  };
}
