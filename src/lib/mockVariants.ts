import { getKnowledgeNodeById } from '../data/taxonomy';
import type { DifficultyTier, VariantItem, WrongProblem } from '../types/domain';

interface MockTemplateSpec {
  tier: DifficultyTier;
  tierLabel: string;
  stemBuilder: (nodeName: string, chapterShort: string, errorReason: string) => string;
  hint1: string;
  hint2: string;
  solution: string;
  answer: string;
}

const CHAPTER_TEMPLATES: Record<string, MockTemplateSpec[]> = {
  'ch-deriv': [
    {
      tier: 'L1',
      tierLabel: 'L1 基础巩固（同构换数 · 本地模板）',
      stemBuilder: (nodeName) =>
        `【模拟模板·未接AI】围绕「${nodeName}」：已知函数 g(x) = x² - 4ln(x) (x > 0)，求 g'(x) 并确定 g(x) 的单调递减区间。`,
      hint1: '第一步永远先写出函数定义域 x > 0，避免在非定义域内求解不等式。',
      hint2: "计算 g'(x) = 2x - 4/x = 2(x² - 2)/x，在 x > 0 条件下只需判断分子 x² - 2 的符号。",
      solution:
        "1. 定义域为 (0, +∞)；\n2. g'(x) = 2x - 4/x = 2(x² - 2)/x；\n3. 令 g'(x) < 0 且 x > 0，得 x² < 2，即 0 < x < √2；\n4. 故单调递减区间为 (0, √2)。",
      answer: '单调递减区间为 (0, √2)（注意：本答案为本地静态模板参考，未经 SymPy 自动验算）',
    },
    {
      tier: 'L2',
      tierLabel: 'L2 同类强化（条件变形 · 本地模板）',
      stemBuilder: (nodeName, _, errorReason) =>
        `【模拟模板·未接AI】针对错因「${errorReason}」强化「${nodeName}」：求曲线 y = x³ - 3x 在点 (2, 2) 处的切线方程，并判断函数在区间 [0, 2] 上的最小值。`,
      hint1: '先区分“在点 (2, 2) 处”说明该点即为切点，直接用导数值求斜率。',
      hint2: "y' = 3x² - 3，驻点为 x = 1（在 [0, 2] 内），比较 f(0)、f(1)、f(2)。",
      solution:
        "1. y' = 3x² - 3，在 x = 2 处斜率 k = 3×4 - 3 = 9；\n2. 切线方程为 y - 2 = 9(x - 2)，即 9x - y - 16 = 0；\n3. 在 [0, 2] 上 f(0)=0, f(1)=-2, f(2)=2，故最小值为 -2。",
      answer: '切线方程 9x - y - 16 = 0，闭区间最小值为 -2（模板参考，请人工核对）',
    },
    {
      tier: 'L3',
      tierLabel: 'L3 综合提升（跨步串联 · 本地模板）',
      stemBuilder: (nodeName) =>
        `【模拟模板·未接AI】综合训练「${nodeName}」：已知函数 h(x) = (x - 1)eˣ，求 h(x) 的极值点，并比较 h(0) 与极小值的大小关系。`,
      hint1: "使用乘积求导法则展开 h'(x) = eˣ + (x - 1)eˣ = x·eˣ。",
      hint2: "由于 eˣ > 0 恒成立，h'(x) 的正负完全由 x 的符号决定。",
      solution:
        "1. h'(x) = x·eˣ；\n2. 当 x < 0 时 h'(x) < 0，当 x > 0 时 h'(x) > 0；\n3. 故 x = 0 为极小值点，极小值 h(0) = -1，无极大值。",
      answer: '极小值点 x = 0，极小值 h(0) = -1（模板参考，请人工核对）',
    },
    {
      tier: 'L4',
      tierLabel: 'L4 思维拓展（含参迁移 · 本地模板）',
      stemBuilder: (nodeName) =>
        `【模拟模板·未接AI】拓展思考「${nodeName}」：若函数 f(x) = x² - 2ax + 2ln(x) 在 (0, +∞) 上单调递增，求实数 a 的取值范围（含参分离思路）。`,
      hint1: "先保证定义域 x > 0，将 f'(x) ≥ 0 恒成立转化为参数分离不等式。",
      hint2: "f'(x) = 2x - 2a + 2/x ≥ 0 ⇔ a ≤ x + 1/x 对任意 x > 0 恒成立，利用均值不等式求右侧最小值。",
      solution:
        "1. 定义域 x > 0，f'(x) = 2(x + 1/x - a) ≥ 0；\n2. 由均值不等式 x + 1/x ≥ 2（当且仅当 x = 1 取等）；\n3. 故 a ≤ 2。",
      answer: 'a ∈ (-∞, 2]（模板参考，未经 SymPy 验证）',
    },
  ],
  'ch-trig': [
    {
      tier: 'L1',
      tierLabel: 'L1 基础巩固（同构换数 · 本地模板）',
      stemBuilder: (nodeName) =>
        `【模拟模板·未接AI】围绕「${nodeName}」：已知 sinα = 3/5 且 α ∈ (π/2, π)，求 cosα 与 tanα 的值。`,
      hint1: '先根据 α 所在第二象限确定 cosα < 0，再代入平方关系。',
      hint2: 'cosα = -√(1 - sin²α) = -4/5，tanα = sinα / cosα。',
      solution:
        '1. 因 α ∈ (π/2, π)，故 cosα < 0；\n2. cosα = -√(1 - 9/25) = -4/5；\n3. tanα = (3/5) / (-4/5) = -3/4。',
      answer: 'cosα = -4/5, tanα = -3/4（模板参考，请人工核对）',
    },
    {
      tier: 'L2',
      tierLabel: 'L2 同类强化（公式变形 · 本地模板）',
      stemBuilder: (nodeName) =>
        `【模拟模板·未接AI】强化「${nodeName}」：化简并求函数 f(x) = √3 sin(2x) + cos(2x) 的最小正周期与最大值。`,
      hint1: '使用辅助角公式提取系数 √((√3)² + 1²) = 2。',
      hint2: 'f(x) = 2sin(2x + π/6)，ω = 2。',
      solution:
        '1. f(x) = 2[(√3/2)sin(2x) + (1/2)cos(2x)] = 2sin(2x + π/6)；\n2. 最小正周期 T = 2π / 2 = π；\n3. 最大值为 2。',
      answer: 'T = π，最大值为 2（模板参考，请人工核对）',
    },
    {
      tier: 'L3',
      tierLabel: 'L3 综合提升（解三角形 · 本地模板）',
      stemBuilder: (nodeName) =>
        `【模拟模板·未接AI】综合训练「${nodeName}」：在 △ABC 中，a = 3, b = 5, C = 120°，求边 c 及 △ABC 的面积。`,
      hint1: '直接套用余弦定理 c² = a² + b² - 2ab cosC，注意 cos120° = -1/2。',
      hint2: '面积 S = (1/2)ab sinC，并核对三边是否满足两边之和大于第三边。',
      solution:
        '1. c² = 9 + 25 - 2×3×5×(-1/2) = 49，故 c = 7；\n2. 核对 3 + 5 > 7 成立；\n3. S = (1/2)×3×5×(√3/2) = 15√3 / 4。',
      answer: 'c = 7, S = 15√3 / 4（模板参考，请人工核对）',
    },
    {
      tier: 'L4',
      tierLabel: 'L4 思维拓展（区间与范围 · 本地模板）',
      stemBuilder: (nodeName) =>
        `【模拟模板·未接AI】拓展思考「${nodeName}」：在锐角 △ABC 中，若 A = π/3，求 cosB + cosC 的取值范围。`,
      hint1: '由锐角三角形约束先求出 B 的范围：0 < B < π/2 且 0 < 2π/3 - B < π/2。',
      hint2: '得到 B ∈ (π/6, π/2)，再利用和差化积或拆角化为关于 B 的单一三角函数。',
      solution:
        '1. C = 2π/3 - B，由锐角约束得 B ∈ (π/6, π/2)；\n2. cosB + cos(2π/3 - B) = (1/2)cosB + (√3/2)sinB = sin(B + π/6)；\n3. 因 B + π/6 ∈ (π/3, 2π/3)，故取值范围为 (√3/2, 1]。',
      answer: '(√3/2, 1]（模板参考，未经 SymPy 验证）',
    },
  ],
  'ch-seq': [
    {
      tier: 'L1',
      tierLabel: 'L1 基础巩固（同构换数 · 本地模板）',
      stemBuilder: (nodeName) =>
        `【模拟模板·未接AI】围绕「${nodeName}」：已知数列 {aₙ} 的前 n 项和 Sₙ = 2n² - n + 3，求通项公式 aₙ（务必分段检验 n = 1）。`,
      hint1: '先单独算 a₁ = S₁，再算 n ≥ 2 时的 Sₙ - Sₙ₋₁。',
      hint2: '把 n = 1 代入 n ≥ 2 得到的表达式，判断是否与 a₁ 相等。',
      solution:
        '1. n = 1 时，a₁ = S₁ = 2 - 1 + 3 = 4；\n2. n ≥ 2 时，aₙ = Sₙ - Sₙ₋₁ = (2n² - n + 3) - [2(n-1)² - (n-1) + 3] = 4n - 3；\n3. n = 1 代入 4n - 3 得 1 ≠ 4，故分段写作：a₁ = 4；n ≥ 2 时 aₙ = 4n - 3。',
      answer: 'a₁ = 4；n ≥ 2 时 aₙ = 4n - 3（模板参考，请人工核对）',
    },
    {
      tier: 'L2',
      tierLabel: 'L2 同类强化（条件讨论 · 本地模板）',
      stemBuilder: (nodeName) =>
        `【模拟模板·未接AI】强化「${nodeName}」：等比数列 {aₙ} 中，a₁ = 2，前 3 项和 S₃ = 6，求公比 q（注意不要漏掉 q = 1 的情形）。`,
      hint1: '先检验 q = 1 时 S₃ = 3a₁ = 6 是否成立。',
      hint2: '再讨论 q ≠ 1，解方程 2(1 + q + q²) = 6。',
      solution:
        '1. 当 q = 1 时，S₃ = 2 + 2 + 2 = 6，满足条件；\n2. 当 q ≠ 1 时，1 + q + q² = 3 ⇒ q² + q - 2 = 0 ⇒ (q + 2)(q - 1) = 0，得 q = -2；\n3. 综上 q = 1 或 q = -2。',
      answer: 'q = 1 或 q = -2（模板参考，请人工核对）',
    },
    {
      tier: 'L3',
      tierLabel: 'L3 综合提升（裂项求和 · 本地模板）',
      stemBuilder: (nodeName) =>
        `【模拟模板·未接AI】综合训练「${nodeName}」：已知 bₙ = 1 / [n(n + 2)]，求数列 {bₙ} 的前 n 项和 Tₙ。`,
      hint1: '裂项时注意分母两项差为 2，前面要提取系数 1/2。',
      hint2: '写出前几项与最后两项，保留头两项与尾两项防止消项错位。',
      solution:
        '1. bₙ = (1/2)[1/n - 1/(n+2)]；\n2. Tₙ = (1/2)[(1 - 1/3) + (1/2 - 1/4) + ... + (1/n - 1/(n+2))] = (1/2)[1 + 1/2 - 1/(n+1) - 1/(n+2)]；\n3. 化简得 Tₙ = 3/4 - (2n + 3) / [2(n + 1)(n + 2)]。',
      answer: 'Tₙ = 3/4 - (2n + 3)/[2(n + 1)(n + 2)]（模板参考，请人工核对）',
    },
    {
      tier: 'L4',
      tierLabel: 'L4 思维拓展（错位相减 · 本地模板）',
      stemBuilder: (nodeName) =>
        `【模拟模板·未接AI】拓展思考「${nodeName}」：已知 cₙ = (2n - 1)·2ⁿ，求前 n 项和 Tₙ，并代入 n = 1, 2 逆向校验结果。`,
      hint1: '写出 Tₙ 与 2Tₙ 错位对齐相减，注意中间等比数列项数与最后一项符号。',
      hint2: '求出通式后必须代入 n = 1（c₁ = 2）与 n = 2（c₁ + c₂ = 14）进行边界核验。',
      solution:
        '1. Tₙ = 1·2¹ + 3·2² + ... + (2n-1)·2ⁿ；\n2. 2Tₙ = 1·2² + 3·2³ + ... + (2n-1)·2ⁿ⁺¹；\n3. 相减得 -Tₙ = 2 + 2(2² + ... + 2ⁿ) - (2n-1)·2ⁿ⁺¹ = 2 + 2(2ⁿ⁺¹ - 4) - (2n-1)·2ⁿ⁺¹ = (3 - 2n)·2ⁿ⁺¹ - 6；\n4. 故 Tₙ = (2n - 3)·2ⁿ⁺¹ + 6（检验 n=1 得 2，n=2 得 14）。',
      answer: 'Tₙ = (2n - 3)·2ⁿ⁺¹ + 6（模板参考，未经 SymPy 验证）',
    },
  ],
  'ch-conic': [
    {
      tier: 'L1',
      tierLabel: 'L1 基础巩固（同构换数 · 本地模板）',
      stemBuilder: (nodeName) =>
        `【模拟模板·未接AI】围绕「${nodeName}」：求椭圆 x²/9 + y²/4 = 1 的长轴长、焦点坐标及离心率 e。`,
      hint1: '先确认焦点在 x 轴（9 > 4），确定 a = 3, b = 2。',
      hint2: '由 c² = a² - b² 求 c，再计算 e = c / a。',
      solution:
        '1. a = 3, b = 2, c = √(9 - 4) = √5；\n2. 长轴长 2a = 6，焦点 (±√5, 0)；\n3. 离心率 e = √5 / 3。',
      answer: '2a = 6，焦点 (±√5, 0)，e = √5 / 3（模板参考，请人工核对）',
    },
    {
      tier: 'L2',
      tierLabel: 'L2 同类强化（联立与判别式 · 本地模板）',
      stemBuilder: (nodeName) =>
        `【模拟模板·未接AI】强化「${nodeName}」：若直线 y = x + m 与椭圆 x²/4 + y² = 1 有两个不同交点，求实数 m 的取值范围。`,
      hint1: '联立消去 y 整理成关于 x 的一元二次方程，先检查二次项系数非零。',
      hint2: '严格令判别式 Δ > 0 解关于 m 的不等式。',
      solution:
        '1. 联立得 5x² + 8mx + 4m² - 4 = 0；\n2. Δ = 64m² - 20(4m² - 4) = 80 - 16m² > 0；\n3. 解得 -√5 < m < √5。',
      answer: 'm ∈ (-√5, √5)（模板参考，请人工核对）',
    },
    {
      tier: 'L3',
      tierLabel: 'L3 综合提升（弦长计算 · 本地模板）',
      stemBuilder: (nodeName) =>
        `【模拟模板·未接AI】综合训练「${nodeName}」：直线 y = x - 1 与抛物线 y² = 4x 交于 A、B 两点，求弦长 |AB|。`,
      hint1: '联立后利用韦达定理求 x₁ + x₂ 与 x₁x₂，同时确认 Δ > 0。',
      hint2: '代入弦长公式 |AB| = √(1 + k²) · √((x₁ + x₂)² - 4x₁x₂)。',
      solution:
        '1. (x - 1)² = 4x ⇒ x² - 6x + 1 = 0（Δ = 32 > 0）；\n2. x₁ + x₂ = 6, x₁x₂ = 1, k = 1；\n3. |AB| = √2 · √(36 - 4) = √2 · 4√2 = 8。',
      answer: '|AB| = 8（模板参考，请人工核对）',
    },
    {
      tier: 'L4',
      tierLabel: 'L4 思维拓展（中点弦与边界校验 · 本地模板）',
      stemBuilder: (nodeName) =>
        `【模拟模板·未接AI】拓展思考「${nodeName}」：已知椭圆 x²/16 + y²/4 = 1 内有一点 P(2, 1)，求以 P 为中点的弦所在直线方程（需验证点在椭圆内部）。`,
      hint1: '先代入点 P(2, 1) 验证 4/16 + 1/4 = 1/2 < 1，确认点在椭圆内部以保证弦存在。',
      hint2: '使用点差法：x₁²/16 + y₁²/4 = 1 与 x₂²/16 + y₂²/4 = 1 两式相减求斜率 k。',
      solution:
        '1. 检验 2²/16 + 1²/4 = 1/2 < 1，P 在椭圆内部；\n2. 点差法得 (x₁+x₂)(x₁-x₂)/16 + (y₁+y₂)(y₁-y₂)/4 = 0；\n3. 代入 x₁+x₂=4, y₁+y₂=2，得 k = -1/2；\n4. 直线方程：y - 1 = -(1/2)(x - 2)，即 x + 2y - 4 = 0。',
      answer: 'x + 2y - 4 = 0（模板参考，未经 SymPy 验证）',
    },
  ],
};

function buildFallbackTemplates(problem: WrongProblem, nodeName: string): MockTemplateSpec[] {
  return [
    {
      tier: 'L1',
      tierLabel: 'L1 基础巩固（同构复习 · 本地模板）',
      stemBuilder: () =>
        `【模拟模板·未接AI】围绕「${nodeName}」：请不看原答案，重新独立列出原题的全部已知条件与隐含定义域/边界约束，并完成关键第一步推导。`,
      hint1: '对照原错因「' + problem.error_reason_category + '」，先写出避免该错因的检查项。',
      hint2: '将关键条件逐条编号，验证每一步变形是否等价。',
      solution: `原题参考正解摘要：${problem.correct_answer || '（原题未填写正解，请补充后复盘）'}`,
      answer: problem.correct_answer || '请对照教材或课堂正解人工核对',
    },
    {
      tier: 'L2',
      tierLabel: 'L2 同类强化（条件变更 · 本地模板）',
      stemBuilder: () =>
        `【模拟模板·未接AI】围绕「${nodeName}」：尝试把原题中的一个数值系数或区间端点改为相反数/边界值，重新推导并判断结论是否需要分类讨论。`,
      hint1: '观察哪些步骤对系数正负或端点开闭敏感。',
      hint2: '写出分类讨论的分界点，并逐段检验。',
      solution: '本题为通用兜底本地模板（Phase 2 接入 AI 与 SymPy 后将按原题结构生成具体变式）。',
      answer: '人工复核（C 级/模拟模板）',
    },
    {
      tier: 'L3',
      tierLabel: 'L3 综合提升（逆向设问 · 本地模板）',
      stemBuilder: () =>
        `【模拟模板·未接AI】围绕「${nodeName}」：已知原题的最终结论，反推至少需要哪些前置条件才能使该结论唯一成立？请列出推理链条。`,
      hint1: '检查原题的每一步是充分条件还是充要条件。',
      hint2: '思考若去掉某一个已知条件，是否会出现反例。',
      solution: '人工复盘推理链条的充分性与必要性，特别关注隐含约束。',
      answer: '人工复核（C 级/模拟模板）',
    },
    {
      tier: 'L4',
      tierLabel: 'L4 思维拓展（错因迁移 · 本地模板）',
      stemBuilder: () =>
        `【模拟模板·未接AI】围绕「${nodeName}」：总结一条可复用的“防错检查清单”（≤3 条），并用自己的语言解释为什么在原题中容易踩坑。`,
      hint1: '聚焦具体学科动作（例如“先写定义域”“检验 n=1”“检验 Δ>0”），避免空泛写“下次细心”。',
      hint2: '将检查清单补充到 Knowledge 档案的错因说明中以便跨日复练。',
      solution: '形成可执行的学科检查动作，并在下一次独立做题前先执行该检查。',
      answer: '自检清单（人工复核）',
    },
  ];
}

/**
 * Phase 1 本地规则模板变式生成（不调用任何外部 AI/SymPy，诚实标注 MOCK_TEMPLATE / unverified_mock）
 */
export function generateLocalMockVariants(problem: WrongProblem): VariantItem[] {
  const node = getKnowledgeNodeById(problem.knowledge_node_id);
  const specs = CHAPTER_TEMPLATES[problem.chapter_id] ?? buildFallbackTemplates(problem, node.name);

  return specs.map((spec) => ({
    id: `mock-${problem.id}-${spec.tier.toLowerCase()}`,
    user_id: problem.user_id,
    problem_id: problem.id,
    knowledge_node_id: problem.knowledge_node_id,
    tier: spec.tier,
    tier_label: spec.tierLabel,
    stem: spec.stemBuilder(node.name, node.chapter_name, problem.error_reason_category),
    hint_step_1: spec.hint1,
    hint_step_2: spec.hint2,
    solution_steps: spec.solution,
    reference_answer: spec.answer,
    verification_level: 'MOCK_TEMPLATE',
    verification_status: 'unverified_mock',
    is_mock_template: true,
    user_dispute_flag: false,
    created_at: problem.updated_at,
  }));
}
