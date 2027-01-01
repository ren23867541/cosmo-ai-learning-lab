import React, { useMemo } from 'react';
import { ArrowRight, CalendarClock, PlusCircle, ShieldCheck } from 'lucide-react';
import { getKnowledgeNodeById } from '../data/taxonomy';
import { computeCoverageAudit } from '../lib/aiEngine';
import { MasteryBadge, ReviewStageProgress } from '../components/Badges';
import { MathRenderer } from '../components/MathRenderer';
import type { UserKnowledgeState, WrongProblem } from '../types/domain';

interface HomePageProps {
  dueProblems: WrongProblem[];
  totalProblemCount: number;
  knowledgeStates: Record<string, UserKnowledgeState>;
  isDemoMode: boolean;
  onGoCore: () => void;
  onPracticeInLab: (problemId: string) => void;
  onGoKnowledge: () => void;
}

export const HomePage: React.FC<HomePageProps> = ({
  dueProblems,
  totalProblemCount,
  knowledgeStates,
  isDemoMode,
  onGoCore,
  onPracticeInLab,
  onGoKnowledge,
}) => {
  const coverageAudit = useMemo(() => computeCoverageAudit(), []);

  return (
    <div className="page-stack">
      <section className="hero-strip">
        <div className="hero-copy">
          <div className="eyebrow-row">
            <span className="eyebrow-pill">今日待复练</span>
            <span className="eyebrow-muted">
              {isDemoMode ? '本地演示模式 · localStorage' : 'Supabase 已配置'}
            </span>
          </div>
          <h1 className="page-title">专注发现漏洞、纠正错因、验证掌握</h1>
          <p className="page-subtitle">
            Phase 1 聚焦 Core / Lab / Knowledge 三核心闭环与数据底座；Dashboard 驾驶舱、Knowledge Map 与 Analytics 按修订方案后置至 Phase 3。
          </p>
        </div>
        <div className="hero-actions">
          <button type="button" className="btn btn-primary" onClick={onGoCore} data-testid="home-go-core">
            <PlusCircle size={17} />
            <span>+ 录新题进 Core</span>
          </button>
          <button type="button" className="btn btn-secondary" onClick={onGoKnowledge}>
            <span>查看全部错题档案 ({totalProblemCount})</span>
          </button>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              <CalendarClock size={18} />
              <span>今日到期复练清单（最多 5 条）</span>
            </h2>
            <p className="panel-desc">
              仅按真实时间戳 next_review_at ≤ 当前时间 筛选到期错题，无预测性推荐文案。
            </p>
          </div>
          <span className="count-pill">{dueProblems.length} / 5 条到期</span>
        </div>

        {dueProblems.length === 0 ? (
          <div className="empty-state">
            <p className="empty-title">当前没有已到期的复练错题</p>
            <p className="empty-desc">
              你可以前往 Core 录入新的高中数学错题，或在 Knowledge 档案中选择任意题目进入 Lab 进行变式练习。
            </p>
            <div className="empty-actions">
              <button type="button" className="btn btn-primary" onClick={onGoCore} data-testid="home-go-core">
                去 Core 录新题
              </button>
              <button type="button" className="btn btn-ghost" onClick={onGoKnowledge}>
                打开错题档案
              </button>
            </div>
          </div>
        ) : (
          <div className="due-list">
            {dueProblems.map((problem) => {
              const node = getKnowledgeNodeById(problem.knowledge_node_id);
              const state = knowledgeStates[problem.knowledge_node_id];
              const lastResultLabel =
                problem.last_attempt_correct === null
                  ? '尚未在 Lab 练习'
                  : problem.last_attempt_correct
                    ? '上次自评：做对'
                    : '上次自评：做错';

              return (
                <article key={problem.id} className="due-card">
                  <div className="due-card-main">
                    <div className="chip-row">
                      <span className="chip chip-chapter">{node.chapter_name}</span>
                      <span className="chip chip-node">{node.name}</span>
                      <span className="chip chip-tier">{problem.difficulty}</span>
                      {problem.is_demo_seed && <span className="chip chip-seed">示例 · 可删除</span>}
                      {state && (
                        <MasteryBadge
                          status={state.status}
                          reliability={state.reliability}
                          compact
                        />
                      )}
                    </div>
                    <MathRenderer as="p" className="due-stem" text={problem.stem} />
                    <div className="due-meta">
                      <span className={problem.last_attempt_correct === false ? 'text-danger' : 'muted-inline'}>
                        {lastResultLabel}
                      </span>
                      <span className="dot-sep">·</span>
                      <span className="muted-inline">错因：{problem.error_reason_category}</span>
                    </div>
                    <ReviewStageProgress
                      stage={problem.review_stage}
                      nextReviewAt={problem.next_review_at}
                    />
                  </div>
                  <div className="due-card-action">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => onPracticeInLab(problem.id)}
                    >
                      <span>去 Lab 复练</span>
                      <ArrowRight size={15} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="honesty-footer-card" data-testid="home-coverage-disclosure">
        <ShieldCheck size={18} className="text-accent" />
        <div>
          <strong>边界与覆盖率诚实声明（本地规则·非 AI）：</strong>
          <span>
            {coverageAudit.honest_disclosure_summary}
            全部变式均为本地规则模板生成，非 AI 模型出题；SymPy 本地符号验算仅在本地服务连接时生效，OCR 与外部大模型尚未接入、界面如实标注降级来源。
          </span>
        </div>
      </section>
    </div>
  );
};
