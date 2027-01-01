import { getKnowledgeNodeById, KNOWLEDGE_NODES } from '../../../data/taxonomy';
import type { DifficultyTier, ErrorReasonCategory } from '../../../types/domain';
import { evaluateSafeMathExpression, verifyLevelB, verifyLevelC } from '../ruleVerify';
import type {
  AiRequest,
  AiTaskType,
  DiagnosePayload,
  DiagnosisResult,
  GeneratedVariantResult,
  GenerateVariantPayload,
  GradePayload,
  GradeResult,
  OcrResult,
  ProviderAdapter,
  ProviderExecutionResult,
  VerificationSpec,
  VerifyPayload,
  VerifyResult,
} from '../types';

export const LOCAL_DIAGNOSIS_LABEL = '本地规则诊断·非AI';
export const LOCAL_VARIANT_LABEL = '本地规则模板生成·rule_generated（非AI）';
export const LOCAL_FALLBACK_TEMPLATE_LABEL = '本地兜底模板·C级人工复核（非规则生成覆盖·非AI）';
export const LOCAL_OCR_UNAVAILABLE_GUIDE =
  '当前未接入外部 OCR 识题服务，系统不会编造识别文本。请对照原图使用数学符号快捷栏手动录入题干，并在提交前逐项核对括号、上下标与易混字符。';

const TIER_LABELS: Record<DifficultyTier, string> = {
  L1: 'L1 基础巩固',
  L2: 'L2 同构变式',
  L3: 'L3 综合迁移',
  L4: 'L4 易错拔高',
};

// ============================================================================
// 1. OCR 未接入实现（严禁编造识别文本）
// ============================================================================

export function createOcrUnavailableResult(): OcrResult {
  return {
    raw_text: null,
    confidence: null,
    risk_spans: [],
    status: 'unavailable',
    manual_input_required: true,
    fallback_guide: LOCAL_OCR_UNAVAILABLE_GUIDE,
  };
}

// ============================================================================
// 2. 错因诊断规则引擎（本地确定性，标注「本地规则诊断·非AI」）
// ============================================================================

interface NodeKeywordRule {
  nodeId: string;
  keywords: RegExp[];
}

const NODE_KEYWORD_RULES: NodeKeywordRule[] = [
  { nodeId: 'math-deriv-02', keywords: [/切线/, /切点/, /过点.*作.*切线/] },
  { nodeId: 'math-deriv-03', keywords: [/单调递增|单调递减|单调区间/, /导数.*单调/] },
  { nodeId: 'math-deriv-04', keywords: [/极值|极大值|极小值|闭区间.*最值/] },
  { nodeId: 'math-deriv-01', keywords: [/求导|导函数|f'\(x\)|复合函数/] },
  { nodeId: 'math-trig-01', keywords: [/同角三角|诱导公式|象限|sin\s*α|cos\s*α|\\sin|\\cos/] },
  { nodeId: 'math-trig-02', keywords: [/二倍角|辅助角|恒等变换|和差公式/] },
  { nodeId: 'math-trig-03', keywords: [/正弦定理|余弦定理|解三角形|\\triangle|三角形.*面积/] },
  { nodeId: 'math-trig-04', keywords: [/最小正周期|对称轴|三角函数.*图像|Asin/] },
  { nodeId: 'math-seq-03', keywords: [/已知\s*\$?S_n|S_n.*求.*a_n|n=1/] },
  { nodeId: 'math-seq-04', keywords: [/裂项相消|错位相减/] },
  { nodeId: 'math-seq-02', keywords: [/等比数列|公比/] },
  { nodeId: 'math-seq-01', keywords: [/等差数列|公差/] },
  { nodeId: 'math-conic-03', keywords: [/判别式|\\Delta|韦达定理|联立.*交点/] },
  { nodeId: 'math-conic-04', keywords: [/弦长公式|中点弦|点差法/] },
  { nodeId: 'math-conic-02', keywords: [/椭圆|双曲线|抛物线|离心率|渐近线|焦点/] },
  { nodeId: 'math-conic-01', keywords: [/点到直线|直线与圆|圆的弦长|斜率不存在/] },
];

function inferKnowledgeNodeId(stem: string, providedNodeId?: string): string {
  if (providedNodeId && KNOWLEDGE_NODES.some((n) => n.id === providedNodeId)) {
    return providedNodeId;
  }
  for (const rule of NODE_KEYWORD_RULES) {
    if (rule.keywords.some((re) => re.test(stem))) {
      return rule.nodeId;
    }
  }
  return 'math-other-00';
}

function normalizeCompact(text: string): string {
  return text.trim().replace(/\s+/g, '').replace(/[，,]/g, ',');
}

function tryParseSimpleNumber(str: string): number | null {
  const cleaned = str.trim().replace(/^\$|\$$/g, '');
  if (!cleaned) return null;
  // Support basic fractions like -3/4 or integers/decimals
  const frac = cleaned.match(/^([+-]?\d+(?:\.\d+)?)\s*\/\s*([+-]?\d+(?:\.\d+)?)$/);
  if (frac) {
    const num = Number(frac[1]);
    const den = Number(frac[2]);
    if (den !== 0 && Number.isFinite(num) && Number.isFinite(den)) return num / den;
  }
  const direct = Number(cleaned);
  return Number.isFinite(direct) ? direct : null;
}

export function diagnoseWithLocalRules(payload: DiagnosePayload): DiagnosisResult {
  const stem = payload.stem ?? '';
  const myAns = (payload.my_answer ?? '').trim();
  const correctAns = (payload.correct_answer ?? '').trim();
  const note = (payload.user_note ?? '').trim();
  const nodeId = inferKnowledgeNodeId(stem, payload.knowledge_node_id);
  const node = getKnowledgeNodeById(nodeId);

  const scores: Record<ErrorReasonCategory, number> = {
    概念理解偏差: 0,
    '公式/定理记错或漏条件': 0,
    '代数/符号计算失误': 0,
    审题漏看定义域或约束: 0,
    分类讨论不完整: 0,
    解题思路断层: 0,
    其他原因: 0.1,
  };

  const evidenceByCategory: Record<ErrorReasonCategory, string[]> = {
    概念理解偏差: [],
    '公式/定理记错或漏条件': [],
    '代数/符号计算失误': [],
    审题漏看定义域或约束: [],
    分类讨论不完整: [],
    解题思路断层: [],
    其他原因: [],
  };

  const addSignal = (cat: ErrorReasonCategory, weight: number, reason: string) => {
    scores[cat] += weight;
    evidenceByCategory[cat].push(reason);
  };

  const combinedText = `${stem} ${note}`;

  // A. 解题思路断层信号：未作答或明确表示不会/没思路
  if (
    !myAns ||
    /不会|没思路|空白|不知道|无从下手|卡住|略/.test(myAns) ||
    /没思路|不会做|卡壳/.test(note)
  ) {
    if (stem.trim().length > 0 && (!myAns || /不会|没思路|空白|不知道|无从下手/.test(myAns))) {
      addSignal(
        '解题思路断层',
        myAns ? 0.65 : 0.25,
        myAns
          ? `作答内容为 "${myAns}"，反映缺少切入步骤`
          : '未提供个人作答内容，仅可做基础启发式参考'
      );
    }
  }

  // B. 审题漏看定义域或约束（如 ln x 忽略 x>0、象限符号、Δ>0、闭区间端点）
  const hasDomainStem =
    /\\ln|ln\s*x|log|对数|定义域|分母|\\sqrt|根号|x\s*>\s*0/.test(stem);
  const myIncludesNegativeInf = /-\s*\\infty|-∞|-\s*inf|\(-/.test(myAns);
  const correctRestrictsZero = /\(\s*0\s*,|\[\s*0\s*,|x\s*>\s*0/.test(correctAns);
  if (hasDomainStem && myIncludesNegativeInf && correctRestrictsZero) {
    addSignal(
      '审题漏看定义域或约束',
      0.85,
      '题干含对数/根号等定义域约束，错答包含负无穷区间而正答受限于 x>0'
    );
  } else if (hasDomainStem && /定义域|漏看|忽略.*范围|忘记.*>0/.test(note)) {
    addSignal('审题漏看定义域或约束', 0.65, '题干含定义域约束且错因备注提示漏看范围');
  } else if (
    (nodeId === 'math-conic-03' || /判别式|\\Delta|两个.*交点/.test(stem)) &&
    myAns &&
    correctAns &&
    normalizeCompact(myAns) !== normalizeCompact(correctAns)
  ) {
    addSignal(
      '审题漏看定义域或约束',
      0.45,
      '联立方程类考点需先检验二次项系数非零与判别式 Δ>0 约束'
    );
  }

  if (/第[一二三四]象限|锐角|钝角|\(\s*\\frac\{\\pi\}\{2\}\s*,\s*\\pi\s*\)/.test(stem)) {
    const myNum = tryParseSimpleNumber(myAns);
    const corNum = tryParseSimpleNumber(correctAns);
    if (myNum !== null && corNum !== null && Math.abs(myNum + corNum) < 1e-6 && myNum !== 0) {
      addSignal(
        '审题漏看定义域或约束',
        0.78,
        '题干含象限/角范围约束，错答与正答互为相反数，疑似漏判象限符号'
      );
    }
  }

  // C. 分类讨论不完整（漏 q=1、漏斜率不存在、漏 n=1 分段、多解漏一解）
  const hasMultiAnswerCorrect = /或|;|；|±|\\pm|\{\s*.*,.*\}|分段|n\s*=\s*1/.test(correctAns);
  const myMissingBranch =
    Boolean(myAns) &&
    hasMultiAnswerCorrect &&
    !/或|;|；|±|\\pm|分段|n\s*=\s*1/.test(myAns);

  if (myMissingBranch) {
    addSignal(
      '分类讨论不完整',
      0.8,
      '正答包含多解/分段/± 情形，而错答仅给出单一分支'
    );
  }
  if (
    nodeId === 'math-seq-03' &&
    myAns &&
    correctAns &&
    (/n\s*=\s*1|分段/.test(correctAns) || /S_n/.test(stem)) &&
    !/n\s*=\s*1|分段/.test(myAns)
  ) {
    addSignal(
      '分类讨论不完整',
      0.65,
      '已知 Sn 求 an 考点未单独校验 n=1 是否满足通式'
    );
  }
  if (
    (nodeId === 'math-seq-02' && /q\s*=\s*1/.test(combinedText + correctAns)) ||
    (nodeId === 'math-conic-01' && /斜率不存在|x\s*=\s*0/.test(correctAns))
  ) {
    if (myAns && !/q\s*=\s*1|x\s*=\s*0|不存在/.test(myAns)) {
      addSignal(
        '分类讨论不完整',
        0.7,
        '未讨论公比 q=1 或直线斜率不存在的特殊分支'
      );
    }
  }

  // D. 代数/符号计算失误（正负号相反、系数差倍数、数值接近但计算偏移）
  if (myAns && correctAns && normalizeCompact(myAns) !== normalizeCompact(correctAns)) {
    const myNum = tryParseSimpleNumber(myAns);
    const corNum = tryParseSimpleNumber(correctAns);

    if (myNum !== null && corNum !== null) {
      if (Math.abs(myNum + corNum) < 1e-6 && myNum !== 0) {
        addSignal(
          '代数/符号计算失误',
          0.7,
          `错答 (${myAns}) 与正答 (${correctAns}) 绝对值相同但正负号相反`
        );
      } else if (
        corNum !== 0 &&
        (Math.abs(myNum / corNum - 2) < 1e-6 || Math.abs(myNum / corNum - 0.5) < 1e-6)
      ) {
        addSignal(
          '代数/符号计算失误',
          0.62,
          `错答 (${myAns}) 与正答 (${correctAns}) 恰好相差 2 倍，疑似漏乘/多乘系数或公式 1/2 因子`
        );
      } else if (Math.abs(myNum - corNum) <= Math.max(2, Math.abs(corNum) * 0.25)) {
        addSignal(
          '代数/符号计算失误',
          0.55,
          `错答 (${myAns}) 与正答 (${correctAns}) 数值接近但有算术偏差`
        );
      }
    } else {
      // Check sign difference in algebraic expressions like "2x+1" vs "2x-1"
      const stripSigns = (s: string) => normalizeCompact(s).replace(/[+-]/g, '');
      if (stripSigns(myAns) === stripSigns(correctAns) && stripSigns(myAns).length >= 2) {
        addSignal(
          '代数/符号计算失误',
          0.72,
          '错答与正答仅在加减正负号上存在差异'
        );
      }
    }
  }

  // E. 公式/定理记错或漏条件
  if (/公式|定理|求导法则|商的求导|余弦定理|正弦定理|韦达|弦长公式|渐近线/.test(combinedText)) {
    if (/记错|背错|漏了|少乘|写成/.test(note)) {
      addSignal('公式/定理记错或漏条件', 0.75, '错因备注与题型均指向公式记忆或条件遗漏');
    } else if (
      myAns &&
      correctAns &&
      normalizeCompact(myAns) !== normalizeCompact(correctAns) &&
      (nodeId === 'math-deriv-01' ||
        nodeId === 'math-trig-02' ||
        nodeId === 'math-trig-03' ||
        nodeId === 'math-conic-02')
    ) {
      addSignal(
        '公式/定理记错或漏条件',
        0.38,
        `所属考点「${node.name}」高频失分点为公式系数/符号记忆偏差`
      );
    }
  }

  // F. 概念理解偏差（“在某点”vs“过某点”、极值与驻点、必要/充分条件）
  if (/过点.*切线|在点.*切线|驻点|极值点|充分|必要|概念/.test(combinedText)) {
    if (
      (nodeId === 'math-deriv-02' && /过点|过\s*\(/.test(stem)) ||
      /混淆|概念|理解错/.test(note)
    ) {
      addSignal(
        '概念理解偏差',
        0.68,
        '题目涉及易混淆概念（如“过某点切线”与“在某点切线”或驻点与极值点辨析）'
      );
    }
  }

  // Rank categories
  const ranked = (Object.entries(scores) as Array<[ErrorReasonCategory, number]>).sort(
    (a, b) => b[1] - a[1]
  );

  const [bestCategory, rawScore] = ranked[0];
  const matchedEvidence = evidenceByCategory[bestCategory];

  // If no substantive signal matched, return low confidence honestly
  let finalCategory: ErrorReasonCategory = bestCategory;
  let confidence: number;
  let evidence: string[];

  if (matchedEvidence.length === 0 || rawScore < 0.25) {
    finalCategory = '其他原因';
    confidence = 0.28;
    evidence = [
      '输入题干或作答差异特征不足，本地规则引擎未命中高置信错因模式',
      `已按考点规则归类为：${node.name}`,
    ];
  } else {
    confidence = Number(Math.min(0.92, Math.max(0.32, rawScore)).toFixed(2));
    evidence = matchedEvidence;
  }

  const confidenceBand: DiagnosisResult['confidence_band'] =
    confidence >= 0.72 ? 'high' : confidence >= 0.48 ? 'medium' : 'low';

  const suggestionsMap: Record<ErrorReasonCategory, string[]> = {
    概念理解偏差: [
      '先对照教材辨析核心定义差异（如“在某点”与“过某点”、驻点与极值点）',
      '用 1 道 L1 基础题确认概念边界后再进阶',
    ],
    '公式/定理记错或漏条件': [
      '默写本题所涉公式并圈出适用条件（分母非零、角度/象限符号、1/2 系数）',
      '做 1 道同构变式核对公式代入步骤',
    ],
    '代数/符号计算失误': [
      '对去括号、移项、正负号变换单独列行验算，避免跳步',
      '算完后代回一个简单特值快速反向检验符号',
    ],
    审题漏看定义域或约束: [
      '解题第 1 步强制写出定义域与隐含约束（如 x>0、Δ>0、象限范围）',
      '最终答案写出前再与第 1 步约束逐项取交集',
    ],
    分类讨论不完整: [
      '遇到等比公比 q、直线斜率 k、已知 Sn 求 an 时，先列出特殊分支（q=1、斜率不存在、n=1）',
      '最后检查所有分支是否需要合并或分段书写',
    ],
    解题思路断层: [
      '先根据题干关键词定位二级考点，再尝试 L1 提示分步破题',
      '记录“卡住的那一步”对应的转化技巧，便于下次复练',
    ],
    其他原因: [
      '建议补充个人作答与标准答案差异，以便规则引擎或复盘更精准定位',
      '可手动选择最符合实际的错因分类（系统不会覆盖你的修改）',
    ],
  };

  return {
    knowledge_node_id: node.id,
    chapter_id: node.chapter_id,
    error_reason_category: finalCategory,
    confidence,
    confidence_band: confidenceBand,
    evidence,
    suggestions: suggestionsMap[finalCategory],
    label: LOCAL_DIAGNOSIS_LABEL,
    is_ai_generated: false,
  };
}

// ============================================================================
// 3. 参数化变式规则生成器（覆盖 4 章各 >=2 个考点，支持 L1–L4，输出 verification_spec）
// ============================================================================

export const SUPPORTED_RULE_VARIANT_NODES = [
  // 一、导数 (4 nodes)
  'math-deriv-01',
  'math-deriv-02',
  'math-deriv-03',
  'math-deriv-04',
  // 二、三角 (4 nodes)
  'math-trig-01',
  'math-trig-02',
  'math-trig-03',
  'math-trig-04',
  // 三、数列 (4 nodes)
  'math-seq-01',
  'math-seq-02',
  'math-seq-03',
  'math-seq-04',
  // 四、圆锥曲线 (4 nodes)
  'math-conic-01',
  'math-conic-02',
  'math-conic-03',
  'math-conic-04',
] as const;

function pickParam<T>(list: readonly T[], seed: number): T {
  const idx = Math.abs(Math.floor(seed)) % list.length;
  return list[idx];
}

function hashSeed(payload: GenerateVariantPayload): number {
  if (typeof payload.seed === 'number' && Number.isFinite(payload.seed)) {
    return Math.abs(Math.floor(payload.seed));
  }
  const raw = `${payload.knowledge_node_id}:${payload.tier}:${payload.problem_id ?? ''}:${payload.variant_index ?? 0}`;
  let h = 0;
  for (let i = 0; i < raw.length; i += 1) {
    h = (h * 31 + raw.charCodeAt(i)) >>> 0;
  }
  return h;
}

interface TemplateBody {
  stem: string;
  hint_step_1: string;
  hint_step_2: string;
  solution: string;
  answer: string;
  verification_spec: VerificationSpec;
}

function buildDeriv01(tier: DifficultyTier, seed: number): TemplateBody {
  const a = pickParam([2, 3, 4, 5], seed);
  const b = pickParam([1, 2, 3, 4], seed + 1);
  if (tier === 'L1') {
    const val = 3 * a + 2 * b - 1;
    return {
      stem: `已知函数 $f(x) = ${a}x^3 + ${b}x^2 - x + 1$，求 $f'(1)$ 的值。`,
      hint_step_1: '逐项应用幂函数求导法则 $(x^n)\' = nx^{n-1}$。',
      hint_step_2: '先写出导函数 $f\'(x)$，再代入 $x=1$ 计算。',
      solution: `由求导法则得 $f'(x) = ${3 * a}x^2 + ${2 * b}x - 1$，代入 $x=1$ 得 $f'(1) = ${3 * a} + ${2 * b} - 1 = ${val}$。`,
      answer: `${val}`,
      verification_spec: {
        task_type: 'derivative_at_point',
        symbols: ['x'],
        expr: `${a}*x^3 + ${b}*x^2 - x + 1`,
        expected_answer_sympy: `${val}`,
        constraints: ['x == 1'],
        level: 'A',
        params: { x: 1 },
      },
    };
  }
  if (tier === 'L2') {
    return {
      stem: `已知函数 $f(x) = e^{${a}x} + ${b}\\ln x$（$x > 0$），求导函数 $f'(x)$ 在 $x = 1$ 处的值 $f'(1)$。`,
      hint_step_1: '注意复合函数 $e^{ax}$ 求导需乘内层导数 $a$，且 $(\\ln x)\' = \\frac{1}{x}$。',
      hint_step_2: '将 $x=1$ 代入 $f\'(x) = ae^{ax} + \\frac{b}{x}$。',
      solution: `由链式法则得 $f'(x) = ${a}e^{${a}x} + \\frac{${b}}{x}$（$x>0$），故 $f'(1) = ${a}e^{${a}} + ${b}$。`,
      answer: `$${a}e^{${a}} + ${b}$`,
      verification_spec: {
        task_type: 'derivative_at_point',
        symbols: ['x'],
        expr: `exp(${a}*x) + ${b}*ln(x)`,
        expected_answer_sympy: `${a}*exp(${a}) + ${b}`,
        constraints: ['x > 0'],
        level: 'A',
        domain: 'x > 0',
      },
    };
  }
  if (tier === 'L3') {
    const val = a + b;
    return {
      stem: `已知函数 $f(x) = (${a}x + ${b})e^x$，求 $f'(0)$ 的值。`,
      hint_step_1: '使用乘积求导法则 $(uv)\' = u\'v + uv\'$。',
      hint_step_2: `化简 $f'(x) = (${a}x + ${a + b})e^x$ 后代入 $x=0$。`,
      solution: `$f'(x) = ${a}e^x + (${a}x + ${b})e^x = (${a}x + ${val})e^x$，代入 $x=0$ 得 $f'(0) = ${val}$。`,
      answer: `${val}`,
      verification_spec: {
        task_type: 'derivative_at_point',
        symbols: ['x'],
        expr: `(${a}*x + ${b})*exp(x)`,
        expected_answer_sympy: `${val}`,
        constraints: [],
        level: 'A',
      },
    };
  }
  // L4
  const val = 1 - a;
  return {
    stem: `已知函数 $f(x) = \\frac{\\ln x + ${a}}{x}$（$x > 0$），求 $f'(1)$ 的值。`,
    hint_step_1: '使用商的求导法则 $\\left(\\frac{u}{v}\\right)\' = \\frac{u\'v - uv\'}{v^2}$。',
    hint_step_2: '注意分子中减号后面的括号，避免符号出错。',
    solution: `$f'(x) = \\frac{\\frac{1}{x}\\cdot x - (\\ln x + ${a})\\cdot 1}{x^2} = \\frac{${1 - a} - \\ln x}{x^2}$，代入 $x=1$ 得 $f'(1) = ${val}$。`,
    answer: `${val}`,
    verification_spec: {
      task_type: 'derivative_at_point',
      symbols: ['x'],
      expr: `(ln(x) + ${a})/x`,
      expected_answer_sympy: `${val}`,
      constraints: ['x > 0'],
      level: 'A',
      domain: 'x > 0',
    },
  };
}

function buildDeriv02(tier: DifficultyTier, seed: number): TemplateBody {
  const a = pickParam([1, 2, 3], seed);
  const b = pickParam([2, 3, 4], seed + 1);
  if (tier === 'L1') {
    const k = 2 + a;
    const c = b - 1;
    const y0 = 1 + a + b;
    return {
      stem: `求曲线 $f(x) = x^2 + ${a}x + ${b}$ 在点 $(1, ${y0})$ 处的切线方程。`,
      hint_step_1: `点 $(1, ${y0})$ 在曲线上，直接用导数 $f'(1)$ 求切线斜率。`,
      hint_step_2: '再用点斜式 $y - y_0 = k(x - 1)$ 化简。',
      solution: `$f'(x) = 2x + ${a}$，在 $x=1$ 处斜率 $k = f'(1) = ${k}$。由点斜式得 $y - ${y0} = ${k}(x - 1)$，即 $y = ${k}x + ${c}$。`,
      answer: `$y = ${k}x + ${c}$`,
      verification_spec: {
        task_type: 'tangent_line',
        symbols: ['x'],
        expr: `x^2 + ${a}*x + ${b}`,
        expected_answer_sympy: `${k}*x + ${c}`,
        constraints: ['x0 == 1'],
        level: 'A',
      },
    };
  }
  if (tier === 'L2') {
    const k = 3 - a;
    const y0 = 1 - a;
    return {
      stem: `求曲线 $f(x) = x^3 - ${a}x$ 在点 $(1, ${y0})$ 处的切线方程。`,
      hint_step_1: `先求导 $f'(x) = 3x^2 - ${a}$，计算切点斜率 $k = f'(1)$。`,
      hint_step_2: '代入点斜式并整理为斜截式。',
      solution: `$f'(x) = 3x^2 - ${a}$，故 $k = f'(1) = ${k}$。切线方程为 $y - (${y0}) = ${k}(x - 1)$，整理得 $y = ${k}x - 2$。`,
      answer: `$y = ${k}x - 2$`,
      verification_spec: {
        task_type: 'tangent_line',
        symbols: ['x'],
        expr: `x^3 - ${a}*x`,
        expected_answer_sympy: `${k}*x - 2`,
        constraints: ['x0 == 1'],
        level: 'A',
      },
    };
  }
  if (tier === 'L3') {
    const k = 1 + a;
    return {
      stem: `求曲线 $f(x) = \\ln x + ${a}x$（$x > 0$）在点 $(1, ${a})$ 处的切线方程。`,
      hint_step_1: `求导得 $f'(x) = \\frac{1}{x} + ${a}$，注意定义域 $x>0$。`,
      hint_step_2: `利用点斜式 $y - ${a} = ${k}(x - 1)$ 整理。`,
      solution: `$f'(x) = \\frac{1}{x} + ${a}$，斜率 $k = f'(1) = ${k}$，切线方程为 $y - ${a} = ${k}(x - 1)$，即 $y = ${k}x - 1$。`,
      answer: `$y = ${k}x - 1$`,
      verification_spec: {
        task_type: 'tangent_line',
        symbols: ['x'],
        expr: `ln(x) + ${a}*x`,
        expected_answer_sympy: `${k}*x - 1`,
        constraints: ['x > 0'],
        level: 'A',
        domain: 'x > 0',
      },
    };
  }
  // L4: 过曲线外一点作切线
  const sq = a * a;
  return {
    stem: `过点 $P(0, -${sq})$ 作曲线 $y = x^2$ 的切线，求斜率为正的那条切线方程。`,
    hint_step_1: `点 $P(0, -${sq})$ 不在曲线上！必须先设切点为 $(t, t^2)$。`,
    hint_step_2: `写出切线 $y = 2tx - t^2$，代入 $P(0, -${sq})$ 解出 $t$，并取斜率 $2t > 0$ 的解。`,
    solution: `设切点为 $(t, t^2)$，则切线斜率 $k = 2t$，切线方程为 $y - t^2 = 2t(x - t)$，即 $y = 2tx - t^2$。代入 $(0, -${sq})$ 得 $-${sq} = -t^2 \\Rightarrow t = \\pm ${a}$。取斜率为正者 $t = ${a}$，切线方程为 $y = ${2 * a}x - ${sq}$。`,
    answer: `$y = ${2 * a}x - ${sq}$`,
    verification_spec: {
      task_type: 'tangent_line_external',
      symbols: ['x'],
      expr: 'x^2',
      expected_answer_sympy: `${2 * a}*x - ${sq}`,
      constraints: ['slope > 0'],
      level: 'A',
    },
  };
}

function buildDeriv03(tier: DifficultyTier, seed: number): TemplateBody {
  const a = pickParam([1, 2, 3, 4], seed);
  if (tier === 'L1') {
    return {
      stem: `求函数 $f(x) = x^2 - ${2 * a}x + 1$ 的单调递减区间。`,
      hint_step_1: `先求导函数 $f'(x) = 2x - ${2 * a}$。`,
      hint_step_2: '解不等式 $f\'(x) < 0$ 即可。',
      solution: `$f'(x) = 2x - ${2 * a}$，令 $f'(x) < 0$ 得 $x < ${a}$，故单调递减区间为 $(-\\infty, ${a})$。`,
      answer: `$(-\\infty, ${a})$`,
      verification_spec: {
        task_type: 'monotonicity_interval',
        symbols: ['x'],
        expr: `x^2 - ${2 * a}*x + 1`,
        expected_answer_sympy: `Interval.open(-oo, ${a})`,
        constraints: [],
        level: 'A',
      },
    };
  }
  if (tier === 'L2') {
    return {
      stem: `求函数 $f(x) = \\ln x - \\frac{x}{${a}}$ 的单调递增区间。`,
      hint_step_1: '第一步务必先写定义域：$x > 0$！',
      hint_step_2: `求导 $f'(x) = \\frac{1}{x} - \\frac{1}{${a}}$，解 $f'(x) > 0$ 并与 $x > 0$ 取交集。`,
      solution: `定义域为 $(0, +\\infty)$。$f'(x) = \\frac{1}{x} - \\frac{1}{${a}} = \\frac{${a} - x}{${a}x}$。令 $f'(x) > 0$ 且 $x > 0$，得 $0 < x < ${a}$，故单调递增区间为 $(0, ${a})$。`,
      answer: `$(0, ${a})$`,
      verification_spec: {
        task_type: 'monotonicity_interval',
        symbols: ['x'],
        expr: `ln(x) - x/${a}`,
        expected_answer_sympy: `Interval.open(0, ${a})`,
        constraints: ['x > 0'],
        level: 'A',
        domain: 'x > 0',
      },
    };
  }
  if (tier === 'L3') {
    const coef = 3 * a * a;
    return {
      stem: `求函数 $f(x) = x^3 - ${coef}x$ 的单调递减区间。`,
      hint_step_1: `求导并因式分解：$f'(x) = 3(x^2 - ${a * a})$。`,
      hint_step_2: `解二次不等式 $3(x - ${a})(x + ${a}) < 0$。`,
      solution: `$f'(x) = 3x^2 - ${coef} = 3(x - ${a})(x + ${a})$，令 $f'(x) < 0$ 得 $-${a} < x < ${a}$，故单调递减区间为 $(-${a}, ${a})$。`,
      answer: `$(-${a}, ${a})$`,
      verification_spec: {
        task_type: 'monotonicity_interval',
        symbols: ['x'],
        expr: `x^3 - ${coef}*x`,
        expected_answer_sympy: `Interval.open(-${a}, ${a})`,
        constraints: [],
        level: 'A',
      },
    };
  }
  // L4
  const bound = a - 1;
  return {
    stem: `求函数 $f(x) = (x - ${a})e^x$ 的单调递减区间。`,
    hint_step_1: '利用乘积求导法则并提取公因式 $e^x > 0$。',
    hint_step_2: '因 $e^x > 0$ 恒成立，导数符号仅由线性因子决定。',
    solution: `$f'(x) = e^x + (x - ${a})e^x = (x - ${bound})e^x$。因为 $e^x > 0$，令 $f'(x) < 0$ 得 $x < ${bound}$，故单调递减区间为 $(-\\infty, ${bound})$。`,
    answer: `$(-\\infty, ${bound})$`,
    verification_spec: {
      task_type: 'monotonicity_interval',
      symbols: ['x'],
      expr: `(x - ${a})*exp(x)`,
      expected_answer_sympy: `Interval.open(-oo, ${bound})`,
      constraints: [],
      level: 'A',
    },
  };
}

function buildTrig01(tier: DifficultyTier, seed: number): TemplateBody {
  const [p, q, r] = pickParam(
    [
      [3, 4, 5],
      [5, 12, 13],
      [8, 15, 17],
    ] as const,
    seed
  );

  if (tier === 'L1') {
    return {
      stem: `已知 $\\alpha \\in \\left(0, \\frac{\\pi}{2}\\right)$ 且 $\\sin\\alpha = \\frac{${p}}{${r}}$，求 $\\cos\\alpha$ 的值。`,
      hint_step_1: '应用同角关系 $\\sin^2\\alpha + \\cos^2\\alpha = 1$。',
      hint_step_2: '第一象限余弦值为正。',
      solution: `因 $\\alpha \\in (0, \\frac{\\pi}{2})$，故 $\\cos\\alpha > 0$，从而 $\\cos\\alpha = \\sqrt{1 - \\left(\\frac{${p}}{${r}}\\right)^2} = \\frac{${q}}{${r}}$。`,
      answer: `$\\frac{${q}}{${r}}$`,
      verification_spec: {
        task_type: 'trig_value',
        symbols: ['alpha'],
        expr: `sqrt(1 - (${p}/${r})^2)`,
        expected_answer_sympy: `${q}/${r}`,
        constraints: ['alpha > 0', 'alpha < pi/2'],
        level: 'A',
      },
    };
  }
  if (tier === 'L2') {
    return {
      stem: `已知 $\\alpha \\in \\left(\\frac{\\pi}{2}, \\pi\\right)$ 且 $\\sin\\alpha = \\frac{${p}}{${r}}$，求 $\\tan\\alpha$ 的值。`,
      hint_step_1: '先判断 $\\alpha$ 在第二象限，故 $\\cos\\alpha < 0$。',
      hint_step_2: '由 $\\tan\\alpha = \\frac{\\sin\\alpha}{\\cos\\alpha}$ 计算并保留负号。',
      solution: `因 $\\alpha \\in (\\frac{\\pi}{2}, \\pi)$，故 $\\cos\\alpha = -\\sqrt{1 - \\frac{${p * p}}{${r * r}}} = -\\frac{${q}}{${r}}$，于是 $\\tan\\alpha = \\frac{${p}/${r}}{-${q}/${r}} = -\\frac{${p}}{${q}}$。`,
      answer: `$-\\frac{${p}}{${q}}$`,
      verification_spec: {
        task_type: 'trig_value',
        symbols: ['alpha'],
        expr: `(${p}/${r})/(-${q}/${r})`,
        expected_answer_sympy: `-${p}/${q}`,
        constraints: ['alpha > pi/2', 'alpha < pi'],
        level: 'A',
      },
    };
  }
  if (tier === 'L3') {
    const num = p + q;
    const den = p - q; // negative since p < q
    return {
      stem: `已知 $\\tan\\alpha = \\frac{${p}}{${q}}$，求 $\\frac{\\sin\\alpha + \\cos\\alpha}{\\sin\\alpha - \\cos\\alpha}$ 的值。`,
      hint_step_1: '分子分母同除以 $\\cos\\alpha$（显然 $\\cos\\alpha \\ne 0$），转化为关于 $\\tan\\alpha$ 的分式。',
      hint_step_2: `代入 $\\tan\\alpha = \\frac{${p}}{${q}}$ 化简。`,
      solution: `分子分母同除以 $\\cos\\alpha$ 得 $\\frac{\\tan\\alpha + 1}{\\tan\\alpha - 1} = \\frac{\\frac{${p}}{${q}} + 1}{\\frac{${p}}{${q}} - 1} = \\frac{${num}}{${den}}$。`,
      answer: `$\\frac{${num}}{${den}}$`,
      verification_spec: {
        task_type: 'trig_value',
        symbols: ['t'],
        expr: `(t + 1)/(t - 1)`,
        expected_answer_sympy: `${num}/${den}`,
        constraints: ['t != 1'],
        level: 'A',
        params: { t: p / q },
      },
    };
  }
  // L4: 第三象限 + 诱导公式
  const diff = q - p;
  return {
    stem: `已知 $\\alpha \\in \\left(\\pi, \\frac{3\\pi}{2}\\right)$ 且 $\\cos\\alpha = -\\frac{${q}}{${r}}$，求 $\\sin(\\pi - \\alpha) + \\cos(\\pi + \\alpha)$ 的值。`,
    hint_step_1: '先用诱导公式化简：$\\sin(\\pi - \\alpha) = \\sin\\alpha$，$\\cos(\\pi + \\alpha) = -\\cos\\alpha$。',
    hint_step_2: '再由第三象限确定 $\\sin\\alpha < 0$，代入求值。',
    solution: `原式 $= \\sin\\alpha - \\cos\\alpha$。因 $\\alpha \\in (\\pi, \\frac{3\\pi}{2})$，有 $\\sin\\alpha = -\\frac{${p}}{${r}}$，故原式 $= -\\frac{${p}}{${r}} - \\left(-\\frac{${q}}{${r}}\\right) = \\frac{${diff}}{${r}}$。`,
    answer: `$\\frac{${diff}}{${r}}$`,
    verification_spec: {
      task_type: 'trig_induction',
      symbols: ['alpha'],
      expr: `(-${p}/${r}) - (-${q}/${r})`,
      expected_answer_sympy: `${diff}/${r}`,
      constraints: ['alpha > pi', 'alpha < 3*pi/2'],
      level: 'A',
    },
  };
}

function buildTrig03(tier: DifficultyTier, seed: number): TemplateBody {
  const k = pickParam([1, 2, 3], seed);
  if (tier === 'L1') {
    const a = 3 * k;
    const b = 4 * k;
    const c = 5 * k;
    const area = 6 * k * k;
    return {
      stem: `在 $\\triangle ABC$ 中，已知 $a = ${a}$，$b = ${b}$，$C = 90^\\circ$，求斜边 $c$ 与 $\\triangle ABC$ 的面积 $S$。`,
      hint_step_1: '由勾股定理（或余弦定理）求 $c = \\sqrt{a^2 + b^2}$。',
      hint_step_2: '面积公式 $S = \\frac{1}{2}ab\\sin C$。',
      solution: `$c = \\sqrt{${a}^2 + ${b}^2} = ${c}$，面积 $S = \\frac{1}{2}\\times ${a}\\times ${b} = ${area}$。`,
      answer: `$c = ${c},\\ S = ${area}$`,
      verification_spec: {
        task_type: 'triangle_solve',
        symbols: ['a', 'b'],
        expr: 'sqrt(a^2 + b^2)',
        expected_answer_sympy: `${c}`,
        constraints: ['a > 0', 'b > 0'],
        level: 'B',
        triangle_sides: [a, b, c],
        numeric_expected: c,
        numeric_candidate: Math.hypot(a, b),
        tolerance: 1e-6,
        sample_points: [{ inputs: { a, b }, expected: c }],
      },
    };
  }
  if (tier === 'L2') {
    const a = 3 * k;
    const b = 5 * k;
    const c = 7 * k;
    return {
      stem: `在 $\\triangle ABC$ 中，已知 $a = ${a}$，$b = ${b}$，$C = 120^\\circ$，求边 $c$ 的长度。`,
      hint_step_1: '直接应用余弦定理 $c^2 = a^2 + b^2 - 2ab\\cos C$。',
      hint_step_2: '注意 $\\cos 120^\\circ = -\\frac{1}{2}$，负负得正。',
      solution: `由余弦定理得 $c^2 = ${a}^2 + ${b}^2 - 2\\times ${a}\\times ${b}\\times \\left(-\\frac{1}{2}\\right) = ${a * a + b * b + a * b} = ${c}^2$，又 $c > 0$，故 $c = ${c}$。`,
      answer: `${c}`,
      verification_spec: {
        task_type: 'triangle_cosine_law',
        symbols: ['a', 'b'],
        expr: 'sqrt(a^2 + b^2 + a*b)',
        expected_answer_sympy: `${c}`,
        constraints: ['a > 0', 'b > 0'],
        level: 'B',
        triangle_sides: [a, b, c],
        numeric_expected: c,
        numeric_candidate: Math.sqrt(a * a + b * b + a * b),
        tolerance: 1e-6,
        sample_points: [{ inputs: { a, b }, expected: c }],
      },
    };
  }
  if (tier === 'L3') {
    const a = 5 * k;
    const b = 8 * k;
    const c = 7 * k;
    return {
      stem: `在 $\\triangle ABC$ 中，已知 $a = ${a}$，$b = ${b}$，$C = 60^\\circ$，求边 $c$ 的长度。`,
      hint_step_1: '应用余弦定理 $c^2 = a^2 + b^2 - 2ab\\cos 60^\\circ$。',
      hint_step_2: '核验三边是否满足两边之和大于第三边。',
      solution: `$c^2 = ${a}^2 + ${b}^2 - 2\\times ${a}\\times ${b}\\times \\frac{1}{2} = ${a * a + b * b - a * b} = ${c}^2$，故 $c = ${c}$（且 $${a}+${c}>${b}$ 满足三角形不等式）。`,
      answer: `${c}`,
      verification_spec: {
        task_type: 'triangle_cosine_law',
        symbols: ['a', 'b'],
        expr: 'sqrt(a^2 + b^2 - a*b)',
        expected_answer_sympy: `${c}`,
        constraints: ['a > 0', 'b > 0'],
        level: 'B',
        triangle_sides: [a, b, c],
        sample_points: [{ inputs: { a, b }, expected: c }],
      },
    };
  }
  // L4
  const a = 7 * k;
  const b = 8 * k;
  const c = 3 * k;
  return {
    stem: `在 $\\triangle ABC$ 中，已知三边 $a = ${a}$，$b = ${b}$，$c = ${c}$，求内角 $A$ 的大小。`,
    hint_step_1: '应用余弦定理求 $\\cos A = \\frac{b^2 + c^2 - a^2}{2bc}$。',
    hint_step_2: '结合 $A \\in (0^\\circ, 180^\\circ)$ 确定唯一角。',
    solution: `$\\cos A = \\frac{${b}^2 + ${c}^2 - ${a}^2}{2\\times ${b}\\times ${c}} = \\frac{${b * b + c * c - a * a}}{${2 * b * c}} = \\frac{1}{2}$，因 $A \\in (0^\\circ, 180^\\circ)$，故 $A = 60^\\circ$（即 $\\frac{\\pi}{3}$）。`,
    answer: `$60^\\circ$`,
    verification_spec: {
      task_type: 'triangle_angle',
      symbols: ['a', 'b', 'c'],
      expr: '(b^2 + c^2 - a^2)/(2*b*c)',
      expected_answer_sympy: '1/2',
      constraints: ['a > 0', 'b > 0', 'c > 0'],
      level: 'B',
      triangle_sides: [a, b, c],
      numeric_expected: 0.5,
      numeric_candidate: (b * b + c * c - a * a) / (2 * b * c),
      sample_points: [{ inputs: { a, b, c }, expected: 0.5 }],
    },
  };
}

function buildSeq01(tier: DifficultyTier, seed: number): TemplateBody {
  const a1 = pickParam([1, 2, 3, 4], seed);
  const d = pickParam([2, 3, 4], seed + 1);
  if (tier === 'L1') {
    const n = 8;
    const an = a1 + (n - 1) * d;
    return {
      stem: `已知等差数列 $\\{a_n\\}$ 的首项 $a_1 = ${a1}$，公差 $d = ${d}$，求第 ${n} 项 $a_{${n}}$。`,
      hint_step_1: '使用等差数列通项公式 $a_n = a_1 + (n-1)d$。',
      hint_step_2: `注意系数是 $(n-1) = ${n - 1}$，不是 $n$。`,
      solution: `$a_{${n}} = a_1 + (${n} - 1)d = ${a1} + ${n - 1}\\times ${d} = ${an}$。`,
      answer: `${an}`,
      verification_spec: {
        task_type: 'seq_arithmetic_term',
        symbols: ['n'],
        expr: `${a1} + (n - 1)*${d}`,
        expected_answer_sympy: `${an}`,
        constraints: ['n >= 1'],
        level: 'A',
        params: { n },
      },
    };
  }
  if (tier === 'L2') {
    const n = 10;
    const sn = n * a1 + (n * (n - 1) * d) / 2;
    return {
      stem: `已知等差数列 $\\{a_n\\}$ 的首项 $a_1 = ${a1}$，公差 $d = ${d}$，求前 ${n} 项和 $S_{${n}}$。`,
      hint_step_1: '使用前 $n$ 项和公式 $S_n = na_1 + \\frac{n(n-1)}{2}d$。',
      hint_step_2: `代入 $n=${n}$ 仔细核算乘积。`,
      solution: `$S_{${n}} = ${n}\\times ${a1} + \\frac{${n}\\times ${n - 1}}{2}\\times ${d} = ${n * a1} + ${((n * (n - 1)) / 2) * d} = ${sn}$。`,
      answer: `${sn}`,
      verification_spec: {
        task_type: 'seq_arithmetic_sum',
        symbols: ['n'],
        expr: `n*${a1} + n*(n - 1)*${d}/2`,
        expected_answer_sympy: `${sn}`,
        constraints: ['n >= 1'],
        level: 'A',
        params: { n },
      },
    };
  }
  if (tier === 'L3') {
    const a2 = a1 + d;
    const a5 = a1 + 4 * d;
    const s10 = 10 * a1 + 45 * d;
    return {
      stem: `在等差数列 $\\{a_n\\}$ 中，已知 $a_2 = ${a2}$，$a_5 = ${a5}$，求前 $10$ 项和 $S_{10}$。`,
      hint_step_1: '先由 $a_5 - a_2 = 3d$ 求出公差 $d$，再反推 $a_1 = a_2 - d$。',
      hint_step_2: '代入 $S_{10} = 10a_1 + 45d$ 计算。',
      solution: `$3d = a_5 - a_2 = ${a5 - a2} \\Rightarrow d = ${d}$，故 $a_1 = ${a2} - ${d} = ${a1}$，从而 $S_{10} = 10\\times ${a1} + 45\\times ${d} = ${s10}$。`,
      answer: `${s10}`,
      verification_spec: {
        task_type: 'seq_arithmetic_sum',
        symbols: ['a1', 'd'],
        expr: '10*a1 + 45*d',
        expected_answer_sympy: `${s10}`,
        constraints: [],
        level: 'A',
        params: { a1, d },
      },
    };
  }
  // L4: 前 n 项和最大值
  const m = pickParam([3, 4, 5], seed);
  const first = 2 * m + 1;
  const maxSum = (m + 1) * (m + 1);
  return {
    stem: `已知等差数列 $\\{a_n\\}$ 的首项 $a_1 = ${first}$，公差 $d = -2$，求其前 $n$ 项和 $S_n$ 的最大值。`,
    hint_step_1: `写出通项 $a_n = ${first} - 2(n - 1)$，找最后一个非负项。`,
    hint_step_2: '令 $a_n \\ge 0$ 确定项数 $n$，再求对应的 $S_n$。',
    solution: `$a_n = ${first + 2} - 2n$，令 $a_n \\ge 0$ 得 $n \\le ${m + 1}.5$，故前 $${m + 1}$ 项为正，第 $${m + 2}$ 项起为负。最大和 $S_{${m + 1}} = \\frac{(${first} + 1)\\times ${m + 1}}{2} = ${maxSum}$。`,
    answer: `${maxSum}`,
    verification_spec: {
      task_type: 'seq_arithmetic_max_sum',
      symbols: ['n'],
      expr: `n*${first} - n*(n - 1)`,
      expected_answer_sympy: `${maxSum}`,
      constraints: ['n >= 1'],
      level: 'A',
      params: { n: m + 1 },
    },
  };
}

function buildSeq02(tier: DifficultyTier, seed: number): TemplateBody {
  const a1 = pickParam([1, 2, 3], seed);
  const q = pickParam([2, 3], seed + 1);
  if (tier === 'L1') {
    const a4 = a1 * q * q * q;
    return {
      stem: `已知等比数列 $\\{a_n\\}$ 的首项 $a_1 = ${a1}$，公比 $q = ${q}$，求第 $4$ 项 $a_4$。`,
      hint_step_1: '等比数列通项为 $a_n = a_1 q^{n-1}$。',
      hint_step_2: `代入 $n=4$ 得 $a_4 = ${a1}\\times ${q}^3$。`,
      solution: `$a_4 = a_1 q^3 = ${a1} \\times ${q}^3 = ${a4}$。`,
      answer: `${a4}`,
      verification_spec: {
        task_type: 'seq_geometric_term',
        symbols: ['n'],
        expr: `${a1}*${q}^(n - 1)`,
        expected_answer_sympy: `${a4}`,
        constraints: ['n >= 1', 'q != 0'],
        level: 'A',
        params: { n: 4, q },
      },
    };
  }
  if (tier === 'L2') {
    const s4 = (a1 * (Math.pow(q, 4) - 1)) / (q - 1);
    return {
      stem: `已知等比数列 $\\{a_n\\}$ 的首项 $a_1 = ${a1}$，公比 $q = ${q}$，求前 $4$ 项和 $S_4$。`,
      hint_step_1: '因 $q \\ne 1$，套用 $S_n = a_1 \\frac{q^n - 1}{q - 1}$。',
      hint_step_2: '逐项核对分子 $q^4 - 1$ 与分母 $q - 1$。',
      solution: `$S_4 = ${a1} \\times \\frac{${q}^4 - 1}{${q} - 1} = ${s4}$。`,
      answer: `${s4}`,
      verification_spec: {
        task_type: 'seq_geometric_sum',
        symbols: ['n'],
        expr: `${a1}*(${q}^n - 1)/(${q} - 1)`,
        expected_answer_sympy: `${s4}`,
        constraints: ['q != 1'],
        level: 'A',
        params: { n: 4, q },
      },
    };
  }
  if (tier === 'L3') {
    const s5 = 11 * a1;
    return {
      stem: `已知等比数列 $\\{a_n\\}$ 的首项 $a_1 = ${a1}$，公比 $q = -2$，求前 $5$ 项和 $S_5$。`,
      hint_step_1: '注意负公比的奇次幂仍为负：$(-2)^5 = -32$。',
      hint_step_2: '代入 $S_5 = a_1 \\frac{1 - q^5}{1 - q}$ 计算。',
      solution: `$S_5 = ${a1} \\times \\frac{1 - (-2)^5}{1 - (-2)} = ${a1} \\times \\frac{33}{3} = ${s5}$。`,
      answer: `${s5}`,
      verification_spec: {
        task_type: 'seq_geometric_sum',
        symbols: ['a1'],
        expr: 'a1*(1 - (-2)^5)/(1 - (-2))',
        expected_answer_sympy: `${s5}`,
        constraints: ['q != 1'],
        level: 'A',
        params: { a1, q: -2 },
      },
    };
  }
  // L4: 含 q=1 分类讨论
  const k = pickParam([2, 3, 4], seed);
  return {
    stem: `已知等比数列 $\\{a_n\\}$ 的首项 $a_1 = ${k}$，前 $3$ 项和满足 $S_3 = 3a_1$，求公比 $q$ 的所有可能值。`,
    hint_step_1: '不要直接用 $\\frac{1-q^3}{1-q}$ 而漏掉 $q = 1$！先检验 $q = 1$ 是否成立。',
    hint_step_2: '写成 $a_1(1 + q + q^2) = 3a_1$ 统一求解。',
    solution: `由 $S_3 = a_1(1 + q + q^2) = 3a_1$ 且 $a_1 = ${k} \\ne 0$，得 $q^2 + q - 2 = 0$，即 $(q - 1)(q + 2) = 0$，解得 $q = 1$ 或 $q = -2$。`,
    answer: `$q = 1$ 或 $q = -2$`,
    verification_spec: {
      task_type: 'seq_geometric_equation',
      symbols: ['q'],
      expr: 'q^2 + q - 2',
      expected_answer_sympy: '{1, -2}',
      constraints: ['q != 0'],
      level: 'A',
    },
  };
}

function buildSeq03(tier: DifficultyTier, seed: number): TemplateBody {
  const k = pickParam([1, 2, 3], seed);
  const c = pickParam([1, 2, 3], seed + 1);
  if (tier === 'L1') {
    return {
      stem: `已知数列 $\\{a_n\\}$ 的前 $n$ 项和 $S_n = ${k}n^2$，求通项公式 $a_n$。`,
      hint_step_1: '分两步：先算 $a_1 = S_1$，再算 $n \\ge 2$ 时 $a_n = S_n - S_{n-1}$。',
      hint_step_2: '把 $n=1$ 代入通式检验是否能合并。',
      solution: `当 $n=1$ 时，$a_1 = S_1 = ${k}$。当 $n \\ge 2$ 时，$a_n = S_n - S_{n-1} = ${k}n^2 - ${k}(n-1)^2 = ${2 * k}n - ${k}$。检验 $n=1$ 得 $${2 * k}(1) - ${k} = ${k} = a_1$，故 $a_n = ${2 * k}n - ${k}$。`,
      answer: `$a_n = ${2 * k}n - ${k}$`,
      verification_spec: {
        task_type: 'seq_sn_to_an',
        symbols: ['n'],
        expr: `${k}*n^2 - ${k}*(n - 1)^2`,
        expected_answer_sympy: `${2 * k}*n - ${k}`,
        constraints: ['n >= 1'],
        level: 'A',
      },
    };
  }
  if (tier === 'L2') {
    return {
      stem: `已知数列 $\\{a_n\\}$ 的前 $n$ 项和 $S_n = ${k}n^2 + ${c}$，求通项公式 $a_n$。`,
      hint_step_1: '当 $n=1$ 时 $a_1 = S_1$；当 $n \\ge 2$ 时 $a_n = S_n - S_{n-1}$。',
      hint_step_2: '务必检验 $n=1$ 是否满足 $n \\ge 2$ 时的表达式！',
      solution: `当 $n=1$ 时，$a_1 = S_1 = ${k + c}$。当 $n \\ge 2$ 时，$a_n = (${k}n^2 + ${c}) - (${k}(n-1)^2 + ${c}) = ${2 * k}n - ${k}$。当 $n=1$ 时通式值为 $${k} \\ne ${k + c}$，不能合并，故 $a_n = \\begin{cases} ${k + c}, & n = 1, \\\\ ${2 * k}n - ${k}, & n \\ge 2. \\end{cases}$`,
      answer: `$a_1 = ${k + c};\\ a_n = ${2 * k}n - ${k}\\ (n \\ge 2)$`,
      verification_spec: {
        task_type: 'seq_sn_to_an_piecewise',
        symbols: ['n'],
        expr: `${k}*n^2 + ${c}`,
        expected_answer_sympy: `Piecewise((${k + c}, Eq(n, 1)), (${2 * k}*n - ${k}, n >= 2))`,
        constraints: ['n >= 1'],
        level: 'A',
      },
    };
  }
  if (tier === 'L3') {
    const a1 = 1 + c;
    return {
      stem: `已知数列 $\\{a_n\\}$ 的前 $n$ 项和 $S_n = 2^n + ${c - 1}$，求 $a_1$ 与 $n \\ge 2$ 时的 $a_n$。`,
      hint_step_1: `先求 $a_1 = S_1 = 2 + ${c - 1}$。`,
      hint_step_2: '再由 $S_n - S_{n-1} = 2^n - 2^{n-1} = 2^{n-1}$ 并检验 $n=1$。',
      solution: `$a_1 = S_1 = ${a1}$；当 $n \\ge 2$ 时，$a_n = S_n - S_{n-1} = 2^n - 2^{n-1} = 2^{n-1}$。因 $2^{1-1} = 1 \\ne ${a1}$，需分段写出。`,
      answer: `$a_1 = ${a1};\\ a_n = 2^{n-1}\\ (n \\ge 2)$`,
      verification_spec: {
        task_type: 'seq_sn_to_an_piecewise',
        symbols: ['n'],
        expr: `2^n + ${c - 1}`,
        expected_answer_sympy: `Piecewise((${a1}, Eq(n, 1)), (2^(n - 1), n >= 2))`,
        constraints: ['n >= 1'],
        level: 'A',
      },
    };
  }
  // L4
  const a1 = k + 1 + c;
  const a3 = 5 * k + 1;
  const sum = a1 + a3;
  return {
    stem: `已知数列 $\\{a_n\\}$ 的前 $n$ 项和 $S_n = ${k}n^2 + n + ${c}$，求 $a_1 + a_3$ 的值。`,
    hint_step_1: '切勿把 $n=1$ 直接代入 $S_n - S_{n-1}$！$a_1$ 必须用 $S_1$ 计算。',
    hint_step_2: '$a_3 = S_3 - S_2$，再与 $a_1 = S_1$ 相加。',
    solution: `$a_1 = S_1 = ${a1}$；当 $n \\ge 2$ 时，$a_n = S_n - S_{n-1} = ${2 * k}n + ${1 - k}$，故 $a_3 = ${a3}$，因此 $a_1 + a_3 = ${a1} + ${a3} = ${sum}$。`,
    answer: `${sum}`,
    verification_spec: {
      task_type: 'seq_sn_to_an_value',
      symbols: ['n'],
      expr: `${k}*n^2 + n + ${c}`,
      expected_answer_sympy: `${sum}`,
      constraints: ['n >= 1'],
      level: 'A',
    },
  };
}

function buildConic01(tier: DifficultyTier, seed: number): TemplateBody {
  const k = pickParam([1, 2, 3], seed);
  if (tier === 'L1') {
    const c = 3 * k + 10;
    return {
      stem: `求点 $P(${k}, 0)$ 到直线 $3x + 4y - ${c} = 0$ 的距离 $d$。`,
      hint_step_1: '应用点到直线距离公式 $d = \\frac{|Ax_0 + By_0 + C|}{\\sqrt{A^2 + B^2}}$。',
      hint_step_2: '分母 $\\sqrt{3^2 + 4^2} = 5$。',
      solution: `$d = \\frac{|3\\times ${k} + 4\\times 0 - ${c}|}{\\sqrt{3^2 + 4^2}} = \\frac{10}{5} = 2$。`,
      answer: `2`,
      verification_spec: {
        task_type: 'point_to_line_distance',
        symbols: ['x', 'y'],
        expr: `abs(3*x + 4*y - ${c})/5`,
        expected_answer_sympy: '2',
        constraints: [],
        level: 'A',
        params: { x: k, y: 0 },
      },
    };
  }
  if (tier === 'L2') {
    const c = 3 * k + 15;
    return {
      stem: `求直线 $3x + 4y - ${c} = 0$ 被圆 $(x - ${k})^2 + y^2 = 25$ 所截得的弦长。`,
      hint_step_1: `先求圆心 $(${k}, 0)$ 到直线的距离 $d$。`,
      hint_step_2: '由垂径定理，弦长 $= 2\\sqrt{r^2 - d^2}$。',
      solution: `圆心 $(${k}, 0)$ 到直线距离 $d = \\frac{|3\\times ${k} - ${c}|}{5} = 3$，半径 $r = 5$，故弦长为 $2\\sqrt{5^2 - 3^2} = 8$。`,
      answer: `8`,
      verification_spec: {
        task_type: 'circle_chord_length',
        symbols: ['r', 'd'],
        expr: '2*sqrt(r^2 - d^2)',
        expected_answer_sympy: '8',
        constraints: ['r > d', 'd >= 0'],
        level: 'A',
        params: { r: 5, d: 3 },
      },
    };
  }
  if (tier === 'L3') {
    const r = 3 * k;
    const y0 = 5 * k;
    return {
      stem: `过点 $(0, ${y0})$ 作圆 $x^2 + y^2 = ${r * r}$ 的切线，求切线斜率 $m$ 的值。`,
      hint_step_1: `设切线方程为 $y = mx + ${y0}$（先验证 $x=0$ 不是切线）。`,
      hint_step_2: `由圆心到切线距离等于半径 $r = ${r}$ 建立关于 $m$ 的方程。`,
      solution: `由 $\\frac{${y0}}{\\sqrt{m^2 + 1}} = ${r}$ 得 $m^2 + 1 = \\frac{25}{9}$，故 $m^2 = \\frac{16}{9}$，解得 $m = \\pm\\frac{4}{3}$。`,
      answer: `$\\pm\\frac{4}{3}$`,
      verification_spec: {
        task_type: 'circle_tangent_slope',
        symbols: ['m'],
        expr: `${y0}/sqrt(m^2 + 1) - ${r}`,
        expected_answer_sympy: '{4/3, -4/3}',
        constraints: [],
        level: 'A',
      },
    };
  }
  // L4: 斜率不存在切线
  const a = pickParam([2, 3, 4], seed);
  return {
    stem: `求过原点 $O(0, 0)$ 且与圆 $x^2 + y^2 - ${2 * a}x = 0$ 相切的直线方程。`,
    hint_step_1: `先配方确定圆心 $(${a}, 0)$ 与半径 $r = ${a}$。`,
    hint_step_2: '注意原点恰好在圆上，且连心线在 $x$ 轴上，切线垂直于 $x$ 轴（斜率不存在）。',
    solution: `圆方程可化为 $(x - ${a})^2 + y^2 = ${a * a}$，圆心为 $(${a}, 0)$，半径为 $${a}$。原点 $(0, 0)$ 在圆上且与圆心连线沿 $x$ 轴，故切线垂直于 $x$ 轴，方程为 $x = 0$。`,
    answer: `$x = 0$`,
    verification_spec: {
      task_type: 'circle_tangent_vertical',
      symbols: ['x', 'y'],
      expr: `(x - ${a})^2 + y^2 - ${a * a}`,
      expected_answer_sympy: 'Eq(x, 0)',
      constraints: ['a > 0'],
      level: 'A',
      params: { a },
    },
  };
}

function buildConic02(tier: DifficultyTier, seed: number): TemplateBody {
  const m = pickParam([1, 2, 3], seed);
  if (tier === 'L1') {
    const a2 = 25 * m * m;
    const b2 = 16 * m * m;
    return {
      stem: `求椭圆 $\\frac{x^2}{${a2}} + \\frac{y^2}{${b2}} = 1$ 的离心率 $e$。`,
      hint_step_1: `读取 $a^2 = ${a2}$，$b^2 = ${b2}$，由 $c^2 = a^2 - b^2$ 求 $c$。`,
      hint_step_2: '椭圆离心率 $e = \\frac{c}{a} \\in (0, 1)$。',
      solution: `$a = ${5 * m}$，$b = ${4 * m}$，$c = \\sqrt{a^2 - b^2} = ${3 * m}$，故离心率 $e = \\frac{c}{a} = \\frac{3}{5}$。`,
      answer: `$\\frac{3}{5}$`,
      verification_spec: {
        task_type: 'ellipse_eccentricity',
        symbols: ['a', 'b'],
        expr: 'sqrt(a^2 - b^2)/a',
        expected_answer_sympy: '3/5',
        constraints: ['a > b', 'b > 0', 'e in (0, 1)'],
        level: 'A',
        params: { a: 5 * m, b: 4 * m, e: 0.6 },
      },
    };
  }
  if (tier === 'L2') {
    const a2 = 9 * m * m;
    const b2 = 16 * m * m;
    return {
      stem: `求双曲线 $\\frac{x^2}{${a2}} - \\frac{y^2}{${b2}} = 1$ 的离心率 $e$ 与渐近线方程。`,
      hint_step_1: '双曲线中 $c^2 = a^2 + b^2$（注意是加号，且 $e > 1$）。',
      hint_step_2: '焦点在 $x$ 轴上，渐近线方程为 $y = \\pm\\frac{b}{a}x$。',
      solution: `$a = ${3 * m}$，$b = ${4 * m}$，$c = \\sqrt{a^2 + b^2} = ${5 * m}$，故 $e = \\frac{5}{3}$，渐近线方程为 $y = \\pm\\frac{4}{3}x$。`,
      answer: `$e = \\frac{5}{3},\\ y = \\pm\\frac{4}{3}x$`,
      verification_spec: {
        task_type: 'hyperbola_properties',
        symbols: ['a', 'b'],
        expr: 'sqrt(a^2 + b^2)/a',
        expected_answer_sympy: '5/3',
        constraints: ['a > 0', 'b > 0', 'e > 1'],
        level: 'A',
        params: { a: 3 * m, b: 4 * m, e: 5 / 3 },
      },
    };
  }
  if (tier === 'L3') {
    return {
      stem: `求抛物线 $y^2 = ${4 * m}x$ 的焦点坐标与准线方程。`,
      hint_step_1: `对照标准方程 $y^2 = 2px$，求出 $p = ${2 * m}$。`,
      hint_step_2: '焦点为 $(\\frac{p}{2}, 0)$，准线为 $x = -\\frac{p}{2}$。',
      solution: `由 $2p = ${4 * m}$ 得 $\\frac{p}{2} = ${m}$，故焦点坐标为 $(${m}, 0)$，准线方程为 $x = -${m}$。`,
      answer: `焦点 $(${m}, 0)$，准线 $x = -${m}$`,
      verification_spec: {
        task_type: 'parabola_focus',
        symbols: ['p'],
        expr: 'p/2',
        expected_answer_sympy: `${m}`,
        constraints: ['p > 0'],
        level: 'A',
        params: { p: 2 * m },
      },
    };
  }
  // L4
  const a2 = 25 * m * m;
  const b2 = 16 * m * m;
  return {
    stem: `已知中心在原点、焦点在 $x$ 轴上的椭圆长轴长为 $${10 * m}$，离心率 $e = \\frac{3}{5}$，求该椭圆的标准方程。`,
    hint_step_1: `由长轴长 $2a = ${10 * m}$ 求 $a$，再用 $c = ae$ 求 $c$。`,
    hint_step_2: '由 $b^2 = a^2 - c^2$ 写出焦点在 $x$ 轴的标准方程。',
    solution: `$a = ${5 * m}$，$c = ae = ${3 * m}$，$b^2 = a^2 - c^2 = ${b2}$，故标准方程为 $\\frac{x^2}{${a2}} + \\frac{y^2}{${b2}} = 1$。`,
    answer: `$\\frac{x^2}{${a2}} + \\frac{y^2}{${b2}} = 1$`,
    verification_spec: {
      task_type: 'ellipse_standard_eq',
      symbols: ['x', 'y'],
      expr: `x^2/${a2} + y^2/${b2}`,
      expected_answer_sympy: `Eq(x^2/${a2} + y^2/${b2}, 1)`,
      constraints: ['a > b', 'b > 0'],
      level: 'A',
      params: { a: 5 * m, b: 4 * m },
    },
  };
}

function buildConic03(tier: DifficultyTier, seed: number): TemplateBody {
  const p = pickParam([1, 2, 3], seed);
  if (tier === 'L1') {
    const sumX = 6 * p;
    const delta = 32 * p * p;
    return {
      stem: `直线 $y = x - ${p}$ 与抛物线 $y^2 = ${4 * p}x$ 交于 $A(x_1, y_1), B(x_2, y_2)$ 两点，先检验判别式 $\\Delta > 0$，再求 $x_1 + x_2$ 的值。`,
      hint_step_1: '联立消去 $y$，化为关于 $x$ 的一元二次方程。',
      hint_step_2: '确认 $\\Delta > 0$ 后使用韦达定理 $x_1 + x_2 = -\\frac{b}{a}$。',
      solution: `联立得 $(x - ${p})^2 = ${4 * p}x \\Rightarrow x^2 - ${sumX}x + ${p * p} = 0$。判别式 $\\Delta = ${36 * p * p} - ${4 * p * p} = ${delta} > 0$，由韦达定理得 $x_1 + x_2 = ${sumX}$。`,
      answer: `${sumX}`,
      verification_spec: {
        task_type: 'conic_vieta',
        symbols: ['p'],
        expr: '6*p',
        expected_answer_sympy: `${sumX}`,
        constraints: ['delta > 0', 'p > 0'],
        level: 'B',
        params: { p, delta },
        sample_points: [{ inputs: { p }, expected: sumX }],
      },
    };
  }
  if (tier === 'L2') {
    return {
      stem: `判断直线 $y = x + ${p}$ 与抛物线 $y^2 = ${4 * p}x$ 的公共点个数。`,
      hint_step_1: '联立消元得到一元二次方程。',
      hint_step_2: '通过判别式 $\\Delta$ 的符号判定交点个数。',
      solution: `联立得 $(x + ${p})^2 = ${4 * p}x \\Rightarrow x^2 - ${2 * p}x + ${p * p} = 0$，即 $(x - ${p})^2 = 0$。$\\Delta = 0$，故直线与抛物线相切，恰有 $1$ 个公共点。`,
      answer: `1`,
      verification_spec: {
        task_type: 'conic_discriminant',
        symbols: ['p'],
        expr: `(2*p)^2 - 4*p^2`,
        expected_answer_sympy: '0',
        constraints: ['p > 0'],
        level: 'B',
        params: { p },
        numeric_expected: 0,
        numeric_candidate: 0,
        sample_points: [{ inputs: { p }, expected: 0 }],
      },
    };
  }
  if (tier === 'L3') {
    const sumX = 8 * p;
    const prodX = 4 * p * p;
    const delta = 48 * p * p;
    return {
      stem: `直线 $y = x - ${2 * p}$ 与抛物线 $y^2 = ${4 * p}x$ 交于 $A(x_1, y_1), B(x_2, y_2)$ 两点，求 $|x_1 - x_2|$ 的值。`,
      hint_step_1: `联立消 $y$ 得 $x^2 - ${sumX}x + ${prodX} = 0$，先检验 $\\Delta > 0$。`,
      hint_step_2: '利用 $|x_1 - x_2| = \\sqrt{(x_1 + x_2)^2 - 4x_1 x_2}$ 计算。',
      solution: `联立得 $x^2 - ${sumX}x + ${prodX} = 0$，$\\Delta = ${delta} > 0$，故 $x_1 + x_2 = ${sumX}, x_1 x_2 = ${prodX}$，于是 $|x_1 - x_2| = \\sqrt{${delta}} = ${4 * p}\\sqrt{3}$。`,
      answer: `$${4 * p}\\sqrt{3}$`,
      verification_spec: {
        task_type: 'conic_vieta_diff',
        symbols: ['p'],
        expr: '4*p*sqrt(3)',
        expected_answer_sympy: `${4 * p}*sqrt(3)`,
        constraints: ['delta > 0', 'p > 0'],
        level: 'B',
        params: { p, delta },
        sample_points: [{ inputs: { p }, expected: 4 * p * Math.sqrt(3) }],
      },
    };
  }
  // L4: 直线与椭圆联立求参数范围 (Δ > 0)
  return {
    stem: `若直线 $y = x + m$ 与椭圆 $\\frac{x^2}{${4 * p * p}} + \\frac{y^2}{${p * p}} = 1$ 有两个不同交点，求实数 $m$ 的取值范围。`,
    hint_step_1: `将 $y = x + m$ 代入椭圆方程，整理成关于 $x$ 的一元二次方程 $5x^2 + 8mx + 4m^2 - ${4 * p * p} = 0$。`,
    hint_step_2: '由两个不同交点等价于判别式 $\\Delta > 0$ 解出 $m$ 的范围。',
    solution: `联立消 $y$ 得 $5x^2 + 8mx + 4m^2 - ${4 * p * p} = 0$。令 $\\Delta = 64m^2 - 20(4m^2 - ${4 * p * p}) = ${80 * p * p} - 16m^2 > 0$，得 $m^2 < ${5 * p * p}$，故 $-\\sqrt{5}\\cdot ${p} < m < \\sqrt{5}\\cdot ${p}$。`,
    answer: `$(-${p}\\sqrt{5}, ${p}\\sqrt{5})$`,
    verification_spec: {
      task_type: 'conic_param_range',
      symbols: ['m', 'p'],
      expr: `80*p^2 - 16*m^2`,
      expected_answer_sympy: `Interval.open(-${p}*sqrt(5), ${p}*sqrt(5))`,
      constraints: ['p > 0', 'delta > 0'],
      level: 'B',
      params: { p, m: 0, delta: 80 * p * p },
      sample_points: [
        { inputs: { p, m: 0 }, expected: 80 * p * p },
        { inputs: { p, m: p }, expected: 64 * p * p },
      ],
    },
  };
}

function buildFallbackNodeTemplate(
  nodeId: string,
  tier: DifficultyTier,
  stemHint?: string
): TemplateBody {
  const node = getKnowledgeNodeById(nodeId);
  return {
    stem: `【${node.name} · ${tier} 模板练习】请结合原题关键条件，独立完成该考点的核心推导并写出完整定义域与分类讨论过程。${stemHint ? `（参考背景：${stemHint.slice(0, 40)}）` : ''}`,
    hint_step_1: '先列出题目中的全部显性与隐含约束条件。',
    hint_step_2: '分步骤写出核心公式与中间检验结果。',
    solution: '本题为 C 级兜底结构化模板，请对照教材与标准步骤逐项自查推理完整性与边界条件。',
    answer: '见解析步骤（C 级人工复核，不做自动验算结论）',
    verification_spec: {
      task_type: 'custom_human_review',
      symbols: ['x'],
      expr: 'x',
      expected_answer_sympy: '',
      constraints: [],
      level: 'C',
    },
  };
}

// ============================================================================
// 3B. Phase 2B W1 新增 3 个参数化考点模板与退化拦截（严格仅用 SymPy 6 类 task_type）
//     - math-deriv-04（B 级 numeric_tolerance，不改 SymPy 下诚实降级披露）
//     - math-trig-02（A 级 expr_equivalence）
//     - math-seq-04（A 级 sequence_sum）
// ============================================================================

export interface GuardedTemplateBuildResult {
  valid: boolean;
  degraded: boolean;
  reason?: string;
  body: TemplateBody;
}

function decodeMixedRadix(seed: number, radices: readonly number[]): number[] {
  let rem = Math.abs(Math.floor(seed));
  const indices: number[] = [];
  for (const r of radices) {
    indices.push(rem % r);
    rem = Math.floor(rem / r);
  }
  return indices;
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function fmtSignedTerm(val: number): string {
  if (val === 0) return '';
  return val > 0 ? ` + ${val}` : ` - ${Math.abs(val)}`;
}

function fmtShiftExpr(base: string, shift: number): string {
  if (shift === 0) return base;
  return shift > 0 ? `${base} + ${shift}` : `${base} - ${Math.abs(shift)}`;
}

function fmtCoeffFactor(coeff: number, sym: string): string {
  if (coeff === 1) return sym;
  if (coeff === -1) return `-${sym}`;
  return `${coeff}${sym}`;
}

// ---------- 考点一：math-deriv-04（函数的极值与闭区间最值，无参/定参，B 级） ----------

export type Deriv04L2Span = 'left_dom' | 'crit_dom' | 'right_dom';
export type Deriv04L4Mode = 'inside' | 'outside_left';

export interface Deriv04Params {
  // L1
  a?: number;
  c?: number;
  // L2
  span?: Deriv04L2Span;
  L?: number;
  R?: number;
  askUniqueMaximizer?: boolean;
  // L3
  b?: number;
  k?: number;
  x_L?: number;
  x_R?: number;
  // L4
  mode?: Deriv04L4Mode;
}

export function buildDeriv04WithParams(
  tier: DifficultyTier,
  params: Deriv04Params
): GuardedTemplateBuildResult {
  const degrade = (reason: string): GuardedTemplateBuildResult => ({
    valid: false,
    degraded: true,
    reason,
    body: buildFallbackNodeTemplate('math-deriv-04', tier),
  });

  if (tier === 'L1') {
    const a = params.a ?? 1;
    const c = params.c ?? 0;
    if (!Number.isFinite(a) || !Number.isFinite(c) || a <= 0) {
      return degrade(`math-deriv-04 L1 退化拦截: 要求 a > 0 且系数有限（实际 a=${a}, c=${c}）`);
    }
    const f = (x: number) => x ** 3 - 3 * a * a * x + c;
    const minVal = -2 * a ** 3 + c;
    const xLeft = a - 0.5;
    const xRight = a + 0.5;
    const coefX = 3 * a * a;
    const polyLatex = `x^3 - ${coefX}x${fmtSignedTerm(c)}`;
    const polySympy = `x^3 - ${coefX}*x${fmtSignedTerm(c)}`;
    return {
      valid: true,
      degraded: false,
      body: {
        stem: `已知函数 $f(x) = ${polyLatex}$，求函数 $f(x)$ 的极小值。`,
        hint_step_1: `先求导 $f'(x) = 3x^2 - ${coefX}$ 并因式分解求全部驻点。`,
        hint_step_2: '判断各驻点左右 $f\'(x)$ 的正负变化（或用 $f\'\'(x)=6x$ 符号），识别极小值点后代入原函数 $f(x)$。',
        solution: `1. $f'(x) = 3x^2 - ${coefX} = 3(x - ${a})(x + ${a})$，驻点为 $x = -${a}$ 与 $x = ${a}$；\n2. 当 $x \\in (-\\infty, -${a})$ 时 $f'(x) > 0$，$x \\in (-${a}, ${a})$ 时 $f'(x) < 0$，$x \\in (${a}, +\\infty)$ 时 $f'(x) > 0$；\n3. 故 $x = ${a}$ 为极小值点，极小值为 $f(${a}) = ${a ** 3} - ${3 * a ** 3}${fmtSignedTerm(c)} = ${minVal}$。`,
        answer: `${minVal}`,
        verification_spec: {
          task_type: 'numeric_tolerance',
          symbols: ['x'],
          expr: polySympy,
          expected_answer_sympy: `${minVal}`,
          constraints: [
            'a > 0',
            '3*x0^2 - 3*a^2 == 0',
            '6*x0 > 0',
            '3*(x0 - 0.5)^2 - 3*a^2 < 0',
            '3*(x0 + 0.5)^2 - 3*a^2 > 0',
            'ans < (x0 - 0.5)^3 - 3*a^2*(x0 - 0.5) + c',
            'ans < (x0 + 0.5)^3 - 3*a^2*(x0 + 0.5) + c',
          ],
          level: 'B',
          tolerance: 1e-6,
          params: { x: a, a, c, x0: a, ans: minVal },
          sample_points: [
            { inputs: { x: a }, expected: minVal },
            { inputs: { x: xLeft }, expected: f(xLeft) },
            { inputs: { x: xRight }, expected: f(xRight) },
          ],
        },
      },
    };
  }

  if (tier === 'L2') {
    const a = params.a ?? 1;
    const c = params.c ?? 0;
    const span: Deriv04L2Span = params.span ?? 'right_dom';
    if (!Number.isFinite(a) || !Number.isFinite(c) || a <= 0) {
      return degrade(`math-deriv-04 L2 退化拦截: 要求 a > 0 且系数有限（实际 a=${a}, c=${c}）`);
    }

    const sgn = span === 'left_dom' ? -1 : 1;
    const defaultL = span === 'crit_dom' ? -2 * a : span === 'right_dom' ? 0 : -3 * a;
    const defaultR = span === 'crit_dom' ? a : span === 'right_dom' ? 3 * a : 0;
    const L = params.L ?? defaultL;
    const R = params.R ?? defaultR;
    if (!Number.isFinite(L) || !Number.isFinite(R) || L >= R) {
      return degrade(`math-deriv-04 L2 退化拦截: 闭区间非法，要求 L < R（实际 [${L}, ${R}]）`);
    }

    const f = (x: number) => sgn * (x ** 3 - 3 * a * a * x) + c;
    const interiorCrits = [-a, a].filter((pt) => pt > L && pt < R);
    if (interiorCrits.length === 0) {
      return degrade(`math-deriv-04 L2 退化拦截: 区间 (${L}, ${R}) 内无严格内部驻点`);
    }

    // Check tied maximizer if caller asks for a unique maximizer x
    const candidates = [L, ...interiorCrits, R];
    const maxVal = Math.max(...candidates.map(f));
    const maximizers = candidates.filter((pt) => Math.abs(f(pt) - maxVal) < 1e-9);
    if (params.askUniqueMaximizer && maximizers.length > 1) {
      return degrade(
        `math-deriv-04 L2 退化拦截: 区间 [${L}, ${R}] 存在多个等高最大值点 (${maximizers.join(', ')})，不可追问唯一取点`
      );
    }

    const xOpt = maximizers[0];
    const xCrit = interiorCrits[0];
    const coefX = 3 * a * a;
    const polyLatex =
      sgn === 1
        ? `x^3 - ${coefX}x${fmtSignedTerm(c)}`
        : `-x^3 + ${coefX}x${fmtSignedTerm(c)}`;
    const polySympy =
      sgn === 1
        ? `x^3 - ${coefX}*x${fmtSignedTerm(c)}`
        : `-x^3 + ${coefX}*x${fmtSignedTerm(c)}`;
    const derivLatex = sgn === 1 ? `3x^2 - ${coefX}` : `-3x^2 + ${coefX}`;

    const valListLatex = candidates
      .map((pt) => `$f(${pt}) = ${f(pt)}$`)
      .join('，');

    return {
      valid: true,
      degraded: false,
      body: {
        stem: `求函数 $f(x) = ${polyLatex}$ 在闭区间 $[${L}, ${R}]$ 上的最大值。`,
        hint_step_1: '求导找驻点，仅保留落在给定闭区间内部的驻点。',
        hint_step_2: '分别计算区间内驻点与两个闭区间端点处的函数值，比较取最大者。',
        solution: `1. $f'(x) = ${derivLatex} = 0 \\Rightarrow x = \\pm ${a}$，落在开区间 $(${L}, ${R})$ 内的驻点为 $x = ${interiorCrits.join(', ')}$；\n2. 比较端点与内部驻点函数值：${valListLatex}；\n3. 故函数在闭区间 $[${L}, ${R}]$ 上的最大值为 $${maxVal}$。`,
        answer: `${maxVal}`,
        verification_spec: {
          task_type: 'numeric_tolerance',
          symbols: ['x'],
          expr: polySympy,
          expected_answer_sympy: `${maxVal}`,
          constraints: [
            'a > 0',
            'L < R',
            'x_crit > L',
            'x_crit < R',
            'x >= L',
            'x <= R',
            '3*x_crit^2 - 3*a^2 == 0',
            'ans >= sgn*(L^3 - 3*a^2*L) + c',
            'ans >= sgn*(x_crit^3 - 3*a^2*x_crit) + c',
            'ans >= sgn*(R^3 - 3*a^2*R) + c',
          ],
          level: 'B',
          tolerance: 1e-6,
          params: { x: xOpt, a, c, sgn, L, R, x_crit: xCrit, ans: maxVal },
          sample_points: [
            { inputs: { x: L }, expected: f(L) },
            { inputs: { x: xCrit }, expected: f(xCrit) },
            { inputs: { x: R }, expected: f(R) },
          ],
        },
      },
    };
  }

  if (tier === 'L3') {
    const a = params.a ?? 1;
    const b = params.b ?? 0;
    const k = params.k ?? 1;
    const defaultXL = k === 1 ? Math.exp(-1) : 1;
    const defaultXR = k === 1 ? Math.E : Math.exp(2);
    const xL = params.x_L ?? defaultXL;
    const xR = params.x_R ?? defaultXR;

    if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0) {
      return degrade(`math-deriv-04 L3 退化拦截: 要求 a > 0（实际 a=${a}, b=${b}）`);
    }
    if (k !== 1 && k !== 2) {
      return degrade(`math-deriv-04 L3 退化拦截: 不支持的题型参数 k=${k}`);
    }
    if (!Number.isFinite(xL) || !Number.isFinite(xR) || xL <= 0 || xL >= xR) {
      return degrade(
        `math-deriv-04 L3 退化拦截: 含 ln(x) 闭区间必须严格满足 0 < x_L < x_R（实际 [${xL}, ${xR}]）`
      );
    }

    const xCrit = k; // k=1 -> x=1, k=2 -> x=2
    if (!(xCrit > xL && xCrit < xR)) {
      return degrade(
        `math-deriv-04 L3 退化拦截: 驻点 x=${xCrit} 不严格位于开区间 (${xL}, ${xR}) 内`
      );
    }

    const f = (x: number) => a * (x - k * Math.log(x)) + b;
    const aPrefixLatex = a === 1 ? '' : `${a}`;
    const aPrefixSympy = `${a}*`;

    if (k === 1) {
      const constTerm = b - a;
      const ansVal = f(xR);
      const ansSympy = `${a}*exp(1)${fmtSignedTerm(constTerm)}`;
      const ansLatex = `${fmtCoeffFactor(a, 'e')}${fmtSignedTerm(constTerm)}`;
      const fxLatex = `${aPrefixLatex}(x - \\ln x)${fmtSignedTerm(b)}`;
      const fxSympy = `${aPrefixSympy}(x - ln(x))${fmtSignedTerm(b)}`;
      return {
        valid: true,
        degraded: false,
        body: {
          stem: `求函数 $f(x) = ${fxLatex}$ 在闭区间 $\\left[\\frac{1}{e}, e\\right]$ 上的最大值。`,
          hint_step_1: '先确认定义域 $x > 0$，闭区间整体位于定义域内；求导 $f\'(x)$ 并找驻点。',
          hint_step_2: '判断区间内单调性，比较驻点与两个端点的函数值（注意 $e \\approx 2.718$ 与 $\\frac{1}{e} \\approx 0.368$ 的大小比较）。',
          solution: `1. 定义域为 $x > 0$，$\\left[\\frac{1}{e}, e\\right] \\subset (0, +\\infty)$；\n2. $f'(x) = ${a}\\left(1 - \\frac{1}{x}\\right) = \\frac{${a}(x - 1)}{x}$，令 $f'(x) = 0$ 得驻点 $x = 1 \\in (\\frac{1}{e}, e)$；\n3. 在 $(\\frac{1}{e}, 1)$ 上递减、$(1, e)$ 上递增，比较端点：$f\\left(\\frac{1}{e}\\right) = ${aPrefixLatex}\\left(\\frac{1}{e} + 1\\right)${fmtSignedTerm(b)}$，$f(e) = ${ansLatex}$；\n4. 因 $e - 1 > \\frac{1}{e} + 1$ 且 $a = ${a} > 0$，故最大值为 $${ansLatex}$。`,
          answer: `$${ansLatex}$`,
          verification_spec: {
            task_type: 'numeric_tolerance',
            symbols: ['x'],
            expr: fxSympy,
            expected_answer_sympy: ansSympy,
            domain: 'x > 0',
            constraints: [
              'a > 0',
              'x_L > 0',
              'x_L < x_R',
              'x_crit > x_L',
              'x_crit < x_R',
              'x >= x_L',
              'x <= x_R',
              'a*(1 - 1/x_crit) == 0',
              'ans >= a*(x_L - ln(x_L)) + b',
              'ans >= a*(x_crit - ln(x_crit)) + b',
              'ans >= a*(x_R - ln(x_R)) + b',
            ],
            level: 'B',
            tolerance: 1e-6,
            params: { x: xR, a, b, x_L: xL, x_R: xR, x_crit: xCrit, ans: ansVal },
            sample_points: [
              { inputs: { x: xL }, expected: f(xL) },
              { inputs: { x: xCrit }, expected: f(xCrit) },
              { inputs: { x: xR }, expected: f(xR) },
            ],
          },
        },
      };
    }

    // k === 2: minimum on [1, e^2]
    const constPart = 2 * a + b;
    const lnCoeff = 2 * a;
    const ansVal = f(xCrit);
    const ansSympy = `${constPart} - ${lnCoeff}*ln(2)`;
    const ansLatex =
      constPart === 0 ? `-${lnCoeff}\\ln 2` : `${constPart} - ${lnCoeff}\\ln 2`;
    const fxLatex = `${aPrefixLatex}(x - 2\\ln x)${fmtSignedTerm(b)}`;
    const fxSympy = `${aPrefixSympy}(x - 2*ln(x))${fmtSignedTerm(b)}`;
    return {
      valid: true,
      degraded: false,
      body: {
        stem: `求函数 $f(x) = ${fxLatex}$ 在闭区间 $[1, e^2]$ 上的最小值。`,
        hint_step_1: '先确认定义域 $x > 0$，闭区间 $[1, e^2]$ 位于定义域内；求导 $f\'(x)$ 并找驻点。',
        hint_step_2: '由导数正负变化确定区间内先减后增，在内部驻点处取得闭区间最小值。',
        solution: `1. 定义域为 $x > 0$，$[1, e^2] \\subset (0, +\\infty)$；\n2. $f'(x) = ${a}\\left(1 - \\frac{2}{x}\\right) = \\frac{${a}(x - 2)}{x}$，令 $f'(x) = 0$ 得唯一驻点 $x = 2 \\in (1, e^2)$；\n3. 在 $(1, 2)$ 上 $f'(x) < 0$ 递减，在 $(2, e^2)$ 上 $f'(x) > 0$ 递增；\n4. 故最小值为 $f(2) = ${a}(2 - 2\\ln 2)${fmtSignedTerm(b)} = ${ansLatex}$。`,
        answer: `$${ansLatex}$`,
        verification_spec: {
          task_type: 'numeric_tolerance',
          symbols: ['x'],
          expr: fxSympy,
          expected_answer_sympy: ansSympy,
          domain: 'x > 0',
          constraints: [
            'a > 0',
            'x_L > 0',
            'x_L < x_R',
            'x_crit > x_L',
            'x_crit < x_R',
            'x >= x_L',
            'x <= x_R',
            'a*(1 - 2/x_crit) == 0',
            'ans <= a*(x_L - 2*ln(x_L)) + b',
            'ans <= a*(x_crit - 2*ln(x_crit)) + b',
            'ans <= a*(x_R - 2*ln(x_R)) + b',
          ],
          level: 'B',
          tolerance: 1e-6,
          params: { x: xCrit, a, b, x_L: xL, x_R: xR, x_crit: xCrit, ans: ansVal },
          sample_points: [
            { inputs: { x: xL }, expected: f(xL) },
            { inputs: { x: xCrit }, expected: f(xCrit) },
            { inputs: { x: xR }, expected: f(xR) },
          ],
        },
      },
    };
  }

  // L4: (x - a)e^x + c
  const a = params.a ?? 2;
  const c = params.c ?? 0;
  const mode: Deriv04L4Mode = params.mode ?? 'inside';
  const xCrit = a - 1;
  const defaultL = mode === 'inside' ? a - 2 : a;
  const defaultR = mode === 'inside' ? a + 1 : a + 2;
  const L = params.L ?? defaultL;
  const R = params.R ?? defaultR;

  if (!Number.isFinite(a) || !Number.isFinite(c) || !Number.isFinite(L) || !Number.isFinite(R)) {
    return degrade(`math-deriv-04 L4 退化拦截: 参数非有限实数`);
  }
  if (L >= R) {
    return degrade(`math-deriv-04 L4 退化拦截: 闭区间非法，要求 L < R（实际 [${L}, ${R}]）`);
  }
  if (Math.abs(xCrit - L) < 1e-9 || Math.abs(xCrit - R) < 1e-9) {
    return degrade(
      `math-deriv-04 L4 退化拦截: 驻点 x=${xCrit} 与区间端点 [${L}, ${R}] 重合，存在边界驻点歧义`
    );
  }
  if (mode === 'inside' && !(xCrit > L && xCrit < R)) {
    return degrade(
      `math-deriv-04 L4 退化拦截: inside 模式要求驻点 x=${xCrit} 严格落入 (${L}, ${R})`
    );
  }
  if (mode === 'outside_left' && !(xCrit < L)) {
    return degrade(
      `math-deriv-04 L4 退化拦截: outside_left 模式要求驻点 x=${xCrit} 严格在左端点 ${L} 左侧`
    );
  }

  const f = (x: number) => (x - a) * Math.exp(x) + c;
  const fxLatex = `(x - ${a})e^x${fmtSignedTerm(c)}`;
  const fxSympy = `(x - ${a})*exp(x)${fmtSignedTerm(c)}`;

  if (mode === 'inside') {
    const ansVal = f(xCrit);
    const ansSympy = xCrit === 0 ? `${c - 1}` : `-exp(${xCrit})${fmtSignedTerm(c)}`;
    const expLatex = xCrit === 1 ? 'e' : `e^{${xCrit}}`;
    const ansLatex =
      xCrit === 0
        ? `${c - 1}`
        : c === 0
          ? `-${expLatex}`
          : c > 0
            ? `${c} - ${expLatex}`
            : `-${expLatex} - ${Math.abs(c)}`;
    return {
      valid: true,
      degraded: false,
      body: {
        stem: `求函数 $f(x) = ${fxLatex}$ 在闭区间 $[${L}, ${R}]$ 上的最小值。`,
        hint_step_1: `由乘积法则得 $f'(x) = (x - ${xCrit})e^x$，利用 $e^x > 0$ 判定导数符号。`,
        hint_step_2: `务必检查驻点 $x = ${xCrit}$ 是否落在给定闭区间 $[${L}, ${R}]$ 内，再确定最小值点。`,
        solution: `1. $f'(x) = e^x + (x - ${a})e^x = (x - ${xCrit})e^x$，唯一驻点为 $x = ${xCrit}$；\n2. 因为 $x = ${xCrit} \\in (${L}, ${R})$，在 $(${L}, ${xCrit})$ 上 $f'(x) < 0$ 递减，在 $(${xCrit}, ${R})$ 上 $f'(x) > 0$ 递增；\n3. 故最小值为 $f(${xCrit}) = ${ansLatex}$。`,
        answer: xCrit === 0 ? `${c - 1}` : `$${ansLatex}$`,
        verification_spec: {
          task_type: 'numeric_tolerance',
          symbols: ['x'],
          expr: fxSympy,
          expected_answer_sympy: ansSympy,
          constraints: [
            'L < R',
            'x_crit > L',
            'x_crit < R',
            'x >= L',
            'x <= R',
            '(x_crit - a + 1)*exp(x_crit) == 0',
            '(x_crit - a + 2)*exp(x_crit) > 0',
            'ans <= (L - a)*exp(L) + c',
            'ans <= (x_crit - a)*exp(x_crit) + c',
            'ans <= (R - a)*exp(R) + c',
          ],
          level: 'B',
          tolerance: 1e-6,
          params: { x: xCrit, a, c, L, R, x_crit: xCrit, ans: ansVal },
          sample_points: [
            { inputs: { x: L }, expected: f(L) },
            { inputs: { x: xCrit }, expected: ansVal },
            { inputs: { x: R }, expected: f(R) },
          ],
        },
      },
    };
  }

  // outside_left: stationary point xCrit = a - 1 < L, strictly increasing on [L, R]
  const ansVal = f(L);
  const ansSympy = L === a ? `${c}` : `(${L} - ${a})*exp(${L})${fmtSignedTerm(c)}`;
  const ansLatex = L === a ? `${c}` : `(${L - a})e^{${L}}${fmtSignedTerm(c)}`;
  return {
    valid: true,
    degraded: false,
    body: {
      stem: `求函数 $f(x) = ${fxLatex}$ 在闭区间 $[${L}, ${R}]$ 上的最小值。`,
      hint_step_1: `由乘积法则得 $f'(x) = (x - ${xCrit})e^x$，利用 $e^x > 0$ 判定导数符号。`,
      hint_step_2: `务必检查驻点 $x = ${xCrit}$ 是否落在给定闭区间 $[${L}, ${R}]$ 内——驻点在区间外时不得直接套用驻点值！`,
      solution: `1. $f'(x) = (x - ${xCrit})e^x$，唯一驻点为 $x = ${xCrit}$；\n2. 由于 $x = ${xCrit} < ${L}$，驻点不在闭区间 $[${L}, ${R}]$ 内，且在 $[${L}, ${R}]$ 上恒有 $f'(x) > 0$，函数严格递增；\n3. 故最小值在左端点 $x = ${L}$ 处取得，$f(${L}) = ${ansLatex}$。`,
      answer: L === a ? `${c}` : `$${ansLatex}$`,
      verification_spec: {
        task_type: 'numeric_tolerance',
        symbols: ['x'],
        expr: fxSympy,
        expected_answer_sympy: ansSympy,
        constraints: [
          'L < R',
          'x_crit < L',
          'x >= L',
          'x <= R',
          '(L - a + 1)*exp(L) > 0',
          '(R - a + 1)*exp(R) > 0',
          'ans <= (L - a)*exp(L) + c',
          'ans <= (R - a)*exp(R) + c',
        ],
        level: 'B',
        tolerance: 1e-6,
        params: { x: L, a, c, L, R, x_crit: xCrit, ans: ansVal },
        sample_points: [
          { inputs: { x: L }, expected: ansVal },
          { inputs: { x: (L + R) / 2 }, expected: f((L + R) / 2) },
          { inputs: { x: R }, expected: f(R) },
        ],
      },
    },
  };
}

function buildDeriv04(tier: DifficultyTier, seed: number): TemplateBody {
  if (tier === 'L1') {
    const aList = [1, 2, 3, 4] as const;
    const cList = [-3, -2, -1, 0, 1, 2, 3, 4] as const;
    const [ia, ic] = decodeMixedRadix(seed, [aList.length, cList.length]);
    return buildDeriv04WithParams('L1', { a: aList[ia], c: cList[ic] }).body;
  }
  if (tier === 'L2') {
    const aList = [1, 2, 3] as const;
    const cList = [-2, 0, 1, 3] as const;
    const spanList: readonly Deriv04L2Span[] = ['left_dom', 'crit_dom', 'right_dom'];
    const [ia, ic, is] = decodeMixedRadix(seed, [aList.length, cList.length, spanList.length]);
    return buildDeriv04WithParams('L2', { a: aList[ia], c: cList[ic], span: spanList[is] }).body;
  }
  if (tier === 'L3') {
    const aList = [1, 2, 3, 4] as const;
    const bList = [-2, -1, 0, 1, 2] as const;
    const kList = [1, 2] as const;
    const [ia, ib, ik] = decodeMixedRadix(seed, [aList.length, bList.length, kList.length]);
    return buildDeriv04WithParams('L3', { a: aList[ia], b: bList[ib], k: kList[ik] }).body;
  }
  const aList = [1, 2, 3, 4] as const;
  const modeList: readonly Deriv04L4Mode[] = ['inside', 'outside_left'];
  const cList = [-1, 0, 2] as const;
  const [ia, im, ic] = decodeMixedRadix(seed, [aList.length, modeList.length, cList.length]);
  return buildDeriv04WithParams('L4', { a: aList[ia], mode: modeList[im], c: cList[ic] }).body;
}

// ---------- 考点二：math-trig-02（三角恒等变换，和差倍角化简求值，A 级） ----------

interface Trig02AuxPair {
  id: string;
  paNum: number; // integer factor of 1 or sqrt(3)
  paSqrt3: boolean;
  pbSign: 1 | -1;
  pbSqrt3: boolean;
  rIsSqrt2: boolean; // if true R0=sqrt(2), else R0=2
  phiNumLatex: string; // e.g. '\\frac{\\pi}{4}'
  phiSympy: string; // e.g. 'pi/4'
  phiSign: 1 | -1;
}

const TRIG02_AUX_PAIRS: readonly Trig02AuxPair[] = [
  { id: '1_1', paNum: 1, paSqrt3: false, pbSign: 1, pbSqrt3: false, rIsSqrt2: true, phiNumLatex: '\\frac{\\pi}{4}', phiSympy: 'pi/4', phiSign: 1 },
  { id: '1_-1', paNum: 1, paSqrt3: false, pbSign: -1, pbSqrt3: false, rIsSqrt2: true, phiNumLatex: '\\frac{\\pi}{4}', phiSympy: 'pi/4', phiSign: -1 },
  { id: '1_sqrt3', paNum: 1, paSqrt3: false, pbSign: 1, pbSqrt3: true, rIsSqrt2: false, phiNumLatex: '\\frac{\\pi}{3}', phiSympy: 'pi/3', phiSign: 1 },
  { id: '1_-sqrt3', paNum: 1, paSqrt3: false, pbSign: -1, pbSqrt3: true, rIsSqrt2: false, phiNumLatex: '\\frac{\\pi}{3}', phiSympy: 'pi/3', phiSign: -1 },
  { id: 'sqrt3_1', paNum: 1, paSqrt3: true, pbSign: 1, pbSqrt3: false, rIsSqrt2: false, phiNumLatex: '\\frac{\\pi}{6}', phiSympy: 'pi/6', phiSign: 1 },
  { id: 'sqrt3_-1', paNum: 1, paSqrt3: true, pbSign: -1, pbSqrt3: false, rIsSqrt2: false, phiNumLatex: '\\frac{\\pi}{6}', phiSympy: 'pi/6', phiSign: -1 },
];

export interface Trig02Params {
  // L1
  p?: number;
  q?: number;
  r?: number;
  quad?: 1 | 2;
  target?: 'sin2a' | 'cos2a';
  // L2
  a?: number;
  m?: number;
  n?: number;
  sign?: 1 | -1;
  kind?: 'sin' | 'cos';
  // L3 / L4
  k?: number;
  omega?: number;
  pairIndex?: number;
  rawAmpA?: number;
  rawAmpB?: number;
  c?: number;
}

function fmtRadCoeffLatex(mult: number, hasSqrt3: boolean): string {
  if (hasSqrt3) {
    return mult === 1 ? '\\sqrt{3}' : `${mult}\\sqrt{3}`;
  }
  return mult === 1 ? '' : `${mult}`;
}

function fmtRadCoeffSympy(mult: number, hasSqrt3: boolean): string {
  if (hasSqrt3) {
    return mult === 1 ? 'sqrt(3)' : `${mult}*sqrt(3)`;
  }
  return `${mult}`;
}

export function buildTrig02WithParams(
  tier: DifficultyTier,
  params: Trig02Params
): GuardedTemplateBuildResult {
  const degrade = (reason: string): GuardedTemplateBuildResult => ({
    valid: false,
    degraded: true,
    reason,
    body: buildFallbackNodeTemplate('math-trig-02', tier),
  });

  if (tier === 'L1') {
    const p = params.p ?? 3;
    const q = params.q ?? 4;
    const r = params.r ?? 5;
    const quad = params.quad ?? 2;
    const target = params.target ?? 'sin2a';

    if (
      !Number.isInteger(p) ||
      !Number.isInteger(q) ||
      !Number.isInteger(r) ||
      p <= 0 ||
      q <= 0 ||
      r <= 0 ||
      p >= r ||
      q >= r ||
      p * p + q * q !== r * r
    ) {
      return degrade(
        `math-trig-02 L1 退化拦截: 非合法勾股三元组或 |p/r| >= 1（实际 p=${p}, q=${q}, r=${r}）`
      );
    }
    if (quad !== 1 && quad !== 2) {
      return degrade(`math-trig-02 L1 退化拦截: 非法象限参数 quad=${quad}`);
    }

    const quadIntervalLatex =
      quad === 1 ? '\\left(0, \\frac{\\pi}{2}\\right)' : '\\left(\\frac{\\pi}{2}, \\pi\\right)';
    const cosSignStr = quad === 1 ? '' : '-';
    const cosSignWord = quad === 1 ? '第一象限余弦为正' : '第二象限余弦为负';

    if (target === 'sin2a') {
      const num = 2 * p * q;
      const den = r * r;
      const g = gcdInt(num, den);
      const rNum = num / g;
      const rDen = den / g;
      const ansLatex = `${cosSignStr}\\frac{${rNum}}{${rDen}}`;
      const ansSympy = `${cosSignStr}${rNum}/${rDen}`;
      return {
        valid: true,
        degraded: false,
        body: {
          stem: `已知 $\\alpha \\in ${quadIntervalLatex}$ 且 $\\sin\\alpha = \\frac{${p}}{${r}}$，求 $\\sin 2\\alpha$ 的值。`,
          hint_step_1: '先由 $\\alpha$ 所在象限判断 $\\cos\\alpha$ 的正负号，再用平方关系求 $\\cos\\alpha$。',
          hint_step_2: '代入二倍角公式 $\\sin 2\\alpha = 2\\sin\\alpha\\cos\\alpha$ 化简求值。',
          solution: `1. 因 $\\alpha \\in ${quadIntervalLatex}$（${cosSignWord}），故 $\\cos\\alpha = ${cosSignStr}\\sqrt{1 - \\left(\\frac{${p}}{${r}}\\right)^2} = ${cosSignStr}\\frac{${q}}{${r}}$；\n2. 由二倍角公式得 $\\sin 2\\alpha = 2\\sin\\alpha\\cos\\alpha = 2 \\cdot \\frac{${p}}{${r}} \\cdot \\left(${cosSignStr}\\frac{${q}}{${r}}\\right) = ${ansLatex}$。`,
          answer: `$${ansLatex}$`,
          verification_spec: {
            task_type: 'expr_equivalence',
            symbols: ['alpha'],
            expr: `2*(${p}/${r})*(${cosSignStr}sqrt(1 - (${p}/${r})^2))`,
            expected_answer_sympy: ansSympy,
            constraints: [],
            level: 'A',
          },
        },
      };
    }

    // cos2a = 1 - 2 sin^2(alpha) = (q^2 - p^2) / r^2
    const rawNum = q * q - p * p;
    const den = r * r;
    const g = gcdInt(Math.abs(rawNum), den);
    const rNum = Math.abs(rawNum) / g;
    const rDen = den / g;
    const signStr = rawNum < 0 ? '-' : '';
    const ansLatex = rawNum === 0 ? '0' : `${signStr}\\frac{${rNum}}{${rDen}}`;
    const ansSympy = rawNum === 0 ? '0' : `${signStr}${rNum}/${rDen}`;
    return {
      valid: true,
      degraded: false,
      body: {
        stem: `已知 $\\alpha \\in ${quadIntervalLatex}$ 且 $\\sin\\alpha = \\frac{${p}}{${r}}$，求 $\\cos 2\\alpha$ 的值。`,
        hint_step_1: '可直接套用二倍角余弦公式 $\\cos 2\\alpha = 1 - 2\\sin^2\\alpha$（无需先求 $\\cos\\alpha$）。',
        hint_step_2: '仔细通分约分并检查分子正负号。',
        solution: `由二倍角公式 $\\cos 2\\alpha = 1 - 2\\sin^2\\alpha = 1 - 2\\left(\\frac{${p}}{${r}}\\right)^2 = 1 - \\frac{${2 * p * p}}{${den}} = ${ansLatex}$。`,
        answer: `$${ansLatex}$`,
        verification_spec: {
          task_type: 'expr_equivalence',
          symbols: ['alpha'],
          expr: `1 - 2*(${p}/${r})^2`,
          expected_answer_sympy: ansSympy,
          constraints: [],
          level: 'A',
        },
      },
    };
  }

  if (tier === 'L2') {
    const a = params.a ?? 1;
    const m = params.m ?? 3;
    const n = params.n ?? 1;
    const sign = params.sign ?? 1;
    const kind = params.kind ?? 'sin';

    if (!Number.isFinite(a) || a <= 0) {
      return degrade(`math-trig-02 L2 退化拦截: 要求系数 a > 0（实际 a=${a}）`);
    }
    if (!Number.isInteger(m) || !Number.isInteger(n) || m <= n || n <= 0) {
      return degrade(`math-trig-02 L2 退化拦截: 要求整数 m > n > 0（实际 m=${m}, n=${n}）`);
    }
    if (sign !== 1 && sign !== -1) {
      return degrade(`math-trig-02 L2 退化拦截: 非法符号参数 sign=${sign}`);
    }

    const opStr = sign === 1 ? '+' : '-';
    const aLatex = a === 1 ? '' : `${a}`;
    const mxLatex = fmtCoeffFactor(m, 'x');
    const nxLatex = fmtCoeffFactor(n, 'x');

    if (kind === 'sin') {
      const kOut = m + sign * n;
      const kxLatex = fmtCoeffFactor(kOut, 'x');
      const stemExprLatex =
        a === 1
          ? `\\sin ${mxLatex}\\cos ${nxLatex} ${opStr} \\cos ${mxLatex}\\sin ${nxLatex}`
          : `${aLatex}(\\sin ${mxLatex}\\cos ${nxLatex} ${opStr} \\cos ${mxLatex}\\sin ${nxLatex})`;
      const ansLatex = `${aLatex}\\sin ${kxLatex}`;
      return {
        valid: true,
        degraded: false,
        body: {
          stem: `化简表达式 $f(x) = ${stemExprLatex}$ 为单一三角函数形式。`,
          hint_step_1: '对照两角和差正弦公式 $\\sin(A \\pm B) = \\sin A\\cos B \\pm \\cos A\\sin B$。',
          hint_step_2: '逆用公式直接合并角 $A \\pm B$，注意外层系数保持不变。',
          solution: `逆用两角${sign === 1 ? '和' : '差'}正弦公式得 $f(x) = ${aLatex}\\sin(${mxLatex} ${opStr} ${nxLatex}) = ${ansLatex}$。`,
          answer: `$${ansLatex}$`,
          verification_spec: {
            task_type: 'expr_equivalence',
            symbols: ['x'],
            expr: `${a}*(sin(${m}*x)*cos(${n}*x) ${opStr} cos(${m}*x)*sin(${n}*x))`,
            expected_answer_sympy: `${a}*sin(${kOut}*x)`,
            constraints: [],
            level: 'A',
          },
        },
      };
    }

    // kind === 'cos': cos(mx)cos(nx) + sign*sin(mx)sin(nx) = cos((m - sign*n)x)
    const kOut = m - sign * n;
    const mergedOp = sign === 1 ? '-' : '+';
    const kxLatex = fmtCoeffFactor(kOut, 'x');
    const stemExprLatex =
      a === 1
        ? `\\cos ${mxLatex}\\cos ${nxLatex} ${opStr} \\sin ${mxLatex}\\sin ${nxLatex}`
        : `${aLatex}(\\cos ${mxLatex}\\cos ${nxLatex} ${opStr} \\sin ${mxLatex}\\sin ${nxLatex})`;
    const ansLatex = `${aLatex}\\cos ${kxLatex}`;
    return {
      valid: true,
      degraded: false,
      body: {
        stem: `化简表达式 $f(x) = ${stemExprLatex}$ 为单一三角函数形式。`,
        hint_step_1: '对照两角和差余弦公式 $\\cos(A \\pm B) = \\cos A\\cos B \\mp \\sin A\\sin B$。',
        hint_step_2: '特别留意余弦展开式中间加减号与合并后角加减号相反！',
        solution: `逆用两角${sign === 1 ? '差' : '和'}余弦公式得 $f(x) = ${aLatex}\\cos(${mxLatex} ${mergedOp} ${nxLatex}) = ${ansLatex}$。`,
        answer: `$${ansLatex}$`,
        verification_spec: {
          task_type: 'expr_equivalence',
          symbols: ['x'],
          expr: `${a}*(cos(${m}*x)*cos(${n}*x) ${opStr} sin(${m}*x)*sin(${n}*x))`,
          expected_answer_sympy: `${a}*cos(${kOut}*x)`,
          constraints: [],
          level: 'A',
        },
      },
    };
  }

  // L3 or L4
  const k = params.k ?? 1;
  const omega = params.omega ?? 1;
  const pairIdx = params.pairIndex ?? 0;

  if (!Number.isFinite(k) || k <= 0) {
    return degrade(`math-trig-02 ${tier} 退化拦截: 要求振幅倍数 k > 0（实际 k=${k}）`);
  }
  if (!Number.isFinite(omega) || omega <= 0) {
    return degrade(`math-trig-02 ${tier} 退化拦截: 要求角频率 ω > 0（实际 omega=${omega}）`);
  }
  if (
    params.rawAmpA !== undefined &&
    params.rawAmpB !== undefined &&
    params.rawAmpA === 0 &&
    params.rawAmpB === 0
  ) {
    return degrade(`math-trig-02 ${tier} 退化拦截: 振幅 (a, b) = (0, 0) 无法定义辅助角`);
  }
  if (!Number.isInteger(pairIdx) || pairIdx < 0 || pairIdx >= TRIG02_AUX_PAIRS.length) {
    return degrade(`math-trig-02 ${tier} 退化拦截: 非法特殊角索引 pairIndex=${pairIdx}`);
  }

  const pair = TRIG02_AUX_PAIRS[pairIdx];
  const rLatex = pair.rIsSqrt2
    ? k === 1
      ? '\\sqrt{2}'
      : `${k}\\sqrt{2}`
    : `${2 * k}`;
  const rSympy = pair.rIsSqrt2 ? `${k}*sqrt(2)` : `${2 * k}`;
  const phiOp = pair.phiSign === 1 ? '+' : '-';

  if (tier === 'L3') {
    const aLatex = fmtRadCoeffLatex(k, pair.paSqrt3);
    const bAbsLatex = fmtRadCoeffLatex(k, pair.pbSqrt3);
    const aSympy = fmtRadCoeffSympy(k, pair.paSqrt3);
    const bAbsSympy = fmtRadCoeffSympy(k, pair.pbSqrt3);
    const bOp = pair.pbSign === 1 ? '+' : '-';
    const wxLatex = fmtCoeffFactor(omega, 'x');
    const wxSympy = `${omega}*x`;
    const ansLatex = `${rLatex}\\sin\\left(${wxLatex} ${phiOp} ${pair.phiNumLatex}\\right)`;
    const ansSympy = `${rSympy}*sin(${wxSympy} ${phiOp} ${pair.phiSympy})`;

    return {
      valid: true,
      degraded: false,
      body: {
        stem: `利用辅助角公式将 $f(x) = ${aLatex}\\sin ${wxLatex} ${bOp} ${bAbsLatex}\\cos ${wxLatex}$ 化为 $R\\sin(${wxLatex} + \\varphi)$（$R > 0,\\ \\varphi \\in \\left(-\\frac{\\pi}{2}, \\frac{\\pi}{2}\\right)$）的形式。`,
        hint_step_1: '提取公因子 $R = \\sqrt{a^2 + b^2}$，将原式改写为 $R\\left(\\frac{a}{R}\\sin\\omega x + \\frac{b}{R}\\cos\\omega x\\right)$。',
        hint_step_2: '令 $\\cos\\varphi = \\frac{a}{R},\\ \\sin\\varphi = \\frac{b}{R}$，根据 $\\cos$ 项系数的正负号确定 $\\varphi$ 的符号。',
        solution: `1. 提取振幅 $R = ${rLatex}$；\n2. 由辅助角公式合并得 $f(x) = ${ansLatex}$。`,
        answer: `$${ansLatex}$`,
        verification_spec: {
          task_type: 'expr_equivalence',
          symbols: ['x'],
          expr: `${aSympy}*sin(${wxSympy}) ${bOp} ${bAbsSympy}*cos(${wxSympy})`,
          expected_answer_sympy: ansSympy,
          constraints: [],
          level: 'A',
        },
      },
    };
  }

  // L4: 2*k*pa*sin(wx)*cos(wx) + 2*k*pb*cos^2(wx) + c = R*sin(2*wx + phi) + (k*pb + c)
  const c = params.c ?? 0;
  if (!Number.isFinite(c)) {
    return degrade(`math-trig-02 L4 退化拦截: 常数项 c 非有限数`);
  }
  const ALatex = fmtRadCoeffLatex(2 * k, pair.paSqrt3);
  const BAbsLatex = fmtRadCoeffLatex(2 * k, pair.pbSqrt3);
  const ASympy = fmtRadCoeffSympy(2 * k, pair.paSqrt3);
  const BAbsSympy = fmtRadCoeffSympy(2 * k, pair.pbSqrt3);
  const bOp = pair.pbSign === 1 ? '+' : '-';
  const wxLatex = fmtCoeffFactor(omega, 'x');
  const twoWxLatex = fmtCoeffFactor(2 * omega, 'x');
  const wxSympy = `${omega}*x`;
  const twoWxSympy = `${2 * omega}*x`;

  // Constant term d = k * pb + c
  let dLatex = '';
  let dSympy = '';
  if (!pair.pbSqrt3) {
    const dInt = pair.pbSign * k + c;
    dLatex = fmtSignedTerm(dInt);
    dSympy = fmtSignedTerm(dInt);
  } else {
    const sqrtTermLatex = `${pair.pbSign === 1 ? ' + ' : ' - '}${k === 1 ? '' : k}\\sqrt{3}`;
    const sqrtTermSympy = `${pair.pbSign === 1 ? ' + ' : ' - '}${k}*sqrt(3)`;
    dLatex = `${sqrtTermLatex}${fmtSignedTerm(c)}`;
    dSympy = `${sqrtTermSympy}${fmtSignedTerm(c)}`;
  }

  const stemExprLatex = `${ALatex}\\sin ${wxLatex}\\cos ${wxLatex} ${bOp} ${BAbsLatex}\\cos^2 ${wxLatex}${fmtSignedTerm(c)}`;
  const ansLatex = `${rLatex}\\sin\\left(${twoWxLatex} ${phiOp} ${pair.phiNumLatex}\\right)${dLatex}`;
  const ansSympy = `${rSympy}*sin(${twoWxSympy} ${phiOp} ${pair.phiSympy})${dSympy}`;

  return {
    valid: true,
    degraded: false,
    body: {
      stem: `化简函数 $f(x) = ${stemExprLatex}$ 为 $R\\sin(${twoWxLatex} + \\varphi) + d$ 的形式。`,
      hint_step_1: '先用二倍角逆用与降幂公式：$\\sin\\theta\\cos\\theta = \\frac{1}{2}\\sin 2\\theta$，$\\cos^2\\theta = \\frac{1 + \\cos 2\\theta}{2}$。',
      hint_step_2: '合并常数项 $d = \\frac{B}{2} + c$，再对 $\\frac{A}{2}\\sin 2\\omega x + \\frac{B}{2}\\cos 2\\omega x$ 应用辅助角公式。',
      solution: `1. 应用二倍角与降幂公式将二次项化为一次倍角项并合并常数项；\n2. 再应用辅助角公式（振幅 $R = ${rLatex}$）化一得 $f(x) = ${ansLatex}$。`,
      answer: `$${ansLatex}$`,
      verification_spec: {
        task_type: 'expr_equivalence',
        symbols: ['x'],
        expr: `${ASympy}*sin(${wxSympy})*cos(${wxSympy}) ${bOp} ${BAbsSympy}*cos(${wxSympy})^2${fmtSignedTerm(c)}`,
        expected_answer_sympy: ansSympy,
        constraints: [],
        level: 'A',
      },
    },
  };
}

function buildTrig02(tier: DifficultyTier, seed: number): TemplateBody {
  if (tier === 'L1') {
    const triples = [
      [3, 4, 5],
      [5, 12, 13],
      [8, 15, 17],
      [7, 24, 25],
    ] as const;
    const quads = [1, 2] as const;
    const targets = ['sin2a', 'cos2a'] as const;
    const [it, iq, itgt] = decodeMixedRadix(seed, [triples.length, quads.length, targets.length]);
    const [p, q, r] = triples[it];
    return buildTrig02WithParams('L1', { p, q, r, quad: quads[iq], target: targets[itgt] }).body;
  }
  if (tier === 'L2') {
    const aList = [1, 2, 3] as const;
    // Note: (4, 1) summing to 5x triggers SymPy 1.12 trigsimp EQUIVALENCE_UNCERTAIN
    // without expand_trig; replaced with (2, 1) so all 48/48 L2 combos prove symbolically.
    const mnList = [
      [3, 1],
      [2, 1],
      [5, 2],
      [3, 2],
    ] as const;
    const signs = [1, -1] as const;
    const kinds = ['sin', 'cos'] as const;
    const [ia, imn, is, ik] = decodeMixedRadix(seed, [
      aList.length,
      mnList.length,
      signs.length,
      kinds.length,
    ]);
    const [m, n] = mnList[imn];
    return buildTrig02WithParams('L2', {
      a: aList[ia],
      m,
      n,
      sign: signs[is],
      kind: kinds[ik],
    }).body;
  }
  if (tier === 'L3') {
    const kList = [1, 2, 3, 4] as const;
    const omegaList = [1, 2, 3] as const;
    const [ik, iw, ip] = decodeMixedRadix(seed, [
      kList.length,
      omegaList.length,
      TRIG02_AUX_PAIRS.length,
    ]);
    return buildTrig02WithParams('L3', {
      k: kList[ik],
      omega: omegaList[iw],
      pairIndex: ip,
    }).body;
  }
  const kList = [1, 2, 3] as const;
  const omegaList = [1, 2] as const;
  const cList = [-2, -1, 0, 1, 2] as const;
  const [ik, iw, ip, ic] = decodeMixedRadix(seed, [
    kList.length,
    omegaList.length,
    TRIG02_AUX_PAIRS.length,
    cList.length,
  ]);
  return buildTrig02WithParams('L4', {
    k: kList[ik],
    omega: omegaList[iw],
    pairIndex: ip,
    c: cList[ic],
  }).body;
}

// ---------- 考点四：math-seq-04（裂项相消与错位相减基础求和，A 级 sequence_sum） ----------

export interface Seq04Params {
  // L1 / L2 / L3
  c?: number;
  p?: number;
  d?: number;
  // L4
  A?: number;
  B?: number;
  qNum?: number;
  qDen?: number;
}

export function buildSeq04WithParams(
  tier: DifficultyTier,
  params: Seq04Params
): GuardedTemplateBuildResult {
  const degrade = (reason: string): GuardedTemplateBuildResult => ({
    valid: false,
    degraded: true,
    reason,
    body: buildFallbackNodeTemplate('math-seq-04', tier),
  });

  if (tier === 'L1') {
    const c = params.c ?? 1;
    const p = params.p ?? 0;
    if (!Number.isInteger(c) || c <= 0 || !Number.isInteger(p) || p < 0) {
      return degrade(
        `math-seq-04 L1 退化拦截: 要求正整数 c > 0 且整数 p >= 0（实际 c=${c}, p=${p}）`
      );
    }
    const f1Latex = p === 0 ? 'n' : `(n + ${p})`;
    const f2Latex = `(n + ${p + 1})`;
    const f1Sympy = p === 0 ? 'n' : `(n + ${p})`;
    const f2Sympy = `(n + ${p + 1})`;
    const g = gcdInt(c, p + 1);
    const numC = c / g;
    const denP = (p + 1) / g;
    const numLatex = numC === 1 ? 'n' : `${numC}n`;
    const denLatex = denP === 1 ? `n + ${p + 1}` : `${denP}(n + ${p + 1})`;
    const numSympy = numC === 1 ? 'n' : `${numC}*n`;
    const denSympy = denP === 1 ? `(n + ${p + 1})` : `(${denP}*(n + ${p + 1}))`;

    return {
      valid: true,
      degraded: false,
      body: {
        stem: `已知数列 $\\{a_n\\}$ 的通项公式为 $a_n = \\frac{${c}}{${f1Latex}${f2Latex}}$（$n \\in \\mathbb{N}^*$），求其前 $n$ 项和 $S_n$。`,
        hint_step_1: `裂项拆分 $\\frac{1}{${f1Latex}${f2Latex}} = \\frac{1}{${fmtShiftExpr('n', p)}} - \\frac{1}{n + ${p + 1}}$。`,
        hint_step_2: '累加逐项抵消后仅剩首项与末项，最后代入 $n=1$ 核验 $S_1 = a_1$。',
        solution: `1. $a_n = ${c}\\left(\\frac{1}{${fmtShiftExpr('n', p)}} - \\frac{1}{n + ${p + 1}}\\right)$；\n2. 累加消项得 $S_n = ${c}\\left(\\frac{1}{${p + 1}} - \\frac{1}{n + ${p + 1}}\\right) = \\frac{${numLatex}}{${denLatex}}$（代入 $n=1$ 核验成立）。`,
        answer: `$\\frac{${numLatex}}{${denLatex}}$`,
        verification_spec: {
          task_type: 'sequence_sum',
          symbols: ['n'],
          expr: `${c}/(${f1Sympy}*${f2Sympy})`,
          expected_answer_sympy: `${numSympy}/${denSympy}`,
          constraints: ['n >= 1'],
          level: 'A',
        },
      },
    };
  }

  if (tier === 'L2') {
    const d = params.d ?? 2;
    const p = params.p ?? -1;
    const c = params.c ?? 1;
    if (
      !Number.isInteger(d) ||
      !Number.isInteger(p) ||
      !Number.isInteger(c) ||
      d < 2 ||
      c <= 0 ||
      d + p < 1
    ) {
      return degrade(
        `math-seq-04 L2 退化拦截: 要求 d >= 2, c > 0 且 d + p >= 1（实际 d=${d}, p=${p}, c=${c}）`
      );
    }
    const pd = p + d;
    const f1Latex = `(${d}n${fmtSignedTerm(p)})`;
    const f2Latex = `(${d}n${fmtSignedTerm(pd)})`;
    const f1Sympy = `(${d}*n${fmtSignedTerm(p)})`;
    const f2Sympy = `(${d}*n${fmtSignedTerm(pd)})`;
    const firstDen = d + p;
    const g = gcdInt(c, firstDen);
    const numC = c / g;
    const denK = firstDen / g;
    const numLatex = numC === 1 ? 'n' : `${numC}n`;
    const denLatex = denK === 1 ? `${d}n${fmtSignedTerm(pd)}` : `${denK}${f2Latex}`;
    const numSympy = numC === 1 ? 'n' : `${numC}*n`;
    const denSympy = denK === 1 ? f2Sympy : `(${denK}*${f2Sympy})`;

    return {
      valid: true,
      degraded: false,
      body: {
        stem: `已知数列 $\\{a_n\\}$ 的通项公式为 $a_n = \\frac{${c}}{${f1Latex}${f2Latex}}$（$n \\in \\mathbb{N}^*$），求其前 $n$ 项和 $S_n$。`,
        hint_step_1: `分母两因式之差为 $${d}$，裂项前务必提取系数 $\\frac{1}{${d}}$。`,
        hint_step_2: '消项后合并分母，并用 $n=1, 2$ 反向校验系数是否遗漏 $\\frac{1}{d}$。',
        solution: `1. $a_n = \\frac{${c}}{${d}}\\left(\\frac{1}{${d}n${fmtSignedTerm(p)}} - \\frac{1}{${d}n${fmtSignedTerm(pd)}}\\right)$；\n2. 累加消项得 $S_n = \\frac{${c}}{${d}}\\left(\\frac{1}{${firstDen}} - \\frac{1}{${d}n${fmtSignedTerm(pd)}}\\right) = \\frac{${numLatex}}{${denLatex}}$（代入 $n=1, 2$ 核验成立）。`,
        answer: `$\\frac{${numLatex}}{${denLatex}}$`,
        verification_spec: {
          task_type: 'sequence_sum',
          symbols: ['n'],
          expr: `${c}/(${f1Sympy}*${f2Sympy})`,
          expected_answer_sympy: `${numSympy}/${denSympy}`,
          constraints: ['n >= 1'],
          level: 'A',
        },
      },
    };
  }

  if (tier === 'L3') {
    const c = params.c ?? 2;
    const p = params.p ?? 0;
    if (!Number.isInteger(c) || c <= 0 || !Number.isInteger(p) || p < 0) {
      return degrade(
        `math-seq-04 L3 退化拦截: 要求正整数 c > 0 且整数 p >= 0（实际 c=${c}, p=${p}）`
      );
    }
    const f1Latex = p === 0 ? 'n' : `(n + ${p})`;
    const f2Latex = `(n + ${p + 2})`;
    const f1Sympy = p === 0 ? 'n' : `(n + ${p})`;
    const f2Sympy = `(n + ${p + 2})`;

    // Constant part: c*(2p + 3) / (2*(p+1)*(p+2))
    const constNumRaw = c * (2 * p + 3);
    const constDenRaw = 2 * (p + 1) * (p + 2);
    const gConst = gcdInt(constNumRaw, constDenRaw);
    const constNum = constNumRaw / gConst;
    const constDen = constDenRaw / gConst;
    const constLatex = constDen === 1 ? `${constNum}` : `\\frac{${constNum}}{${constDen}}`;
    const constSympy = constDen === 1 ? `${constNum}` : `${constNum}/${constDen}`;

    // Tail part: (c/2) * (2n + 2p + 3) / ((n+p+1)*(n+p+2))
    const gTail = gcdInt(c, 2);
    const tailC = c / gTail;
    const tailDen2 = 2 / gTail;
    const tailNumLatex =
      tailC === 1 ? `2n + ${2 * p + 3}` : `${tailC}(2n + ${2 * p + 3})`;
    const tailDenLatex =
      tailDen2 === 1
        ? `(n + ${p + 1})(n + ${p + 2})`
        : `${tailDen2}(n + ${p + 1})(n + ${p + 2})`;
    const tailNumSympy =
      tailC === 1 ? `(2*n + ${2 * p + 3})` : `(${tailC}*(2*n + ${2 * p + 3}))`;
    const tailDenSympy =
      tailDen2 === 1
        ? `((n + ${p + 1})*(n + ${p + 2}))`
        : `(${tailDen2}*(n + ${p + 1})*(n + ${p + 2}))`;

    const ansLatex = `${constLatex} - \\frac{${tailNumLatex}}{${tailDenLatex}}`;
    const ansSympy = `${constSympy} - ${tailNumSympy}/${tailDenSympy}`;

    return {
      valid: true,
      degraded: false,
      body: {
        stem: `已知数列 $\\{a_n\\}$ 的通项公式为 $a_n = \\frac{${c}}{${f1Latex}${f2Latex}}$（$n \\in \\mathbb{N}^*$），求其前 $n$ 项和 $S_n$。`,
        hint_step_1: `分母两项差为 $2$，先裂项 $a_n = \\frac{${c}}{2}\\left(\\frac{1}{${fmtShiftExpr('n', p)}} - \\frac{1}{n + ${p + 2}}\\right)$。`,
        hint_step_2: '列出前 $3$ 项与末 $2$ 项观察相消规律——隔项抵消后前面留 $2$ 项、后面留 $2$ 项。',
        solution: `1. $a_n = \\frac{${c}}{2}\\left(\\frac{1}{${fmtShiftExpr('n', p)}} - \\frac{1}{n + ${p + 2}}\\right)$；\n2. 隔项抵消后首尾各留两项：$S_n = \\frac{${c}}{2}\\left(\\frac{1}{${p + 1}} + \\frac{1}{${p + 2}} - \\frac{1}{n + ${p + 1}} - \\frac{1}{n + ${p + 2}}\\right) = ${ansLatex}$。`,
        answer: `$${ansLatex}$`,
        verification_spec: {
          task_type: 'sequence_sum',
          symbols: ['n'],
          expr: `${c}/(${f1Sympy}*${f2Sympy})`,
          expected_answer_sympy: ansSympy,
          constraints: ['n >= 1'],
          level: 'A',
        },
      },
    };
  }

  // L4: (A*n + B) * (qNum/qDen)^n
  const A = params.A ?? 2;
  const B = params.B ?? -1;
  const qNum = params.qNum ?? 2;
  const qDen = params.qDen ?? 1;

  if (
    !Number.isInteger(A) ||
    !Number.isInteger(B) ||
    !Number.isInteger(qNum) ||
    !Number.isInteger(qDen) ||
    A === 0 ||
    qDen <= 0 ||
    qNum === 0 ||
    qNum === qDen
  ) {
    return degrade(
      `math-seq-04 L4 退化拦截: 要求 A != 0, qDen > 0, q != 0 且 q != 1（实际 A=${A}, B=${B}, q=${qNum}/${qDen}）`
    );
  }

  const delta = qNum - qDen; // != 0
  const denom = delta * delta; // > 0
  const c1 = A * delta * qDen; // coeff of n * q^(n+1)
  const c0 = (B * delta - A * qDen) * qDen; // const coeff of q^(n+1)
  const cConst = (A * qDen - B * delta) * qNum; // constant term

  const linearLatex = `${fmtCoeffFactor(A, 'n')}${fmtSignedTerm(B)}`;
  const linearSympy = `${A}*n${fmtSignedTerm(B)}`;
  const qBaseLatex =
    qDen === 1
      ? qNum < 0
        ? `(${qNum})`
        : `${qNum}`
      : `\\left(\\frac{${qNum}}{${qDen}}\\right)`;
  const qBaseSympy =
    qDen === 1 ? (qNum < 0 ? `(${qNum})` : `${qNum}`) : `(${qNum}/${qDen})`;

  const innerLinLatex = `${fmtCoeffFactor(c1, 'n')}${fmtSignedTerm(c0)}`;
  const innerLinSympy = `${c1}*n${fmtSignedTerm(c0)}`;

  let ansLatex: string;
  let ansSympy: string;
  if (denom === 1) {
    ansLatex = `(${innerLinLatex})\\cdot ${qBaseLatex}^{n+1}${fmtSignedTerm(cConst)}`;
    ansSympy = `(${innerLinSympy})*${qBaseSympy}^(n + 1)${fmtSignedTerm(cConst)}`;
  } else {
    ansLatex = `\\frac{(${innerLinLatex})\\cdot ${qBaseLatex}^{n+1}${fmtSignedTerm(cConst)}}{${denom}}`;
    ansSympy = `((${innerLinSympy})*${qBaseSympy}^(n + 1)${fmtSignedTerm(cConst)})/${denom}`;
  }

  return {
    valid: true,
    degraded: false,
    body: {
      stem: `已知数列 $\\{a_n\\}$ 的通项公式为 $a_n = (${linearLatex})\\cdot ${qBaseLatex}^n$（$n \\in \\mathbb{N}^*$），求其前 $n$ 项和 $T_n$。`,
      hint_step_1: '写出 $T_n$ 与 $qT_n$，同次幂对齐相减，注意中间等比段从 $q^2$ 到 $q^n$ 共 $n - 1$ 项，且末项为 $-(An+B)q^{n+1}$。',
      hint_step_2: '除以 $(1 - q)$ 整理后，务必代入 $n = 1$ 与 $n = 2$ 检验 $T_1 = a_1$、$T_2 = a_1 + a_2$。',
      solution: `1. 写出 $T_n$ 与 $${qBaseLatex}T_n$ 错位对齐相减，中间等比部分共 $n - 1$ 项；\n2. 除以 $(1 - q)$ 整理得闭合公式 $T_n = ${ansLatex}$（代入 $n = 1, 2$ 逆向校验均成立）。`,
      answer: `$${ansLatex}$`,
      verification_spec: {
        task_type: 'sequence_sum',
        symbols: ['n'],
        expr: `(${linearSympy})*${qBaseSympy}^n`,
        expected_answer_sympy: ansSympy,
        constraints: ['n >= 1'],
        level: 'A',
      },
    },
  };
}

function buildSeq04(tier: DifficultyTier, seed: number): TemplateBody {
  if (tier === 'L1') {
    const cList = [1, 2, 3, 4] as const;
    const pList = [0, 1, 2, 3] as const;
    const [ic, ip] = decodeMixedRadix(seed, [cList.length, pList.length]);
    return buildSeq04WithParams('L1', { c: cList[ic], p: pList[ip] }).body;
  }
  if (tier === 'L2') {
    const dList = [2, 3, 4] as const;
    const pList = [-1, 1] as const;
    const cList = [1, 2, 3] as const;
    const [id, ip, ic] = decodeMixedRadix(seed, [dList.length, pList.length, cList.length]);
    return buildSeq04WithParams('L2', { d: dList[id], p: pList[ip], c: cList[ic] }).body;
  }
  if (tier === 'L3') {
    const cList = [1, 2, 4] as const;
    const pList = [0, 1, 2, 3] as const;
    const [ic, ip] = decodeMixedRadix(seed, [cList.length, pList.length]);
    return buildSeq04WithParams('L3', { c: cList[ic], p: pList[ip] }).body;
  }
  const AList = [1, 2, 3] as const;
  const BList = [-1, 0, 1] as const;
  const qList = [
    [2, 1],
    [3, 1],
    [-2, 1],
    [1, 2],
  ] as const;
  const [iA, iB, iq] = decodeMixedRadix(seed, [AList.length, BList.length, qList.length]);
  const [qNum, qDen] = qList[iq];
  return buildSeq04WithParams('L4', { A: AList[iA], B: BList[iB], qNum, qDen }).body;
}

// ============================================================================
// 3C. Phase 2B W2 新增 2 个参数化考点模板与退化拦截（严格仅用 SymPy 6 类 task_type）
//     - math-trig-04（三角函数图像性质：L1 A 级 expr_equivalence；L2–L4 B 级 numeric_tolerance → 汇总 B 级）
//     - math-conic-04（圆锥曲线弦长与中点弦：全 B 级 numeric_tolerance，显式验证联立/判别式/韦达/中点/几何意义）
// ============================================================================

function reduceFraction(num: number, den: number): { num: number; den: number } {
  const sign = den < 0 ? -1 : 1;
  const n = num * sign;
  const d = Math.abs(den);
  const g = gcdInt(n, d);
  return { num: n / g, den: d / g };
}

function fmtFracLatex(num: number, den: number): string {
  const r = reduceFraction(num, den);
  if (r.den === 1) return `${r.num}`;
  return r.num < 0 ? `-\\frac{${Math.abs(r.num)}}{${r.den}}` : `\\frac{${r.num}}{${r.den}}`;
}

function fmtFracSympy(num: number, den: number): string {
  const r = reduceFraction(num, den);
  return r.den === 1 ? `${r.num}` : `${r.num}/${r.den}`;
}

function fmtPiFracLatex(num: number, den: number): string {
  const r = reduceFraction(num, den);
  if (r.num === 0) return '0';
  const sign = r.num < 0 ? '-' : '';
  const absN = Math.abs(r.num);
  if (r.den === 1) {
    return `${sign}${absN === 1 ? '' : absN}\\pi`;
  }
  return `${sign}\\frac{${absN === 1 ? '' : absN}\\pi}{${r.den}}`;
}

function fmtSignedPiFracLatex(num: number, den: number): string {
  const r = reduceFraction(num, den);
  if (r.num === 0) return '';
  if (r.num > 0) return ` + ${fmtPiFracLatex(r.num, r.den)}`;
  return ` - ${fmtPiFracLatex(-r.num, r.den)}`;
}

function fmtPiFracSympy(num: number, den: number): string {
  const r = reduceFraction(num, den);
  if (r.num === 0) return '0';
  const sign = r.num < 0 ? '-' : '';
  const absN = Math.abs(r.num);
  if (r.den === 1) {
    return `${sign}${absN === 1 ? 'pi' : `${absN}*pi`}`;
  }
  return `${sign}${absN === 1 ? `pi/${r.den}` : `${absN}*pi/${r.den}`}`;
}

function fmtSignedPiFracSympy(num: number, den: number): string {
  const r = reduceFraction(num, den);
  if (r.num === 0) return '';
  if (r.num > 0) return ` + ${fmtPiFracSympy(r.num, r.den)}`;
  return ` - ${fmtPiFracSympy(-r.num, r.den)}`;
}

function fmtRationalVarLatex(num: number, den: number, sym: string): string {
  const r = reduceFraction(num, den);
  if (r.den === 1) return fmtCoeffFactor(r.num, sym);
  return `${r.num < 0 ? '-' : ''}\\frac{${Math.abs(r.num)}}{${r.den}}${sym}`;
}

function fmtSignedFracLatex(num: number, den: number): string {
  const r = reduceFraction(num, den);
  if (r.num === 0) return '';
  if (r.num > 0) return ` + ${fmtFracLatex(r.num, r.den)}`;
  return ` - ${fmtFracLatex(-r.num, r.den)}`;
}

function fmtSqrtSimplified(n: number): { outer: number; inner: number } {
  let outer = 1;
  let inner = Math.trunc(n);
  let f = 2;
  while (f * f <= inner) {
    while (inner % (f * f) === 0) {
      outer *= f;
      inner /= f * f;
    }
    f += 1;
  }
  return { outer, inner };
}

function fmtTrigAsinLatex(
  A: number,
  omegaNum: number,
  omegaDen: number,
  phiNum: number,
  phiDen: number,
  b: number
): string {
  const aPrefix = A === 1 ? '' : A === -1 ? '-' : `${A}`;
  const wxLatex = fmtRationalVarLatex(omegaNum, omegaDen, 'x');
  const phiLatex = fmtSignedPiFracLatex(phiNum, phiDen);
  return `${aPrefix}\\sin\\left(${wxLatex}${phiLatex}\\right)${fmtSignedTerm(b)}`;
}

// ---------- 考点三：math-trig-04（三角函数图像性质：周期、最值、对称轴、单调区间） ----------

export interface Trig04Params {
  A?: number;
  omegaNum?: number;
  omegaDen?: number;
  /** Convenience shorthand when omega is an integer */
  omega?: number;
  /** Phase expressed as (phiNum / phiDen) * pi */
  phiNum?: number;
  phiDen?: number;
  b?: number;
  /** Optional explicit interval bounds for L2 degenerate testing */
  x_L?: number;
  x_R?: number;
  /** Optional explicit symmetry axis step for L3 degenerate testing */
  step?: number;
  /** Optional explicit period step for L4 degenerate testing */
  period_step?: number;
}

export function buildTrig04WithParams(
  tier: DifficultyTier,
  params: Trig04Params
): GuardedTemplateBuildResult {
  const degrade = (reason: string): GuardedTemplateBuildResult => ({
    valid: false,
    degraded: true,
    reason,
    body: buildFallbackNodeTemplate('math-trig-04', tier),
  });

  const A = params.A ?? 2;
  const omegaNum = params.omegaNum ?? params.omega ?? 2;
  const omegaDen = params.omegaDen ?? 1;
  const phiNum = params.phiNum ?? 1;
  const phiDen = params.phiDen ?? 6;
  const b = params.b ?? 0;

  if (!Number.isFinite(A) || A === 0) {
    return degrade(`math-trig-04 ${tier} 退化拦截: 振幅 A 必须非零（实际 A=${A}）`);
  }
  if (
    !Number.isInteger(omegaNum) ||
    !Number.isInteger(omegaDen) ||
    omegaDen <= 0 ||
    omegaNum === 0
  ) {
    return degrade(
      `math-trig-04 ${tier} 退化拦截: 角频率 ω 必须为非零有理数（实际 omega=${omegaNum}/${omegaDen}）`
    );
  }
  if (!Number.isInteger(phiNum) || !Number.isInteger(phiDen) || phiDen <= 0) {
    return degrade(
      `math-trig-04 ${tier} 退化拦截: 相位分母必须为正整数（实际 phi=${phiNum}/${phiDen}*pi）`
    );
  }
  if (!Number.isFinite(b)) {
    return degrade(`math-trig-04 ${tier} 退化拦截: 纵向平移量 b 必须有限（实际 b=${b}）`);
  }

  const omegaVal = omegaNum / omegaDen;
  const phiVal = (phiNum / phiDen) * Math.PI;
  const signedPhiSympy = fmtSignedPiFracSympy(phiNum, phiDen);
  const fLatex = fmtTrigAsinLatex(A, omegaNum, omegaDen, phiNum, phiDen, b);

  // L1: 最小正周期（含负 omega 与分数 omega，A 级 expr_equivalence）
  if (tier === 'L1') {
    const tFrac = reduceFraction(2 * omegaDen, Math.abs(omegaNum));
    const tLatex = fmtPiFracLatex(tFrac.num, tFrac.den);
    const tSympy = fmtPiFracSympy(tFrac.num, tFrac.den);
    const omegaSympy = fmtFracSympy(omegaNum, omegaDen);
    const omegaLatex = fmtFracLatex(omegaNum, omegaDen);
    const absOmegaLatex = fmtFracLatex(Math.abs(omegaNum), omegaDen);

    return {
      valid: true,
      degraded: false,
      body: {
        stem: `求函数 $f(x) = ${fLatex}$ 的最小正周期 $T$。`,
        hint_step_1: '正弦型函数 $A\\sin(\\omega x + \\varphi) + b$ 的最小正周期只与 $|\\omega|$ 有关，与 $A, \\varphi, b$ 无关。',
        hint_step_2: '套用公式 $T = \\frac{2\\pi}{|\\omega|}$，当 $\\omega < 0$ 时务必取绝对值保证 $T > 0$。',
        solution: `1. 识别角频率 $\\omega = ${omegaLatex}$，取绝对值 $|\\omega| = ${absOmegaLatex}$；\n2. 由最小正周期公式得 $T = \\frac{2\\pi}{|\\omega|} = ${tLatex}$；\n3. 验算：$f(x + ${tLatex}) = f(x)$ 且 $T > 0$ 为最小正周期。`,
        answer: `$${tLatex}$`,
        verification_spec: {
          task_type: 'expr_equivalence',
          symbols: ['x'],
          expr: `2*pi/abs(${omegaSympy})`,
          expected_answer_sympy: tSympy,
          constraints: [],
          level: 'A',
          params: { A, omega: omegaVal, phi: phiVal, b },
        },
      },
    };
  }

  // L2, L3, L4 require positive integer omega > 0
  if (omegaDen !== 1 || omegaNum <= 0) {
    return degrade(
      `math-trig-04 ${tier} 退化拦截: 本题型要求正整数角频率 ω > 0（实际 omega=${omegaNum}/${omegaDen}）`
    );
  }
  const omega = omegaNum;

  // L2: 闭区间最值（含 A < 0 翻转，B 级 numeric_tolerance）
  if (tier === 'L2') {
    const xL = params.x_L ?? 0;
    const xR = params.x_R ?? Math.PI / (2 * omega);
    if (!Number.isFinite(xL) || !Number.isFinite(xR) || xL >= xR) {
      return degrade(
        `math-trig-04 L2 退化拦截: 闭区间非法，要求 x_L < x_R（实际 [${xL}, ${xR}]）`
      );
    }

    const phiReduced = reduceFraction(phiNum, phiDen);
    const phiKey = `${phiReduced.num}/${phiReduced.den}`;
    if (phiKey !== '-1/6' && phiKey !== '1/6' && phiKey !== '1/3') {
      return degrade(
        `math-trig-04 L2 退化拦截: 仅支持特殊角相位 -pi/6, pi/6, pi/3（实际 ${phiKey}*pi）`
      );
    }
    if (Math.abs(xL) > 1e-9 || Math.abs(xR - Math.PI / (2 * omega)) > 1e-9) {
      return degrade(
        `math-trig-04 L2 退化拦截: 闭区间需匹配标准特殊角区间 [0, pi/(2*omega)]（实际 [${xL}, ${xR}]）`
      );
    }

    const fVal = (x: number) => A * Math.sin(omega * x + phiVal) + b;
    let xOpt: number;
    let maxVal: number;
    let ansLatex: string;
    let ansSympy: string;
    let uRangeLatex: string;
    let sinRangeLatex: string;
    let xPeakExtra: number | null = null;

    if (phiKey === '1/6' || phiKey === '1/3') {
      uRangeLatex =
        phiKey === '1/6'
          ? `\\left[\\frac{\\pi}{6}, \\frac{2\\pi}{3}\\right]`
          : `\\left[\\frac{\\pi}{3}, \\frac{5\\pi}{6}\\right]`;
      sinRangeLatex = `\\left[\\frac{1}{2}, 1\\right]`;
      const xHi = (Math.PI / 2 - phiVal) / omega;
      const xLo = phiKey === '1/6' ? 0 : xR;
      xPeakExtra = xHi;
      if (A > 0) {
        xOpt = xHi;
        maxVal = A + b;
        ansLatex = `${maxVal}`;
        ansSympy = `${maxVal}`;
      } else {
        xOpt = xLo;
        maxVal = A / 2 + b;
        ansLatex = fmtFracLatex(A + 2 * b, 2);
        ansSympy = fmtFracSympy(A + 2 * b, 2);
      }
    } else {
      // phiKey === '-1/6': u in [-pi/6, pi/3], sin(u) in [-1/2, sqrt(3)/2]
      uRangeLatex = `\\left[-\\frac{\\pi}{6}, \\frac{\\pi}{3}\\right]`;
      sinRangeLatex = `\\left[-\\frac{1}{2}, \\frac{\\sqrt{3}}{2}\\right]`;
      if (A > 0) {
        xOpt = xR;
        maxVal = (A * Math.sqrt(3)) / 2 + b;
        const g = gcdInt(A, 2);
        const p = A / g;
        const q = 2 / g;
        const radLatex =
          q === 1
            ? `${p === 1 ? '' : p}\\sqrt{3}`
            : `\\frac{${p === 1 ? '' : p}\\sqrt{3}}{${q}}`;
        const radSympy =
          q === 1
            ? `${p === 1 ? '' : `${p}*`}sqrt(3)`
            : `${p === 1 ? '' : `${p}*`}sqrt(3)/${q}`;
        ansLatex = `${radLatex}${fmtSignedTerm(b)}`;
        ansSympy = `${radSympy}${fmtSignedTerm(b)}`;
      } else {
        xOpt = 0;
        maxVal = -A / 2 + b;
        ansLatex = fmtFracLatex(-A + 2 * b, 2);
        ansSympy = fmtFracSympy(-A + 2 * b, 2);
      }
    }

    const rEndLatex = `\\frac{\\pi}{${2 * omega}}`;
    const flipNote =
      A < 0
        ? `因 $A = ${A} < 0$，最大值对应 $\\sin u$ 的最小值`
        : `因 $A = ${A} > 0$，最大值对应 $\\sin u$ 的最大值`;

    const constraints = [
      'A != 0',
      'omega > 0',
      'x_L < x_R',
      'x >= x_L',
      'x <= x_R',
      'abs(ans - (A*sin(omega*x + phi) + b)) <= 0.000001',
      'ans >= A*sin(omega*x_L + phi) + b',
      'ans >= A*sin(omega*(x_L + (x_R - x_L)/4) + phi) + b',
      'ans >= A*sin(omega*((x_L + x_R)/2) + phi) + b',
      'ans >= A*sin(omega*(x_L + 3*(x_R - x_L)/4) + phi) + b',
      'ans >= A*sin(omega*x_R + phi) + b',
    ];
    const specParams: Record<string, number> = {
      x: xOpt,
      A,
      omega,
      phi: phiVal,
      b,
      x_L: xL,
      x_R: xR,
      ans: maxVal,
    };
    if (xPeakExtra !== null) {
      specParams.x_peak = xPeakExtra;
      constraints.push('x_peak >= x_L', 'x_peak <= x_R', 'ans >= A*sin(omega*x_peak + phi) + b');
    }

    const samplePoints = [0, 0.25, 0.5, 0.75, 1].map((tFrac) => {
      const xi = xL + tFrac * (xR - xL);
      return { inputs: { x: xi }, expected: fVal(xi) };
    });
    samplePoints.push({ inputs: { x: xOpt }, expected: maxVal });

    return {
      valid: true,
      degraded: false,
      body: {
        stem: `求函数 $f(x) = ${fLatex}$ 在闭区间 $\\left[0, ${rEndLatex}\\right]$ 上的最大值。`,
        hint_step_1: `设 $u = ${fmtCoeffFactor(omega, 'x')}${fmtSignedPiFracLatex(phiNum, phiDen)}$，由 $x \\in \\left[0, ${rEndLatex}\\right]$ 先求出相位 $u$ 的闭区间。`,
        hint_step_2: '结合正弦函数图像确定 $\\sin u$ 的最值范围；若 $A < 0$，函数最大值对应 $\\sin u$ 的最小值！',
        solution: `1. 当 $x \\in \\left[0, ${rEndLatex}\\right]$ 时，相位 $u = ${fmtCoeffFactor(omega, 'x')}${fmtSignedPiFracLatex(phiNum, phiDen)} \\in ${uRangeLatex}$；\n2. 由正弦图像得 $\\sin u \\in ${sinRangeLatex}$；\n3. ${flipNote}，代入得 $f_{\\max} = ${ansLatex}$。`,
        answer: `$${ansLatex}$`,
        verification_spec: {
          task_type: 'numeric_tolerance',
          symbols: ['x'],
          expr: `${A}*sin(${omega}*x${signedPhiSympy})${fmtSignedTerm(b)}`,
          expected_answer_sympy: ansSympy,
          constraints,
          level: 'B',
          tolerance: 1e-6,
          params: specParams,
          sample_points: samplePoints,
        },
      },
    };
  }

  // L3: 对称轴方程（通式 + 指定单周期内唯一对称轴 x_0 in (0, pi/omega)，B 级 numeric_tolerance）
  if (tier === 'L3') {
    const stepExpected = Math.PI / omega;
    const step = params.step ?? stepExpected;
    if (!Number.isFinite(step) || step <= 0 || Math.abs(step - stepExpected) > 1e-6) {
      return degrade(
        `math-trig-04 L3 退化拦截: 对称轴步长必须为半周期 pi/omega=${stepExpected}（实际 step=${step}）`
      );
    }

    // Solve omega*x + phi = pi/2 + k*pi -> x0 = (pi/2 - phi) / omega
    const x0Frac = reduceFraction(phiDen - 2 * phiNum, 2 * phiDen * omega);
    const x0Val = (x0Frac.num / x0Frac.den) * Math.PI;
    if (!(x0Val > 0 && x0Val < stepExpected)) {
      return degrade(
        `math-trig-04 L3 退化拦截: 主对称轴 x0=${x0Val} 未落在单半周期开区间 (0, pi/omega) 内`
      );
    }

    const x0Latex = fmtPiFracLatex(x0Frac.num, x0Frac.den);
    const x0Sympy = fmtPiFracSympy(x0Frac.num, x0Frac.den);
    const stepLatex = fmtPiFracLatex(1, omega);
    const kStepLatex = omega === 1 ? 'k\\pi' : `\\frac{k\\pi}{${omega}}`;

    return {
      valid: true,
      degraded: false,
      body: {
        stem: `求函数 $f(x) = ${fLatex}$ 图像的对称轴方程，并写出落在区间 $\\left(0, ${stepLatex}\\right)$ 内的唯一对称轴横坐标 $x_0$（自动判题核对 $x_0$，通式见解析）。`,
        hint_step_1: '正弦函数在取最值处达到对称轴，令 $\\omega x + \\varphi = \\frac{\\pi}{2} + k\\pi\\ (k \\in \\mathbb{Z})$ 求解通式。',
        hint_step_2: `注意相邻对称轴间距是半周期 $${stepLatex}$（不是整周期 $\\frac{2\\pi}{\\omega}$），再取 $k = 0$ 得到区间 $\\left(0, ${stepLatex}\\right)$ 内的唯一 $x_0$。`,
        solution: `1. 令 $${fmtCoeffFactor(omega, 'x')}${fmtSignedPiFracLatex(phiNum, phiDen)} = \\frac{\\pi}{2} + k\\pi\\ (k \\in \\mathbb{Z})$，解得对称轴通式为 $x = ${x0Latex} + ${kStepLatex}\\ (k \\in \\mathbb{Z})$（步长为半周期 $${stepLatex}$）；\n2. 取 $k = 0$，落在 $\\left(0, ${stepLatex}\\right)$ 内的唯一对称轴为 $x_0 = ${x0Latex}$；\n3. 几何核验：$f(${x0Latex} + h) = f(${x0Latex} - h)$ 且 $f'(${x0Latex}) = 0$、$f'(${x0Latex} + ${stepLatex}) = 0$。`,
        answer: `$${x0Latex}$`,
        verification_spec: {
          task_type: 'numeric_tolerance',
          symbols: ['omega', 'phi'],
          expr: '(pi/2 - phi)/omega',
          expected_answer_sympy: x0Sympy,
          constraints: [
            'A != 0',
            'omega > 0',
            'x0 > 0',
            'x0 < pi/omega',
            'step > 0',
            'abs(step - pi/omega) <= 0.000001',
            'abs(cos(omega*x0 + phi)) <= 0.000001',
            'abs(abs(sin(omega*x0 + phi)) - 1) <= 0.000001',
            'abs(cos(omega*(x0 + step) + phi)) <= 0.000001',
            'abs(sin(omega*(x0 + h) + phi) - sin(omega*(x0 - h) + phi)) <= 0.000001',
            'abs(sin(omega*(x0 + step + h) + phi) - sin(omega*(x0 + step - h) + phi)) <= 0.000001',
            'abs(sin(omega*x0 + phi) + sin(omega*(x0 + step) + phi)) <= 0.000001',
          ],
          level: 'B',
          tolerance: 1e-6,
          params: {
            A,
            omega,
            phi: phiVal,
            x0: x0Val,
            step,
            h: 0.3,
          },
          sample_points: [{ inputs: { omega, phi: phiVal }, expected: x0Val }],
        },
      },
    };
  }

  // L4: 单调递增区间（含 A < 0 反转与 +2k*pi/omega 周期族，B 级 numeric_tolerance）
  const periodStepExpected = (2 * Math.PI) / omega;
  const periodStep = params.period_step ?? periodStepExpected;
  if (
    !Number.isFinite(periodStep) ||
    periodStep <= 0 ||
    Math.abs(periodStep - periodStepExpected) > 1e-6
  ) {
    return degrade(
      `math-trig-04 L4 退化拦截: 单调区间周期步长必须为 2*pi/omega=${periodStepExpected}（实际 period_step=${periodStep}）`
    );
  }

  // A > 0: u in [-pi/2, pi/2]; A < 0: u in [pi/2, 3*pi/2]
  const uLNum = A > 0 ? -1 : 1;
  const uRNum = A > 0 ? 1 : 3;
  const L0Frac = reduceFraction(uLNum * phiDen - 2 * phiNum, 2 * phiDen * omega);
  const R0Frac = reduceFraction(uRNum * phiDen - 2 * phiNum, 2 * phiDen * omega);
  const L0Val = (L0Frac.num / L0Frac.den) * Math.PI;
  const R0Val = (R0Frac.num / R0Frac.den) * Math.PI;

  const L0Latex = fmtPiFracLatex(L0Frac.num, L0Frac.den);
  const R0Latex = fmtPiFracLatex(R0Frac.num, R0Frac.den);
  const L0Sympy = fmtPiFracSympy(L0Frac.num, L0Frac.den);
  const uL0Sympy = A > 0 ? '-pi/2' : 'pi/2';
  const kTLatex =
    omega === 1 ? '2k\\pi' : omega === 2 ? 'k\\pi' : `\\frac{2k\\pi}{${omega}}`;
  const phaseIneqLatex =
    A > 0
      ? `-\\frac{\\pi}{2} + 2k\\pi \\le ${fmtCoeffFactor(omega, 'x')}${fmtSignedPiFracLatex(phiNum, phiDen)} \\le \\frac{\\pi}{2} + 2k\\pi`
      : `\\frac{\\pi}{2} + 2k\\pi \\le ${fmtCoeffFactor(omega, 'x')}${fmtSignedPiFracLatex(phiNum, phiDen)} \\le \\frac{3\\pi}{2} + 2k\\pi`;
  const signExplain =
    A < 0
      ? `因 $A = ${A} < 0$，函数 $f(x)$ 单调递增对应 $\\sin u$ 单调递减区间 $\\left[\\frac{\\pi}{2} + 2k\\pi, \\frac{3\\pi}{2} + 2k\\pi\\right]$`
      : `因 $A = ${A} > 0$，函数 $f(x)$ 单调递增对应 $\\sin u$ 单调递增区间 $\\left[-\\frac{\\pi}{2} + 2k\\pi, \\frac{\\pi}{2} + 2k\\pi\\right]$`;

  const xQ1 = L0Val + (R0Val - L0Val) * 0.25;
  const xMid = (L0Val + R0Val) / 2;
  const xQ3 = L0Val + (R0Val - L0Val) * 0.75;
  const xMidK1 = xMid + periodStep;

  return {
    valid: true,
    degraded: false,
    body: {
      stem: `求函数 $f(x) = ${fLatex}$ 的单调递增区间 $\\left[L_0 + ${kTLatex},\\ R_0 + ${kTLatex}\\right]\\ (k \\in \\mathbb{Z})$（按标准主分支 $u \\in \\left[-\\frac{\\pi}{2}, \\frac{3\\pi}{2}\\right]$ 取 $k = 0$ 区间 $[L_0, R_0]$），并写出主区间左端点 $L_0$（自动判题核对 $L_0$，完整周期区间族见解析）。`,
      hint_step_1: '先检查振幅系数 $A$ 的正负号：$A > 0$ 对应 $\\sin u$ 递增区间 $\\left[-\\frac{\\pi}{2}+2k\\pi, \\frac{\\pi}{2}+2k\\pi\\right]$；$A < 0$ 必须反转为 $\\sin u$ 递减区间 $\\left[\\frac{\\pi}{2}+2k\\pi, \\frac{3\\pi}{2}+2k\\pi\\right]$！',
      hint_step_2: '解关于 $x$ 的双边不等式并保留周期项 $+ \\frac{2k\\pi}{\\omega}\\ (k \\in \\mathbb{Z})$，最后代入中点检验 $f\'(x_{\\text{mid}}) > 0$。',
      solution: `1. ${signExplain}；\n2. 解不等式 $${phaseIneqLatex}$ 得递增区间族为 $\\left[${L0Latex} + ${kTLatex},\\ ${R0Latex} + ${kTLatex}\\right]\\ (k \\in \\mathbb{Z})$；\n3. 主区间左端点 $L_0 = ${L0Latex}$；导数核验：端点导数为 $0$，区间内 $1/4, 1/2, 3/4$ 分点及 $k=1$ 周期对应点均有 $f'(x) > 0$。`,
      answer: `$${L0Latex}$`,
      verification_spec: {
        task_type: 'numeric_tolerance',
        symbols: ['omega', 'phi'],
        expr: `(${uL0Sympy} - phi)/omega`,
        expected_answer_sympy: L0Sympy,
        constraints: [
          'A != 0',
          'omega > 0',
          'L0 < R0',
          'abs((R0 - L0) - pi/omega) <= 0.000001',
          'abs(period_step - 2*pi/omega) <= 0.000001',
          'A*omega*cos(omega*x_q1 + phi) > 0',
          'A*omega*cos(omega*x_mid + phi) > 0',
          'A*omega*cos(omega*x_q3 + phi) > 0',
          'A*omega*cos(omega*x_mid_k1 + phi) > 0',
          'abs(A*omega*cos(omega*L0 + phi)) <= 0.000001',
          'abs(A*omega*cos(omega*R0 + phi)) <= 0.000001',
          'A*sin(omega*R0 + phi) > A*sin(omega*L0 + phi)',
        ],
        level: 'B',
        tolerance: 1e-6,
        params: {
          A,
          omega,
          phi: phiVal,
          L0: L0Val,
          R0: R0Val,
          period_step: periodStep,
          x_q1: xQ1,
          x_mid: xMid,
          x_q3: xQ3,
          x_mid_k1: xMidK1,
        },
        sample_points: [{ inputs: { omega, phi: phiVal }, expected: L0Val }],
      },
    },
  };
}

function buildTrig04(tier: DifficultyTier, seed: number): TemplateBody {
  if (tier === 'L1') {
    const AList = [-3, -2, 2, 3, 4] as const;
    const omegaList = [
      [-4, 1],
      [-3, 1],
      [-2, 1],
      [-1, 1],
      [1, 2],
      [2, 3],
      [2, 1],
      [3, 1],
      [4, 1],
    ] as const;
    const phiList = [
      [-1, 3],
      [-1, 6],
      [1, 6],
      [1, 4],
      [1, 3],
    ] as const;
    const bList = [-2, -1, 0, 1, 2] as const;
    const [iA, iw, ip, ib] = decodeMixedRadix(seed, [
      AList.length,
      omegaList.length,
      phiList.length,
      bList.length,
    ]);
    const [omegaNum, omegaDen] = omegaList[iw];
    const [phiNum, phiDen] = phiList[ip];
    return buildTrig04WithParams('L1', {
      A: AList[iA],
      omegaNum,
      omegaDen,
      phiNum,
      phiDen,
      b: bList[ib],
    }).body;
  }
  if (tier === 'L2') {
    const AList = [-3, -2, 2, 3, 4] as const;
    const omegaList = [1, 2, 3] as const;
    const phiList = [
      [-1, 6],
      [1, 6],
      [1, 3],
    ] as const;
    const bList = [-2, -1, 0, 1, 2] as const;
    const [iA, iw, ip, ib] = decodeMixedRadix(seed, [
      AList.length,
      omegaList.length,
      phiList.length,
      bList.length,
    ]);
    const [phiNum, phiDen] = phiList[ip];
    return buildTrig04WithParams('L2', {
      A: AList[iA],
      omega: omegaList[iw],
      phiNum,
      phiDen,
      b: bList[ib],
    }).body;
  }
  if (tier === 'L3') {
    const AList = [1, 2, 3] as const;
    const omegaList = [1, 2, 3, 4] as const;
    const phiList = [
      [-1, 3],
      [-1, 6],
      [1, 6],
      [1, 4],
      [1, 3],
    ] as const;
    const bList = [-1, 0, 1, 2] as const;
    const [iA, iw, ip, ib] = decodeMixedRadix(seed, [
      AList.length,
      omegaList.length,
      phiList.length,
      bList.length,
    ]);
    const [phiNum, phiDen] = phiList[ip];
    return buildTrig04WithParams('L3', {
      A: AList[iA],
      omega: omegaList[iw],
      phiNum,
      phiDen,
      b: bList[ib],
    }).body;
  }
  const AList = [-3, -2, 2, 3] as const;
  const omegaList = [1, 2, 3] as const;
  const phiList = [
    [-1, 3],
    [-1, 6],
    [1, 6],
    [1, 3],
  ] as const;
  const bList = [-1, 0, 1] as const;
  const [iA, iw, ip, ib] = decodeMixedRadix(seed, [
    AList.length,
    omegaList.length,
    phiList.length,
    bList.length,
  ]);
  const [phiNum, phiDen] = phiList[ip];
  return buildTrig04WithParams('L4', {
    A: AList[iA],
    omega: omegaList[iw],
    phiNum,
    phiDen,
    b: bList[ib],
  }).body;
}

// ---------- 考点五：math-conic-04（圆锥曲线弦长公式与中点弦计算，全 B 级） ----------
//
// 统一判别式口径说明（对齐 B-template-design.md §5.2 遗留核对项）：
// 全部 4 个 tier 的 `params.delta` 均严格定义为【实际联立一元二次方程 A_q x^2 + B_q x + C_q = 0
// 的实际判别式 Δ = B_q^2 - 4*A_q*C_q】，并在 constraints 中逐项独立校验：
//   1. 联立系数 A_q, B_q, C_q 与曲线/直线参数的代数关系；
//   2. Δ = B_q^2 - 4*A_q*C_q 且 Δ > 0（两不同实交点存在性）；
//   3. 韦达定理（x1+x2 = -B_q/A_q, x1*x2 = C_q/A_q）与中点/弦长几何意义（端点回代曲线方程、
//      欧氏距离 |AB|、焦半径和 x1+x2+2t、椭圆内部 c0<1、双曲线存在域 d0*(d0-1)>0）。

export interface Conic04Params {
  // L1 (parabola focal chord: y^2 = 4tx, y = k(x - t))
  t?: number;
  kNum?: number;
  kDen?: number;
  // L2 (ellipse chord: x^2/a^2 + y^2/b^2 = 1, y = kx + m)
  a?: number;
  b?: number;
  k?: number;
  m?: number;
  // L3 / L4 (midpoint chord at P(x0, y0))
  x0?: number;
  y0?: number;
}

export function buildConic04WithParams(
  tier: DifficultyTier,
  params: Conic04Params
): GuardedTemplateBuildResult {
  const degrade = (reason: string): GuardedTemplateBuildResult => ({
    valid: false,
    degraded: true,
    reason,
    body: buildFallbackNodeTemplate('math-conic-04', tier),
  });

  // L1: 抛物线焦点弦长 y^2 = 4tx, 直线 y = k(x - t)
  if (tier === 'L1') {
    const t = params.t ?? 2;
    const kNum = params.kNum ?? params.k ?? 1;
    const kDen = params.kDen ?? 1;

    if (!Number.isInteger(t) || t <= 0) {
      return degrade(`math-conic-04 L1 退化拦截: 抛物线参数要求正整数 t > 0（实际 t=${t}）`);
    }
    if (!Number.isInteger(kNum) || !Number.isInteger(kDen) || kDen <= 0 || kNum === 0) {
      return degrade(
        `math-conic-04 L1 退化拦截: 直线斜率 k 必须非零且分母为正（实际 k=${kNum}/${kDen}）`
      );
    }

    const kVal = kNum / kDen;
    // Coupled quadratic: k^2 * x^2 - (2*k^2*t + 4*t)*x + k^2*t^2 = 0
    const Aq = kVal * kVal;
    const Bq = -(2 * kVal * kVal * t + 4 * t);
    const Cq = kVal * kVal * t * t;
    const delta = Bq * Bq - 4 * Aq * Cq; // = 16*t^2*(k^2 + 1) > 0
    if (!(Aq > 0 && delta > 0)) {
      return degrade(
        `math-conic-04 L1 退化拦截: 联立方程二次项系数或判别式非法（Aq=${Aq}, delta=${delta}）`
      );
    }

    const sumX = -Bq / Aq;
    const prodX = Cq / Aq;
    const sqrtDelta = Math.sqrt(delta);
    const x1 = (-Bq - sqrtDelta) / (2 * Aq);
    const x2 = (-Bq + sqrtDelta) / (2 * Aq);
    const y1 = kVal * (x1 - t);
    const y2 = kVal * (x2 - t);

    // Exact chord length: 4*t*(kNum^2 + kDen^2) / kNum^2
    const ansFrac = reduceFraction(4 * t * (kNum * kNum + kDen * kDen), kNum * kNum);
    const ansVal = ansFrac.num / ansFrac.den;
    const ansLatex = fmtFracLatex(ansFrac.num, ansFrac.den);
    const ansSympy = fmtFracSympy(ansFrac.num, ansFrac.den);

    const lineStemLatex =
      kDen === 1 && kNum === 1
        ? `x - ${t}`
        : kDen === 1 && kNum === -1
          ? `-(x - ${t})`
          : `${kDen === 1 ? `${kNum}` : fmtFracLatex(kNum, kDen)}(x - ${t})`;
    const kFracLatex = fmtFracLatex(kNum, kDen);

    return {
      valid: true,
      degraded: false,
      body: {
        stem: `直线 $y = ${lineStemLatex}$ 与抛物线 $y^2 = ${4 * t}x$ 交于 $A, B$ 两点，求弦长 $|AB|$。`,
        hint_step_1: '联立消去 $y$ 得一元二次方程，先核验二次项系数 $A_q = k^2 > 0$ 且判别式 $\\Delta > 0$，再用韦达定理求 $x_1 + x_2$ 与 $x_1 x_2$。',
        hint_step_2: '套用弦长公式 $|AB| = \\sqrt{1 + k^2}\\sqrt{(x_1 + x_2)^2 - 4x_1 x_2}$（勿漏乘 $\\sqrt{1+k^2}$！），并用抛物线焦点弦公式 $|AB| = x_1 + x_2 + p$ 交叉复核。',
        solution: `1. 联立直线与抛物线方程消去 $y$，得 $k^2 x^2 - (2k^2 t + 4t)x + k^2 t^2 = 0$（其中 $k = ${kFracLatex},\\ t = ${t}$），判别式 $\\Delta = 16t^2(k^2 + 1) > 0$，保证两不同实交点；\n2. 由韦达定理得 $x_1 + x_2 = 2t + \\frac{4t}{k^2}$，且 $x_1 x_2 = t^2$；\n3. 由弦长公式 $|AB| = \\sqrt{1 + k^2}\\cdot\\frac{\\sqrt{\\Delta}}{k^2} = \\frac{4t(1 + k^2)}{k^2} = ${ansLatex}$，与焦点弦几何公式 $x_1 + x_2 + 2t = ${ansLatex}$ 完全一致。`,
        answer: ansFrac.den === 1 ? ansLatex : `$${ansLatex}$`,
        verification_spec: {
          task_type: 'numeric_tolerance',
          symbols: ['k', 'sum_x', 'prod_x'],
          expr: 'sqrt(1 + k^2)*sqrt(sum_x^2 - 4*prod_x)',
          expected_answer_sympy: ansSympy,
          constraints: [
            't > 0',
            'k != 0',
            'Aq > 0',
            'abs(Aq - k^2) <= 0.000001',
            'abs(Bq - (-(2*k^2*t + 4*t))) <= 0.000001',
            'abs(Cq - k^2*t^2) <= 0.000001',
            'abs(delta - (Bq^2 - 4*Aq*Cq)) <= 0.000001',
            'delta > 0',
            'abs(sum_x - (-Bq/Aq)) <= 0.000001',
            'abs(prod_x - (Cq/Aq)) <= 0.000001',
            'sum_x^2 - 4*prod_x > 0',
            'abs(ans - sqrt(1 + k^2)*sqrt(delta)/Aq) <= 0.000001',
            'abs(ans - (sum_x + 2*t)) <= 0.000001',
            'abs(y1^2 - 4*t*x1) <= 0.00001',
            'abs(y2^2 - 4*t*x2) <= 0.00001',
            'abs(ans - sqrt((x2 - x1)^2 + (y2 - y1)^2)) <= 0.00001',
            'ans > 0',
          ],
          level: 'B',
          tolerance: 1e-6,
          params: {
            t,
            k: kVal,
            Aq,
            Bq,
            Cq,
            delta,
            sum_x: sumX,
            prod_x: prodX,
            x1,
            y1,
            x2,
            y2,
            ans: ansVal,
          },
          sample_points: [{ inputs: { k: kVal, sum_x: sumX, prod_x: prodX }, expected: ansVal }],
        },
      },
    };
  }

  // L2: 直线 y = kx + m 与椭圆 x^2/a^2 + y^2/b^2 = 1 联立求弦长
  if (tier === 'L2') {
    const a = params.a ?? 2;
    const b = params.b ?? 1;
    const k = params.k ?? 1;
    const m = params.m ?? 1;

    if (
      !Number.isInteger(a) ||
      !Number.isInteger(b) ||
      !Number.isInteger(k) ||
      !Number.isInteger(m) ||
      b <= 0 ||
      a <= b
    ) {
      return degrade(
        `math-conic-04 L2 退化拦截: 椭圆参数要求整数 a > b > 0 且 k, m 为整数（实际 a=${a}, b=${b}, k=${k}, m=${m}）`
      );
    }

    // Coupled quadratic: (b^2 + a^2*k^2)*x^2 + 2*a^2*k*m*x + a^2*(m^2 - b^2) = 0
    const Aq = b * b + a * a * k * k;
    const Bq = 2 * a * a * k * m;
    const Cq = a * a * (m * m - b * b);
    const delta = Bq * Bq - 4 * Aq * Cq; // = 4*a^2*b^2*(a^2*k^2 + b^2 - m^2)
    const existRad = a * a * k * k + b * b - m * m;

    if (existRad <= 0 || delta <= 0) {
      return degrade(
        `math-conic-04 L2 退化拦截: 直线与椭圆相切或相离，不满足 Δ > 0（a^2*k^2+b^2-m^2=${existRad}, delta=${delta}）`
      );
    }

    const sumX = -Bq / Aq;
    const prodX = Cq / Aq;
    const sqrtDelta = Math.sqrt(delta);
    const x1 = (-Bq - sqrtDelta) / (2 * Aq);
    const x2 = (-Bq + sqrtDelta) / (2 * Aq);
    const y1 = k * x1 + m;
    const y2 = k * x2 + m;

    // Exact chord length: 2*a*b*sqrt((1+k^2)*(a^2*k^2+b^2-m^2)) / (a^2*k^2+b^2)
    const radRaw = (1 + k * k) * existRad;
    const { outer, inner } = fmtSqrtSimplified(radRaw);
    const numRaw = 2 * a * b * outer;
    const denRaw = Aq;
    const g = gcdInt(numRaw, denRaw);
    const p = numRaw / g;
    const q = denRaw / g;
    const ansVal = (p * Math.sqrt(inner)) / q;

    let ansLatex: string;
    let ansSympy: string;
    if (inner === 1) {
      ansLatex = q === 1 ? `${p}` : `\\frac{${p}}{${q}}`;
      ansSympy = q === 1 ? `${p}` : `${p}/${q}`;
    } else {
      const pPrefixLatex = p === 1 ? '' : `${p}`;
      const pPrefixSympy = p === 1 ? '' : `${p}*`;
      ansLatex =
        q === 1
          ? `${pPrefixLatex}\\sqrt{${inner}}`
          : `\\frac{${pPrefixLatex}\\sqrt{${inner}}}{${q}}`;
      ansSympy =
        q === 1
          ? `${pPrefixSympy}sqrt(${inner})`
          : `${pPrefixSympy}sqrt(${inner})/${q}`;
    }

    const lineLatex = `${fmtCoeffFactor(k, 'x')}${fmtSignedTerm(m)}`;
    const yTermLatex = b === 1 ? 'y^2' : `\\frac{y^2}{${b * b}}`;
    const bqTermLatex = Bq === 0 ? '' : Bq > 0 ? ` + ${Bq}x` : ` - ${Math.abs(Bq)}x`;

    return {
      valid: true,
      degraded: false,
      body: {
        stem: `直线 $y = ${lineLatex}$ 与椭圆 $\\frac{x^2}{${a * a}} + ${yTermLatex} = 1$ 交于 $A, B$ 两点，求弦长 $|AB|$。`,
        hint_step_1: `将 $y = ${lineLatex}$ 代入椭圆方程，化为 $(b^2 + a^2 k^2)x^2 + 2a^2 km x + a^2(m^2 - b^2) = 0$，先检验判别式 $\\Delta > 0$。`,
        hint_step_2: '用韦达定理求 $x_1 + x_2, x_1 x_2$，再完整套用弦长公式 $|AB| = \\sqrt{1 + k^2}\\sqrt{(x_1 + x_2)^2 - 4x_1 x_2}$（勿忘 $\\sqrt{1+k^2}$ 且结果应满足 $0 < |AB| \\le 2a$）。',
        solution: `1. 联立消去 $y$ 得 $${Aq}x^2${bqTermLatex}${fmtSignedTerm(Cq)} = 0$；\n2. 判别式 $\\Delta = (${Bq})^2 - 4\\times ${Aq}\\times (${Cq}) = ${delta} > 0$，存在两个不同实交点；\n3. 由韦达定理与弦长公式得 $|AB| = \\sqrt{1 + (${k})^2}\\cdot\\frac{\\sqrt{${delta}}}{${Aq}} = ${ansLatex}$（且满足几何上界 $|AB| \\le 2a = ${2 * a}$）。`,
        answer: `$${ansLatex}$`,
        verification_spec: {
          task_type: 'numeric_tolerance',
          symbols: ['k', 'sum_x', 'prod_x'],
          expr: 'sqrt(1 + k^2)*sqrt(sum_x^2 - 4*prod_x)',
          expected_answer_sympy: ansSympy,
          constraints: [
            'a > b',
            'b > 0',
            'a^2*k^2 + b^2 - m^2 > 0',
            'Aq > 0',
            'abs(Aq - (b^2 + a^2*k^2)) <= 0.000001',
            'abs(Bq - 2*a^2*k*m) <= 0.000001',
            'abs(Cq - a^2*(m^2 - b^2)) <= 0.000001',
            'abs(delta - (Bq^2 - 4*Aq*Cq)) <= 0.000001',
            'delta > 0',
            'abs(sum_x - (-Bq/Aq)) <= 0.000001',
            'abs(prod_x - (Cq/Aq)) <= 0.000001',
            'sum_x^2 - 4*prod_x > 0',
            'abs(x1^2/a^2 + y1^2/b^2 - 1) <= 0.00001',
            'abs(x2^2/a^2 + y2^2/b^2 - 1) <= 0.00001',
            'abs(ans - sqrt((x2 - x1)^2 + (y2 - y1)^2)) <= 0.00001',
            'ans > 0',
            'ans <= 2*a',
          ],
          level: 'B',
          tolerance: 1e-6,
          params: {
            a,
            b,
            k,
            m,
            Aq,
            Bq,
            Cq,
            delta,
            sum_x: sumX,
            prod_x: prodX,
            x1,
            y1,
            x2,
            y2,
            ans: ansVal,
          },
          sample_points: [{ inputs: { k, sum_x: sumX, prod_x: prodX }, expected: ansVal }],
        },
      },
    };
  }

  // L3: 椭圆中点弦（点差法 + 内部检验 c0 < 1 + 联立 Δ > 0 与中点回验）
  if (tier === 'L3') {
    const a = params.a ?? 4;
    const b = params.b ?? 2;
    const x0 = params.x0 ?? 2;
    const y0 = params.y0 ?? 1;

    if (
      !Number.isFinite(a) ||
      !Number.isFinite(b) ||
      !Number.isFinite(x0) ||
      !Number.isFinite(y0) ||
      b <= 0 ||
      a <= b
    ) {
      return degrade(
        `math-conic-04 L3 退化拦截: 椭圆参数要求 a > b > 0（实际 a=${a}, b=${b}）`
      );
    }
    if (x0 === 0 || y0 === 0) {
      return degrade(
        `math-conic-04 L3 退化拦截: 中点坐标落在坐标轴上（x0=${x0}, y0=${y0}），导致斜率不存在或退化为水平弦`
      );
    }

    const c0 = (x0 * x0) / (a * a) + (y0 * y0) / (b * b);
    if (!(c0 > 0 && c0 < 1 - 1e-9)) {
      return degrade(
        `math-conic-04 L3 退化拦截: 点 P(${x0}, ${y0}) 不在椭圆内部（c0 = x0^2/a^2 + y0^2/b^2 = ${c0} >= 1），中点弦不存在`
      );
    }

    // Slope k = -(b^2 * x0) / (a^2 * y0)
    const kFrac = reduceFraction(-(b * b * x0), a * a * y0);
    const kVal = kFrac.num / kFrac.den;
    const kLatex = fmtFracLatex(kFrac.num, kFrac.den);
    const kSympy = fmtFracSympy(kFrac.num, kFrac.den);

    // Chord line: y = k*x + m, m = y0 - k*x0
    const mFrac = reduceFraction(y0 * kFrac.den - kFrac.num * x0, kFrac.den);
    const mVal = mFrac.num / mFrac.den;
    const lineEqLatex = `y = ${fmtRationalVarLatex(kFrac.num, kFrac.den, 'x')}${fmtSignedFracLatex(mFrac.num, mFrac.den)}`;

    // Coupled quadratic: (b^2 + a^2*k^2)*x^2 + 2*a^2*k*m*x + a^2*(m^2 - b^2) = 0
    const Aq = b * b + a * a * kVal * kVal;
    const Bq = 2 * a * a * kVal * mVal;
    const Cq = a * a * (mVal * mVal - b * b);
    const delta = Bq * Bq - 4 * Aq * Cq;
    if (!(Aq > 0 && delta > 0)) {
      return degrade(
        `math-conic-04 L3 退化拦截: 回代联立后判别式 Δ <= 0（Aq=${Aq}, delta=${delta}）`
      );
    }

    const sqrtDelta = Math.sqrt(delta);
    const x1 = (-Bq - sqrtDelta) / (2 * Aq);
    const x2 = (-Bq + sqrtDelta) / (2 * Aq);
    const y1 = kVal * x1 + mVal;
    const y2 = kVal * x2 + mVal;
    const c0Latex = fmtFracLatex(x0 * x0 * b * b + y0 * y0 * a * a, a * a * b * b);

    return {
      valid: true,
      degraded: false,
      body: {
        stem: `已知椭圆 $\\frac{x^2}{${a * a}} + \\frac{y^2}{${b * b}} = 1$ 内有一点 $P(${x0}, ${y0})$，求以 $P$ 为中点的弦所在直线的斜率 $k$。`,
        hint_step_1: '先将 $P(x_0, y_0)$ 代入椭圆方程左侧检验 $\\frac{x_0^2}{a^2} + \\frac{y_0^2}{b^2} < 1$，确认点在椭圆内部以保证弦存在。',
        hint_step_2: '对两交点 $A(x_1, y_1), B(x_2, y_2)$ 作点差法并代入 $x_1+x_2=2x_0,\\ y_1+y_2=2y_0$（注意椭圆点差法公式带负号 $k = -\\frac{b^2 x_0}{a^2 y_0}$）。',
        solution: `1. 内部检验：$\\frac{(${x0})^2}{${a * a}} + \\frac{(${y0})^2}{${b * b}} = ${c0Latex} < 1$，故点 $P$ 在椭圆内部，中点弦必存在；\n2. 点差法：$\\frac{(x_1 + x_2)(x_1 - x_2)}{${a * a}} + \\frac{(y_1 + y_2)(y_1 - y_2)}{${b * b}} = 0$，代入 $x_1 + x_2 = ${2 * x0},\\ y_1 + y_2 = ${2 * y0}$ 得 $k = -\\frac{${b * b} \\times (${x0})}{${a * a} \\times (${y0})} = ${kLatex}$；\n3. 弦所在直线为 $${lineEqLatex}$，回代联立得实际判别式 $\\Delta > 0$ 且两交点中点恰为 $P(${x0}, ${y0})$。`,
        answer: kFrac.den === 1 ? kLatex : `$${kLatex}$`,
        verification_spec: {
          task_type: 'numeric_tolerance',
          symbols: ['a', 'b', 'x0', 'y0'],
          expr: '-(b^2*x0)/(a^2*y0)',
          expected_answer_sympy: kSympy,
          constraints: [
            'a > b',
            'b > 0',
            'x0 != 0',
            'y0 != 0',
            'abs(c0 - (x0^2/a^2 + y0^2/b^2)) <= 0.000001',
            'x0^2/a^2 + y0^2/b^2 < 1',
            'abs(m - (y0 - k*x0)) <= 0.000001',
            'Aq > 0',
            'abs(Aq - (b^2 + a^2*k^2)) <= 0.000001',
            'abs(Bq - 2*a^2*k*m) <= 0.000001',
            'abs(Cq - a^2*(m^2 - b^2)) <= 0.000001',
            'abs(delta - (Bq^2 - 4*Aq*Cq)) <= 0.000001',
            'delta > 0',
            'abs((-Bq/(2*Aq)) - x0) <= 0.00001',
            'abs((x1 + x2)/2 - x0) <= 0.00001',
            'abs((y1 + y2)/2 - y0) <= 0.00001',
            'abs(x1^2/a^2 + y1^2/b^2 - 1) <= 0.00001',
            'abs(x2^2/a^2 + y2^2/b^2 - 1) <= 0.00001',
          ],
          level: 'B',
          tolerance: 1e-6,
          params: {
            a,
            b,
            x0,
            y0,
            c0,
            k: kVal,
            m: mVal,
            Aq,
            Bq,
            Cq,
            delta,
            x1,
            y1,
            x2,
            y2,
          },
          sample_points: [{ inputs: { a, b, x0, y0 }, expected: kVal }],
        },
      },
    };
  }

  // L4: 双曲线中点弦（点差法 + d0*(d0-1)>0 与实际联立 Aq!=0, Δ>0 存在性检验 + 中点回验）
  const a = params.a ?? 2;
  const b = params.b ?? 1;
  const x0 = params.x0 ?? 4;
  const y0 = params.y0 ?? 1;

  if (
    !Number.isFinite(a) ||
    !Number.isFinite(b) ||
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    a <= 0 ||
    b <= 0
  ) {
    return degrade(
      `math-conic-04 L4 退化拦截: 双曲线参数要求 a > 0, b > 0（实际 a=${a}, b=${b}）`
    );
  }
  if (x0 === 0 || y0 === 0) {
    return degrade(
      `math-conic-04 L4 退化拦截: 中点落在坐标轴上（x0=${x0}, y0=${y0}），斜率不存在或退化`
    );
  }

  const d0 = (x0 * x0) / (a * a) - (y0 * y0) / (b * b);
  if (Math.abs(d0) <= 1e-9) {
    return degrade(
      `math-conic-04 L4 退化拦截: 点 P(${x0}, ${y0}) 位于双曲线渐近线上（d0 = 0），联立二次项系数 Aq = 0，无中点弦`
    );
  }
  if (!(d0 * (d0 - 1) > 1e-9)) {
    return degrade(
      `math-conic-04 L4 退化拦截: 点 P(${x0}, ${y0}) 落入双曲线中点禁区 0 < d0 <= 1（d0=${d0}），联立方程 Δ <= 0，无实交点中点弦`
    );
  }

  // Slope k = (b^2 * x0) / (a^2 * y0) (positive sign for hyperbola)
  const kFrac = reduceFraction(b * b * x0, a * a * y0);
  const kVal = kFrac.num / kFrac.den;
  const kLatex = fmtFracLatex(kFrac.num, kFrac.den);
  const kSympy = fmtFracSympy(kFrac.num, kFrac.den);

  // Chord line: y = k*x + m, m = y0 - k*x0
  const mFrac = reduceFraction(y0 * kFrac.den - kFrac.num * x0, kFrac.den);
  const mVal = mFrac.num / mFrac.den;
  const lineEqLatex = `y = ${fmtRationalVarLatex(kFrac.num, kFrac.den, 'x')}${fmtSignedFracLatex(mFrac.num, mFrac.den)}`;

  // Coupled quadratic from b^2*x^2 - a^2*(k*x + m)^2 = a^2*b^2:
  // (b^2 - a^2*k^2)*x^2 - 2*a^2*k*m*x - a^2*(m^2 + b^2) = 0
  const Aq = b * b - a * a * kVal * kVal;
  const Bq = -2 * a * a * kVal * mVal;
  const Cq = -(a * a * (mVal * mVal + b * b));
  const delta = Bq * Bq - 4 * Aq * Cq;

  if (Math.abs(Aq) <= 1e-9 || delta <= 1e-9) {
    return degrade(
      `math-conic-04 L4 退化拦截: 回代联立方程退化或无两实根（Aq=${Aq}, delta=${delta}）`
    );
  }

  const sqrtDelta = Math.sqrt(delta);
  const x1 = (-Bq - sqrtDelta) / (2 * Aq);
  const x2 = (-Bq + sqrtDelta) / (2 * Aq);
  const y1 = kVal * x1 + mVal;
  const y2 = kVal * x2 + mVal;
  const d0Latex = fmtFracLatex(x0 * x0 * b * b - y0 * y0 * a * a, a * a * b * b);
  const branchText = d0 > 1 ? '同支弦（$d_0 > 1$）' : '跨支弦（$d_0 < 0$）';
  const yTermLatex = b === 1 ? 'y^2' : `\\frac{y^2}{${b * b}}`;

  return {
    valid: true,
    degraded: false,
    body: {
      stem: `已知双曲线 $\\frac{x^2}{${a * a}} - ${yTermLatex} = 1$ 与点 $P(${x0}, ${y0})$，验证以 $P$ 为中点的弦存在后，求该弦所在直线的斜率 $k$。`,
      hint_step_1: '先用点差法求候选斜率 $k = \\frac{b^2 x_0}{a^2 y_0}$（注意双曲线此处为正号）并写出候选直线方程 $y - y_0 = k(x - x_0)$。',
      hint_step_2: '双曲线点差法必须回代联立检验 $A_q = b^2 - a^2 k^2 \\neq 0$ 且判别式 $\\Delta > 0$（等价于 $d_0 = \\frac{x_0^2}{a^2} - \\frac{y_0^2}{b^2}$ 满足 $d_0(d_0 - 1) > 0$）！',
      solution: `1. 点差法得候选斜率 $k = \\frac{${b * b} \\times (${x0})}{${a * a} \\times (${y0})} = ${kLatex}$，候选直线为 $${lineEqLatex}$；\n2. 存在性检验：$d_0 = \\frac{(${x0})^2}{${a * a}} - \\frac{(${y0})^2}{${b * b}} = ${d0Latex}$，满足 $d_0(d_0 - 1) > 0$（属于${branchText}）；\n3. 回代联立方程 $(b^2 - a^2 k^2)x^2 - 2a^2 km x - a^2(m^2 + b^2) = 0$，验证二次项系数 $A_q \\neq 0$ 且实际判别式 $\\Delta = B_q^2 - 4A_q C_q > 0$，两交点中点确为 $P(${x0}, ${y0})$，故所求斜率为 $k = ${kLatex}$。`,
      answer: kFrac.den === 1 ? kLatex : `$${kLatex}$`,
      verification_spec: {
        task_type: 'numeric_tolerance',
        symbols: ['a', 'b', 'x0', 'y0'],
        expr: '(b^2*x0)/(a^2*y0)',
        expected_answer_sympy: kSympy,
        constraints: [
          'a > 0',
          'b > 0',
          'x0 != 0',
          'y0 != 0',
          'abs(d0 - (x0^2/a^2 - y0^2/b^2)) <= 0.000001',
          'd0 != 0',
          'd0*(d0 - 1) > 0',
          'abs(m - (y0 - k*x0)) <= 0.000001',
          'Aq != 0',
          'abs(Aq - (b^2 - a^2*k^2)) <= 0.000001',
          'abs(Bq - (-2*a^2*k*m)) <= 0.000001',
          'abs(Cq - (-(a^2*(m^2 + b^2)))) <= 0.000001',
          'abs(delta - (Bq^2 - 4*Aq*Cq)) <= 0.000001',
          'delta > 0',
          'abs((-Bq/(2*Aq)) - x0) <= 0.00001',
          'abs((x1 + x2)/2 - x0) <= 0.00001',
          'abs((y1 + y2)/2 - y0) <= 0.00001',
          'abs(x1^2/a^2 - y1^2/b^2 - 1) <= 0.00001',
          'abs(x2^2/a^2 - y2^2/b^2 - 1) <= 0.00001',
        ],
        level: 'B',
        tolerance: 1e-6,
        params: {
          a,
          b,
          x0,
          y0,
          d0,
          k: kVal,
          m: mVal,
          Aq,
          Bq,
          Cq,
          delta,
          x1,
          y1,
          x2,
          y2,
        },
        sample_points: [{ inputs: { a, b, x0, y0 }, expected: kVal }],
      },
    },
  };
}

function buildConic04(tier: DifficultyTier, seed: number): TemplateBody {
  if (tier === 'L1') {
    const tList = [1, 2, 3, 4] as const;
    const kList = [
      [1, 1],
      [-1, 1],
      [2, 1],
      [-2, 1],
      [1, 2],
      [-1, 2],
    ] as const;
    const [it, ik] = decodeMixedRadix(seed, [tList.length, kList.length]);
    const [kNum, kDen] = kList[ik];
    return buildConic04WithParams('L1', { t: tList[it], kNum, kDen }).body;
  }
  if (tier === 'L2') {
    const abList = [
      [2, 1],
      [3, 1],
      [3, 2],
      [4, 2],
    ] as const;
    const kList = [1, -1, 2, -2] as const;
    const mList = [0, 1, -1, 2] as const;
    const [iab, ik, im] = decodeMixedRadix(seed, [abList.length, kList.length, mList.length]);
    const [a, b] = abList[iab];
    return buildConic04WithParams('L2', { a, b, k: kList[ik], m: mList[im] }).body;
  }
  if (tier === 'L3') {
    const baseTuples = [
      [4, 2, 2, 1],
      [4, 2, -2, 1],
      [4, 2, 2, -1],
      [3, 2, 1, 1],
      [3, 2, -1, 1],
      [5, 3, 3, 1],
      [5, 3, 2, 2],
      [6, 3, 2, 1],
    ] as const;
    const scales = [1, 2] as const;
    const [it, is] = decodeMixedRadix(seed, [baseTuples.length, scales.length]);
    const s = scales[is];
    const [a, b, x0, y0] = baseTuples[it];
    return buildConic04WithParams('L3', { a: a * s, b: b * s, x0: x0 * s, y0: y0 * s }).body;
  }
  const baseTuples = [
    // 同支 d0 > 1
    [2, 1, 4, 1],
    [2, 1, -4, 1],
    [2, 1, 3, 1],
    [3, 2, 6, 2],
    // 跨支 d0 < 0
    [2, 1, 2, 2],
    [2, 1, 1, 2],
    [3, 2, 3, 4],
    [3, 2, -3, 4],
  ] as const;
  const scales = [1, 2] as const;
  const [it, is] = decodeMixedRadix(seed, [baseTuples.length, scales.length]);
  const s = scales[is];
  const [a, b, x0, y0] = baseTuples[it];
  return buildConic04WithParams('L4', { a: a * s, b: b * s, x0: x0 * s, y0: y0 * s }).body;
}

const NODE_TEMPLATE_BUILDERS: Record<
  string,
  (tier: DifficultyTier, seed: number) => TemplateBody
> = {
  'math-deriv-01': buildDeriv01,
  'math-deriv-02': buildDeriv02,
  'math-deriv-03': buildDeriv03,
  'math-deriv-04': buildDeriv04,
  'math-trig-01': buildTrig01,
  'math-trig-02': buildTrig02,
  'math-trig-03': buildTrig03,
  'math-trig-04': buildTrig04,
  'math-seq-01': buildSeq01,
  'math-seq-02': buildSeq02,
  'math-seq-03': buildSeq03,
  'math-seq-04': buildSeq04,
  'math-conic-01': buildConic01,
  'math-conic-02': buildConic02,
  'math-conic-03': buildConic03,
  'math-conic-04': buildConic04,
};

export function generateVariantWithRules(
  payload: GenerateVariantPayload
): GeneratedVariantResult {
  const node = getKnowledgeNodeById(payload.knowledge_node_id);
  const seed = hashSeed(payload);
  const builder = NODE_TEMPLATE_BUILDERS[node.id];
  const body = builder
    ? builder(payload.tier, seed)
    : buildFallbackNodeTemplate(node.id, payload.tier, payload.stem);
  const isFallbackSpec =
    !(node.id in NODE_TEMPLATE_BUILDERS) ||
    body.verification_spec.task_type === 'custom_human_review';

  return {
    knowledge_node_id: node.id,
    chapter_id: node.chapter_id,
    tier: payload.tier,
    tier_label: TIER_LABELS[payload.tier],
    stem: body.stem,
    hint: `${body.hint_step_1} ${body.hint_step_2}`,
    hint_step_1: body.hint_step_1,
    hint_step_2: body.hint_step_2,
    solution: body.solution,
    answer: body.answer,
    verification_spec: body.verification_spec,
    origin_tag: isFallbackSpec ? 'local_template_fallback' : 'rule_generated',
    label: isFallbackSpec ? LOCAL_FALLBACK_TEMPLATE_LABEL : LOCAL_VARIANT_LABEL,
    is_ai_generated: false,
  };
}

// ============================================================================
// 4. 本地规则验证与保守判题（SymPy 不可用时的确定性兜底）
// ============================================================================

export function verifyWithLocalRules(payload: VerifyPayload): VerifyResult {
  const level = payload.verification_spec.level;
  if (level === 'C') {
    return verifyLevelC({
      stem: payload.stem ?? '',
      solution: payload.solution ?? '',
      answer: payload.answer ?? payload.verification_spec.expected_answer_sympy ?? '',
      hint: payload.hint,
    });
  }
  if (level === 'B') {
    return verifyLevelB(payload);
  }

  // A 级在无 SymPy 服务时绝不冒充 SymPy 符号验算通过：
  // 仅当具备 B 级可执行抽样时降级标注为 B 级核查或 uncertain
  const hasBChecks =
    Boolean(payload.verification_spec.sample_points?.length) ||
    typeof payload.verification_spec.numeric_expected === 'number';
  if (hasBChecks) {
    const bRes = verifyLevelB(payload);
    return {
      ...bRes,
      honest_note: 'SymPy 符号服务未接入，已降级为本地 B 级数值抽样核查',
    };
  }

  return {
    level: 'A',
    verification_level: 'A_SYMBOLIC',
    status: 'uncertain',
    passed_checks: false,
    checks: [],
    errors: [],
    warnings: ['SymPy 符号验算服务未配置，本地确定性引擎不冒充 A 级符号验算通过'],
    engine: 'local_deterministic_fallback',
    honest_note: '未接入 SymPy 符号验算服务，状态保持 uncertain（需人工或 SymPy 复核）',
    latency_ms: 0,
  };
}

function normalizeAnswerForCompare(text: string): string {
  return text
    .trim()
    .replace(/^\$+|\$+$/g, '')
    .replace(/\s+/g, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/，/g, ',')
    .toLowerCase();
}

export function gradeWithLocalRules(payload: GradePayload): GradeResult {
  const tolerance = payload.tolerance ?? 1e-6;
  const userRaw = (payload.user_answer ?? '').trim();
  const expectedRaw = (payload.expected_answer ?? '').trim();

  if (!userRaw) {
    return {
      verdict: 'uncertain',
      grade_source: 'self_checked_fallback',
      is_certain: false,
      feedback: '作答内容为空，无法自动判题，请填写后重试或对照解析自评。',
      fallback_self_check_required: true,
    };
  }

  const normUser = normalizeAnswerForCompare(userRaw);
  const normExpected = normalizeAnswerForCompare(expectedRaw);
  const normSympy = payload.expected_answer_sympy
    ? normalizeAnswerForCompare(payload.expected_answer_sympy)
    : '';

  if (normUser === normExpected || (normSympy && normUser === normSympy)) {
    return {
      verdict: 'correct',
      grade_source: 'rule_b',
      is_certain: true,
      feedback: '经本地规则标准化比对一致（非 SymPy 全符号判题）。',
      fallback_self_check_required: false,
    };
  }

  // Try safe numeric expression evaluation
  const userNum = evaluateSafeMathExpression(normUser);
  const expNum =
    evaluateSafeMathExpression(normSympy || normExpected) ??
    evaluateSafeMathExpression(normExpected);

  if (userNum !== null && expNum !== null) {
    const diff = Math.abs(userNum - expNum);
    if (diff <= tolerance) {
      return {
        verdict: 'correct',
        grade_source: 'rule_b',
        is_certain: true,
        feedback: '经本地数值表达式比对在容差范围内等价。',
        fallback_self_check_required: false,
        checks_detail: { userNum, expNum, diff },
      };
    }
    return {
      verdict: 'incorrect',
      grade_source: 'rule_b',
      is_certain: true,
      feedback: '经本地数值比对与参考答案不相等，请复核计算过程。',
      fallback_self_check_required: false,
      checks_detail: { userNum, expNum, diff },
    };
  }

  // Cannot deterministically prove equivalence -> MUST return uncertain, never falsely mark wrong
  return {
    verdict: 'uncertain',
    grade_source: 'self_checked_fallback',
    is_certain: false,
    feedback: '本地规则无法确认代数表达式等价性，已降级为 uncertain（不判错），请改写格式或对照解析自评。',
    fallback_self_check_required: true,
  };
}

// ============================================================================
// 5. LocalDeterministicProvider 实现 ProviderAdapter 接口
// ============================================================================

export class LocalDeterministicProvider implements ProviderAdapter {
  readonly name = 'local_deterministic_provider';
  readonly source = 'local_deterministic' as const;
  readonly supportedTasks: readonly AiTaskType[] = [
    'ocr',
    'diagnose',
    'generate_variant',
    'verify',
    'grade',
  ];

  isConfigured(): boolean {
    return true;
  }

  async execute<TPayload = unknown, TData = unknown>(
    request: AiRequest<TPayload>
  ): Promise<ProviderExecutionResult<TData>> {
    switch (request.task) {
      case 'ocr': {
        // OCR 未接入外部服务：返回 unavailable + 手动录入指引，严禁编造识别文本
        const ocr = createOcrUnavailableResult();
        return {
          ok: true,
          data: ocr as unknown as TData,
          source: 'unavailable',
          honest_label: '未接入外部OCR·降级手动录入（不编造文本）',
          error_code: 'OCR_UNAVAILABLE',
          usage: { units: 0, estimated_cost_cny: 0 },
        };
      }

      case 'diagnose': {
        const result = diagnoseWithLocalRules(request.payload as DiagnosePayload);
        return {
          ok: true,
          data: result as unknown as TData,
          source: 'local_deterministic',
          honest_label: LOCAL_DIAGNOSIS_LABEL,
          usage: { units: 1, estimated_cost_cny: 0 },
        };
      }

      case 'generate_variant': {
        const result = generateVariantWithRules(request.payload as GenerateVariantPayload);
        return {
          ok: true,
          data: result as unknown as TData,
          source: 'local_deterministic',
          honest_label: result.label,
          usage: { units: 1, estimated_cost_cny: 0 },
        };
      }

      case 'verify': {
        const result = verifyWithLocalRules(request.payload as VerifyPayload);
        return {
          ok: true,
          data: result as unknown as TData,
          source: 'local_deterministic',
          honest_label: '本地规则校验·非SymPy符号引擎',
          usage: { units: 1, estimated_cost_cny: 0 },
        };
      }

      case 'grade': {
        const result = gradeWithLocalRules(request.payload as GradePayload);
        return {
          ok: true,
          data: result as unknown as TData,
          source: 'local_deterministic',
          honest_label: '本地规则判题·非SymPy符号引擎',
          usage: { units: 1, estimated_cost_cny: 0 },
        };
      }
    }
  }
}
