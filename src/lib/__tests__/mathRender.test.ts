import { describe, expect, it } from 'vitest';
import {
  MAX_INPUT_LENGTH,
  MAX_MATH_EXPR_LENGTH,
  MAX_MATH_SEGMENTS,
  renderMathText,
  renderMathToHtml,
} from '../mathRender';

function assertNoExecutablePayload(html: string) {
  expect(html.toLowerCase()).not.toContain('<script');
  expect(html.toLowerCase()).not.toContain('<img');
  expect(html.toLowerCase()).not.toContain('<iframe');
  expect(html.toLowerCase()).not.toContain('<svg');
  expect(html.toLowerCase()).not.toContain('href="javascript:');
  expect(html.toLowerCase()).not.toContain("href='javascript:");
  // Ensure no unescaped HTML tag carries an event handler attribute
  expect(html).not.toMatch(/<[a-z][^>]*\bon[a-z]+\s*=/i);
}

describe('KaTeX Math Renderer (renderMathText)', () => {
  it('keeps plain text without formulas intact and HTML-escaped', () => {
    const res = renderMathText('已知函数 f(x) = x² - 2ln(x)，且 a < b。');
    expect(res.hasMath).toBe(false);
    expect(res.hasError).toBe(false);
    expect(res.errorCount).toBe(0);
    expect(res.html).not.toContain('class="katex"');
    expect(res.html).toContain('a &lt; b');
  });

  it('renders inline ($...$) and block ($$...$$) LaTeX formulas into KaTeX HTML', () => {
    const inlineRes = renderMathText('求函数 $f(x) = x^2 - 2\\ln x$ 在 $(0, +\\infty)$ 的单调区间');
    expect(inlineRes.hasMath).toBe(true);
    expect(inlineRes.hasError).toBe(false);
    expect(inlineRes.html).toContain('class="katex"');
    expect(inlineRes.html).toContain('math-inline-wrap');
    expect(inlineRes.html).toContain('求函数 ');
    expect(inlineRes.html).toContain('的单调区间');

    const blockRes = renderMathText('利用弦长公式：$$|AB| = \\sqrt{1 + k^2} \\cdot \\sqrt{(x_1 + x_2)^2 - 4x_1 x_2}$$');
    expect(blockRes.hasMath).toBe(true);
    expect(blockRes.hasError).toBe(false);
    expect(blockRes.html).toContain('class="katex-display"');
    expect(blockRes.html).toContain('math-block-wrap');
  });

  it('preserves escaped dollar signs \\$ as literal characters and supports inequalities like $a<x<b$', () => {
    const res = renderMathText('预算 \\$50 且满足 $a < x < b$');
    expect(res.hasMath).toBe(true);
    expect(res.hasError).toBe(false);
    expect(res.html).toContain('预算 $50');
    expect(res.html).toContain('class="katex"');
  });

  it('handles 12+ categories of malformed, DoS, and XSS inputs without throwing or leaking executable HTML', () => {
    const abnormalMathCases: Array<{ name: string; input: string }> = [
      { name: '1. unclosed brace', input: '计算 $\\frac{1}{2$' },
      { name: '2. undefined LaTeX command', input: '求解 $\\totallyUnknownMacro{x}$' },
      { name: '3. unclosed inline $', input: '已知 $x^2 + 2x + 1 = 0 忘记闭合' },
      { name: '4. unclosed display $$', input: '推导如下：$$\\sum_{k=1}^n k = \\frac{n(n+1)}{2}' },
      { name: '5. empty math delimiters', input: '空公式 $   $ 与 $$$$' },
      { name: '6. double superscript syntax error', input: '错误上标 $x^2^3$' },
      { name: '7. unclosed matrix environment', input: '矩阵 $\\begin{pmatrix} 1 & 2$' },
      { name: '8. macro expansion bomb (maxExpand DoS)', input: '$\\def\\boom{\\boom\\boom}\\boom$' },
      { name: '9. oversized single formula', input: `$${'x+'.repeat(MAX_MATH_EXPR_LENGTH)}1$` },
      { name: '10. oversized total text input', input: `${'a'.repeat(MAX_INPUT_LENGTH + 500)} $x^2$` },
      { name: '11. XSS via \\href javascript:', input: '$\\href{javascript:alert(1)}{click}$' },
      { name: '12. XSS via \\url javascript: and \\htmlClass', input: '$\\url{javascript:alert(2)}$ $\\htmlClass{evil}{x}$' },
      { name: '13. XSS <script> inside math', input: '$<script>alert(1)</script>$' },
      { name: '14. XSS <img onerror> inside math', input: '$<img src=x onerror=alert(1)>$' },
      { name: '15. excessive formula segments count', input: '$x$ '.repeat(MAX_MATH_SEGMENTS + 10) },
    ];

    for (const tc of abnormalMathCases) {
      let result!: ReturnType<typeof renderMathText>;
      expect(() => {
        result = renderMathText(tc.input);
      }, `should not throw on case: ${tc.name}`).not.toThrow();

      expect(result.hasError, `expected hasError=true for ${tc.name}`).toBe(true);
      expect(result.errorCount, `expected errorCount>=1 for ${tc.name}`).toBeGreaterThanOrEqual(1);
      expect(result.html, `expected fallback marker for ${tc.name}`).toContain('data-math-error="true"');
      expect(result.html, `expected visible badge for ${tc.name}`).toContain('公式异常');
      assertNoExecutablePayload(result.html);

      // Blocked XSS cases must not leak javascript: or onerror= even as raw text inside fallback
      if (tc.name.includes('XSS')) {
        expect(result.html.toLowerCase()).not.toContain('javascript:');
        expect(result.html.toLowerCase()).not.toContain('onerror=');
      }
    }
  });

  it('escapes raw XSS HTML tags in plain text outside formulas', () => {
    const htmlScript = renderMathToHtml('<script>alert("xss")</script> 已知 $x^2=1$');
    expect(htmlScript).toContain('&lt;script&gt;');
    expect(htmlScript).toContain('class="katex"');
    assertNoExecutablePayload(htmlScript);

    const htmlImg = renderMathToHtml('<img src=x onerror=alert(1)> 普通文本');
    expect(htmlImg).toContain('&lt;img src=x onerror=alert(1)&gt;');
    assertNoExecutablePayload(htmlImg);
  });

  it('handles null, undefined, and empty strings safely', () => {
    expect(renderMathText(null).html).toBe('');
    expect(renderMathText(undefined).html).toBe('');
    expect(renderMathText('').html).toBe('');
  });
});
