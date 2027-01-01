import { renderMathText } from '../mathRender';
import type { OcrRiskCategory, OcrRiskSpan } from './types';

const SAFE_LATEX_WORDS = new Set([
  'ln',
  'log',
  'lg',
  'lim',
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'arcsin',
  'arccos',
  'arctan',
  'left',
  'right',
  'frac',
  'dfrac',
  'tfrac',
  'sqrt',
  'cdot',
  'times',
  'div',
  'pm',
  'mp',
  'le',
  'leq',
  'ge',
  'geq',
  'ne',
  'neq',
  'approx',
  'equiv',
  'sim',
  'in',
  'notin',
  'subset',
  'subseteq',
  'cup',
  'cap',
  'infty',
  'inf',
  'sup',
  'max',
  'min',
  'sum',
  'prod',
  'int',
  'iint',
  'oint',
  'partial',
  'nabla',
  'forall',
  'exists',
  'alpha',
  'beta',
  'gamma',
  'delta',
  'epsilon',
  'varepsilon',
  'zeta',
  'eta',
  'theta',
  'iota',
  'kappa',
  'lambda',
  'mu',
  'nu',
  'xi',
  'pi',
  'rho',
  'sigma',
  'tau',
  'upsilon',
  'phi',
  'varphi',
  'chi',
  'psi',
  'omega',
  'Delta',
  'Gamma',
  'Lambda',
  'Omega',
  'Phi',
  'Pi',
  'Psi',
  'Sigma',
  'Theta',
  'Xi',
  'angle',
  'triangle',
  'parallel',
  'perp',
  'vec',
  'overline',
  'underline',
  'hat',
  'tilde',
  'text',
  'mathrm',
  'mathbf',
  'mathbb',
  'mathcal',
  'begin',
  'end',
  'cases',
  'matrix',
  'pmatrix',
  'bmatrix',
  'quad',
  'qquad',
  'ldots',
  'cdots',
  'dots',
  'circ',
  'degree',
  'implies',
  'iff',
  'to',
  'rightarrow',
  'leftarrow',
  'Rightarrow',
  'Leftrightarrow',
]);

const DANGEROUS_LATEX_RE =
  /\\(?:href|url|htmlId|htmlClass|htmlStyle|htmlData|includegraphics)\b/g;

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z]/.test(ch);
}

function isInsideLatexCommand(text: string, index: number): boolean {
  let pos = index - 1;
  while (pos >= 0 && /[A-Za-z]/.test(text[pos])) {
    pos -= 1;
  }
  return pos >= 0 && text[pos] === '\\';
}

function getSurroundingWord(text: string, index: number): string {
  let start = index;
  while (start > 0 && isWordChar(text[start - 1])) start -= 1;
  let end = index + 1;
  while (end < text.length && isWordChar(text[end])) end += 1;
  return text.slice(start, end);
}

function isEscaped(text: string, index: number): boolean {
  let count = 0;
  let pos = index - 1;
  while (pos >= 0 && text[pos] === '\\') {
    count += 1;
    pos -= 1;
  }
  return count % 2 === 1;
}

function scanUnmatchedBrackets(text: string, spans: OcrRiskSpan[]): void {
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  const closers: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  const stack: Array<{ ch: string; idx: number }> = [];

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (isEscaped(text, i)) continue;

    if (ch in pairs) {
      stack.push({ ch, idx: i });
    } else if (ch in closers) {
      const expected = closers[ch];
      const top = stack[stack.length - 1];
      if (top && top.ch === expected) {
        stack.pop();
      } else {
        spans.push({
          start: i,
          end: i + 1,
          text: ch,
          category: 'unmatched_bracket',
          severity: 'high',
          reason: `右括号 "${ch}" 缺少匹配的左括号 "${expected}"`,
          suggestion: `检查并补全对应的 "${expected}"`,
        });
      }
    }
  }

  for (const unclosed of stack) {
    spans.push({
      start: unclosed.idx,
      end: unclosed.idx + 1,
      text: unclosed.ch,
      category: 'unmatched_bracket',
      severity: 'high',
      reason: `左括号 "${unclosed.ch}" 未闭合，缺少 "${pairs[unclosed.ch]}"`,
      suggestion: `在公式末尾或对应位置补全 "${pairs[unclosed.ch]}"`,
    });
  }

  // Check \left and \right balance
  const leftMatches = [...text.matchAll(/\\left(?![A-Za-z])/g)];
  const rightMatches = [...text.matchAll(/\\right(?![A-Za-z])/g)];
  if (leftMatches.length !== rightMatches.length) {
    const first = leftMatches.length > rightMatches.length ? leftMatches[leftMatches.length - 1] : rightMatches[rightMatches.length - 1];
    const start = first?.index ?? 0;
    const token = first?.[0] ?? '\\left';
    spans.push({
      start,
      end: start + token.length,
      text: token,
      category: 'unmatched_bracket',
      severity: 'high',
      reason: `\\left (${leftMatches.length}) 与 \\right (${rightMatches.length}) 数量不配对`,
      suggestion: '确认每个 \\left 都有对应的 \\right（无可见括号时可用 \\right.）',
    });
  }
}

function scanAmbiguousL1I(text: string, spans: OcrRiskSpan[]): void {
  // Pattern 1: letter l or I adjacent to digits (e.g., 2l, l0, 1I, I2, l/2, 1/l)
  const digitAdjRe = /(?:\d[lI]|[lI]\d)/g;
  for (const m of text.matchAll(digitAdjRe)) {
    const idx = m.index ?? 0;
    if (isInsideLatexCommand(text, idx)) continue;
    spans.push({
      start: idx,
      end: idx + m[0].length,
      text: m[0],
      category: 'ambiguous_l1I',
      severity: 'medium',
      reason: `片段 "${m[0]}" 中字母 l/I 与数字紧邻，易与数字 1 混淆`,
      suggestion: '请对照原图确认此处是数字 1、小写字母 l 还是大写字母 I',
    });
  }

  // Pattern 2: standalone l or I inside math/numeric operator context (e.g., =l, +I, l+1, f(I))
  const standaloneRe = /(?:^|[\s=+\-*/^_(,{[\u4e00-\u9fa5$])([lI])(?=$|[\s=+\-*/^_),}\].,;:\u4e00-\u9fa5$])/g;
  for (const m of text.matchAll(standaloneRe)) {
    const fullIdx = m.index ?? 0;
    const charOffset = m[0].lastIndexOf(m[1]);
    const idx = fullIdx + charOffset;
    if (isInsideLatexCommand(text, idx)) continue;

    const word = getSurroundingWord(text, idx);
    if (word.length > 1 && SAFE_LATEX_WORDS.has(word)) continue;

    // Avoid duplicate span already covered by digitAdjRe
    const alreadyCovered = spans.some(
      (s) => s.category === 'ambiguous_l1I' && idx >= s.start && idx < s.end
    );
    if (alreadyCovered) continue;

    // Check context around l or I: math operators, equals, fraction, or subscript/superscript
    const before = text.slice(Math.max(0, idx - 3), idx);
    const after = text.slice(idx + 1, Math.min(text.length, idx + 4));
    const inMathContext =
      /[=+\-*/^_(,${]/.test(before) ||
      /[=+\-*/^_),$}]/.test(after) ||
      /直线|线段|长度/.test(text.slice(Math.max(0, idx - 4), idx)) === false;

    if (inMathContext) {
      spans.push({
        start: idx,
        end: idx + 1,
        text: m[1],
        category: 'ambiguous_l1I',
        severity: 'medium',
        reason: `独立字符 "${m[1]}" 在数学表达式中极易与数字 1、小写 l 或大写 I 混淆`,
        suggestion: '对照原图核对该字符是 1、l 还是 I',
      });
    }
  }
}

function scanAmbiguous0O(text: string, spans: OcrRiskSpan[]): void {
  // Pattern 1: O adjacent to digit or decimal point (e.g., 1O, O.5, 0O, O0)
  const digitORe = /(?:\dO|O\d|O\.\d|\d\.O)/g;
  for (const m of text.matchAll(digitORe)) {
    const idx = m.index ?? 0;
    if (isInsideLatexCommand(text, idx)) continue;
    spans.push({
      start: idx,
      end: idx + m[0].length,
      text: m[0],
      category: 'ambiguous_0O',
      severity: 'high',
      reason: `片段 "${m[0]}" 中大写字母 O 与数字紧邻，疑似数字 0 被误识别为 O`,
      suggestion: '请核对是否应改为数字 0',
    });
  }

  // Pattern 2: O in numeric comparison/arithmetic context (e.g., =O, >O, <O, +O, -O, f(O), (O, 1))
  const opORe = /([=<>+\-*/(,]\s*)(O)(?=$|[\s=<>+\-*/),;.\]}|$])/g;
  for (const m of text.matchAll(opORe)) {
    const fullIdx = m.index ?? 0;
    const idx = fullIdx + m[1].length;
    if (isInsideLatexCommand(text, idx)) continue;
    // Skip obvious Chinese geometry context like "原点O" or "圆心O"
    const prevContext = text.slice(Math.max(0, idx - 4), idx);
    if (/原点|圆心|点/.test(prevContext)) continue;

    const alreadyCovered = spans.some(
      (s) => s.category === 'ambiguous_0O' && idx >= s.start && idx < s.end
    );
    if (alreadyCovered) continue;

    spans.push({
      start: idx,
      end: idx + 1,
      text: 'O',
      category: 'ambiguous_0O',
      severity: 'medium',
      reason: `运算/括号语境中的大写字母 "O" 疑似数字 0`,
      suggestion: '若此处为数值零（如 f(0) 或 >0），请修改为 0',
    });
  }
}

function scanNestedScripts(text: string, spans: OcrRiskSpan[]): void {
  // Double unbraced superscript or subscript: x^2^3 or a_n_1
  const doubleUnbracedRe = /(?:\^[A-Za-z0-9]\^|_[A-Za-z0-9]_)/g;
  for (const m of text.matchAll(doubleUnbracedRe)) {
    const idx = m.index ?? 0;
    spans.push({
      start: idx,
      end: idx + m[0].length,
      text: m[0],
      category: 'nested_script',
      severity: 'high',
      reason: `检测到连续未分组上下标 "${m[0]}"（Double superscript/subscript），LaTeX 无法直接解析`,
      suggestion: '请用花括号明确层级，例如 a^{b^{c}} 或 (x^2)^3',
    });
  }

  // Braced nested scripts: ^{...^...} or _{..._...} or ^{..._...} deep nesting
  const nestedBracedRe = /([_^])\{[^{}]*(?:\^|_)[^{}]*\}/g;
  for (const m of text.matchAll(nestedBracedRe)) {
    const idx = m.index ?? 0;
    spans.push({
      start: idx,
      end: idx + m[0].length,
      text: m[0],
      category: 'nested_script',
      severity: 'medium',
      reason: `检测到多层上下标嵌套 "${m[0]}"，OCR 极易错位指数与下标层级`,
      suggestion: '对照原图核对内外层指数/下标分组是否正确',
    });
  }
}

function scanLatexWarnings(text: string, spans: OcrRiskSpan[]): void {
  // 1. Dangerous LaTeX commands
  for (const m of text.matchAll(DANGEROUS_LATEX_RE)) {
    const idx = m.index ?? 0;
    spans.push({
      start: idx,
      end: idx + m[0].length,
      text: m[0],
      category: 'latex_warning',
      severity: 'high',
      reason: `检测到不安全 LaTeX 指令 "${m[0]}"`,
      suggestion: '移除非数学指令，仅保留标准数学公式',
    });
  }

  // 2. Unclosed $ or $$ delimiters
  let i = 0;
  let singleOpenIdx = -1;
  let doubleOpenIdx = -1;
  while (i < text.length) {
    if (text[i] === '$' && !isEscaped(text, i)) {
      if (i + 1 < text.length && text[i + 1] === '$') {
        if (doubleOpenIdx === -1) {
          doubleOpenIdx = i;
        } else {
          doubleOpenIdx = -1;
        }
        i += 2;
        continue;
      }
      if (singleOpenIdx === -1) {
        singleOpenIdx = i;
      } else {
        singleOpenIdx = -1;
      }
    }
    i += 1;
  }

  if (doubleOpenIdx !== -1) {
    spans.push({
      start: doubleOpenIdx,
      end: doubleOpenIdx + 2,
      text: '$$',
      category: 'latex_warning',
      severity: 'high',
      reason: '块级公式分隔符 "$$" 未闭合',
      suggestion: '补全配对的 "$$"',
    });
  }

  if (singleOpenIdx !== -1) {
    spans.push({
      start: singleOpenIdx,
      end: singleOpenIdx + 1,
      text: '$',
      category: 'latex_warning',
      severity: 'high',
      reason: '行内公式分隔符 "$" 未闭合',
      suggestion: '补全配对的 "$"',
    });
  }

  // 3. Incomplete \frac (missing 2 brace groups or unbraced args like \frac12)
  const fracRe = /\\(?:d|t)?frac\b/g;
  for (const m of text.matchAll(fracRe)) {
    const idx = m.index ?? 0;
    const tail = text.slice(idx + m[0].length);
    if (!/^\s*\{[^}]*\}\s*\{[^}]*\}/.test(tail)) {
      const preview = text.slice(idx, Math.min(text.length, idx + m[0].length + 6));
      spans.push({
        start: idx,
        end: idx + preview.length,
        text: preview,
        category: 'latex_warning',
        severity: 'high',
        reason: `分式命令 "${m[0]}" 参数不规范或缺少花括号`,
        suggestion: '使用标准格式 \\frac{分子}{分母}',
      });
    }
  }

  // 4. Unknown/suspicious backslash commands
  const cmdRe = /\\([A-Za-z]+)/g;
  for (const m of text.matchAll(cmdRe)) {
    const cmdName = m[1];
    if (SAFE_LATEX_WORDS.has(cmdName)) continue;
    const idx = m.index ?? 0;
    const alreadyDangerous = spans.some(
      (s) => s.category === 'latex_warning' && s.start === idx
    );
    if (alreadyDangerous) continue;
    spans.push({
      start: idx,
      end: idx + m[0].length,
      text: m[0],
      category: 'latex_warning',
      severity: 'medium',
      reason: `未知或易错 LaTeX 命令 "${m[0]}"，可能导致公式无法正常渲染`,
      suggestion: '核对命令拼写是否正确',
    });
  }

  // 5. Validate via existing KaTeX mathRender if $ delimiters exist
  if (text.includes('$')) {
    const rendered = renderMathText(text);
    if (rendered.hasError && !spans.some((s) => s.category === 'latex_warning')) {
      spans.push({
        start: 0,
        end: Math.min(text.length, 24),
        text: text.slice(0, Math.min(text.length, 24)),
        category: 'latex_warning',
        severity: 'high',
        reason: `KaTeX 渲染校验告警: ${rendered.errors[0] ?? '语法错误'}`,
        suggestion: '修正 LaTeX 语法错误后再确认题干',
      });
    }
  }
}

/**
 * OCR 低置信启发式风险扫描器
 * 检测：括号不配对、l/1/I 混淆、0/O 混淆、上下标嵌套、LaTeX 告警
 */
export function scanOcrRisks(rawText: string | null | undefined): OcrRiskSpan[] {
  if (!rawText || !rawText.trim()) {
    return [];
  }

  const spans: OcrRiskSpan[] = [];
  scanUnmatchedBrackets(rawText, spans);
  scanAmbiguousL1I(rawText, spans);
  scanAmbiguous0O(rawText, spans);
  scanNestedScripts(rawText, spans);
  scanLatexWarnings(rawText, spans);

  // Deduplicate identical (start, end, category) spans and sort by start position
  const seen = new Set<string>();
  const deduped: OcrRiskSpan[] = [];
  for (const span of spans) {
    const key = `${span.start}:${span.end}:${span.category}`;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(span);
    }
  }

  return deduped.sort((a, b) => a.start - b.start || a.end - b.end);
}

export function summarizeOcrRisks(spans: OcrRiskSpan[]): {
  total: number;
  highCount: number;
  categories: OcrRiskCategory[];
} {
  const categories = Array.from(new Set(spans.map((s) => s.category)));
  return {
    total: spans.length,
    highCount: spans.filter((s) => s.severity === 'high').length,
    categories,
  };
}
