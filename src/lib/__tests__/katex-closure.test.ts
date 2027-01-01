import { describe, expect, it } from 'vitest';
import {
  MAX_INPUT_LENGTH,
  MAX_MATH_EXPR_LENGTH,
  MAX_MATH_SEGMENTS,
  renderMathText,
  renderMathToHtml,
} from '../mathRender';

function expectRenderedOk(
  result: ReturnType<typeof renderMathText>,
  options: { display?: boolean; inline?: boolean } = {}
) {
  expect(result.hasMath).toBe(true);
  expect(result.hasError).toBe(false);
  expect(result.errorCount).toBe(0);
  expect(result.errors).toEqual([]);
  expect(result.html).toContain('class="katex"');
  expect(result.html).not.toContain('data-math-error="true"');

  if (options.display) {
    expect(result.html).toContain('class="katex-display"');
    expect(result.html).toContain('math-block-wrap');
  }
  if (options.inline) {
    expect(result.html).toContain('math-inline-wrap');
  }
}

function buildNestedFraction(depth: number): string {
  let expr = 'x';
  for (let i = 0; i < depth; i += 1) {
    expr = `1 + \\frac{1}{${expr}}`;
  }
  return expr;
}

describe('Phase 2A Closure #6 - KaTeX 补充测试', () => {
  describe('常见高中数学公式', () => {
    it('1. 渲染导数与复合函数求导公式', () => {
      const res = renderMathText(
        "已知 $(f(g(x)))' = f'(g(x)) \\cdot g'(x)$，则 $$\\frac{\\mathrm{d}}{\\mathrm{d}x}\\left(x^3 e^{2x}\\right) = (3x^2 + 2x^3)e^{2x}$$"
      );
      expectRenderedOk(res, { inline: true, display: true });
    });

    it('2. 渲染三角恒等式（和差角与二倍角公式）', () => {
      const res = renderMathText(
        '$$\\sin(\\alpha \\pm \\beta) = \\sin\\alpha\\cos\\beta \\pm \\cos\\alpha\\sin\\beta, \\quad \\cos 2\\alpha = 2\\cos^2\\alpha - 1 = 1 - 2\\sin^2\\alpha$$'
      );
      expectRenderedOk(res, { display: true });
    });

    it('3. 渲染数列求和（等差/等比与裂项相消求和）', () => {
      const res = renderMathText(
        '$$S_n = \\sum_{k=1}^{n} \\frac{1}{k(k+1)} = \\sum_{k=1}^{n}\\left(\\frac{1}{k} - \\frac{1}{k+1}\\right) = 1 - \\frac{1}{n+1}$$'
      );
      expectRenderedOk(res, { display: true });
    });

    it('4. 渲染圆锥曲线标准方程与离心率公式', () => {
      const res = renderMathText(
        '椭圆 $$\\frac{x^2}{a^2} + \\frac{y^2}{b^2} = 1\\ (a > b > 0)$$，双曲线 $\\frac{x^2}{a^2} - \\frac{y^2}{b^2} = 1$，离心率 $e = \\frac{c}{a}$'
      );
      expectRenderedOk(res, { inline: true, display: true });
    });

    it('5. 渲染一元二次方程判别式、求根公式与韦达定理', () => {
      const res = renderMathText(
        '当 $\\Delta = b^2 - 4ac \\ge 0$ 时，$$x_{1,2} = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}, \\quad x_1 + x_2 = -\\frac{b}{a}, \\quad x_1 x_2 = \\frac{c}{a}$$'
      );
      expectRenderedOk(res, { inline: true, display: true });
    });

    it('6. 渲染极限、定积分与基本不等式', () => {
      const res = renderMathText(
        '$$\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1, \\quad \\int_{0}^{\\pi} \\sin x \\,\\mathrm{d}x = 2, \\quad \\frac{a+b}{2} \\ge \\sqrt{ab}$$'
      );
      expectRenderedOk(res, { display: true });
    });
  });

  describe('分数、根式与上下标', () => {
    it('7. 渲染繁分数与 dfrac/tfrac 混合分式', () => {
      const res = renderMathText(
        '化简 $\\tfrac{1}{2} + \\tfrac{1}{3}$ 及 $$\\dfrac{\\frac{x+1}{x-1} + \\frac{x-1}{x+1}}{\\frac{2x^2 + 2}{x^2 - 1}} = 1$$'
      );
      expectRenderedOk(res, { inline: true, display: true });
    });

    it('8. 渲染多次根式与嵌套根号', () => {
      const res = renderMathText(
        '$$\\sqrt[3]{x^2 + \\sqrt{x^4 + 1}} + \\sqrt[n]{a^{m+1}} = \\left(a^{m+1}\\right)^{\\frac{1}{n}}$$'
      );
      expectRenderedOk(res, { display: true });
    });

    it('9. 渲染复合上下标与二项式定理组合数', () => {
      const res = renderMathText(
        '二项式展开 $(a+b)^n = \\sum_{k=0}^{n} C_n^k a^{n-k} b^k = \\sum_{k=0}^{n} \\binom{n}{k} a^{n-k} b^k$，通项 $a_{n+1}^{2k-1}$'
      );
      expectRenderedOk(res, { inline: true });
    });

    it('10. 渲染连乘符号与上下标极值约束', () => {
      const res = renderMathText(
        '$$\\prod_{i=1}^{n} x_i^{w_i} \\le \\sum_{i=1}^{n} w_i x_i, \\quad \\max_{1 \\le i \\le n} a_i \\ge \\min_{1 \\le j \\le n} b_j$$'
      );
      expectRenderedOk(res, { display: true });
    });

    it('11. 渲染向量、绝对值与数集上下标', () => {
      const res = renderMathText(
        '设向量 $\\vec{a}, \\vec{b} \\in \\mathbb{R}^3$，满足 $\\vec{a} \\cdot \\vec{b} = |\\vec{a}||\\vec{b}|\\cos\\theta$ 且 $A \\cap B \\subseteq \\mathbb{R}_+^*$'
      );
      expectRenderedOk(res, { inline: true });
    });
  });

  describe('多行公式与矩阵', () => {
    it('12. 渲染 aligned 多行对齐推导公式', () => {
      const res = renderMathText(
        '$$\\begin{aligned}\nf(x) &= x^2 - 4x + 5 \\\\\n     &= (x - 2)^2 + 1 \\ge 1\n\\end{aligned}$$'
      );
      expectRenderedOk(res, { display: true });
    });

    it('13. 渲染 cases 分段函数公式', () => {
      const res = renderMathText(
        '$$f(x) = \\begin{cases}\nx^2 + 1, & x \\ge 0 \\\\\n-2x + 1, & x < 0\n\\end{cases}$$'
      );
      expectRenderedOk(res, { display: true });
    });

    it('14. 渲染 pmatrix 圆括号旋转矩阵乘法', () => {
      const res = renderMathText(
        '$$R(\\theta)v = \\begin{pmatrix} \\cos\\theta & -\\sin\\theta \\\\ \\sin\\theta & \\cos\\theta \\end{pmatrix} \\begin{pmatrix} x \\\\ y \\end{pmatrix}$$'
      );
      expectRenderedOk(res, { display: true });
    });

    it('15. 渲染 bmatrix 方括号矩阵与 vmatrix 行列式', () => {
      const res = renderMathText(
        '$$B = \\begin{bmatrix} 1 & 2 & 3 \\\\ 4 & 5 & 6 \\\\ 7 & 8 & 9 \\end{bmatrix}, \\quad \\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix} = ad - bc$$'
      );
      expectRenderedOk(res, { display: true });
    });

    it('16. 畸形多行/矩阵环境不匹配时优雅降级且不抛错', () => {
      const mismatched = '$$\\begin{bmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}$$';
      const unclosed = '$$\\begin{aligned} x &= 1 \\\\ y &= 2$$';

      for (const input of [mismatched, unclosed]) {
        let res!: ReturnType<typeof renderMathText>;
        expect(() => {
          res = renderMathText(input);
        }).not.toThrow();
        expect(res.hasError).toBe(true);
        expect(res.errorCount).toBe(1);
        expect(res.html).toContain('data-math-error="true"');
        expect(res.html).toContain('公式异常');
      }
    });
  });

  describe('中英混排与公式混排', () => {
    it('17. 渲染中文题干、英文定理名与多个行内公式混排', () => {
      const res = renderMathText(
        "设连续函数 $f(x)$ 在闭区间 $[a, b]$ 上满足 Rolle's Theorem，若 $f(a)=f(b)$，则存在 $\\xi \\in (a, b)$ 使得 $f'(\\xi)=0$。"
      );
      expectRenderedOk(res, { inline: true });
      expect(res.html).toContain('设连续函数 ');
      expect(res.html).toContain('Rolle&#39;s Theorem');
      expect(res.html).toContain('使得 ');
    });

    it('18. 渲染中英文说明与行内/块级公式交替出现的完整解答段', () => {
      const input = [
        '由 Cauchy-Schwarz inequality，对任意正实数 $a_i, b_i > 0$ 有：',
        '$$\\left(\\sum_{i=1}^{n} a_i^2\\right)\\left(\\sum_{i=1}^{n} b_i^2\\right) \\ge \\left(\\sum_{i=1}^{n} a_i b_i\\right)^2$$',
        '当且仅当 $\\frac{a_1}{b_1} = \\cdots = \\frac{a_n}{b_n}$ 时等号成立 (equality holds)。',
      ].join('\n');

      const res = renderMathText(input);
      expectRenderedOk(res, { inline: true, display: true });
      expect(res.html).toContain('Cauchy-Schwarz inequality');
      expect(res.html).toContain('(equality holds)');
      expect(renderMathToHtml(input)).toBe(res.html);
    });

    it('19. 渲染公式内 \\text 中英混排及外部转义符号 \\$、&、<', () => {
      const res = renderMathText(
        '成本 \\$12.5 且 A & B < C，概率公式为 $$P(\\text{事件 } A \\text{ and } B) = P(A) \\cdot P(B)$$，其中 $A \\cap B \\neq \\emptyset$。'
      );
      expectRenderedOk(res, { inline: true, display: true });
      expect(res.html).toContain('成本 $12.5');
      expect(res.html).toContain('A &amp; B &lt; C');
    });

    it('20. 中英混排段落中部分公式损坏时仅降级错误片段，保留其余正常公式', () => {
      const res = renderMathText(
        '已知 $y = \\sin x$，中间误写 $\\frac{1}{2$，但结论 $\\cos^2 x + \\sin^2 x = 1$ 仍成立 (valid case)。'
      );
      expect(res.hasMath).toBe(true);
      expect(res.hasError).toBe(true);
      expect(res.errorCount).toBe(1);
      expect(res.html).toContain('class="katex"');
      expect(res.html).toContain('data-math-error="true"');
      expect(res.html).toContain('公式异常');
      expect(res.html).toContain('仍成立 (valid case)');
    });
  });

  describe('边界长度与嵌套输入', () => {
    it('21. 渲染 12 层深层嵌套连分数不抛错且输出 KaTeX HTML', () => {
      const nested = `$$${buildNestedFraction(12)}$$`;
      expect(nested.length).toBeLessThan(MAX_MATH_EXPR_LENGTH);

      let res!: ReturnType<typeof renderMathText>;
      expect(() => {
        res = renderMathText(nested);
      }).not.toThrow();
      expectRenderedOk(res, { display: true });
    });

    it('22. 渲染 80 层极端深层嵌套分数安全执行（成功或降级均不抛错）', () => {
      const deepExpr = buildNestedFraction(80);
      expect(deepExpr.length).toBeLessThan(MAX_MATH_EXPR_LENGTH);

      let res!: ReturnType<typeof renderMathText>;
      expect(() => {
        res = renderMathText(`$$${deepExpr}$$`);
      }).not.toThrow();

      if (res.hasError) {
        expect(res.html).toContain('data-math-error="true"');
        expect(res.html).toContain('公式异常');
      } else {
        expectRenderedOk(res, { display: true });
      }
    });

    it('23. 恰好等于 MAX_MATH_EXPR_LENGTH 的合法长表达式可正常渲染', () => {
      // "x+" repeated 749 times = 1498 chars, plus "+1" = 1500 chars === MAX_MATH_EXPR_LENGTH
      const expr = `${'x+'.repeat(749)}x1`;
      expect(expr.length).toBe(MAX_MATH_EXPR_LENGTH);

      const res = renderMathText(`$${expr}$`);
      expectRenderedOk(res, { inline: true });
    });

    it('24. 超过 MAX_MATH_EXPR_LENGTH 1 字符时触发超限降级且不抛错', () => {
      const expr = `${'x+'.repeat(750)}1`;
      expect(expr.length).toBe(MAX_MATH_EXPR_LENGTH + 1);

      let res!: ReturnType<typeof renderMathText>;
      expect(() => {
        res = renderMathText(`$${expr}$`);
      }).not.toThrow();

      expect(res.hasMath).toBe(false);
      expect(res.hasError).toBe(true);
      expect(res.errorCount).toBe(1);
      expect(res.errors[0]).toContain(`${MAX_MATH_EXPR_LENGTH}`);
      expect(res.html).toContain('data-math-error="true"');
      expect(res.html).toContain('…');
    });

    it('25. 总输入长度恰好等于与超过 MAX_INPUT_LENGTH 时的边界行为', () => {
      const suffix = ' $x^2 + 1 = 0$';
      const exactInput = `${'测'.repeat(MAX_INPUT_LENGTH - suffix.length)}${suffix}`;
      expect(exactInput.length).toBe(MAX_INPUT_LENGTH);

      const okRes = renderMathText(exactInput);
      expectRenderedOk(okRes, { inline: true });

      const overInput = `${exactInput}a`;
      expect(overInput.length).toBe(MAX_INPUT_LENGTH + 1);

      let overRes!: ReturnType<typeof renderMathText>;
      expect(() => {
        overRes = renderMathText(overInput);
      }).not.toThrow();
      expect(overRes.hasMath).toBe(false);
      expect(overRes.hasError).toBe(true);
      expect(overRes.errorCount).toBe(1);
      expect(overRes.html).toContain('data-math-error="true"');
      expect(overRes.html).toContain('公式异常');
    });

    it('26. 空字符串、纯空白文本与仅含空白的公式分隔符边界处理', () => {
      const emptyRes = renderMathText('');
      expect(emptyRes).toEqual({
        html: '',
        hasMath: false,
        hasError: false,
        errorCount: 0,
        errors: [],
      });

      const whitespaceRes = renderMathText('   \t\n  ');
      expect(whitespaceRes.hasMath).toBe(false);
      expect(whitespaceRes.hasError).toBe(false);
      expect(whitespaceRes.html).toBe('   \t\n  ');

      const blankMathRes = renderMathText('空行内 $   $ 与空块级 $$\n\t  \n$$');
      expect(blankMathRes.hasMath).toBe(false);
      expect(blankMathRes.hasError).toBe(true);
      expect(blankMathRes.errorCount).toBe(2);
      expect(blankMathRes.errors).toEqual(['空公式内容', '空公式内容']);
      expect(blankMathRes.html).toContain('data-math-error="true"');
    });

    it('27. 公式段数量恰好等于与超过 MAX_MATH_SEGMENTS 时的边界处理', () => {
      const exactSegments = '$x$ '.repeat(MAX_MATH_SEGMENTS);
      const okRes = renderMathText(exactSegments);
      expectRenderedOk(okRes, { inline: true });

      const overSegments = '$x$ '.repeat(MAX_MATH_SEGMENTS + 1);
      let overRes!: ReturnType<typeof renderMathText>;
      expect(() => {
        overRes = renderMathText(overSegments);
      }).not.toThrow();

      expect(overRes.hasMath).toBe(true);
      expect(overRes.hasError).toBe(true);
      expect(overRes.errorCount).toBe(1);
      expect(overRes.errors[0]).toContain(`${MAX_MATH_SEGMENTS}`);
      expect(overRes.html).toContain('class="katex"');
      expect(overRes.html).toContain('data-math-error="true"');
    });
  });
});
