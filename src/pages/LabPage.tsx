import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  Flag,
  HelpCircle,
  Lightbulb,
  Send,
  XCircle,
} from 'lucide-react';
import { getKnowledgeNodeById } from '../data/taxonomy';
import { generateLocalMockVariants } from '../lib/mockVariants';
import { getMinElapsedSeconds } from '../lib/mastery';
import {
  AiGateway,
  type GeneratedVariantResult,
  type GenerateVariantPayload,
  type GradePayload,
  type GradeResult,
  type VerificationSpec,
  type VerifyPayload,
  type VerifyResult,
} from '../lib/aiEngine';
import {
  KnowledgeStateSummary,
  ReviewStageProgress,
  VerificationBadge,
} from '../components/Badges';
import { MathRenderer } from '../components/MathRenderer';
import type {
  DifficultyTier,
  DomainWarning,
  GradeSource,
  PracticeAttempt,
  UserKnowledgeState,
  VerificationLevel,
  VerificationStatus,
  WrongProblem,
} from '../types/domain';
import type { RecordAttemptInput } from '../lib/storage';

interface LabPageProps {
  problems: WrongProblem[];
  attempts: PracticeAttempt[];
  selectedProblemId: string | null;
  knowledgeStates: Record<string, UserKnowledgeState>;
  disputedVariantIds: string[];
  aiGateway?: AiGateway;
  onSelectProblem: (problemId: string) => void;
  onRecordAttempt: (input: RecordAttemptInput) => { notice: string | null; attempt: PracticeAttempt };
  onDisputeVariant: (variantId: string) => void;
  onGoCore: () => void;
}

type LabVariantMode = 'rule_gateway' | 'mock_template';

interface LabDisplayVariant {
  id: string;
  tier: DifficultyTier;
  tier_label: string;
  stem: string;
  hint_step_1: string;
  hint_step_2: string;
  solution_steps: string;
  reference_answer: string;
  verification_level: VerificationLevel;
  verification_status: VerificationStatus;
  sympy_verified: boolean;
  verify_note: string;
  verify_checks_passed: number;
  verification_spec?: VerificationSpec;
  origin_label: string;
  is_mock_template: boolean;
}

interface PendingGradeState {
  verdict: 'uncertain' | 'correct' | 'incorrect';
  grade_source: GradeSource;
  feedback: string;
  submitted_answer: string;
  sympy_connected: boolean;
  fallback_required: boolean;
}

const TIERS: readonly DifficultyTier[] = ['L1', 'L2', 'L3', 'L4'];

const GRADE_SOURCE_LABELS: Record<GradeSource, string> = {
  sympy_a: 'SymPy 符号判题',
  rule_b: '本地规则判题',
  self_checked_fallback: '自评对照降级',
  self_checked_phase1: 'Phase 1 自评',
};

export const LabPage: React.FC<LabPageProps> = ({
  problems,
  attempts,
  selectedProblemId,
  knowledgeStates,
  disputedVariantIds,
  aiGateway,
  onSelectProblem,
  onRecordAttempt,
  onDisputeVariant,
  onGoCore,
}) => {
  const gateway = useMemo(() => aiGateway ?? new AiGateway(), [aiGateway]);

  const activeProblem = useMemo(() => {
    if (problems.length === 0) return null;
    return problems.find((p) => p.id === selectedProblemId) ?? problems[0];
  }, [problems, selectedProblemId]);

  const [variantMode, setVariantMode] = useState<LabVariantMode>('rule_gateway');
  const [ruleVariants, setRuleVariants] = useState<LabDisplayVariant[]>([]);
  const [isLoadingVariants, setIsLoadingVariants] = useState(false);

  const mockVariants = useMemo<LabDisplayVariant[]>(() => {
    if (!activeProblem) return [];
    return generateLocalMockVariants(activeProblem).map((v) => ({
      id: v.id,
      tier: v.tier,
      tier_label: v.tier_label,
      stem: v.stem,
      hint_step_1: v.hint_step_1,
      hint_step_2: v.hint_step_2,
      solution_steps: v.solution_steps,
      reference_answer: v.reference_answer,
      verification_level: 'MOCK_TEMPLATE',
      verification_status: 'unverified_mock',
      sympy_verified: false,
      verify_note: '模拟模板 · 未接 AI · 未经 SymPy 验证（Phase 2 规划）',
      verify_checks_passed: 0,
      origin_label: '模拟模板 · 未接 AI · 未经 SymPy 验证（Phase 2 规划）',
      is_mock_template: true,
    }));
  }, [activeProblem]);

  // Generate L1-L4 variants through AiGateway + run verification for each variant
  useEffect(() => {
    if (!activeProblem) {
      setRuleVariants([]);
      return;
    }

    let cancelled = false;
    setIsLoadingVariants(true);

    async function loadRuleVariants(problem: WrongProblem) {
      const built: LabDisplayVariant[] = [];
      for (let idx = 0; idx < TIERS.length; idx += 1) {
        const tier = TIERS[idx];
        const genRes = await gateway.execute<GenerateVariantPayload, GeneratedVariantResult>(
          'generate_variant',
          {
            problem_id: problem.id,
            knowledge_node_id: problem.knowledge_node_id,
            tier,
            stem: problem.stem,
            variant_index: idx,
          },
          {
            idempotency_key: `lab-gen-${problem.id}-v${problem.stem_version}-${tier}`,
            user_id: problem.user_id,
          }
        );

        if (!genRes.data) continue;
        const generated = genRes.data;

        const verifyRes = await gateway.execute<VerifyPayload, VerifyResult>(
          'verify',
          {
            verification_spec: generated.verification_spec,
            stem: generated.stem,
            hint: generated.hint,
            solution: generated.solution,
            answer: generated.answer,
            knowledge_node_id: generated.knowledge_node_id,
          },
          {
            idempotency_key: `lab-verify-${problem.id}-v${problem.stem_version}-${tier}`,
            user_id: problem.user_id,
          }
        );

        const verifyData = verifyRes.data;
        const specLevel = generated.verification_spec.level;
        const mappedLevel: VerificationLevel =
          verifyData?.verification_level ??
          (specLevel === 'A'
            ? 'A_SYMBOLIC'
            : specLevel === 'B'
              ? 'B_RULE'
              : 'C_HUMAN_REVIEW');

        // SymPy A-level passed ONLY when SymPy local service actually responded without degradation
        const sympyVerified =
          mappedLevel === 'A_SYMBOLIC' &&
          !verifyRes.degraded &&
          verifyRes.provider_name === 'sympy_local_service' &&
          verifyData?.status === 'passed';

        const status: VerificationStatus =
          mappedLevel === 'A_SYMBOLIC' && !sympyVerified
            ? 'uncertain'
            : (verifyData?.status ?? 'uncertain');

        built.push({
          id: `rule-${problem.id}-v${problem.stem_version}-${tier.toLowerCase()}`,
          tier,
          tier_label: generated.tier_label,
          stem: generated.stem,
          hint_step_1: generated.hint_step_1,
          hint_step_2: generated.hint_step_2,
          solution_steps: generated.solution,
          reference_answer: generated.answer,
          verification_level: mappedLevel,
          verification_status: status,
          sympy_verified: sympyVerified,
          verify_note:
            mappedLevel === 'A_SYMBOLIC' && !sympyVerified
              ? '验算服务未连接·未验证（本地 SymPy 服务未连接，绝不假装验算通过）'
              : (verifyData?.honest_note ?? '本地规则校验完成'),
          verify_checks_passed: Array.isArray(verifyData?.checks)
            ? verifyData.checks.filter((c) => c.passed).length
            : verifyData?.status === 'passed'
              ? 1
              : 0,
          verification_spec: generated.verification_spec,
          origin_label: '规则生成·非AI模型',
          is_mock_template: false,
        });
      }

      if (!cancelled) {
        setRuleVariants(built);
        setIsLoadingVariants(false);
      }
    }

    void loadRuleVariants(activeProblem);
    return () => {
      cancelled = true;
    };
  }, [activeProblem, gateway]);

  const variants = variantMode === 'rule_gateway' ? ruleVariants : mockVariants;

  const [activeTier, setActiveTier] = useState<DifficultyTier>('L1');
  const [userAnswer, setUserAnswer] = useState('');
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(0);
  const [viewedSolution, setViewedSolution] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isGrading, setIsGrading] = useState(false);
  const [pendingGrade, setPendingGrade] = useState<PendingGradeState | null>(null);
  const [activeDomainWarning, setActiveDomainWarning] = useState<DomainWarning | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    tone: 'success' | 'warning' | 'danger';
    text: string;
  } | null>(null);
  const [showBadgeDemo, setShowBadgeDemo] = useState(false);

  const activeVariant = useMemo(
    () => variants.find((v) => v.tier === activeTier) ?? variants[0] ?? null,
    [variants, activeTier]
  );

  // Reset attempt state when switching problem, tier, or mode
  useEffect(() => {
    setUserAnswer('');
    setHintLevel(0);
    setViewedSolution(false);
    setElapsedSeconds(0);
    setPendingGrade(null);
    setActiveDomainWarning(null);
    setFeedbackBanner(null);
  }, [activeProblem?.id, activeTier, variantMode]);

  // Live elapsed timer for anti-gaming transparency
  useEffect(() => {
    if (!activeVariant) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeVariant?.id]);

  const problemAttempts = useMemo(() => {
    if (!activeProblem) return [];
    return attempts.filter((a) => a.problem_id === activeProblem.id);
  }, [attempts, activeProblem]);

  if (!activeProblem) {
    return (
      <div className="page-stack">
        <h1 className="page-title">COSMO Lab · 四级变式与复练实验室</h1>
        <div className="panel empty-state">
          <p className="empty-title">请先录入至少一道错题</p>
          <p className="empty-desc">前往 Core 录入高中数学错题后，即可在 Lab 进行 L1–L4 变式练习与复练追踪。</p>
          <button type="button" className="btn btn-primary" onClick={onGoCore}>
            前往 Core 录入错题
          </button>
        </div>
      </div>
    );
  }

  const node = getKnowledgeNodeById(activeProblem.knowledge_node_id);
  const nodeState = knowledgeStates[activeProblem.knowledge_node_id];

  const resolveAttemptVerificationLevel = (
    variant: LabDisplayVariant,
    gradeSource: GradeSource
  ): VerificationLevel => {
    if (variant.is_mock_template) return 'MOCK_TEMPLATE';
    if (gradeSource === 'sympy_a' && variant.sympy_verified) return 'A_SYMBOLIC';
    if (
      gradeSource === 'rule_b' &&
      variant.verification_level === 'B_RULE' &&
      variant.verification_status === 'passed'
    ) {
      return 'B_RULE';
    }
    // Unverified A-level or self-checked fallback strictly receives C-level weight
    return 'C_HUMAN_REVIEW';
  };

  const commitAttempt = (
    isCorrect: boolean,
    gradeSource: GradeSource,
    answerText = userAnswer,
    domainWarning: DomainWarning | null = null
  ) => {
    if (!activeVariant) return;
    const effectiveVerifyLevel = resolveAttemptVerificationLevel(activeVariant, gradeSource);
    const result = onRecordAttempt({
      problem_id: activeProblem.id,
      variant_id: activeVariant.id,
      tier: activeVariant.tier,
      user_answer: answerText,
      is_correct: isCorrect,
      grade_source: gradeSource,
      verification_level: effectiveVerifyLevel,
      domain_warning: domainWarning,
      hint_level_used: hintLevel,
      viewed_full_solution: viewedSolution,
      elapsed_seconds: elapsedSeconds,
    });

    setPendingGrade(null);
    setActiveDomainWarning(isCorrect ? domainWarning : null);

    if (result.notice) {
      setFeedbackBanner({ tone: 'warning', text: result.notice });
    } else if (isCorrect) {
      const capHint =
        effectiveVerifyLevel === 'C_HUMAN_REVIEW' || effectiveVerifyLevel === 'MOCK_TEMPLATE'
          ? '，纯自评/未验证模式最高封顶「待巩固」，不虚标已掌握'
          : '';
      const warningHint = domainWarning
        ? '，已附带定义域提醒（不计错题、不扣掌握度）'
        : '';
      setFeedbackBanner({
        tone: 'success',
        text: `已记录「做对」（${GRADE_SOURCE_LABELS[gradeSource]}，证据权重 ${result.attempt.evidence_weight}${warningHint}${capHint}）。复练周期已推进。`,
      });
    } else {
      setFeedbackBanner({
        tone: 'danger',
        text: `已记录「做错」（${GRADE_SOURCE_LABELS[gradeSource]}，负向证据权重 ${result.attempt.evidence_weight}），复练周期已重置至 1 天阶段，建议复盘错因后重练。`,
      });
    }
  };

  const handleGradeSubmit = async () => {
    if (!activeVariant) return;
    if (!userAnswer.trim()) {
      setFeedbackBanner({
        tone: 'warning',
        text: '请先输入你的作答表达式或结果，再提交判题。',
      });
      return;
    }

    setIsGrading(true);
    setFeedbackBanner(null);
    setActiveDomainWarning(null);

    try {
      const gradeRes = await gateway.execute<GradePayload, GradeResult>(
        'grade',
        {
          variant_id: activeVariant.id,
          knowledge_node_id: activeProblem.knowledge_node_id,
          verification_spec: activeVariant.verification_spec,
          symbols: activeVariant.verification_spec?.symbols,
          constraints: activeVariant.verification_spec?.constraints,
          domain: activeVariant.verification_spec?.domain,
          expected_answer: activeVariant.reference_answer,
          expected_answer_sympy: activeVariant.verification_spec?.expected_answer_sympy,
          user_answer: userAnswer,
        },
        {
          idempotency_key: `grade-${activeVariant.id}-${Date.now()}`,
          user_id: activeProblem.user_id,
        }
      );

      const sympyConnected =
        !gradeRes.degraded && gradeRes.provider_name === 'sympy_local_service';
      const gradeData = gradeRes.data;

      // Red line: when SymPy service is unreachable OR verdict is uncertain (or non-correct when SymPy unreachable on non-B),
      // NEVER falsely mark wrong -> enter self_checked_fallback comparison flow.
      const mustFallbackSelfCheck =
        !gradeData ||
        gradeData.verdict === 'uncertain' ||
        gradeData.fallback_self_check_required ||
        (!sympyConnected &&
          gradeData.verdict === 'incorrect' &&
          activeVariant.verification_level !== 'B_RULE');

      if (mustFallbackSelfCheck) {
        setPendingGrade({
          verdict: 'uncertain',
          grade_source: 'self_checked_fallback',
          feedback:
            !sympyConnected
              ? `SymPy 判题服务未连接或表达式等价性无法自动确认（uncertain），系统不判错。请对照参考步骤与结论后自评（grade_source=self_checked_fallback）。`
              : (gradeData?.feedback ??
                '表达式等价性无法确认（uncertain），系统不判错，请对照解析自评。'),
          submitted_answer: userAnswer.trim(),
          sympy_connected: sympyConnected,
          fallback_required: true,
        });
        return;
      }

      if (gradeData.verdict === 'correct') {
        const source: GradeSource = sympyConnected ? 'sympy_a' : gradeData.grade_source;
        commitAttempt(true, source, userAnswer, gradeData.domain_warning ?? null);
        return;
      }

      // Deterministic incorrect (SymPy connected or verified B-level numeric mismatch)
      const source: GradeSource = sympyConnected ? 'sympy_a' : gradeData.grade_source;
      commitAttempt(false, source, userAnswer);
    } finally {
      setIsGrading(false);
    }
  };

  const minSeconds = activeVariant ? getMinElapsedSeconds(activeVariant.tier) : 8;
  const isDisputed = activeVariant ? disputedVariantIds.includes(activeVariant.id) : false;

  return (
    <div className="page-stack">
      <div className="page-header-row">
        <div>
          <h1 className="page-title">COSMO Lab · 四级变式与复练实验室</h1>
          <p className="page-subtitle">
            接入 AiGateway 规则变式生成、A/B/C 三级真实状态验证徽章、保守判题（uncertain 不判错）与 1/3/7/14 复练闭环。
          </p>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setShowBadgeDemo((v) => !v)}
        >
          {showBadgeDemo ? '收起 A/B/C 验证规范说明' : '查看 A/B/C 验证规范说明'}
        </button>
      </div>

      {/* Mode Switcher: AiGateway Rule Generation vs Original Phase 1 Mock Template */}
      <div className="lab-mode-bar" data-testid="lab-mode-switcher">
        <div className="lab-mode-tabs" role="group" aria-label="变式来源切换">
          <button
            type="button"
            className={`btn btn-sm ${variantMode === 'rule_gateway' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setVariantMode('rule_gateway')}
            data-testid="lab-mode-rule"
          >
            规则生成·非AI模型（AiGateway）
          </button>
          <button
            type="button"
            className={`btn btn-sm ${variantMode === 'mock_template' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setVariantMode('mock_template')}
            data-testid="lab-mode-mock"
          >
            原模拟模板入口（模拟模板 · 未接 AI · 未经 SymPy 验证）
          </button>
        </div>
      </div>

      {/* Honest Banner matching active mode */}
      {variantMode === 'rule_gateway' ? (
        <div className="rule-mode-banner" role="note" data-testid="lab-rule-banner">
          <AlertTriangle size={18} />
          <div>
            <strong>规则生成·非AI模型（AiGateway 本地确定性变式 + 真实状态验算）</strong>
            <p>
              当前变式由本地参数化规则引擎生成，并非大模型实时出题。A 级题仅在 SymPy 服务真实返回 passed 时标注已验算；服务未连接时如实标注「验算服务未连接·未验证」，C 级题常驻人工复核提示。
            </p>
          </div>
        </div>
      ) : (
        <div className="c-level-banner" role="note" data-testid="lab-mock-banner">
          <AlertTriangle size={18} />
          <div>
            <strong>模拟模板 · 未接 AI · 未经 SymPy 验证（Phase 2 规划）</strong>
            <p>
              当前为保留的 Phase 1 本地静态模板入口，并非实时大模型出题，也未经过 SymPy 符号验算。所有自评记录按 C 级权重（0.6）计入掌握度，严格遵守“纯自评不可单独晋级已掌握”红线。
            </p>
          </div>
        </div>
      )}

      {showBadgeDemo && (
        <section className="panel badge-demo-panel">
          <div className="panel-header compact-header">
            <h2 className="panel-title">A / B / C 三级验证徽章规范（绝不虚标）</h2>
            <span className="chip chip-amber">当前每题徽章按真实服务返回状态展示</span>
          </div>
          <div className="badge-demo-grid">
            <div className="badge-demo-item">
              <VerificationBadge level="A_SYMBOLIC" isPreviewOnly />
              <p>仅当 SymPy 独立符号验算服务真实返回 passed 才显示；未连接时显示「验算服务未连接·未验证」。</p>
            </div>
            <div className="badge-demo-item">
              <VerificationBadge level="B_RULE" isPreviewOnly />
              <p>通过选项去重、数值容差、定义域/三角形/概率与参数抽样校验，非完全符号证明。</p>
            </div>
            <div className="badge-demo-item">
              <VerificationBadge level="C_HUMAN_REVIEW" isPreviewOnly />
              <p>开放/证明/兜底考点常驻「未经自动验算，请人工复核」提示条与疑似有误标记按钮。</p>
            </div>
          </div>
        </section>
      )}

      <div className="lab-layout">
        {/* Left: Problem selector & Review Progress */}
        <aside className="panel lab-sidebar">
          <div className="panel-header compact-header">
            <h2 className="panel-title">选择错题（{problems.length}）</h2>
          </div>

          <div className="problem-picker-list">
            {problems.map((p) => {
              const pNode = getKnowledgeNodeById(p.knowledge_node_id);
              const selected = p.id === activeProblem.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`picker-card ${selected ? 'picker-card-active' : ''}`}
                  onClick={() => onSelectProblem(p.id)}
                  data-testid={`lab-picker-${p.knowledge_node_id}`}
                >
                  <div className="chip-row">
                    <span className="chip chip-node">{pNode.name}</span>
                    <span className="chip chip-tier">{p.difficulty}</span>
                    {p.is_demo_seed && <span className="chip chip-seed">示例</span>}
                  </div>
                  <MathRenderer as="p" className="picker-stem" text={p.stem} />
                  <div className="picker-meta">
                    <span>复练 {p.review_stage}/4</span>
                    <span>
                      {p.last_attempt_correct === null
                        ? '未练'
                        : p.last_attempt_correct
                          ? '上次做对'
                          : '上次做错'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right: Active Variant Workspace */}
        <section className="panel lab-workspace">
          <div className="orig-problem-box">
            <div className="chip-row">
              <span className="chip chip-chapter">{node.chapter_name}</span>
              <span className="chip chip-node">{node.name}</span>
              {activeProblem.is_demo_seed && <span className="chip chip-seed">示例错题</span>}
            </div>
            <p className="orig-stem" data-testid="lab-orig-stem">
              原错题：<MathRenderer text={activeProblem.stem} />
            </p>
            <p className="muted-inline">
              原错因：{activeProblem.error_reason_category}{' '}
              {activeProblem.error_reason_detail ? `— ${activeProblem.error_reason_detail}` : ''}
            </p>
            <ReviewStageProgress
              stage={activeProblem.review_stage}
              nextReviewAt={activeProblem.next_review_at}
            />
            {nodeState && <KnowledgeStateSummary state={nodeState} />}
          </div>

          {/* L1-L4 Tier Tabs */}
          <div className="tier-tabs" role="tablist" aria-label="四级变式难度">
            {variants.map((v) => (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={activeTier === v.tier}
                className={`tier-tab ${activeTier === v.tier ? 'tier-tab-active' : ''}`}
                onClick={() => setActiveTier(v.tier)}
              >
                <span className="tier-code">{v.tier}</span>
                <span className="tier-name">
                  {v.tier === 'L1'
                    ? '基础巩固'
                    : v.tier === 'L2'
                      ? '同类强化'
                      : v.tier === 'L3'
                        ? '综合提升'
                        : '思维拓展'}
                </span>
              </button>
            ))}
          </div>

          {/* Active Variant Card */}
          {isLoadingVariants || !activeVariant ? (
            <div className="variant-card">
              <p className="muted-inline">正在通过 AiGateway 生成并核验变式...</p>
            </div>
          ) : (
            <div className="variant-card">
              <div className="variant-card-top">
                <div className="chip-row">
                  <VerificationBadge
                    level={activeVariant.verification_level}
                    status={activeVariant.verification_status}
                    sympyVerified={activeVariant.sympy_verified}
                  />
                  {!activeVariant.is_mock_template && (
                    <span className="chip chip-muted" data-testid="lab-origin-chip">
                      {activeVariant.origin_label}
                    </span>
                  )}
                </div>
                <div className="timer-pill" title={`防刷题建议最低思考时长：${minSeconds} 秒`}>
                  <Clock size={14} />
                  <span>
                    已用时 {elapsedSeconds}s
                    {elapsedSeconds < minSeconds
                      ? `（防刷题下限 ${minSeconds}s）`
                      : '（已达独立思考下限）'}
                  </span>
                </div>
              </div>

              {/* Level-specific honest status bar */}
              {activeVariant.verification_level === 'C_HUMAN_REVIEW' && (
                <div className="c-inline-notice c-level-permanent" data-testid="lab-c-level-notice">
                  <div className="c-level-notice-text">
                    <AlertTriangle size={15} />
                    <span>
                      <strong>未经自动验算，请人工复核：</strong>
                      本题属于 C 级模板/兜底考点，未经过 SymPy 或规则数学验算，请独立演算后对照解析逐项核查。
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => onDisputeVariant(activeVariant.id)}
                    disabled={isDisputed}
                    data-testid="lab-c-dispute-btn"
                  >
                    <Flag size={13} />
                    <span>{isDisputed ? '已标记疑似有误' : '标记疑似有误'}</span>
                  </button>
                </div>
              )}

              {activeVariant.verification_level === 'A_SYMBOLIC' && !activeVariant.sympy_verified && (
                <div className="c-inline-notice" data-testid="lab-a-unconnected-notice">
                  验算服务未连接·未验证：本地 SymPy 符号服务未连接，本题不显示「SymPy 表达式已验算」，请结合解析自行核对。
                </div>
              )}

              {activeVariant.verification_level === 'B_RULE' && (
                <div className="b-inline-notice" data-testid="lab-b-rule-notice">
                  B 级规则已核查（非完全符号证明）：通过 {activeVariant.verify_checks_passed} 项确定性规则/数值抽样校验。
                </div>
              )}

              {activeVariant.verification_level === 'MOCK_TEMPLATE' && (
                <div className="c-inline-notice">
                  模拟模板提示：本题为 Phase 1 本地模板占位内容，请独立演算后对照解析自行判断，切勿当作 SymPy 验算结论。
                </div>
              )}

              <h3 className="variant-title">{activeVariant.tier_label}</h3>
              <MathRenderer
                as="p"
                className="variant-stem"
                text={activeVariant.stem}
                data-testid="lab-variant-stem"
              />

              {/* Progressive Hints */}
              <div className="hint-bar">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setHintLevel((prev) => (prev < 1 ? 1 : prev))}
                  disabled={hintLevel >= 1}
                >
                  <Lightbulb size={15} />
                  <span>1 级思路提示（权重 ×0.7）</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setHintLevel(2)}
                  disabled={hintLevel >= 2}
                >
                  <HelpCircle size={15} />
                  <span>2 级关键步骤提示（权重 ×0.4）</span>
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setViewedSolution(true)}
                  disabled={viewedSolution}
                >
                  <Eye size={15} />
                  <span>
                    {viewedSolution ? '已查看完整参考解析（本次权重=0）' : '查看参考解析'}
                  </span>
                </button>
              </div>

              {hintLevel >= 1 && (
                <div className="hint-box">
                  <strong>提示 1：</strong>
                  <MathRenderer text={activeVariant.hint_step_1} />
                </div>
              )}
              {hintLevel >= 2 && (
                <div className="hint-box">
                  <strong>提示 2：</strong>
                  <MathRenderer text={activeVariant.hint_step_2} />
                </div>
              )}

              {/* Answer submission -> AiGateway grade */}
              <div className="field">
                <span className="field-label">你的作答 / 最终表达式</span>
                <textarea
                  className="input textarea"
                  rows={3}
                  placeholder="输入你的最终表达式或结果，点击「提交答案判题」（SymPy 未连接或 uncertain 时不判错，自动进入自评对照）"
                  value={userAnswer}
                  onChange={(e) => setUserAnswer(e.target.value)}
                  data-testid="lab-answer-input"
                />
                <div className="grade-submit-row">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleGradeSubmit}
                    disabled={isGrading}
                    data-testid="lab-grade-submit"
                  >
                    <Send size={14} />
                    <span>{isGrading ? '判题校验中...' : '提交答案判题'}</span>
                  </button>
                  <span className="muted-inline">
                    走 AiGateway grade 通道：无法确认等价时返回 uncertain（不判错），切自评对照
                  </span>
                </div>
              </div>

              {/* Uncertain / Self-check fallback comparison panel */}
              {pendingGrade && pendingGrade.fallback_required && (
                <div className="uncertain-panel" role="status" data-testid="lab-uncertain-panel">
                  <div className="chip-row">
                    <span className="chip chip-amber">判题结果：uncertain（未判错）</span>
                    <span className="chip chip-muted">
                      grade_source: {pendingGrade.grade_source}
                    </span>
                  </div>
                  <p className="uncertain-feedback">{pendingGrade.feedback}</p>
                  <div className="compare-grid">
                    <div className="compare-box">
                      <span className="compare-label">你提交的作答</span>
                      <MathRenderer as="p" text={pendingGrade.submitted_answer} />
                    </div>
                    <div className="compare-box compare-right">
                      <span className="compare-label">参考答案与解析步骤</span>
                      <MathRenderer as="p" text={activeVariant.reference_answer} />
                      <MathRenderer
                        as="p"
                        className="muted-inline"
                        text={activeVariant.solution_steps}
                      />
                    </div>
                  </div>
                  <div className="self-grade-row">
                    <button
                      type="button"
                      className="btn btn-success btn-sm"
                      onClick={() =>
                        commitAttempt(true, 'self_checked_fallback', pendingGrade.submitted_answer)
                      }
                      data-testid="lab-fallback-correct"
                    >
                      <CheckCircle2 size={15} />
                      <span>对照后自评：我做对了</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm"
                      onClick={() =>
                        commitAttempt(false, 'self_checked_fallback', pendingGrade.submitted_answer)
                      }
                      data-testid="lab-fallback-wrong"
                    >
                      <XCircle size={15} />
                      <span>对照后自评：做错了</span>
                    </button>
                  </div>
                </div>
              )}

              {viewedSolution && (
                <div className="solution-box">
                  <div className="solution-title">
                    参考步骤（{activeVariant.is_mock_template ? '本地模拟模板' : '规则生成模板'} · 请人工核对）
                  </div>
                  <MathRenderer
                    as="pre"
                    className="solution-pre"
                    text={activeVariant.solution_steps}
                  />
                  <div className="solution-answer">
                    <strong>参考结论：</strong>
                    <MathRenderer text={activeVariant.reference_answer} />
                  </div>
                </div>
              )}

              <div className="self-grade-row">
                <button
                  type="button"
                  className="btn btn-success"
                  onClick={() =>
                    commitAttempt(
                      true,
                      activeVariant.is_mock_template
                        ? 'self_checked_phase1'
                        : 'self_checked_fallback'
                    )
                  }
                  data-testid="lab-self-grade-correct"
                >
                  <CheckCircle2 size={16} />
                  <span>自评：我做对了</span>
                </button>
                <button
                  type="button"
                  className="btn btn-danger-outline"
                  onClick={() =>
                    commitAttempt(
                      false,
                      activeVariant.is_mock_template
                        ? 'self_checked_phase1'
                        : 'self_checked_fallback'
                    )
                  }
                >
                  <XCircle size={16} />
                  <span>自评：做错了 / 卡壳</span>
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => onDisputeVariant(activeVariant.id)}
                  disabled={isDisputed}
                  data-testid="lab-dispute-btn"
                >
                  <Flag size={14} />
                  <span>{isDisputed ? '已标记疑似有误' : '标记疑似有误'}</span>
                </button>
              </div>

              {/* Domain Warning Panel: visually distinct from incorrect (counts as correct + positive mastery) */}
              {activeDomainWarning && (
                <div
                  className="domain-warning-panel"
                  role="status"
                  data-testid="lab-domain-warning-banner"
                >
                  <div className="domain-warning-header">
                    <span className="chip chip-teal">
                      <CheckCircle2 size={13} />
                      <span>判题正确（含定义域提醒）</span>
                    </span>
                    <span className="chip chip-amber">
                      <AlertTriangle size={13} />
                      <span>{activeDomainWarning.type}</span>
                    </span>
                    <span className="chip chip-muted">不计错题 · 不扣掌握度</span>
                  </div>
                  <p className="domain-warning-message" data-testid="lab-domain-warning-message">
                    {activeDomainWarning.message}
                  </p>
                  {activeDomainWarning.lost_restrictions &&
                    activeDomainWarning.lost_restrictions.length > 0 && (
                      <div className="chip-row">
                        <span className="muted-inline">原式限制：</span>
                        {activeDomainWarning.lost_restrictions.map((item) => (
                          <span key={item} className="chip chip-amber">
                            {item}
                          </span>
                        ))}
                      </div>
                    )}
                </div>
              )}

              {feedbackBanner && (
                <div
                  className={`alert ${
                    feedbackBanner.tone === 'success'
                      ? 'alert-success'
                      : feedbackBanner.tone === 'warning'
                        ? 'alert-warning'
                        : 'alert-danger'
                  }`}
                  role="status"
                  data-testid="lab-feedback-banner"
                >
                  <span>{feedbackBanner.text}</span>
                </div>
              )}
            </div>
          )}

          {/* Attempt History for This Problem */}
          <div className="attempt-history">
            <h3 className="section-subtitle" data-testid="lab-attempt-count">
              本题练习记录（{problemAttempts.length}）
            </h3>
            {problemAttempts.length === 0 ? (
              <p className="muted-inline">暂无练习记录。完成上方变式并提交判题或自评后会记录于此。</p>
            ) : (
              <div className="attempt-list">
                {problemAttempts.slice(0, 8).map((att) => (
                  <div key={att.id} className="attempt-row" data-testid="lab-attempt-row">
                    <span className={`chip ${att.is_correct ? 'chip-teal' : 'chip-danger'}`}>
                      {att.is_correct ? '做对' : '做错'}
                    </span>
                    {att.domain_warning && (
                      <span
                        className="chip chip-amber"
                        data-testid="lab-attempt-domain-warning"
                        title={att.domain_warning.message}
                      >
                        定义域提醒
                      </span>
                    )}
                    <span className="chip chip-tier">{att.tier}</span>
                    <span className="chip chip-muted">{att.grade_source}</span>
                    <span className="muted-inline">用时 {att.elapsed_seconds}s</span>
                    <span className="muted-inline">权重 {att.evidence_weight}</span>
                    {att.viewed_full_solution && <span className="chip chip-amber">看过解析</span>}
                    {att.suspicious_fast && <span className="chip chip-amber">极短时长拦截</span>}
                    <span className="attempt-time">
                      {new Date(att.created_at).toLocaleString('zh-CN')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
