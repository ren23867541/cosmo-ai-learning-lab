import React from 'react';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import { MASTERY_STATUS_META, RELIABILITY_META } from '../lib/mastery';
import { REVIEW_INTERVAL_DAYS } from '../data/taxonomy';
import type {
  MasteryStatus,
  OcrStatus,
  ReliabilityLevel,
  UserKnowledgeState,
  VerificationLevel,
  VerificationStatus,
} from '../types/domain';

export const MasteryBadge: React.FC<{
  status: MasteryStatus;
  reliability?: ReliabilityLevel;
  capped?: boolean;
  compact?: boolean;
}> = ({ status, reliability, capped = false, compact = false }) => {
  const meta = MASTERY_STATUS_META[status];
  return (
    <span className={`badge badge-mastery-${meta.tone}`} title={reliability ? RELIABILITY_META[reliability].hint : undefined}>
      <span className="badge-dot" />
      {meta.label}
      {!compact && reliability && status !== 'unassessed' && (
        <span className="badge-sub">· {RELIABILITY_META[reliability].label}</span>
      )}
      {!compact && capped && <span className="badge-sub">· 纯自评封顶</span>}
    </span>
  );
};

export const KnowledgeStateSummary: React.FC<{ state: UserKnowledgeState }> = ({ state }) => {
  const showPercent = state.reliability !== 'insufficient' && state.status !== 'unassessed';
  const pct = Math.round(state.point_estimate * 100);
  const lowPct = Math.round(state.lower_bound * 100);

  return (
    <div className="state-meta-row">
      <MasteryBadge
        status={state.status}
        reliability={state.reliability}
        capped={state.capped_by_self_assessment}
      />
      {showPercent ? (
        <span className="muted-inline">
          参考掌握度 {pct}%（保守下界 {lowPct}% · 有效题数 {state.effective_sample_count} · 跨日 {state.distinct_success_days} 天）
        </span>
      ) : (
        <span className="muted-inline">
          有效独立题数 {state.effective_sample_count}/3 · 满足样本与跨日门槛后显示掌握度参考值
        </span>
      )}
    </div>
  );
};

export const VerificationBadge: React.FC<{
  level: VerificationLevel;
  status?: VerificationStatus;
  sympyVerified?: boolean;
  isPreviewOnly?: boolean;
}> = ({ level, status, sympyVerified = false, isPreviewOnly = false }) => {
  if (level === 'A_SYMBOLIC') {
    if (isPreviewOnly) {
      return (
        <span className="verify-badge verify-a verify-preview">
          <CheckCircle2 size={14} />
          <span>A 级 · SymPy 表达式已验算（仅 SymPy 服务返回 passed 时显示）</span>
        </span>
      );
    }
    if (status === 'passed' && sympyVerified) {
      return (
        <span className="verify-badge verify-a" data-testid="verify-badge-a-passed">
          <CheckCircle2 size={14} />
          <span>A 级 · SymPy 表达式已验算</span>
        </span>
      );
    }
    return (
      <span className="verify-badge verify-unconnected" data-testid="verify-badge-a-unconnected">
        <ShieldAlert size={14} />
        <span>A 级 · 验算服务未连接·未验证</span>
      </span>
    );
  }
  if (level === 'B_RULE') {
    if (status === 'failed') {
      return (
        <span className="verify-badge verify-failed" data-testid="verify-badge-b-failed">
          <AlertTriangle size={14} />
          <span>B 级 · 规则核查未通过</span>
        </span>
      );
    }
    return (
      <span
        className={`verify-badge verify-b ${isPreviewOnly ? 'verify-preview' : ''}`}
        data-testid={isPreviewOnly ? undefined : 'verify-badge-b-passed'}
      >
        <Info size={14} />
        <span>
          B 级 · 规则已核查（非完全符号证明）{isPreviewOnly ? '（规范预览）' : ''}
        </span>
      </span>
    );
  }
  if (level === 'C_HUMAN_REVIEW') {
    return (
      <span className="verify-badge verify-c" data-testid={isPreviewOnly ? undefined : 'verify-badge-c'}>
        <AlertTriangle size={14} />
        <span>C 级 · 未经自动验算，请人工复核</span>
      </span>
    );
  }
  return (
    <span className="verify-badge verify-mock" data-testid="verify-badge-mock">
      <ShieldAlert size={14} />
      <span>模拟模板 · 未接 AI · 未经 SymPy 验证（Phase 2 规划）</span>
    </span>
  );
};

export const OcrStatusBadge: React.FC<{ status: OcrStatus }> = ({ status }) => {
  if (status === 'user_confirmed') {
    return (
      <span className="chip chip-teal" data-testid="ocr-status-badge-confirmed">
        用户已确认
      </span>
    );
  }
  if (status === 'ocr_failed') {
    return <span className="chip chip-amber">OCR 降级手动录入</span>;
  }
  if (status === 'ocr_pending') {
    return <span className="chip chip-amber">待人工核对</span>;
  }
  return (
    <span className="chip chip-muted" data-testid="ocr-status-badge-manual">
      手动录入
    </span>
  );
};

export const ErrorReasonSourceBadge: React.FC<{
  source: 'user_edited' | 'ai_inferred';
}> = ({ source }) => {
  if (source === 'ai_inferred') {
    return (
      <span className="chip chip-node" data-testid="error-source-rule">
        本地规则诊断·非AI
      </span>
    );
  }
  return (
    <span className="chip chip-muted" data-testid="error-source-user">
      用户已编辑
    </span>
  );
};

export const ReviewStageProgress: React.FC<{
  stage: number;
  nextReviewAt: string | null;
}> = ({ stage, nextReviewAt }) => {
  const dueText = nextReviewAt
    ? new Date(nextReviewAt).getTime() <= Date.now()
      ? '已到期可复练'
      : `下次复练：${new Date(nextReviewAt).toLocaleDateString('zh-CN')}`
    : '待安排';

  return (
    <div className="review-stage-wrap">
      <div className="review-stage-pills" aria-label={`复练进度 ${stage} / 4`}>
        {REVIEW_INTERVAL_DAYS.map((day, index) => {
          const done = index < stage;
          const current = index === stage;
          return (
            <span
              key={day}
              className={`stage-pill ${done ? 'stage-done' : current ? 'stage-current' : ''}`}
            >
              {day}天
            </span>
          );
        })}
      </div>
      <span className="review-stage-note">
        阶段 {stage}/4 · {dueText}
      </span>
    </div>
  );
};
