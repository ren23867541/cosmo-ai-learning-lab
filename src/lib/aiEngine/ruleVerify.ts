import { renderMathText } from '../mathRender';
import type { RuleCheckItem, VerificationSpec, VerifyPayload, VerifyResult } from './types';

const DEFAULT_TOLERANCE = 1e-6;

/**
 * Safe recursive-descent mathematical expression evaluator (no eval / no Function).
 * Supports +, -, *, /, ^, **, unary +/-, parentheses, variables, and basic math functions
 * (sin, cos, tan, sqrt, abs, ln, log, exp, pi, e).
 */
export function evaluateSafeMathExpression(
  expr: string,
  variables: Record<string, number> = {}
): number | null {
  const normalized = expr
    .replace(/\*\*/g, '^')
    .replace(/π/g, 'pi')
    .replace(/\s+/g, '');

  if (!normalized || normalized.length > 300) return null;
  if (/[^0-9A-Za-z_+\-*/^().,]/.test(normalized)) return null;

  let pos = 0;

  function peek(): string {
    return normalized[pos] ?? '';
  }

  function consume(expected?: string): string {
    const ch = normalized[pos] ?? '';
    if (expected && ch !== expected) {
      throw new Error(`Expected '${expected}' at ${pos}`);
    }
    pos += 1;
    return ch;
  }

  function parseExpression(): number {
    let val = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseTerm();
      val = op === '+' ? val + right : val - right;
    }
    return val;
  }

  function parseTerm(): number {
    let val = parsePower();
    while (peek() === '*' || peek() === '/') {
      const op = consume();
      const right = parsePower();
      if (op === '/') {
        if (Math.abs(right) < 1e-15) throw new Error('Division by zero');
        val = val / right;
      } else {
        val = val * right;
      }
    }
    return val;
  }

  function parsePower(): number {
    let base = parseUnary();
    if (peek() === '^') {
      consume('^');
      const exponent = parsePower();
      if (Math.abs(exponent) > 50) throw new Error('Exponent too large');
      base = Math.pow(base, exponent);
    }
    return base;
  }

  function parseUnary(): number {
    if (peek() === '+') {
      consume('+');
      return parseUnary();
    }
    if (peek() === '-') {
      consume('-');
      return -parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    if (peek() === '(') {
      consume('(');
      const inner = parseExpression();
      consume(')');
      return inner;
    }

    // Number literal
    if (/[0-9.]/.test(peek())) {
      const start = pos;
      let dotCount = 0;
      while (/[0-9.]/.test(peek())) {
        if (peek() === '.') dotCount += 1;
        pos += 1;
      }
      if (dotCount > 1) throw new Error('Invalid number');
      const num = Number(normalized.slice(start, pos));
      if (!Number.isFinite(num)) throw new Error('Non-finite number');
      // Support implicit multiplication like 2x or 3(x+1)
      if (/[A-Za-z(]/.test(peek())) {
        return num * parsePrimary();
      }
      return num;
    }

    // Identifier or function call
    if (/[A-Za-z_]/.test(peek())) {
      const start = pos;
      while (/[A-Za-z0-9_]/.test(peek())) pos += 1;
      const ident = normalized.slice(start, pos);

      if (peek() === '(') {
        consume('(');
        const arg = parseExpression();
        consume(')');
        switch (ident) {
          case 'sin':
            return Math.sin(arg);
          case 'cos':
            return Math.cos(arg);
          case 'tan':
            return Math.tan(arg);
          case 'sqrt':
            if (arg < 0) throw new Error('sqrt of negative');
            return Math.sqrt(arg);
          case 'abs':
            return Math.abs(arg);
          case 'ln':
          case 'log':
            if (arg <= 0) throw new Error('log of non-positive');
            return Math.log(arg);
          case 'exp':
            return Math.exp(arg);
          default:
            throw new Error(`Unknown function: ${ident}`);
        }
      }

      if (ident === 'pi') return Math.PI;
      if (ident === 'e' && !(ident in variables)) return Math.E;
      if (ident in variables) {
        const val = variables[ident];
        if (!Number.isFinite(val)) throw new Error(`Invalid variable ${ident}`);
        return val;
      }
      throw new Error(`Unknown symbol: ${ident}`);
    }

    throw new Error(`Unexpected token '${peek()}' at ${pos}`);
  }

  try {
    const result = parseExpression();
    if (pos !== normalized.length || !Number.isFinite(result)) {
      return null;
    }
    return result;
  } catch {
    return null;
  }
}

function normalizeOptionText(opt: string): string {
  return opt.trim().replace(/\s+/g, '').toLowerCase();
}

function checkConstraint(
  constraint: string,
  env: Record<string, number>,
  tolerance: number
): { checked: boolean; passed: boolean; detail: string } {
  const cleaned = constraint.trim();
  if (!cleaned) return { checked: false, passed: true, detail: '空约束跳过' };

  // Support simple range like "e in (0, 1)" or "p in [0, 1]"
  const rangeMatch = cleaned.match(
    /^([A-Za-z_][A-Za-z0-9_]*)\s+in\s+([[(])\s*([^,]+)\s*,\s*([^\])]+)\s*([\])])$/
  );
  if (rangeMatch) {
    const [, sym, leftBracket, loExpr, hiExpr, rightBracket] = rangeMatch;
    if (!(sym in env)) {
      return { checked: false, passed: true, detail: `约束 ${cleaned} 未提供变量 ${sym}，跳过数值校验` };
    }
    const val = env[sym];
    const lo = evaluateSafeMathExpression(loExpr, env);
    const hi = evaluateSafeMathExpression(hiExpr, env);
    if (lo === null || hi === null) {
      return { checked: false, passed: true, detail: `约束 ${cleaned} 边界不可数值求值` };
    }
    const leftOk = leftBracket === '[' ? val >= lo - tolerance : val > lo + tolerance;
    const rightOk = rightBracket === ']' ? val <= hi + tolerance : val < hi - tolerance;
    const ok = leftOk && rightOk;
    return {
      checked: true,
      passed: ok,
      detail: ok ? `约束 ${cleaned} 满足 (${sym}=${val})` : `约束 ${cleaned} 被违反 (${sym}=${val})`,
    };
  }

  // Binary comparison: lhs (<=|>=|!=|==|<|>) rhs
  const cmpMatch = cleaned.match(/^(.+?)(<=|>=|!=|==|<|>)(.+)$/);
  if (!cmpMatch) {
    return { checked: false, passed: true, detail: `符号约束 "${cleaned}" 保留供符号检查` };
  }

  const [, lhsExpr, op, rhsExpr] = cmpMatch;
  const lhs = evaluateSafeMathExpression(lhsExpr, env);
  const rhs = evaluateSafeMathExpression(rhsExpr, env);
  if (lhs === null || rhs === null) {
    return { checked: false, passed: true, detail: `约束 "${cleaned}" 含未绑定符号，未进行数值判定` };
  }

  let ok = false;
  switch (op) {
    case '>':
      ok = lhs > rhs + tolerance;
      break;
    case '>=':
      ok = lhs >= rhs - tolerance;
      break;
    case '<':
      ok = lhs < rhs - tolerance;
      break;
    case '<=':
      ok = lhs <= rhs + tolerance;
      break;
    case '!=':
      ok = Math.abs(lhs - rhs) > tolerance;
      break;
    case '==':
      ok = Math.abs(lhs - rhs) <= tolerance;
      break;
    default:
      ok = false;
  }

  return {
    checked: true,
    passed: ok,
    detail: ok
      ? `约束 "${cleaned}" 满足 (${lhs} ${op} ${rhs})`
      : `约束 "${cleaned}" 违反 (${lhs} 不满足 ${op} ${rhs})`,
  };
}

/**
 * B 级规则验证：
 * 1. 选项去重（若存在 options）
 * 2. 数值容差校验（numeric_candidate vs numeric_expected）
 * 3. 定义域 / 约束条件校验（domain 与 constraints）
 * 4. 三角形边角合法性校验（a+b>c 且边为正，内角均为正且和为 180°）
 * 5. 概率范围校验（0 <= p <= 1，必要时校验和为 1）
 * 6. 参数抽样校验（sample_points 逐点比对 expr 与 expected）
 */
export function verifyLevelB(input: VerifyPayload | VerificationSpec): VerifyResult {
  const startMs = Date.now();
  const spec: VerificationSpec =
    'verification_spec' in input ? input.verification_spec : input;
  const tolerance = spec.tolerance ?? DEFAULT_TOLERANCE;
  const checks: RuleCheckItem[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];

  // 1. Options deduplication
  if (spec.options && spec.options.length > 0) {
    const normalized = spec.options.map(normalizeOptionText);
    const unique = new Set(normalized);
    const hasEmpty = normalized.some((v) => v.length === 0);
    const hasDuplicate = unique.size !== normalized.length;
    const tooFew = spec.options.length < 2;

    if (hasEmpty || hasDuplicate || tooFew) {
      const reason = hasDuplicate
        ? '选择题选项存在重复项'
        : hasEmpty
          ? '选择题存在空选项'
          : '选择题选项少于 2 个';
      checks.push({ name: 'options_dedup', passed: false, detail: reason });
      errors.push(reason);
    } else {
      checks.push({
        name: 'options_dedup',
        passed: true,
        detail: `${spec.options.length} 个选项互不重复`,
      });
    }
  }

  // 2. Numeric tolerance check
  if (
    typeof spec.numeric_expected === 'number' &&
    typeof spec.numeric_candidate === 'number'
  ) {
    const finite =
      Number.isFinite(spec.numeric_expected) && Number.isFinite(spec.numeric_candidate);
    const diff = Math.abs(spec.numeric_candidate - spec.numeric_expected);
    const passed = finite && diff <= tolerance;
    const detail = passed
      ? `数值误差 ${diff.toExponential(2)} <= 容差 ${tolerance}`
      : `数值超出容差: 候选 ${spec.numeric_candidate} 与期望 ${spec.numeric_expected} 差值 ${diff}`;
    checks.push({ name: 'numeric_tolerance', passed, detail });
    if (!passed) errors.push(detail);
  }

  // 3. Triangle validity (sides & angles)
  if (spec.triangle_sides) {
    const [a, b, c] = spec.triangle_sides;
    const positive = a > 0 && b > 0 && c > 0;
    const ineq = a + b > c + tolerance && a + c > b + tolerance && b + c > a + tolerance;
    const passed = positive && ineq;
    const detail = passed
      ? `三角形三边 (${a}, ${b}, ${c}) 满足正数与两边之和大于第三边`
      : `非法三角形三边 (${a}, ${b}, ${c})：不满足正数或三角形三边不等式`;
    checks.push({ name: 'triangle_sides', passed, detail });
    if (!passed) errors.push(detail);
  }

  if (spec.triangle_angles_deg) {
    const [A, B, C] = spec.triangle_angles_deg;
    const validEach = A > 0 && A < 180 && B > 0 && B < 180 && C > 0 && C < 180;
    const sum = A + B + C;
    const sumOk = Math.abs(sum - 180) <= Math.max(tolerance, 1e-4);
    const passed = validEach && sumOk;
    const detail = passed
      ? `三角形内角 (${A}°, ${B}°, ${C}°) 合法且内角和为 180°`
      : `非法三角形内角 (${A}°, ${B}°, ${C}°)，内角和=${sum}°`;
    checks.push({ name: 'triangle_angles', passed, detail });
    if (!passed) errors.push(detail);
  }

  // 4. Probability range check
  if (spec.probability_values && spec.probability_values.length > 0) {
    const invalidProbs = spec.probability_values.filter(
      (p) => !Number.isFinite(p) || p < -tolerance || p > 1 + tolerance
    );
    const rangeOk = invalidProbs.length === 0;
    checks.push({
      name: 'probability_range',
      passed: rangeOk,
      detail: rangeOk
        ? `全部 ${spec.probability_values.length} 个概率值均位于 [0, 1]`
        : `概率值越界 [0, 1]: ${invalidProbs.join(', ')}`,
    });
    if (!rangeOk) {
      errors.push(`概率值越界 [0, 1]: ${invalidProbs.join(', ')}`);
    }

    if (spec.probability_must_sum_to_one) {
      const sum = spec.probability_values.reduce((acc, v) => acc + v, 0);
      const sumOk = Math.abs(sum - 1) <= Math.max(tolerance, 1e-5);
      checks.push({
        name: 'probability_sum',
        passed: sumOk,
        detail: sumOk ? `概率分布和为 ${sum}` : `概率分布和不等于 1 (sum=${sum})`,
      });
      if (!sumOk) errors.push(`概率分布和不等于 1 (sum=${sum})`);
    }
  }

  // 5. Domain & explicit constraints against params (and sample points)
  const constraintList = [
    ...(spec.domain ? [spec.domain] : []),
    ...(spec.constraints ?? []),
  ];

  if (constraintList.length > 0 && spec.params) {
    for (const c of constraintList) {
      const res = checkConstraint(c, spec.params, tolerance);
      if (res.checked) {
        checks.push({ name: `constraint:${c}`, passed: res.passed, detail: res.detail });
        if (!res.passed) errors.push(res.detail);
      }
    }
  }

  // 6. Parameter sampling check
  if (spec.sample_points && spec.sample_points.length > 0) {
    let allSamplePassed = true;
    for (let idx = 0; idx < spec.sample_points.length; idx += 1) {
      const sample = spec.sample_points[idx];
      // Check domain/constraints at each sample point
      for (const c of constraintList) {
        const cRes = checkConstraint(c, sample.inputs, tolerance);
        if (cRes.checked && !cRes.passed) {
          allSamplePassed = false;
          errors.push(`抽样点 #${idx + 1} 违反定义域/约束: ${cRes.detail}`);
        }
      }

      const actual = evaluateSafeMathExpression(spec.expr, sample.inputs);
      if (actual === null) {
        allSamplePassed = false;
        errors.push(`抽样点 #${idx + 1} 表达式 "${spec.expr}" 求值失败或不在定义域内`);
        continue;
      }

      const diff = Math.abs(actual - sample.expected);
      if (diff > tolerance) {
        allSamplePassed = false;
        errors.push(
          `抽样点 #${idx + 1} 不匹配: expr=${actual}, expected=${sample.expected} (容差 ${tolerance})`
        );
      }
    }

    checks.push({
      name: 'parameter_sampling',
      passed: allSamplePassed,
      detail: allSamplePassed
        ? `全部 ${spec.sample_points.length} 组参数抽样均在容差 ${tolerance} 内通过`
        : '存在参数抽样不匹配或违反定义域的点',
    });
  }

  if (checks.length === 0) {
    warnings.push('未提供可执行的 B 级数值/规则核查项');
  }

  const passed = errors.length === 0 && checks.length > 0;
  return {
    level: 'B',
    verification_level: 'B_RULE',
    status: passed ? 'passed' : 'failed',
    passed_checks: passed,
    checks,
    errors,
    warnings,
    engine: 'local_rule_verifier_b',
    honest_note: passed
      ? '已通过 B 级确定性规则与抽样验证（非全符号证明）'
      : 'B 级规则验证未通过，已拦截异常题干/答案',
    latency_ms: Math.max(0, Date.now() - startMs),
  };
}

export interface LevelCVerifyInput {
  stem: string;
  solution: string;
  answer: string;
  hint?: string;
}

export interface LevelCVerifyResult extends Omit<VerifyResult, 'status' | 'level'> {
  level: 'C';
  /**
   * 强制类型红线：C 级格式校验绝不能返回 'passed' 冒充数学验算，
   * 格式全部合格时只能为 'format_only'，不合格为 'failed'。
   */
  status: 'format_only' | 'failed';
  format_valid: boolean;
}

/**
 * C 级格式校验：
 * 1. 结构完整（题干、答案非空）
 * 2. 解析非空（solution_steps 必须有实质内容）
 * 3. KaTeX 可渲染（使用项目现有 renderMathText 校验无语法/安全报错）
 *
 * 严格红线：status 绝不返回 'passed'，通过时仅返回 'format_only'。
 */
export function verifyLevelC(input: LevelCVerifyInput): LevelCVerifyResult {
  const startMs = Date.now();
  const checks: RuleCheckItem[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];

  // 1. Structural completeness: stem & answer
  const stemOk = Boolean(input.stem && input.stem.trim().length > 0);
  const answerOk = Boolean(input.answer && input.answer.trim().length > 0);
  const structureOk = stemOk && answerOk;
  checks.push({
    name: 'structure_complete',
    passed: structureOk,
    detail: structureOk
      ? '题干与参考答案字段完整'
      : `结构缺失: ${!stemOk ? '题干为空 ' : ''}${!answerOk ? '参考答案为空' : ''}`.trim(),
  });
  if (!structureOk) {
    errors.push(
      `结构不完整: ${[!stemOk ? '题干为空' : '', !answerOk ? '参考答案为空' : '']
        .filter(Boolean)
        .join('、')}`
    );
  }

  // 2. Non-empty solution check
  const solutionTrimmed = (input.solution ?? '').trim();
  const solutionOk = solutionTrimmed.length >= 2;
  checks.push({
    name: 'solution_non_empty',
    passed: solutionOk,
    detail: solutionOk ? '解析内容非空' : '解析为空或过短，不满足 C 级格式要求',
  });
  if (!solutionOk) {
    errors.push('解析为空，需补全解题步骤');
  }

  // 3. KaTeX renderability check via existing renderMathText
  const fieldsToRender: Array<{ label: string; value: string | undefined }> = [
    { label: '题干', value: input.stem },
    { label: '解析', value: input.solution },
    { label: '参考答案', value: input.answer },
    { label: '提示', value: input.hint },
  ];

  const katexErrors: string[] = [];
  for (const field of fieldsToRender) {
    if (!field.value) continue;
    const rendered = renderMathText(field.value);
    if (rendered.hasError) {
      katexErrors.push(`${field.label} KaTeX 渲染失败: ${rendered.errors.join('; ')}`);
    }
  }

  const katexOk = katexErrors.length === 0;
  checks.push({
    name: 'katex_renderable',
    passed: katexOk,
    detail: katexOk ? '所有文本与公式均通过 KaTeX 渲染校验' : katexErrors.join(' | '),
  });
  if (!katexOk) {
    errors.push(...katexErrors);
  }

  const formatValid = errors.length === 0;
  return {
    level: 'C',
    verification_level: 'C_HUMAN_REVIEW',
    status: formatValid ? 'format_only' : 'failed',
    format_valid: formatValid,
    passed_checks: false, // Never claims mathematical verification passed
    checks,
    errors,
    warnings: formatValid
      ? ['C 级仅完成格式与公式渲染校验，未经数学正确性验算，须人工复核']
      : warnings,
    engine: 'local_format_verifier_c',
    honest_note: formatValid
      ? '仅通过 C 级格式校验（format_only），绝不代表数学验算通过'
      : 'C 级格式校验未通过',
    latency_ms: Math.max(0, Date.now() - startMs),
  };
}
