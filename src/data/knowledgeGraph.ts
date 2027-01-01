import type {
  KnowledgeRelation,
  KnowledgeRelationType,
  ProblemLinkRole,
} from '../types/domain';

const SEED_TIMESTAMP = '2026-12-20T00:00:00.000Z';

export const RELATION_TYPE_META: Record<
  KnowledgeRelationType,
  {
    label: string;
    shortLabel: string;
    description: string;
    color: string;
    lineType: 'solid' | 'dashed' | 'dotted';
    directed: boolean;
  }
> = {
  prerequisite: {
    label: '前置依赖',
    shortLabel: '前置',
    description: '先掌握上游考点，才能稳固突破下游考点',
    color: '#38bdf8',
    lineType: 'solid',
    directed: true,
  },
  related: {
    label: '关联迁移',
    shortLabel: '关联',
    description: '常见综合题交汇点或方法可迁移的相邻考点',
    color: '#818cf8',
    lineType: 'dashed',
    directed: false,
  },
  confusable: {
    label: '易混对比',
    shortLabel: '易混',
    description: '条件、公式或分类讨论边界容易混淆的成对考点',
    color: '#f5b041',
    lineType: 'dotted',
    directed: false,
  },
};

export const PROBLEM_LINK_ROLE_META: Record<
  ProblemLinkRole,
  {
    label: string;
    shortLabel: string;
    description: string;
  }
> = {
  primary: {
    label: '主考点',
    shortLabel: '主考点',
    description: '错题归属的主要二级考点（与 wrong_problems.knowledge_node_id 同步）',
  },
  secondary: {
    label: '关联考点',
    shortLabel: '关联',
    description: '本题综合涉及的其他二级考点，支持跨考点图谱检索',
  },
  prerequisite_gap: {
    label: '前置薄弱点',
    shortLabel: '前置漏洞',
    description: '导致本题出错的上游基础漏洞，提示优先回溯巩固',
  },
};

/**
 * Deterministic architectural topology coordinates (MINGYUE.CV grid)
 * 4 horizontal chapter tracks (Deriv / Trig / Seq / Conic) + 1 fallback satellite node.
 * Keeps default graph view legible, symmetric, and jitter-free on desktop & mobile.
 */
export const KNOWLEDGE_NODE_LAYOUT_COORDS: Record<string, { x: number; y: number }> = {
  // Row 1: 一、一元函数导数及其应用
  'math-deriv-01': { x: 120, y: 100 },
  'math-deriv-02': { x: 340, y: 70 },
  'math-deriv-03': { x: 340, y: 150 },
  'math-deriv-04': { x: 580, y: 110 },

  // Row 2: 二、三角函数与解三角形
  'math-trig-01': { x: 120, y: 270 },
  'math-trig-02': { x: 340, y: 270 },
  'math-trig-03': { x: 580, y: 235 },
  'math-trig-04': { x: 580, y: 315 },

  // Row 3: 三、数列
  'math-seq-01': { x: 120, y: 445 },
  'math-seq-02': { x: 120, y: 535 },
  'math-seq-03': { x: 340, y: 455 },
  'math-seq-04': { x: 580, y: 495 },

  // Row 4: 四、直线、圆与圆锥曲线
  'math-conic-01': { x: 120, y: 660 },
  'math-conic-02': { x: 340, y: 660 },
  'math-conic-03': { x: 580, y: 635 },
  'math-conic-04': { x: 790, y: 660 },

  // Satellite: 五、其他数学考点（兜底）
  'math-other-00': { x: 790, y: 315 },
};

/**
 * 24 canonical high-school math Knowledge Graph relations.
 * Mirrors the seed rows in `supabase/migrations/0003_knowledge_graph.sql` 1:1.
 */
export const CANONICAL_KNOWLEDGE_RELATIONS: KnowledgeRelation[] = [
  // --- Chapter 1: 导数及其应用 ---
  {
    id: 'rel-sys-deriv-01-02',
    user_id: null,
    source_node_id: 'math-deriv-01',
    target_node_id: 'math-deriv-02',
    relation_type: 'prerequisite',
    weight: 0.95,
    rationale: '求切线斜率必须先准确完成基本初等与复合函数求导',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-deriv-01-03',
    user_id: null,
    source_node_id: 'math-deriv-01',
    target_node_id: 'math-deriv-03',
    relation_type: 'prerequisite',
    weight: 0.98,
    rationale: '判断单调区间依赖准确求导与导数零点因式分解',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-deriv-03-04',
    user_id: null,
    source_node_id: 'math-deriv-03',
    target_node_id: 'math-deriv-04',
    relation_type: 'prerequisite',
    weight: 0.96,
    rationale: '极值与闭区间最值直接建立在单调区间划分与驻点符号变化之上',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-deriv-02-04',
    user_id: null,
    source_node_id: 'math-deriv-02',
    target_node_id: 'math-deriv-04',
    relation_type: 'related',
    weight: 0.72,
    rationale: '切线放缩与极值最值常在同一导数解答题中前后衔接',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },

  // --- Chapter 2: 三角函数与解三角形 ---
  {
    id: 'rel-sys-trig-01-02',
    user_id: null,
    source_node_id: 'math-trig-01',
    target_node_id: 'math-trig-02',
    relation_type: 'prerequisite',
    weight: 0.95,
    rationale: '同角关系与诱导公式是和差倍角与辅助角恒等变换的基础',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-trig-02-03',
    user_id: null,
    source_node_id: 'math-trig-02',
    target_node_id: 'math-trig-03',
    relation_type: 'prerequisite',
    weight: 0.9,
    rationale: '解三角形中常需先做二倍角、和差化简再套用正余弦定理',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-trig-02-04',
    user_id: null,
    source_node_id: 'math-trig-02',
    target_node_id: 'math-trig-04',
    relation_type: 'prerequisite',
    weight: 0.92,
    rationale: '三角图像性质通常需先通过辅助角公式化为 Asin(ωx+φ)+b 形式',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-trig-01-03',
    user_id: null,
    source_node_id: 'math-trig-01',
    target_node_id: 'math-trig-03',
    relation_type: 'related',
    weight: 0.78,
    rationale: '解三角形已知 cosA 求 sinA 及面积时频繁使用 sin²A+cos²A=1',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-trig-03-04',
    user_id: null,
    source_node_id: 'math-trig-03',
    target_node_id: 'math-trig-04',
    relation_type: 'related',
    weight: 0.76,
    rationale: '锐角/限定角三角形周长与面积最值常转化为三角函数值域问题',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },

  // --- Chapter 3: 数列 ---
  {
    id: 'rel-sys-seq-01-02',
    user_id: null,
    source_node_id: 'math-seq-01',
    target_node_id: 'math-seq-02',
    relation_type: 'confusable',
    weight: 0.85,
    rationale: '等差与等比求和公式、下标性质易混，且等比需额外分类讨论 q=1',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-seq-01-03',
    user_id: null,
    source_node_id: 'math-seq-01',
    target_node_id: 'math-seq-03',
    relation_type: 'prerequisite',
    weight: 0.88,
    rationale: '由二次型 Sn 反求 an 时需对比等差数列前 n 项和特征并检验 n=1',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-seq-02-03',
    user_id: null,
    source_node_id: 'math-seq-02',
    target_node_id: 'math-seq-03',
    relation_type: 'prerequisite',
    weight: 0.86,
    rationale: '由指数型 Sn 求 an 需构造等比递推并检验首项是否合并',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-seq-01-04',
    user_id: null,
    source_node_id: 'math-seq-01',
    target_node_id: 'math-seq-04',
    relation_type: 'prerequisite',
    weight: 0.9,
    rationale: '分式裂项相消与错位相减均依赖等差通项结构拆分',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-seq-02-04',
    user_id: null,
    source_node_id: 'math-seq-02',
    target_node_id: 'math-seq-04',
    relation_type: 'prerequisite',
    weight: 0.94,
    rationale: '错位相减法最后一步直接调用等比数列前 n 项和公式',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-seq-03-04',
    user_id: null,
    source_node_id: 'math-seq-03',
    target_node_id: 'math-seq-04',
    relation_type: 'related',
    weight: 0.82,
    rationale: '高考数列综合题常先由 Sn 求通项，再衔接裂项或错位相减求和',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },

  // --- Chapter 4: 直线、圆与圆锥曲线 ---
  {
    id: 'rel-sys-conic-01-02',
    user_id: null,
    source_node_id: 'math-conic-01',
    target_node_id: 'math-conic-02',
    relation_type: 'prerequisite',
    weight: 0.84,
    rationale: '圆锥曲线焦半径、渐近线与距离计算以直线方程和点线距离为工具',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-conic-01-03',
    user_id: null,
    source_node_id: 'math-conic-01',
    target_node_id: 'math-conic-03',
    relation_type: 'prerequisite',
    weight: 0.92,
    rationale: '联立方程前必须正确设出直线方程并讨论斜率是否存在',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-conic-02-03',
    user_id: null,
    source_node_id: 'math-conic-02',
    target_node_id: 'math-conic-03',
    relation_type: 'prerequisite',
    weight: 0.94,
    rationale: '联立消元需先准确确定椭圆/双曲线/抛物线的标准方程与参数约束',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-conic-03-04',
    user_id: null,
    source_node_id: 'math-conic-03',
    target_node_id: 'math-conic-04',
    relation_type: 'prerequisite',
    weight: 0.96,
    rationale: '弦长公式与中点弦计算直接以联立后的韦达定理及 Δ>0 检验为前提',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-conic-01-04',
    user_id: null,
    source_node_id: 'math-conic-01',
    target_node_id: 'math-conic-04',
    relation_type: 'confusable',
    weight: 0.78,
    rationale: '圆的垂径定理弦长法与圆锥曲线韦达弦长公式易混用',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },

  // --- Cross-chapter bridges (综合交汇) ---
  {
    id: 'rel-sys-cross-deriv-trig',
    user_id: null,
    source_node_id: 'math-deriv-03',
    target_node_id: 'math-trig-04',
    relation_type: 'confusable',
    weight: 0.74,
    rationale: '求单调区间时，导数法需先看定义域，三角图像法则需整体代换并注意周期',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-cross-deriv-conic',
    user_id: null,
    source_node_id: 'math-deriv-02',
    target_node_id: 'math-conic-01',
    relation_type: 'related',
    weight: 0.76,
    rationale: '曲线切线斜率与直线斜率、点斜式及直线与圆相切条件高度呼应',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-cross-deriv-seq',
    user_id: null,
    source_node_id: 'math-deriv-04',
    target_node_id: 'math-seq-04',
    relation_type: 'related',
    weight: 0.68,
    rationale: '函数最值放缩常用于证明数列求和不等式上界',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
  {
    id: 'rel-sys-cross-other-deriv',
    user_id: null,
    source_node_id: 'math-deriv-04',
    target_node_id: 'math-other-00',
    relation_type: 'related',
    weight: 0.55,
    rationale: '含参压轴综合证明题可暂归入兜底节点（C 级人工复核）并关联核心导数考点',
    is_system: true,
    created_at: SEED_TIMESTAMP,
    updated_at: SEED_TIMESTAMP,
  },
];
