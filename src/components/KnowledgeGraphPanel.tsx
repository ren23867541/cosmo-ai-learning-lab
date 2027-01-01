import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts/core';
import { GraphChart } from 'echarts/charts';
import { TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import {
  AlertTriangle,
  ArrowRight,
  Cloud,
  Database,
  Filter,
  GitBranch,
  Link2,
  Network,
  Play,
  Plus,
  PlusCircle,
  RotateCcw,
  Trash2,
  Unlink,
} from 'lucide-react';
import {
  PROBLEM_LINK_ROLE_META,
  RELATION_TYPE_META,
} from '../data/knowledgeGraph';
import {
  getKnowledgeNodeById,
  KNOWLEDGE_CHAPTERS,
  KNOWLEDGE_NODES,
} from '../data/taxonomy';
import {
  getNodeNeighbors,
  getProblemsLinkedToNode,
  type CreateRelationInput,
  type LinkProblemInput,
} from '../lib/knowledgeGraph';
import { MASTERY_STATUS_META, RELIABILITY_META } from '../lib/mastery';
import { supabase, supabaseStatus } from '../lib/supabaseClient';
import {
  inspectSupabaseGraphCapabilities,
  syncKnowledgeStatesToCloud,
  type SupabaseGraphCapabilities,
} from '../lib/supabaseKnowledgeGraph';
import { MasteryBadge } from './Badges';
import { MathRenderer } from './MathRenderer';
import type {
  KnowledgeGraphSnapshot,
  KnowledgeRelationType,
  MasteryStatus,
  ProblemLinkRole,
  UserKnowledgeState,
  WrongProblem,
} from '../types/domain';

echarts.use([GraphChart, TooltipComponent, CanvasRenderer]);

type GraphLayoutMode = 'topology' | 'force' | 'circular';

interface KnowledgeGraphPanelProps {
  snapshot: KnowledgeGraphSnapshot;
  problems: WrongProblem[];
  knowledgeStates: Record<string, UserKnowledgeState>;
  selectedNodeId: string;
  onSelectNode: (nodeId: string) => void;
  onAddRelation: (input: CreateRelationInput) => void;
  onRemoveRelation: (relationId: string) => void;
  onLinkProblem: (input: LinkProblemInput) => void;
  onUnlinkProblem: (linkId: string) => void;
  onFilterArchiveByNode: (chapterId: string, nodeId: string) => void;
  onPracticeInLab: (problemId: string) => void;
  onRecordNewForNode?: (nodeId: string) => void;
}

const MASTERY_NODE_COLORS: Record<
  MasteryStatus,
  { fill: string; border: string; glow: string }
> = {
  mastered: {
    fill: '#1f7a6e',
    border: '#47d5c0',
    glow: 'rgba(71, 213, 192, 0.52)',
  },
  consolidating: {
    fill: '#155078',
    border: '#38bdf8',
    glow: 'rgba(56, 189, 248, 0.5)',
  },
  learning: {
    fill: '#784c14',
    border: '#f5b041',
    glow: 'rgba(245, 176, 65, 0.48)',
  },
  unassessed: {
    fill: '#1e2c44',
    border: '#91b9d1',
    glow: 'rgba(145, 185, 209, 0.28)',
  },
};

const SHORT_NODE_LABELS: Record<string, string> = {
  'math-deriv-01': '基本/复合求导',
  'math-deriv-02': '切线方程',
  'math-deriv-03': '导数单调区间',
  'math-deriv-04': '极值与最值',
  'math-trig-01': '同角与诱导',
  'math-trig-02': '恒等变换',
  'math-trig-03': '解三角形',
  'math-trig-04': '三角图像性质',
  'math-seq-01': '等差数列',
  'math-seq-02': '等比数列',
  'math-seq-03': 'Sn 求 an',
  'math-seq-04': '裂项/错位相减',
  'math-conic-01': '直线与圆',
  'math-conic-02': '标准方程性质',
  'math-conic-03': '联立 Δ 与韦达',
  'math-conic-04': '弦长与中点弦',
  'math-other-00': '其他兜底考点',
};

function shortNodeName(nodeId: string, fullName: string): string {
  return SHORT_NODE_LABELS[nodeId] ?? (fullName.length > 9 ? `${fullName.slice(0, 9)}…` : fullName);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const KnowledgeGraphPanel: React.FC<KnowledgeGraphPanelProps> = ({
  snapshot,
  problems,
  knowledgeStates,
  selectedNodeId,
  onSelectNode,
  onAddRelation,
  onRemoveRelation,
  onLinkProblem,
  onUnlinkProblem,
  onFilterArchiveByNode,
  onPracticeInLab,
  onRecordNewForNode,
}) => {
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const chartInstanceRef = useRef<echarts.ECharts | null>(null);

  const [layoutMode, setLayoutMode] = useState<GraphLayoutMode>('topology');
  const [chapterFilter, setChapterFilter] = useState<string>('all');
  const [relationFilter, setRelationFilter] = useState<KnowledgeRelationType | 'all'>('all');
  const [masteryFilter, setMasteryFilter] = useState<MasteryStatus | 'all'>('all');
  const [onlyWithProblems, setOnlyWithProblems] = useState(false);
  const [viewResetTick, setViewResetTick] = useState(0);

  // Add custom relation form state
  const [showAddRelation, setShowAddRelation] = useState(false);
  const [relDirection, setRelDirection] = useState<'outgoing' | 'incoming'>('outgoing');
  const [relOtherNodeId, setRelOtherNodeId] = useState<string>('math-deriv-01');
  const [relType, setRelType] = useState<KnowledgeRelationType>('prerequisite');
  const [relRationale, setRelRationale] = useState('');

  // Link wrong problem form state
  const [showLinkProblem, setShowLinkProblem] = useState(false);
  const [linkProblemId, setLinkProblemId] = useState<string>('');
  const [linkRole, setLinkRole] = useState<ProblemLinkRole>('secondary');
  const [linkNote, setLinkNote] = useState('');

  // Feedback & cloud capabilities state
  const [graphNotice, setGraphNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null
  );
  const [cloudCaps, setCloudCaps] = useState<SupabaseGraphCapabilities>({
    configured: supabaseStatus.configured,
    authenticated: false,
    canSync: false,
    mode: 'local_only',
    statusLabel: '本地持久化模式（Schema 与 Supabase 0003_knowledge_graph 1:1 对齐）',
    schemaMigration: '0003_knowledge_graph.sql',
    alignedTables: [
      'public.knowledge_nodes',
      'public.knowledge_relations',
      'public.problem_knowledge_links',
      'public.user_knowledge_states',
      'public.knowledge_graph_node_summary',
    ],
  });
  const [syncingCloud, setSyncingCloud] = useState(false);

  useEffect(() => {
    let active = true;
    inspectSupabaseGraphCapabilities(supabase).then((caps) => {
      if (active) setCloudCaps(caps);
    });
    return () => {
      active = false;
    };
  }, []);

  const visibleNodes = useMemo(() => {
    return snapshot.nodes.filter((item) => {
      if (chapterFilter !== 'all' && item.node.chapter_id !== chapterFilter) return false;
      if (masteryFilter !== 'all' && item.state.status !== masteryFilter) return false;
      if (onlyWithProblems && item.linkedProblemCount === 0) return false;
      return true;
    });
  }, [snapshot.nodes, chapterFilter, masteryFilter, onlyWithProblems]);

  const visibleNodeIdSet = useMemo(
    () => new Set(visibleNodes.map((n) => n.node.id)),
    [visibleNodes]
  );

  const visibleRelations = useMemo(() => {
    return snapshot.relations.filter((rel) => {
      if (relationFilter !== 'all' && rel.relation_type !== relationFilter) return false;
      return visibleNodeIdSet.has(rel.source_node_id) && visibleNodeIdSet.has(rel.target_node_id);
    });
  }, [snapshot.relations, relationFilter, visibleNodeIdSet]);

  const selectedSnapshot = useMemo(() => {
    return (
      snapshot.nodes.find((n) => n.node.id === selectedNodeId) ??
      visibleNodes[0] ??
      snapshot.nodes[0]
    );
  }, [snapshot.nodes, visibleNodes, selectedNodeId]);

  const selectedNode = selectedSnapshot.node;

  const selectedNeighbors = useMemo(
    () => getNodeNeighbors(selectedNode.id, snapshot.relations),
    [selectedNode.id, snapshot.relations]
  );

  const linkedProblems = useMemo(
    () => getProblemsLinkedToNode(selectedNode.id, problems, snapshot.links),
    [selectedNode.id, problems, snapshot.links]
  );

  // Candidate problems that can be linked to the currently selected node
  const linkableProblems = useMemo(() => {
    return problems.filter((p) => {
      if (linkRole === 'primary') {
        return p.knowledge_node_id !== selectedNode.id;
      }
      return p.knowledge_node_id !== selectedNode.id;
    });
  }, [problems, selectedNode.id, linkRole]);

  // Keep form select defaults valid when selected node changes
  useEffect(() => {
    const firstOther = KNOWLEDGE_NODES.find((n) => n.id !== selectedNode.id);
    if (firstOther && relOtherNodeId === selectedNode.id) {
      setRelOtherNodeId(firstOther.id);
    }
  }, [selectedNode.id, relOtherNodeId]);

  useEffect(() => {
    if (linkableProblems.length === 0) {
      setLinkProblemId('');
    } else if (!linkableProblems.some((p) => p.id === linkProblemId)) {
      setLinkProblemId(linkableProblems[0].id);
    }
  }, [linkableProblems, linkProblemId]);

  // Initialize ECharts instance once and handle responsive resizing
  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el) return;

    const chart = echarts.init(el, undefined, { renderer: 'canvas' });
    chartInstanceRef.current = chart;

    const handleClick = (params: { dataType?: string; data?: { id?: string } }) => {
      if (params.dataType === 'node' && params.data?.id) {
        onSelectNode(params.data.id);
      }
    };
    chart.on('click', handleClick as never);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        chart.resize();
      });
      resizeObserver.observe(el);
    }
    const handleWindowResize = () => chart.resize();
    window.addEventListener('resize', handleWindowResize);

    return () => {
      window.removeEventListener('resize', handleWindowResize);
      resizeObserver?.disconnect();
      chart.off('click', handleClick as never);
      chart.dispose();
      chartInstanceRef.current = null;
    };
  }, [onSelectNode]);

  // Update ECharts option whenever graph data, filters, layout, or selection changes
  useEffect(() => {
    const chart = chartInstanceRef.current;
    if (!chart) return;

    const echartsNodes = visibleNodes.map((item) => {
      const palette = MASTERY_NODE_COLORS[item.state.status];
      const isSelected = item.node.id === selectedNode.id;
      const baseSize = 26 + Math.min(item.linkedProblemCount, 6) * 5;
      const symbolSize = isSelected ? baseSize + 6 : baseSize;

      return {
        id: item.node.id,
        name: shortNodeName(item.node.id, item.node.name),
        value: item.linkedProblemCount,
        x: layoutMode === 'topology' ? item.layoutX : undefined,
        y: layoutMode === 'topology' ? item.layoutY : undefined,
        symbolSize,
        category: item.node.chapter_id,
        draggable: layoutMode === 'force',
        itemStyle: {
          color: palette.fill,
          borderColor: isSelected ? '#eef4fc' : palette.border,
          borderWidth: isSelected ? 3 : item.isWeakRoot ? 2.5 : 1.7,
          shadowBlur: isSelected ? 24 : item.linkedProblemCount > 0 ? 14 : 6,
          shadowColor: isSelected ? 'rgba(56, 189, 248, 0.8)' : palette.glow,
        },
        label: {
          show: true,
          position: 'bottom' as const,
          distance: 6,
          color: isSelected ? '#ffffff' : '#dbe7f7',
          fontSize: isSelected ? 12 : 11,
          fontWeight: isSelected ? 600 : 500,
          formatter: () =>
            item.linkedProblemCount > 0
              ? `${shortNodeName(item.node.id, item.node.name)} (${item.linkedProblemCount})`
              : shortNodeName(item.node.id, item.node.name),
        },
        meta: {
          fullName: item.node.name,
          chapterName: item.node.chapter_name,
          statusLabel: MASTERY_STATUS_META[item.state.status].label,
          reliabilityLabel: RELIABILITY_META[item.state.reliability].label,
          pointPct: Math.round(item.state.point_estimate * 100),
          lowerPct: Math.round(item.state.lower_bound * 100),
          linkedCount: item.linkedProblemCount,
          primaryCount: item.primaryProblemIds.length,
          extraCount: item.secondaryProblemIds.length + item.prerequisiteGapProblemIds.length,
          dueCount: item.dueProblemCount,
          isWeakRoot: item.isWeakRoot,
          verifyLevel: item.node.primary_verification_level,
        },
      };
    });

    const echartsLinks = visibleRelations.map((rel) => {
      const meta = RELATION_TYPE_META[rel.relation_type];
      const touchesSelected =
        rel.source_node_id === selectedNode.id || rel.target_node_id === selectedNode.id;
      return {
        id: rel.id,
        source: rel.source_node_id,
        target: rel.target_node_id,
        symbol: meta.directed ? ['none', 'arrow'] : ['none', 'none'],
        symbolSize: meta.directed ? [4, 9] : [0, 0],
        lineStyle: {
          color: meta.color,
          type: meta.lineType,
          width: touchesSelected ? 2.4 : rel.is_system ? 1.45 : 2,
          opacity: touchesSelected ? 0.96 : 0.48,
          curveness: layoutMode === 'circular' ? 0.24 : 0.14,
        },
        meta: {
          typeLabel: meta.label,
          rationale: rel.rationale,
          isSystem: rel.is_system,
          sourceName: getKnowledgeNodeById(rel.source_node_id).name,
          targetName: getKnowledgeNodeById(rel.target_node_id).name,
        },
      };
    });

    const option: echarts.EChartsCoreOption = {
      backgroundColor: 'transparent',
      animationDuration: 420,
      animationEasingUpdate: 'quinticInOut',
      tooltip: {
        trigger: 'item',
        confine: true,
        backgroundColor: 'rgba(8, 14, 28, 0.94)',
        borderColor: 'rgba(145, 185, 209, 0.32)',
        borderWidth: 1,
        padding: [10, 12],
        textStyle: {
          color: '#eef4fc',
          fontSize: 12,
        },
        formatter: (params: { dataType?: string; data?: { meta?: Record<string, unknown> } }) => {
          const m = params.data?.meta;
          if (!m) return '';
          if (params.dataType === 'edge') {
            return [
              `<div style="font-weight:600;color:#93d5ff;margin-bottom:4px;">${escapeHtml(String(m.typeLabel))}${m.isSystem ? '' : ' · 自定义'}</div>`,
              `<div style="color:#eef4fc;margin-bottom:4px;">${escapeHtml(String(m.sourceName))} → ${escapeHtml(String(m.targetName))}</div>`,
              `<div style="color:#a2b4cc;max-width:260px;white-space:normal;">${escapeHtml(String(m.rationale))}</div>`,
            ].join('');
          }
          const weakBadge = m.isWeakRoot
            ? '<span style="color:#f5b041;font-weight:600;"> · 薄弱根因</span>'
            : '';
          return [
            `<div style="font-weight:600;font-size:13px;color:#eef4fc;margin-bottom:3px;">${escapeHtml(String(m.fullName))}</div>`,
            `<div style="color:#91b9d1;font-size:11px;margin-bottom:6px;">${escapeHtml(String(m.chapterName))}</div>`,
            `<div style="color:#cbd5e1;">掌握状态：<strong>${escapeHtml(String(m.statusLabel))}</strong>（${escapeHtml(String(m.reliabilityLabel))}）${weakBadge}</div>`,
            `<div style="color:#a2b4cc;">点估计 ${String(m.pointPct)}% · 下界 ${String(m.lowerPct)}% · 验算 ${escapeHtml(String(m.verifyLevel))}</div>`,
            `<div style="color:#7dd3fc;margin-top:4px;">关联错题：${String(m.linkedCount)} 道（主考点 ${String(m.primaryCount)} · 辅助/前置 ${String(m.extraCount)} · 待复练 ${String(m.dueCount)}）</div>`,
            `<div style="color:#7488a6;font-size:11px;margin-top:4px;">点击节点查看关联错题与关系详情</div>`,
          ].join('');
        },
      },
      series: [
        {
          type: 'graph',
          name: 'COSMO 知识图谱',
          layout: layoutMode === 'topology' ? 'none' : layoutMode,
          roam: true,
          scaleLimit: { min: 0.55, max: 2.2 },
          zoom: layoutMode === 'topology' ? 0.96 : 0.92,
          draggable: layoutMode === 'force',
          edgeSymbolSize: [4, 9],
          categories: KNOWLEDGE_CHAPTERS.map((ch) => ({ name: ch.id })),
          data: echartsNodes,
          links: echartsLinks,
          force:
            layoutMode === 'force'
              ? {
                  repulsion: 340,
                  gravity: 0.12,
                  edgeLength: [78, 132],
                  layoutAnimation: true,
                }
              : undefined,
          circular:
            layoutMode === 'circular'
              ? {
                  rotateLabel: false,
                }
              : undefined,
          emphasis: {
            focus: 'adjacency',
            lineStyle: {
              width: 3,
              opacity: 1,
            },
          },
          blur: {
            itemStyle: {
              opacity: 0.28,
            },
            lineStyle: {
              opacity: 0.12,
            },
          },
        },
      ],
    };

    chart.setOption(option, true);
  }, [visibleNodes, visibleRelations, selectedNode.id, layoutMode, viewResetTick]);

  const handleCreateRelationSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    try {
      const sourceId = relDirection === 'outgoing' ? selectedNode.id : relOtherNodeId;
      const targetId = relDirection === 'outgoing' ? relOtherNodeId : selectedNode.id;
      onAddRelation({
        source_node_id: sourceId,
        target_node_id: targetId,
        relation_type: relType,
        rationale: relRationale,
      });
      setRelRationale('');
      setShowAddRelation(false);
      setGraphNotice({ tone: 'success', text: '已新增自定义知识图谱关系（已同步写入本地存储）。' });
    } catch (err) {
      setGraphNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : '新增图谱关系失败',
      });
    }
  };

  const handleLinkProblemSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!linkProblemId) return;
    try {
      onLinkProblem({
        problem_id: linkProblemId,
        knowledge_node_id: selectedNode.id,
        link_role: linkRole,
        note: linkNote,
      });
      setLinkNote('');
      setShowLinkProblem(false);
      setGraphNotice({
        tone: 'success',
        text: `已将错题关联至「${selectedNode.name}」（角色：${PROBLEM_LINK_ROLE_META[linkRole].label}）。`,
      });
    } catch (err) {
      setGraphNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : '错题关联失败',
      });
    }
  };

  const handleCloudSync = async () => {
    setSyncingCloud(true);
    try {
      const res = await syncKnowledgeStatesToCloud(supabase, knowledgeStates);
      if (res.synced) {
        setGraphNotice({
          tone: 'success',
          text: `已向 Supabase 云端同步 ${res.data ?? 0} 个知识节点掌握状态。`,
        });
      } else {
        setGraphNotice({
          tone: 'danger',
          text: res.reason ?? '当前为本地模式，尚未连接已登录的 Supabase 云端会话。',
        });
      }
    } finally {
      setSyncingCloud(false);
    }
  };

  const selectedRelMeta = RELIABILITY_META[selectedSnapshot.state.reliability];

  return (
    <section className="panel kg-studio-panel" data-testid="knowledge-graph-panel">
      <div className="kg-header">
        <div className="kg-header-copy">
          <div className="chip-row">
            <span className="chip chip-node">
              <Network size={12} />
              <span>Knowledge Graph · ECharts 交互星图</span>
            </span>
            <span
              className={`chip ${cloudCaps.canSync ? 'chip-cloud-ready' : 'chip-muted'}`}
              data-testid="kg-cloud-status"
            >
              {cloudCaps.canSync ? <Cloud size={12} /> : <Database size={12} />}
              <span>{cloudCaps.canSync ? 'Supabase 云端就绪' : '本地 + Supabase Schema 对齐'}</span>
            </span>
          </div>
          <h2 className="panel-title kg-title">高中数学知识图谱（节点 · 关系 · 掌握度 · 错题溯源）</h2>
          <p className="panel-desc">
            展示 16+1 考点间的「前置依赖 / 关联迁移 / 易混对比」关系与实时掌握度（纯本地 mastery 统计，无 AI 预测）；点击任意节点可管理关系并关联错题。
          </p>
        </div>

        <div className="kg-header-actions">
          <div className="kg-layout-switch" role="group" aria-label="图谱布局切换">
            <button
              type="button"
              className={`kg-seg-btn ${layoutMode === 'topology' ? 'kg-seg-active' : ''}`}
              onClick={() => setLayoutMode('topology')}
              data-testid="kg-layout-topology"
            >
              层级拓扑
            </button>
            <button
              type="button"
              className={`kg-seg-btn ${layoutMode === 'force' ? 'kg-seg-active' : ''}`}
              onClick={() => setLayoutMode('force')}
              data-testid="kg-layout-force"
            >
              星图力导向
            </button>
            <button
              type="button"
              className={`kg-seg-btn ${layoutMode === 'circular' ? 'kg-seg-active' : ''}`}
              onClick={() => setLayoutMode('circular')}
              data-testid="kg-layout-circular"
            >
              环形
            </button>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={() => setViewResetTick((v) => v + 1)}
            title="重置缩放与视角"
          >
            <RotateCcw size={13} />
            <span>重置视角</span>
          </button>
          {cloudCaps.canSync && (
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={syncingCloud}
              onClick={handleCloudSync}
            >
              <Cloud size={13} />
              <span>{syncingCloud ? '同步中...' : '同步云端'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Telemetry Summary Strip */}
      <div className="kg-telemetry-strip" data-testid="kg-summary-strip">
        <div className="kg-metric">
          <span className="kg-metric-dot kg-dot-mastered" />
          <span>已掌握</span>
          <strong>{snapshot.summary.masteredCount}</strong>
        </div>
        <div className="kg-metric">
          <span className="kg-metric-dot kg-dot-consolidating" />
          <span>待巩固</span>
          <strong>{snapshot.summary.consolidatingCount}</strong>
        </div>
        <div className="kg-metric">
          <span className="kg-metric-dot kg-dot-learning" />
          <span>学习中</span>
          <strong>{snapshot.summary.learningCount}</strong>
        </div>
        <div className="kg-metric">
          <span className="kg-metric-dot kg-dot-unassessed" />
          <span>未评估</span>
          <strong>{snapshot.summary.unassessedCount}</strong>
        </div>
        <div className="kg-metric">
          <GitBranch size={13} className="text-accent" />
          <span>关系边</span>
          <strong data-testid="kg-total-relations">{snapshot.summary.totalRelations}</strong>
          {snapshot.summary.customRelationCount > 0 && (
            <span className="kg-metric-sub">(含自建 {snapshot.summary.customRelationCount})</span>
          )}
        </div>
        <div className="kg-metric">
          <Link2 size={13} className="text-teal" />
          <span>辅助/前置错题链</span>
          <strong data-testid="kg-secondary-links">{snapshot.summary.secondaryLinkCount}</strong>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="kg-filter-bar">
        <div className="kg-filter-group">
          <Filter size={14} className="muted-inline" />
          <select
            className="input input-sm kg-select"
            aria-label="图谱章节筛选"
            value={chapterFilter}
            onChange={(e) => setChapterFilter(e.target.value)}
            data-testid="kg-chapter-filter"
          >
            <option value="all">全部章节（17 节点）</option>
            {KNOWLEDGE_CHAPTERS.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.shortName}
              </option>
            ))}
          </select>

          <select
            className="input input-sm kg-select"
            aria-label="图谱关系类型筛选"
            value={relationFilter}
            onChange={(e) => setRelationFilter(e.target.value as KnowledgeRelationType | 'all')}
            data-testid="kg-relation-filter"
          >
            <option value="all">全部关系类型</option>
            <option value="prerequisite">前置依赖（实线箭头）</option>
            <option value="related">关联迁移（虚线）</option>
            <option value="confusable">易混对比（点线）</option>
          </select>

          <select
            className="input input-sm kg-select"
            aria-label="图谱掌握状态筛选"
            value={masteryFilter}
            onChange={(e) => setMasteryFilter(e.target.value as MasteryStatus | 'all')}
            data-testid="kg-mastery-filter"
          >
            <option value="all">全部掌握度</option>
            <option value="learning">仅学习中</option>
            <option value="consolidating">仅待巩固</option>
            <option value="mastered">仅已掌握</option>
            <option value="unassessed">仅未评估</option>
          </select>
        </div>

        <label className="kg-checkbox-toggle">
          <input
            type="checkbox"
            checked={onlyWithProblems}
            onChange={(e) => setOnlyWithProblems(e.target.checked)}
            data-testid="kg-only-linked-toggle"
          />
          <span>仅显示有关联错题的节点</span>
        </label>
      </div>

      {graphNotice && (
        <div
          className={`alert ${graphNotice.tone === 'success' ? 'alert-success' : 'alert-danger'}`}
          role="status"
          data-testid="kg-notice-banner"
        >
          <span>{graphNotice.text}</span>
        </div>
      )}

      {/* Main Split Stage: ECharts Canvas (Left) + Node Inspector (Right) */}
      <div className="kg-stage-grid">
        <div className="kg-canvas-column">
          <div className="kg-canvas-shell">
            <div
              ref={chartContainerRef}
              className="kg-echarts-canvas"
              data-testid="kg-echarts-container"
              aria-label="ECharts 知识图谱交互画布"
            />
            {visibleNodes.length === 0 && (
              <div className="kg-canvas-empty">
                <p>当前筛选条件下暂无节点，请放宽章节或掌握状态筛选。</p>
              </div>
            )}
            <div className="kg-legend-bar" aria-label="图谱图例">
              <span className="kg-legend-item">
                <span className="kg-line-sample kg-line-prereq" /> 前置依赖
              </span>
              <span className="kg-legend-item">
                <span className="kg-line-sample kg-line-related" /> 关联迁移
              </span>
              <span className="kg-legend-item">
                <span className="kg-line-sample kg-line-confusable" /> 易混对比
              </span>
              <span className="kg-legend-hint">滚轮缩放 · 拖拽平移 · 点击节点查看错题</span>
            </div>
          </div>

          {/* Quick-Jump Node Rail (accessible & touch-friendly for mobile + E2E) */}
          <div className="kg-node-rail" aria-label="知识节点快速切换">
            {visibleNodes.map((item) => {
              const active = item.node.id === selectedNode.id;
              return (
                <button
                  key={item.node.id}
                  type="button"
                  className={`kg-node-pill kg-pill-${item.state.status} ${active ? 'kg-pill-active' : ''}`}
                  onClick={() => onSelectNode(item.node.id)}
                  data-testid={`kg-node-pill-${item.node.id}`}
                >
                  <span className={`kg-metric-dot kg-dot-${item.state.status}`} />
                  <span>{shortNodeName(item.node.id, item.node.name)}</span>
                  {item.linkedProblemCount > 0 && (
                    <span className="kg-pill-badge">{item.linkedProblemCount}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Node Inspector Panel */}
        <aside className="kg-inspector" data-testid="kg-node-inspector">
          <div className="kg-inspector-head">
            <div className="chip-row">
              <span className="chip chip-chapter">{selectedNode.chapter_name}</span>
              <span className="chip chip-muted">{selectedNode.primary_verification_level}</span>
              <MasteryBadge
                status={selectedSnapshot.state.status}
                reliability={selectedSnapshot.state.reliability}
                capped={selectedSnapshot.state.capped_by_self_assessment}
              />
            </div>
            <h3 className="kg-inspector-title" data-testid="kg-inspector-node-name">
              {selectedNode.name}
            </h3>
            <p className="kg-inspector-desc">{selectedNode.description}</p>
          </div>

          {/* Mastery Telemetry Block */}
          <div className="kg-mastery-box">
            <div className="kg-mastery-row">
              <div>
                <span className="kg-stat-label">掌握估计 / 下界</span>
                <strong className="kg-stat-value">
                  {Math.round(selectedSnapshot.state.point_estimate * 100)}% /{' '}
                  {Math.round(selectedSnapshot.state.lower_bound * 100)}%
                </strong>
              </div>
              <div>
                <span className="kg-stat-label">有效样本 · 跨日</span>
                <strong className="kg-stat-value">
                  {selectedSnapshot.state.effective_sample_count} 题 ·{' '}
                  {selectedSnapshot.state.distinct_success_days} 天
                </strong>
              </div>
              <div>
                <span className="kg-stat-label">关联错题</span>
                <strong className="kg-stat-value" data-testid="kg-inspector-linked-count">
                  {selectedSnapshot.linkedProblemCount} 道
                </strong>
              </div>
            </div>
            <p className="kg-reliability-note">
              <strong>可靠性（{selectedRelMeta.label}）：</strong>
              {selectedRelMeta.hint}
            </p>
          </div>

          {/* Weak Prerequisite Warning */}
          {selectedSnapshot.weakPrerequisiteIds.length > 0 && (
            <div className="kg-prereq-alert" data-testid="kg-weak-prereq-alert">
              <AlertTriangle size={15} />
              <div>
                <strong>检测到上游前置薄弱考点：</strong>
                <div className="chip-row" style={{ marginTop: 6 }}>
                  {selectedSnapshot.weakPrerequisiteIds.map((pid) => {
                    const pNode = getKnowledgeNodeById(pid);
                    return (
                      <button
                        key={pid}
                        type="button"
                        className="chip chip-amber kg-jump-chip"
                        onClick={() => onSelectNode(pid)}
                      >
                        <span>回溯：{shortNodeName(pid, pNode.name)}</span>
                        <ArrowRight size={11} />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Section A: Wrong Problem Linking */}
          <div className="kg-inspector-section">
            <div className="kg-section-head">
              <h4>
                <Link2 size={14} />
                <span>关联错题（{linkedProblems.length}）</span>
              </h4>
              <div className="kg-section-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  onClick={() => setShowLinkProblem((v) => !v)}
                  data-testid="kg-toggle-link-problem"
                >
                  <Plus size={12} />
                  <span>关联错题</span>
                </button>
                {onRecordNewForNode && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => onRecordNewForNode(selectedNode.id)}
                  >
                    <PlusCircle size={12} />
                    <span>录新题</span>
                  </button>
                )}
              </div>
            </div>

            {showLinkProblem && (
              <form
                className="kg-inline-form"
                onSubmit={handleLinkProblemSubmit}
                data-testid="kg-link-problem-form"
              >
                {linkableProblems.length === 0 ? (
                  <p className="muted-inline">暂无可额外关联的其他错题（所有错题均已主归属此节点或档案为空）。</p>
                ) : (
                  <>
                    <label className="field">
                      <span className="field-label">选择错题</span>
                      <select
                        className="input input-sm"
                        value={linkProblemId}
                        onChange={(e) => setLinkProblemId(e.target.value)}
                        data-testid="kg-link-problem-select"
                      >
                        {linkableProblems.map((p) => (
                          <option key={p.id} value={p.id}>
                            [{getKnowledgeNodeById(p.knowledge_node_id).name.slice(0, 8)}] {p.stem.slice(0, 42)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-label">关联角色</span>
                      <select
                        className="input input-sm"
                        value={linkRole}
                        onChange={(e) => setLinkRole(e.target.value as ProblemLinkRole)}
                        data-testid="kg-link-role-select"
                      >
                        <option value="secondary">关联考点（综合涉及）</option>
                        <option value="prerequisite_gap">前置薄弱点（上游漏洞）</option>
                        <option value="primary">调整为主考点</option>
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-label">关联说明（选填）</span>
                      <input
                        type="text"
                        className="input input-sm"
                        placeholder="如：求导后解不等式涉及三角恒等化简"
                        value={linkNote}
                        onChange={(e) => setLinkNote(e.target.value)}
                        data-testid="kg-link-note-input"
                      />
                    </label>
                    <div className="kg-form-btns">
                      <button
                        type="submit"
                        className="btn btn-primary btn-xs"
                        data-testid="kg-link-problem-submit"
                      >
                        确认关联
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        onClick={() => setShowLinkProblem(false)}
                      >
                        取消
                      </button>
                    </div>
                  </>
                )}
              </form>
            )}

            {linkedProblems.length === 0 ? (
              <p className="muted-inline">当前考点尚无关联错题，可点击「关联错题」或前往 Core 录题。</p>
            ) : (
              <div className="kg-linked-list" data-testid="kg-linked-problems-list">
                {linkedProblems.map((entry) => (
                  <div
                    key={entry.link_id}
                    className="kg-linked-card"
                    data-testid={`kg-linked-item-${entry.problem.id}`}
                  >
                    <div className="kg-linked-top">
                      <span className={`chip kg-role-chip kg-role-${entry.link_role}`}>
                        {PROBLEM_LINK_ROLE_META[entry.link_role].shortLabel}
                      </span>
                      <span className="chip chip-tier">{entry.problem.difficulty}</span>
                      {!entry.is_derived_primary && (
                        <button
                          type="button"
                          className="kg-icon-btn"
                          title="解除辅助关联"
                          onClick={() => {
                            onUnlinkProblem(entry.link_id);
                            setGraphNotice({ tone: 'success', text: '已解除该错题的辅助节点关联。' });
                          }}
                          data-testid={`kg-unlink-btn-${entry.link_id}`}
                        >
                          <Unlink size={13} />
                        </button>
                      )}
                    </div>
                    <MathRenderer as="p" className="kg-linked-stem" text={entry.problem.stem} />
                    {entry.note && <p className="kg-linked-note">备注：{entry.note}</p>}
                    <div className="kg-linked-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-xs"
                        onClick={() => onPracticeInLab(entry.problem.id)}
                      >
                        <Play size={12} />
                        <span>Lab 复练</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        onClick={() =>
                          onFilterArchiveByNode(entry.problem.chapter_id, entry.problem.knowledge_node_id)
                        }
                      >
                        在档案中查看
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Section B: Node Relations */}
          <div className="kg-inspector-section">
            <div className="kg-section-head">
              <h4>
                <GitBranch size={14} />
                <span>知识关系网络（{selectedNeighbors.length}）</span>
              </h4>
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                onClick={() => setShowAddRelation((v) => !v)}
                data-testid="kg-toggle-add-relation"
              >
                <Plus size={12} />
                <span>新增关系</span>
              </button>
            </div>

            {showAddRelation && (
              <form
                className="kg-inline-form"
                onSubmit={handleCreateRelationSubmit}
                data-testid="kg-add-relation-form"
              >
                <div className="kg-form-row">
                  <label className="field">
                    <span className="field-label">方向</span>
                    <select
                      className="input input-sm"
                      value={relDirection}
                      onChange={(e) => setRelDirection(e.target.value as 'outgoing' | 'incoming')}
                      data-testid="kg-rel-direction-select"
                    >
                      <option value="outgoing">当前节点 → 目标节点</option>
                      <option value="incoming">前置/源节点 → 当前节点</option>
                    </select>
                  </label>
                  <label className="field">
                    <span className="field-label">关系类型</span>
                    <select
                      className="input input-sm"
                      value={relType}
                      onChange={(e) => setRelType(e.target.value as KnowledgeRelationType)}
                      data-testid="kg-rel-type-select"
                    >
                      <option value="prerequisite">前置依赖</option>
                      <option value="related">关联迁移</option>
                      <option value="confusable">易混对比</option>
                    </select>
                  </label>
                </div>

                <label className="field">
                  <span className="field-label">对端考点</span>
                  <select
                    className="input input-sm"
                    value={relOtherNodeId}
                    onChange={(e) => setRelOtherNodeId(e.target.value)}
                    data-testid="kg-rel-other-node-select"
                  >
                    {KNOWLEDGE_NODES.filter((n) => n.id !== selectedNode.id).map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.chapter_name.slice(0, 6)} · {n.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span className="field-label">关联依据（选填）</span>
                  <input
                    type="text"
                    className="input input-sm"
                    placeholder="如：含参求导题常需联用二次判别式讨论"
                    value={relRationale}
                    onChange={(e) => setRelRationale(e.target.value)}
                    data-testid="kg-rel-rationale-input"
                  />
                </label>

                <div className="kg-form-btns">
                  <button
                    type="submit"
                    className="btn btn-primary btn-xs"
                    data-testid="kg-add-relation-submit"
                  >
                    保存关系
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => setShowAddRelation(false)}
                  >
                    取消
                  </button>
                </div>
              </form>
            )}

            <div className="kg-relations-list" data-testid="kg-relations-list">
              {selectedNeighbors.map(({ relation, direction, otherNode }) => {
                const typeMeta = RELATION_TYPE_META[relation.relation_type];
                return (
                  <div key={relation.id} className="kg-relation-row">
                    <div className="kg-relation-head">
                      <span
                        className="kg-rel-badge"
                        style={{ borderColor: typeMeta.color, color: typeMeta.color }}
                      >
                        {direction === 'incoming' ? '← ' : '→ '}
                        {typeMeta.shortLabel}
                      </span>
                      <button
                        type="button"
                        className="kg-rel-target-btn"
                        onClick={() => onSelectNode(otherNode.id)}
                      >
                        {otherNode.name}
                      </button>
                      {!relation.is_system && (
                        <button
                          type="button"
                          className="kg-icon-btn kg-icon-danger"
                          title="删除自定义关系"
                          onClick={() => {
                            onRemoveRelation(relation.id);
                            setGraphNotice({ tone: 'success', text: '已删除自定义图谱关系。' });
                          }}
                          data-testid={`kg-remove-rel-${relation.id}`}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                    <p className="kg-relation-rationale">
                      {relation.rationale}
                      {!relation.is_system && <span className="kg-custom-tag"> · 自定义</span>}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="kg-inspector-footer">
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => onFilterArchiveByNode(selectedNode.chapter_id, selectedNode.id)}
              data-testid="kg-filter-archive-btn"
            >
              仅在下方档案中筛选此节点
            </button>
            <span className="kg-schema-foot">Schema: {cloudCaps.schemaMigration}</span>
          </div>
        </aside>
      </div>
    </section>
  );
};
