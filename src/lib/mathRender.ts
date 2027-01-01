import katex from 'katex';

export const MAX_INPUT_LENGTH = 20_000;
export const MAX_MATH_EXPR_LENGTH = 1_500;
export const MAX_MATH_SEGMENTS = 200;

export interface MathRenderResult {
  html: string;
  hasMath: boolean;
  hasError: boolean;
  errorCount: number;
  errors: string[];
}

const UNTRUSTED_LATEX_COMMAND_RE =
  /\\(?:href|url|htmlId|htmlClass|htmlStyle|htmlData|includegraphics)\b/i;

const DANGEROUS_CONTENT_RE =
  /(?:javascript|vbscript)\s*:|data\s*:\s*text\/html|\bon[a-z]+\s*=|<\/?(?:script|img|iframe|svg|object|embed|style|link|meta)\b/i;

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildFallbackHtml(rawText: string, reason: string, redactDangerous = false): string {
  const safeReason = escapeHtml(reason);
  const displaySource = redactDangerous
    ? '[已拦截不安全公式片段]'
    : escapeHtml(rawText.length > 200 ? `${rawText.slice(0, 200)}…` : rawText);

  return (
    `<span class="math-render-fallback" data-math-error="true" title="${safeReason}">` +
    `<code class="math-fallback-raw">${displaySource}</code>` +
    `<span class="math-error-badge" aria-label="公式渲染异常">公式异常</span>` +
    `</span>`
  );
}

function renderSingleFormula(
  expr: string,
  displayMode: boolean,
  rawToken: string
): { html: string; error: string | null } {
  const trimmed = expr.trim();

  if (!trimmed) {
    return {
      html: buildFallbackHtml(rawToken, '空公式内容'),
      error: '空公式内容',
    };
  }

  if (expr.length > MAX_MATH_EXPR_LENGTH) {
    return {
      html: buildFallbackHtml(rawToken, `公式长度超出上限 (${MAX_MATH_EXPR_LENGTH})`),
      error: `公式长度超出上限 (${MAX_MATH_EXPR_LENGTH})`,
    };
  }

  if (UNTRUSTED_LATEX_COMMAND_RE.test(expr) || DANGEROUS_CONTENT_RE.test(expr)) {
    return {
      html: buildFallbackHtml(rawToken, '已拦截不安全公式或注入指令', true),
      error: '已拦截不安全公式或注入指令',
    };
  }

  try {
    const rendered = katex.renderToString(trimmed, {
      displayMode,
      throwOnError: true,
      strict: 'ignore',
      trust: false,
      maxSize: 10,
      maxExpand: 100,
    });

    // Defense-in-depth: ensure KaTeX output contains no executable script/handler/javascript URL
    if (/<script\b|\bon[a-z]+\s*=|javascript\s*:/i.test(rendered)) {
      return {
        html: buildFallbackHtml(rawToken, '渲染产物未通过安全校验', true),
        error: '渲染产物未通过安全校验',
      };
    }

    const wrapped = displayMode
      ? `<span class="math-block-wrap">${rendered}</span>`
      : `<span class="math-inline-wrap">${rendered}</span>`;

    return { html: wrapped, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'KaTeX 解析失败';
    return {
      html: buildFallbackHtml(rawToken, message),
      error: message,
    };
  }
}

function isEscaped(str: string, index: number): boolean {
  let backslashes = 0;
  let pos = index - 1;
  while (pos >= 0 && str[pos] === '\\') {
    backslashes += 1;
    pos -= 1;
  }
  return backslashes % 2 === 1;
}

/**
 * Pure renderer for mixed plain text + LaTeX ($...$ inline, $$...$$ block).
 * Never throws; escapes all non-math HTML; degrades malformed or unsafe formulas
 * into escaped plain text with a visible error badge.
 */
export function renderMathText(rawInput: string | null | undefined): MathRenderResult {
  if (rawInput == null || rawInput === '') {
    return {
      html: '',
      hasMath: false,
      hasError: false,
      errorCount: 0,
      errors: [],
    };
  }

  const input = typeof rawInput === 'string' ? rawInput : String(rawInput);

  if (input.length > MAX_INPUT_LENGTH) {
    const reason = `输入文本超出安全渲染上限 (${MAX_INPUT_LENGTH} 字符)`;
    const truncated = escapeHtml(input.slice(0, 500));
    return {
      html: `${truncated}… ${buildFallbackHtml('超长文本已降级显示', reason)}`,
      hasMath: false,
      hasError: true,
      errorCount: 1,
      errors: [reason],
    };
  }

  // Fast path: no dollar delimiter at all -> pure escaped text
  if (!input.includes('$')) {
    return {
      html: escapeHtml(input),
      hasMath: false,
      hasError: false,
      errorCount: 0,
      errors: [],
    };
  }

  const out: string[] = [];
  const errors: string[] = [];
  let hasMath = false;
  let mathSegmentCount = 0;
  let i = 0;
  const n = input.length;

  while (i < n) {
    const ch = input[i];

    // Escaped dollar sign \$ -> literal $
    if (ch === '\\' && i + 1 < n && input[i + 1] === '$') {
      out.push('$');
      i += 2;
      continue;
    }

    if (ch === '$') {
      const isDisplay = i + 1 < n && input[i + 1] === '$';
      const delimLen = isDisplay ? 2 : 1;
      const startExpr = i + delimLen;

      if (mathSegmentCount >= MAX_MATH_SEGMENTS) {
        const reason = `单段文本公式数量超出上限 (${MAX_MATH_SEGMENTS})`;
        errors.push(reason);
        out.push(buildFallbackHtml(input.slice(i), reason, DANGEROUS_CONTENT_RE.test(input.slice(i))));
        break;
      }

      // Find matching closing delimiter
      let closeIdx = -1;
      let j = startExpr;
      while (j < n) {
        if (isDisplay) {
          if (input[j] === '$' && j + 1 < n && input[j + 1] === '$' && !isEscaped(input, j)) {
            closeIdx = j;
            break;
          }
        } else {
          // Inline math stops searching on double newline to avoid swallowing whole paragraphs
          if (input[j] === '\n' && j + 1 < n && input[j + 1] === '\n') {
            break;
          }
          if (input[j] === '$' && !isEscaped(input, j)) {
            closeIdx = j;
            break;
          }
        }
        j += 1;
      }

      if (closeIdx === -1) {
        // Unclosed delimiter -> degrade gracefully with visible error marker
        const rest = input.slice(i, isDisplay ? n : j);
        const reason = isDisplay ? '未闭合块级公式分隔符 $$' : '未闭合行内公式分隔符 $';
        errors.push(reason);
        out.push(buildFallbackHtml(rest, reason, DANGEROUS_CONTENT_RE.test(rest)));
        i = isDisplay ? n : j;
        continue;
      }

      const expr = input.slice(startExpr, closeIdx);
      const rawToken = input.slice(i, closeIdx + delimLen);
      mathSegmentCount += 1;

      const rendered = renderSingleFormula(expr, isDisplay, rawToken);
      if (rendered.error) {
        errors.push(rendered.error);
      } else {
        hasMath = true;
      }
      out.push(rendered.html);
      i = closeIdx + delimLen;
      continue;
    }

    // Consume plain text chunk up to next $ or \$
    let nextSpecial = i + 1;
    while (nextSpecial < n && input[nextSpecial] !== '$' && !(input[nextSpecial] === '\\' && input[nextSpecial + 1] === '$')) {
      nextSpecial += 1;
    }
    out.push(escapeHtml(input.slice(i, nextSpecial)));
    i = nextSpecial;
  }

  return {
    html: out.join(''),
    hasMath,
    hasError: errors.length > 0,
    errorCount: errors.length,
    errors,
  };
}

export function renderMathToHtml(rawInput: string | null | undefined): string {
  return renderMathText(rawInput).html;
}
