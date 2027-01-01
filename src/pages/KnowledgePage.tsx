import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Edit3,
  FileText,
  ImageOff,
  Network,
  Play,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { PROBLEM_LINK_ROLE_META } from '../data/knowledgeGraph';
import {
  ERROR_REASON_CATEGORIES,
  getKnowledgeNodeById,
  getNodesByChapter,
  KNOWLEDGE_CHAPTERS,
  KNOWLEDGE_NODES,
} from '../data/taxonomy';
import {
  getExtraLinksForProblem,
  type CreateRelationInput,
  type LinkProblemInput,
} from '../lib/knowledgeGraph';
import {
  computeKnowledgeSummaryFacts,
  exportStoreToJson,
  exportStoreToMarkdown,
  filterProblems,
  parseImportJson,
  type ImportPreviewResult,
} from '../lib/storage';
import { RELIABILITY_META } from '../lib/mastery';
import type { WrongProblemPatch } from '../lib/dataLayer';
import {
  ErrorReasonSourceBadge,
  KnowledgeStateSummary,
  MasteryBadge,
  OcrStatusBadge,
  ReviewStageProgress,
} from '../components/Badges';
import { KnowledgeGraphPanel } from '../components/KnowledgeGraphPanel';
import { MathRenderer } from '../components/MathRenderer';
import type {
  CosmoStoreData,
  DifficultyTier,
  ErrorReasonCategory,
  KnowledgeGraphSnapshot,
  MasteryStatus,
  UserKnowledgeState,
  WrongProblem,
} from '../types/domain';

interface KnowledgePageProps {
  store: CosmoStoreData;
  knowledgeStates: Record<string, UserKnowledgeState>;
  graphSnapshot: KnowledgeGraphSnapshot;
  selectedGraphNodeId: string;
  focusedProblemId: string | null;
  onSelectGraphNode: (nodeId: string) => void;
  onAddRelation: (input: CreateRelationInput) => void;
  onRemoveRelation: (relationId: string) => void;
  onLinkProblem: (input: LinkProblemInput) => void;
  onUnlinkProblem: (linkId: string) => void;
  onRecordNewForNode: (nodeId: string) => void;
  onPracticeInLab: (problemId: string) => void;
  onUpdateProblem: (problemId: string, patch: WrongProblemPatch) => void;
  onDeleteProblem: (problemId: string) => void;
  onDeleteProblemImage: (problemId: string) => void;
  onImportConfirm: (preview: ImportPreviewResult) => void;
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export const KnowledgePage: React.FC<KnowledgePageProps> = ({
  store,
  knowledgeStates,
  graphSnapshot,
  selectedGraphNodeId,
  focusedProblemId,
  onSelectGraphNode,
  onAddRelation,
  onRemoveRelation,
  onLinkProblem,
  onUnlinkProblem,
  onRecordNewForNode,
  onPracticeInLab,
  onUpdateProblem,
  onDeleteProblem,
  onDeleteProblemImage,
  onImportConfirm,
}) => {
  const [query, setQuery] = useState('');
  const [chapterId, setChapterId] = useState<string>('all');
  const [knowledgeNodeId, setKnowledgeNodeId] = useState<string>('all');
  const [masteryStatus, setMasteryStatus] = useState<MasteryStatus | 'all'>('all');
  const [expandedProblemId, setExpandedProblemId] = useState<string | null>(focusedProblemId);
  const [editingProblem, setEditingProblem] = useState<WrongProblem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WrongProblem | null>(null);
  const [importPreview, setImportPreview] = useState<ImportPreviewResult | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [treeOpenMobile, setTreeOpenMobile] = useState(false);

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const graphAnchorRef = useRef<HTMLDivElement | null>(null);

  const handleLocateNodeOnGraph = (nodeId: string) => {
    onSelectGraphNode(nodeId);
    graphAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const facts = useMemo(
    () => computeKnowledgeSummaryFacts(store.wrong_problems, store.attempts),
    [store.wrong_problems, store.attempts]
  );

  const filteredProblems = useMemo(
    () =>
      filterProblems(
        store.wrong_problems,
        knowledgeStates,
        {
          query,
          chapterId,
          knowledgeNodeId,
          masteryStatus,
        },
        store.problem_knowledge_links ?? []
      ),
    [
      store.wrong_problems,
      store.problem_knowledge_links,
      knowledgeStates,
      query,
      chapterId,
      knowledgeNodeId,
      masteryStatus,
    ]
  );

  const problemCountByNode = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of store.wrong_problems) {
      counts[p.knowledge_node_id] = (counts[p.knowledge_node_id] ?? 0) + 1;
    }
    return counts;
  }, [store.wrong_problems]);

  // Pure local aggregation of weak nodes (status: learning / consolidating) + chapter siblings
  const weakNodes = useMemo(() => {
    return KNOWLEDGE_NODES.map((node) => {
      const state = knowledgeStates[node.id];
      const problemsForNode = store.wrong_problems.filter(
        (p) => p.knowledge_node_id === node.id
      );
      const relatedSiblings = getNodesByChapter(node.chapter_id).filter(
        (sibling) => sibling.id !== node.id
      );
      return {
        node,
        state,
        problemCount: problemsForNode.length,
        firstProblemId: problemsForNode[0]?.id ?? null,
        relatedSiblings,
      };
    })
      .filter(
        (item) =>
          item.state &&
          (item.state.status === 'learning' || item.state.status === 'consolidating')
      )
      .sort((a, b) => {
        const rankA = a.state.status === 'learning' ? 0 : 1;
        const rankB = b.state.status === 'learning' ? 0 : 1;
        if (rankA !== rankB) return rankA - rankB;
        if (a.state.point_estimate !== b.state.point_estimate) {
          return a.state.point_estimate - b.state.point_estimate;
        }
        return b.problemCount - a.problemCount;
      });
  }, [knowledgeStates, store.wrong_problems]);

  const handleExportJson = () => {
    const content = exportStoreToJson(store);
    triggerDownload(`cosmo-3-backup-${new Date().toISOString().slice(0, 10)}.json`, content, 'application/json');
    setStatusMessage('已导出 JSON 备份文件（与 Supabase Schema 字段对齐）。');
  };

  const handleExportMarkdown = () => {
    const content = exportStoreToMarkdown(store);
    triggerDownload(`cosmo-3-notes-${new Date().toISOString().slice(0, 10)}.md`, content, 'text/markdown');
    setStatusMessage('已导出 Markdown 错题本文件。');
  };

  const handleImportFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const preview = parseImportJson(reader.result, store);
        setImportPreview(preview);
      }
    };
    reader.readAsText(file);
    if (importInputRef.current) {
      importInputRef.current.value = '';
    }
  };

  const handleConfirmImport = () => {
    if (!importPreview || !importPreview.valid) return;
    onImportConfirm(importPreview);
    setStatusMessage(
      `增量导入完成：新增 ${importPreview.newProblemCount} 道错题，跳过 ${importPreview.duplicateProblemCount} 道重复 ID。`
    );
    setImportPreview(null);
  };

  const handleSaveEdit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingProblem) return;
    onUpdateProblem(editingProblem.id, {
      knowledge_node_id: editingProblem.knowledge_node_id,
      stem: editingProblem.stem,
      my_answer: editingProblem.my_answer,
      correct_answer: editingProblem.correct_answer,
      error_reason_category: editingProblem.error_reason_category,
      error_reason_detail: editingProblem.error_reason_detail,
      error_reason_source: 'user_edited',
      difficulty: editingProblem.difficulty,
    });
    setStatusMessage('错题档案修改已保存。');
    setEditingProblem(null);
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    onDeleteProblem(deleteTarget.id);
    if (expandedProblemId === deleteTarget.id) {
      setExpandedProblemId(null);
    }
    setStatusMessage('已永久删除该错题及关联本地练习记录。');
    setDeleteTarget(null);
  };

  return (
    <div className="page-stack">
      <div className="page-header-row">
        <div>
          <h1 className="page-title">Knowledge · 知识图谱与错题档案</h1>
          <p className="page-subtitle">
            融合 ECharts 交互知识图谱（节点关系、实时掌握度、多考点错题关联）与结构化错题档案，支持本地持久化及云端 Supabase Schema 对齐。
          </p>
        </div>
        <div className="header-btn-group">
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleExportJson}>
            <Download size={15} />
            <span>导出 JSON</span>
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleExportMarkdown}>
            <FileText size={15} />
            <span>导出 MD</span>
          </button>
          <label className="btn btn-secondary btn-sm upload-trigger">
            <Upload size={15} />
            <span>导入 JSON</span>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportFile}
              hidden
            />
          </label>
        </div>
      </div>

      {/* Top 3 Factual Counters (Ch. 1.1: strictly 3 basic facts, no predictive copy) */}
      <section className="facts-grid" aria-label="基础事实统计">
        <div className="fact-card">
          <span className="fact-label">累计录入错题数</span>
          <strong className="fact-value">{facts.totalProblems}</strong>
          <span className="fact-note">含本地示例与自录错题</span>
        </div>
        <div className="fact-card">
          <span className="fact-label">近 7 天独立练习变式数</span>
          <strong className="fact-value">{facts.recent7dIndependentAttempts}</strong>
          <span className="fact-note">已剔除看解析与极短时长记录</span>
        </div>
        <div className="fact-card">
          <span className="fact-label">待巩固 / 已掌握考点数</span>
          <strong className="fact-value">
            {facts.consolidatingOrMasteredNodes} <span className="fact-denom">/ {KNOWLEDGE_NODES.length}</span>
          </strong>
          <span className="fact-note">须满足样本与跨日门槛</span>
        </div>
      </section>

      {/* Interactive ECharts Knowledge Graph (Cloud-Ready: Nodes, Relations, Mastery, Wrong Problem Linking) */}
      <div ref={graphAnchorRef}>
        <KnowledgeGraphPanel
          snapshot={graphSnapshot}
          problems={store.wrong_problems}
          knowledgeStates={knowledgeStates}
          selectedNodeId={selectedGraphNodeId}
          onSelectNode={onSelectGraphNode}
          onAddRelation={onAddRelation}
          onRemoveRelation={onRemoveRelation}
          onLinkProblem={onLinkProblem}
          onUnlinkProblem={onUnlinkProblem}
          onFilterArchiveByNode={(nextChapterId, nextNodeId) => {
            setChapterId(nextChapterId);
            setKnowledgeNodeId(nextNodeId);
          }}
          onPracticeInLab={onPracticeInLab}
          onRecordNewForNode={onRecordNewForNode}
        />
      </div>

      {/* Weak Nodes & Chapter Correlation (Pure local mastery statistics, no AI claims) */}
      <section className="panel weak-analysis-panel" data-testid="knowledge-weak-analysis">
        <div className="panel-header compact-header">
          <div>
            <h2 className="panel-title">考点关联与薄弱点分析</h2>
            <p className="panel-desc">
              基于现有 mastery 规则状态实时汇总「学习中 / 待巩固」考点及同章关联节点（纯本地统计，不含任何 AI 推断或提分预测）。
            </p>
          </div>
          <span className="chip chip-muted" data-testid="knowledge-local-stats-badge">
            纯本地统计 · 非AI分析
          </span>
        </div>

        {weakNodes.length === 0 ? (
          <p className="muted-inline">
            当前暂无处于「学习中」或「待巩固」状态的薄弱考点（录入错题或完成练习后会自动汇总）。
          </p>
        ) : (
          <div className="weak-node-grid">
            {weakNodes.map(({ node, state, problemCount, firstProblemId, relatedSiblings }) => {
              const relMeta = RELIABILITY_META[state.reliability];
              return (
                <article
                  key={node.id}
                  className="weak-node-card"
                  data-testid={`weak-node-${node.id}`}
                >
                  <div className="weak-node-top">
                    <div className="chip-row">
                      <span className="chip chip-chapter">{node.chapter_name}</span>
                      <MasteryBadge
                        status={state.status}
                        reliability={state.reliability}
                        capped={state.capped_by_self_assessment}
                      />
                    </div>
                    <strong className="weak-node-title">{node.name}</strong>
                  </div>

                  <p className="weak-node-reliability">
                    <strong>可靠性说明（{relMeta.label}）：</strong>
                    {relMeta.hint}（有效题数 {state.effective_sample_count} · 跨日 {state.distinct_success_days} 天 · 关联错题 {problemCount} 道）
                  </p>

                  {relatedSiblings.length > 0 && (
                    <div className="weak-node-siblings">
                      <span className="muted-inline">同章关联考点：</span>
                      <div className="chip-row">
                        {relatedSiblings.slice(0, 3).map((sib) => (
                          <button
                            key={sib.id}
                            type="button"
                            className="chip chip-muted weak-sibling-btn"
                            onClick={() => {
                              setChapterId(sib.chapter_id);
                              setKnowledgeNodeId(sib.id);
                            }}
                          >
                            {sib.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="weak-node-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => {
                        setChapterId(node.chapter_id);
                        setKnowledgeNodeId(node.id);
                      }}
                    >
                      筛选该考点错题（{problemCount}）
                    </button>
                    {firstProblemId && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-xs"
                        onClick={() => onPracticeInLab(firstProblemId)}
                      >
                        <Play size={12} />
                        <span>去 Lab 巩固</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {statusMessage && (
        <div className="alert alert-success" role="status">
          <span>{statusMessage}</span>
        </div>
      )}

      {/* JSON Import Preview Card */}
      {importPreview && (
        <section className="panel import-preview-panel">
          <div className="panel-header compact-header">
            <h2 className="panel-title">JSON 增量导入预览（零静默覆盖）</h2>
          </div>
          {!importPreview.valid ? (
            <div className="alert alert-danger">
              <span>{importPreview.error}</span>
            </div>
          ) : (
            <div className="import-preview-body">
              <div className="chip-row" style={{ marginBottom: 8 }}>
                <span className="chip chip-node">
                  识别格式：
                  {importPreview.sourceFormat === 'cosmo-v2'
                    ? 'COSMO 2.0（自动兼容迁移）'
                    : importPreview.sourceFormat === 'wrong-problem-v1'
                      ? 'COSMO 1.0 旧版（wrong-problem-v1 自动迁移）'
                      : 'COSMO 3.0 标准备份'}
                </span>
              </div>
              <p>
                检测到 <strong>{importPreview.incomingProblems.length}</strong> 道错题与{' '}
                <strong>{importPreview.incomingAttempts.length}</strong> 条练习记录：将新增{' '}
                <strong className="text-teal">{importPreview.newProblemCount}</strong> 道，跳过已存在 ID{' '}
                <strong>{importPreview.duplicateProblemCount}</strong> 道。
              </p>
              {importPreview.warnings && importPreview.warnings.length > 0 && (
                <div className="alert alert-warning" style={{ marginTop: 8 }}>
                  <div>
                    <strong>迁移提示（{importPreview.warnings.length} 条）：</strong>
                    <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
                      {importPreview.warnings.slice(0, 5).map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
              <div className="form-actions">
                <button type="button" className="btn btn-primary btn-sm" onClick={handleConfirmImport}>
                  确认增量导入
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setImportPreview(null)}
                >
                  取消
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      <div className="knowledge-layout">
        {/* Left: Taxonomy Filter Tree */}
        <aside className="panel taxonomy-sidebar">
          <div className="panel-header compact-header">
            <h2 className="panel-title">知识点筛选树（16+1）</h2>
            <button
              type="button"
              className="btn btn-ghost btn-xs mobile-only-inline"
              onClick={() => setTreeOpenMobile((v) => !v)}
            >
              {treeOpenMobile ? '收起' : '展开'}
            </button>
          </div>

          <div className={`taxonomy-tree ${treeOpenMobile ? 'tree-mobile-open' : ''}`}>
            <button
              type="button"
              className={`tree-all-btn ${chapterId === 'all' && knowledgeNodeId === 'all' ? 'tree-active' : ''}`}
              onClick={() => {
                setChapterId('all');
                setKnowledgeNodeId('all');
              }}
            >
              <span>全部高中数学考点</span>
              <span className="tree-count">{store.wrong_problems.length}</span>
            </button>

            {KNOWLEDGE_CHAPTERS.map((ch) => {
              const nodes = getNodesByChapter(ch.id);
              const chapterCount = nodes.reduce((acc, n) => acc + (problemCountByNode[n.id] ?? 0), 0);
              const isChapterSelected = chapterId === ch.id && knowledgeNodeId === 'all';
              return (
                <div key={ch.id} className="tree-chapter">
                  <button
                    type="button"
                    className={`tree-chapter-btn ${isChapterSelected ? 'tree-active' : ''}`}
                    onClick={() => {
                      setChapterId(ch.id);
                      setKnowledgeNodeId('all');
                    }}
                  >
                    <span className="tree-chapter-title">{ch.shortName}</span>
                    <span className="tree-count">{chapterCount}</span>
                  </button>
                  <div className="tree-node-list">
                    {nodes.map((node) => {
                      const st = knowledgeStates[node.id];
                      const active = knowledgeNodeId === node.id;
                      return (
                        <button
                          key={node.id}
                          type="button"
                          className={`tree-node-btn ${active ? 'tree-active' : ''}`}
                          onClick={() => {
                            setChapterId(ch.id);
                            setKnowledgeNodeId(node.id);
                          }}
                        >
                          <div className="tree-node-top">
                            <span className="tree-node-name">{node.name}</span>
                            <span className="tree-count">{problemCountByNode[node.id] ?? 0}</span>
                          </div>
                          {st && <MasteryBadge status={st.status} compact />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Right: Filter Bar + Archive List */}
        <section className="knowledge-main">
          <div className="panel filter-bar-panel">
            <div className="search-wrap">
              <Search size={16} className="search-icon" />
              <input
                type="search"
                className="input search-input"
                placeholder="搜索题面、错因、考点名称..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                data-testid="knowledge-search-input"
              />
            </div>

            <div className="filter-selects">
              <select
                className="input input-sm"
                aria-label="按掌握状态筛选"
                value={masteryStatus}
                onChange={(e) => setMasteryStatus(e.target.value as MasteryStatus | 'all')}
              >
                <option value="all">全部掌握状态</option>
                <option value="unassessed">未评估</option>
                <option value="learning">学习中</option>
                <option value="consolidating">待巩固</option>
                <option value="mastered">已掌握</option>
              </select>

              {(query || chapterId !== 'all' || knowledgeNodeId !== 'all' || masteryStatus !== 'all') && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setQuery('');
                    setChapterId('all');
                    setKnowledgeNodeId('all');
                    setMasteryStatus('all');
                  }}
                >
                  重置筛选
                </button>
              )}
            </div>
          </div>

          <div className="archive-list">
            {filteredProblems.length === 0 ? (
              <div className="panel empty-state">
                <p className="empty-title">没有匹配当前筛选条件的错题</p>
                <p className="empty-desc">尝试清空搜索词或切换知识点/掌握状态筛选条件。</p>
              </div>
            ) : (
              filteredProblems.map((problem) => {
                const node = getKnowledgeNodeById(problem.knowledge_node_id);
                const state = knowledgeStates[problem.knowledge_node_id];
                const isExpanded = expandedProblemId === problem.id;
                const relatedAttempts = store.attempts.filter((a) => a.problem_id === problem.id);
                const extraLinks = getExtraLinksForProblem(
                  problem.id,
                  store.problem_knowledge_links ?? [],
                  problem.knowledge_node_id
                );

                return (
                  <article key={problem.id} className="panel archive-card" data-testid="knowledge-archive-card">
                    <div className="archive-card-head">
                      <button
                        type="button"
                        className="archive-expand-btn"
                        onClick={() => setExpandedProblemId(isExpanded ? null : problem.id)}
                        aria-expanded={isExpanded}
                        data-testid="knowledge-card-expand"
                      >
                        {isExpanded ? <ChevronDown size={17} /> : <ChevronRight size={17} />}
                        <div className="archive-head-content">
                          <div className="chip-row">
                            <span className="chip chip-chapter">{node.chapter_name}</span>
                            <span className="chip chip-node">{node.name}</span>
                            <span className="chip chip-tier">{problem.difficulty}</span>
                            {problem.is_demo_seed && <span className="chip chip-seed">示例 · 可删除</span>}
                            {state && <MasteryBadge status={state.status} compact />}
                          </div>
                          <MathRenderer
                            as="p"
                            className="archive-stem"
                            text={problem.stem}
                            data-testid="knowledge-card-stem"
                          />
                          {extraLinks.length > 0 && (
                            <div className="kg-archive-link-row">
                              {extraLinks.map((lnk) => {
                                const linkedNode = getKnowledgeNodeById(lnk.knowledge_node_id);
                                return (
                                  <span
                                    key={lnk.id}
                                    role="button"
                                    tabIndex={0}
                                    className={`chip kg-role-chip kg-role-${lnk.link_role} kg-jump-chip`}
                                    title={`在知识图谱中定位「${linkedNode.name}」`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleLocateNodeOnGraph(lnk.knowledge_node_id);
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        handleLocateNodeOnGraph(lnk.knowledge_node_id);
                                      }
                                    }}
                                  >
                                    {PROBLEM_LINK_ROLE_META[lnk.link_role].shortLabel}：{linkedNode.name}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </button>

                      <div className="archive-quick-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-xs"
                          onClick={() => onPracticeInLab(problem.id)}
                          data-testid="knowledge-practice-btn"
                        >
                          <Play size={13} />
                          <span>Lab 复练</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs"
                          onClick={() => handleLocateNodeOnGraph(problem.knowledge_node_id)}
                          data-testid={`knowledge-locate-graph-${problem.id}`}
                        >
                          <Network size={13} />
                          <span>图谱定位</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-xs"
                          onClick={() => setEditingProblem({ ...problem })}
                        >
                          <Edit3 size={13} />
                          <span>编辑</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger-outline btn-xs"
                          onClick={() => setDeleteTarget(problem)}
                        >
                          <Trash2 size={13} />
                          <span>删除</span>
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="archive-detail">
                        {state && <KnowledgeStateSummary state={state} />}

                        <ReviewStageProgress
                          stage={problem.review_stage}
                          nextReviewAt={problem.next_review_at}
                        />

                        {problem.image_preview_data_url && (
                          <div className="detail-image-block">
                            <div className="detail-image-head">
                              <span className="field-label">本地原图预览</span>
                              <button
                                type="button"
                                className="btn btn-ghost btn-xs"
                                onClick={() => {
                                  onDeleteProblemImage(problem.id);
                                  setStatusMessage('已仅删除原图，文字题面与练习记录已保留。');
                                }}
                              >
                                <ImageOff size={13} />
                                <span>仅删除原图（保留文字）</span>
                              </button>
                            </div>
                            <img
                              src={problem.image_preview_data_url}
                              alt="错题原图"
                              className="image-preview-img"
                            />
                          </div>
                        )}

                        <div className="compare-grid">
                          <div className="compare-box compare-wrong">
                            <span className="compare-label">我的错解</span>
                            <MathRenderer
                              as="p"
                              text={problem.my_answer}
                              fallbackText="（未填写）"
                              data-testid="knowledge-detail-wrong"
                            />
                          </div>
                          <div className="compare-box compare-right">
                            <span className="compare-label">正确答案 / 关键步骤</span>
                            <MathRenderer
                              as="p"
                              text={problem.correct_answer}
                              fallbackText="（未填写）"
                              data-testid="knowledge-detail-correct"
                            />
                          </div>
                        </div>

                        <div className="error-reason-box">
                          <div className="chip-row" style={{ marginBottom: 6 }}>
                            <OcrStatusBadge status={problem.ocr_status} />
                            <ErrorReasonSourceBadge source={problem.error_reason_source} />
                          </div>
                          <strong>错因归类：</strong>
                          <span>{problem.error_reason_category}</span>
                          {problem.error_reason_detail && (
                            <MathRenderer
                              as="p"
                              className="error-detail-text"
                              text={problem.error_reason_detail}
                            />
                          )}
                        </div>

                        <div className="detail-meta-footer">
                          <span>录入时间：{new Date(problem.created_at).toLocaleString('zh-CN')}</span>
                          <span>题面版本：v{problem.stem_version}</span>
                          <span>练习次数：{relatedAttempts.length}</span>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Edit Modal */}
      {editingProblem && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="编辑错题">
          <div className="modal-card">
            <h2 className="panel-title">编辑错题档案</h2>
            <form className="form-stack" onSubmit={handleSaveEdit}>
              <div className="form-row-2">
                <label className="field">
                  <span className="field-label">二级考点</span>
                  <select
                    className="input"
                    value={editingProblem.knowledge_node_id}
                    onChange={(e) =>
                      setEditingProblem({ ...editingProblem, knowledge_node_id: e.target.value })
                    }
                  >
                    {KNOWLEDGE_NODES.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.chapter_name} · {n.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span className="field-label">难度</span>
                  <select
                    className="input"
                    value={editingProblem.difficulty}
                    onChange={(e) =>
                      setEditingProblem({
                        ...editingProblem,
                        difficulty: e.target.value as DifficultyTier,
                      })
                    }
                  >
                    <option value="L1">L1</option>
                    <option value="L2">L2</option>
                    <option value="L3">L3</option>
                    <option value="L4">L4</option>
                  </select>
                </label>
              </div>

              <label className="field">
                <span className="field-label">题面</span>
                <textarea
                  className="input textarea"
                  rows={3}
                  value={editingProblem.stem}
                  onChange={(e) => setEditingProblem({ ...editingProblem, stem: e.target.value })}
                  required
                />
              </label>

              <label className="field">
                <span className="field-label">我的错解</span>
                <textarea
                  className="input textarea"
                  rows={2}
                  value={editingProblem.my_answer}
                  onChange={(e) =>
                    setEditingProblem({ ...editingProblem, my_answer: e.target.value })
                  }
                />
              </label>

              <label className="field">
                <span className="field-label">正确答案</span>
                <textarea
                  className="input textarea"
                  rows={2}
                  value={editingProblem.correct_answer}
                  onChange={(e) =>
                    setEditingProblem({ ...editingProblem, correct_answer: e.target.value })
                  }
                />
              </label>

              <div className="form-row-2">
                <label className="field">
                  <span className="field-label">错因归类</span>
                  <select
                    className="input"
                    value={editingProblem.error_reason_category}
                    onChange={(e) =>
                      setEditingProblem({
                        ...editingProblem,
                        error_reason_category: e.target.value as ErrorReasonCategory,
                      })
                    }
                  >
                    {ERROR_REASON_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">错因详情</span>
                  <input
                    type="text"
                    className="input"
                    value={editingProblem.error_reason_detail}
                    onChange={(e) =>
                      setEditingProblem({ ...editingProblem, error_reason_detail: e.target.value })
                    }
                  />
                </label>
              </div>

              <div className="modal-actions">
                <button type="submit" className="btn btn-primary btn-sm">
                  保存修改
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setEditingProblem(null)}
                >
                  取消
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="确认删除错题">
          <div className="modal-card modal-card-sm">
            <h2 className="panel-title">确认删除这道错题？</h2>
            <p className="page-subtitle">
              删除后将同步移除该题在本地的全部练习记录，此操作不可撤销（建议先导出 JSON 备份）。
            </p>
            <div className="delete-preview-box">{deleteTarget.stem}</div>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={handleConfirmDelete}
              >
                确认永久删除
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setDeleteTarget(null)}
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
