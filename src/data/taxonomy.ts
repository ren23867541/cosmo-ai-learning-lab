import type { ErrorReasonCategory, KnowledgeChapter, KnowledgeNode } from '../types/domain';

export const SUBJECT_LIST = ['高中数学'] as const;

export const ERROR_REASON_CATEGORIES: ErrorReasonCategory[] = [
  '概念理解偏差',
  '公式/定理记错或漏条件',
  '代数/符号计算失误',
  '审题漏看定义域或约束',
  '分类讨论不完整',
  '解题思路断层',
  '其他原因',
];

export const REVIEW_INTERVAL_DAYS = [1, 3, 7, 14] as const;

export const KNOWLEDGE_CHAPTERS: KnowledgeChapter[] = [
  {
    id: 'ch-deriv',
    name: '一、一元函数导数及其应用',
    shortName: '导数及其应用',
    sortOrder: 1,
  },
  {
    id: 'ch-trig',
    name: '二、三角函数与解三角形',
    shortName: '三角与解三角形',
    sortOrder: 2,
  },
  {
    id: 'ch-seq',
    name: '三、数列',
    shortName: '数列',
    sortOrder: 3,
  },
  {
    id: 'ch-conic',
    name: '四、直线、圆与圆锥曲线（计算子集）',
    shortName: '解析几何计算',
    sortOrder: 4,
  },
  {
    id: 'ch-other',
    name: '五、其他数学考点（兜底）',
    shortName: '其他数学考点',
    isFallback: true,
    sortOrder: 99,
  },
];

/**
 * COSMO 3.0 方案修订版 1.3 节：16 个首批高中数学二级考点 + 1 个「其他数学考点」兜底
 */
export const KNOWLEDGE_NODES: KnowledgeNode[] = [
  // 一、一元函数导数及其应用 (4)
  {
    id: 'math-deriv-01',
    subject: '高中数学',
    chapter_id: 'ch-deriv',
    chapter_name: '一、一元函数导数及其应用',
    name: '基本初等函数与复合函数求导',
    description: '幂/指/对/三角求导法则与链式法则计算',
    primary_verification_level: 'A_SYMBOLIC',
    is_fallback: false,
    sort_order: 1,
  },
  {
    id: 'math-deriv-02',
    subject: '高中数学',
    chapter_id: 'ch-deriv',
    chapter_name: '一、一元函数导数及其应用',
    name: '曲线在某点/过某点的切线方程',
    description: '区分“在某点”与“过某点”的切线斜率与切点设定',
    primary_verification_level: 'A_SYMBOLIC',
    is_fallback: false,
    sort_order: 2,
  },
  {
    id: 'math-deriv-03',
    subject: '高中数学',
    chapter_id: 'ch-deriv',
    chapter_name: '一、一元函数导数及其应用',
    name: '利用导数求函数单调区间',
    description: '先定定义域，再求导并判断导函数正负区间',
    primary_verification_level: 'A_SYMBOLIC',
    is_fallback: false,
    sort_order: 3,
  },
  {
    id: 'math-deriv-04',
    subject: '高中数学',
    chapter_id: 'ch-deriv',
    chapter_name: '一、一元函数导数及其应用',
    name: '函数的极值与闭区间最值（无参/定参）',
    description: '驻点检验、极值判定与端点函数值比较',
    primary_verification_level: 'A_SYMBOLIC',
    is_fallback: false,
    sort_order: 4,
  },

  // 二、三角函数与解三角形 (4)
  {
    id: 'math-trig-01',
    subject: '高中数学',
    chapter_id: 'ch-trig',
    chapter_name: '二、三角函数与解三角形',
    name: '同角三角函数基本关系与诱导公式求值',
    description: 'sin²α+cos²α=1、商数关系与象限符号约束',
    primary_verification_level: 'A_SYMBOLIC',
    is_fallback: false,
    sort_order: 5,
  },
  {
    id: 'math-trig-02',
    subject: '高中数学',
    chapter_id: 'ch-trig',
    chapter_name: '二、三角函数与解三角形',
    name: '三角恒等变换（和差倍角化简求值）',
    description: '两角和差、二倍角与辅助角公式化简求值',
    primary_verification_level: 'A_SYMBOLIC',
    is_fallback: false,
    sort_order: 6,
  },
  {
    id: 'math-trig-03',
    subject: '高中数学',
    chapter_id: 'ch-trig',
    chapter_name: '二、三角函数与解三角形',
    name: '正弦定理/余弦定理解三角形（边角求值、面积）',
    description: '边角互化、面积计算与三角形边角合法性检验',
    primary_verification_level: 'B_RULE',
    is_fallback: false,
    sort_order: 7,
  },
  {
    id: 'math-trig-04',
    subject: '高中数学',
    chapter_id: 'ch-trig',
    chapter_name: '二、三角函数与解三角形',
    name: '三角函数图像性质（周期、最值、单调区间）',
    description: 'Asin(ωx+φ)+b 的周期、值域、对称轴与单调区间',
    primary_verification_level: 'B_RULE',
    is_fallback: false,
    sort_order: 8,
  },

  // 三、数列 (4)
  {
    id: 'math-seq-01',
    subject: '高中数学',
    chapter_id: 'ch-seq',
    chapter_name: '三、数列',
    name: '等差数列通项与前 n 项和计算',
    description: '首项公差方程组、通项与前 n 项和最值',
    primary_verification_level: 'A_SYMBOLIC',
    is_fallback: false,
    sort_order: 9,
  },
  {
    id: 'math-seq-02',
    subject: '高中数学',
    chapter_id: 'ch-seq',
    chapter_name: '三、数列',
    name: '等比数列通项与前 n 项和计算',
    description: '公比 q=1 与 q≠1 分类讨论、通项与前 n 项和',
    primary_verification_level: 'A_SYMBOLIC',
    is_fallback: false,
    sort_order: 10,
  },
  {
    id: 'math-seq-03',
    subject: '高中数学',
    chapter_id: 'ch-seq',
    chapter_name: '三、数列',
    name: '已知 Sn 求 an（含 n=1 分段校验）',
    description: 'n≥2 时 an = Sn - S(n-1)，且必须单独校验 n=1 是否满足通式',
    primary_verification_level: 'A_SYMBOLIC',
    is_fallback: false,
    sort_order: 11,
  },
  {
    id: 'math-seq-04',
    subject: '高中数学',
    chapter_id: 'ch-seq',
    chapter_name: '三、数列',
    name: '裂项相消与错位相减基础求和',
    description: '分式裂项消元与等差×等比错位相减求和技巧',
    primary_verification_level: 'A_SYMBOLIC',
    is_fallback: false,
    sort_order: 12,
  },

  // 四、直线、圆与圆锥曲线（计算子集） (4)
  {
    id: 'math-conic-01',
    subject: '高中数学',
    chapter_id: 'ch-conic',
    chapter_name: '四、直线、圆与圆锥曲线（计算子集）',
    name: '直线方程与点到直线距离、直线与圆位置关系',
    description: '斜率存在性讨论、点线距离与圆的弦长/切线方程',
    primary_verification_level: 'A_SYMBOLIC',
    is_fallback: false,
    sort_order: 13,
  },
  {
    id: 'math-conic-02',
    subject: '高中数学',
    chapter_id: 'ch-conic',
    chapter_name: '四、直线、圆与圆锥曲线（计算子集）',
    name: '椭圆/双曲线/抛物线标准方程与几何性质',
    description: '焦点、离心率 e、渐近线与标准方程参数关系',
    primary_verification_level: 'A_SYMBOLIC',
    is_fallback: false,
    sort_order: 14,
  },
  {
    id: 'math-conic-03',
    subject: '高中数学',
    chapter_id: 'ch-conic',
    chapter_name: '四、直线、圆与圆锥曲线（计算子集）',
    name: '直线与圆锥曲线联立、判别式 Δ>0 检验与韦达定理',
    description: '联立消元、二次项系数非零及判别式 Δ>0 检验',
    primary_verification_level: 'B_RULE',
    is_fallback: false,
    sort_order: 15,
  },
  {
    id: 'math-conic-04',
    subject: '高中数学',
    chapter_id: 'ch-conic',
    chapter_name: '四、直线、圆与圆锥曲线（计算子集）',
    name: '圆锥曲线弦长公式与中点弦计算',
    description: '弦长公式、点差法与中点在曲线内部条件检验',
    primary_verification_level: 'B_RULE',
    is_fallback: false,
    sort_order: 16,
  },

  // 五、兜底考点 (1)
  {
    id: 'math-other-00',
    subject: '高中数学',
    chapter_id: 'ch-other',
    chapter_name: '五、其他数学考点（兜底）',
    name: '其他数学考点',
    description: '立体几何证明、概率统计建模、压轴证明或暂未归类的高中数学题（C 级人工复核）',
    primary_verification_level: 'C_HUMAN_REVIEW',
    is_fallback: true,
    sort_order: 99,
  },
];

export const KNOWLEDGE_NODE_MAP: Record<string, KnowledgeNode> = Object.fromEntries(
  KNOWLEDGE_NODES.map((node) => [node.id, node])
);

export function getKnowledgeNodeById(id: string): KnowledgeNode {
  return KNOWLEDGE_NODE_MAP[id] ?? KNOWLEDGE_NODE_MAP['math-other-00'];
}

export function getNodesByChapter(chapterId: string): KnowledgeNode[] {
  return KNOWLEDGE_NODES.filter((node) => node.chapter_id === chapterId).sort(
    (a, b) => a.sort_order - b.sort_order
  );
}
