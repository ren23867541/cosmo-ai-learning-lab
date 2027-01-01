import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'g1-evidence/playwright');

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

test('COSMO 3.0 mobile core flow: Home -> Core (LaTeX) -> Knowledge (.katex) -> Lab (self-grade & review state)', async ({
  page,
}) => {
  const uniqueTag = 'G1虚构端到端导数题';
  const latexStem = `${uniqueTag}：求函数 $f(x) = x^2 - 2\\ln x$ 的单调递减区间与极小值点。`;
  const latexWrong = '漏写定义域 $x > 0$，误得 $(-1, 1)$';
  const latexCorrect = '定义域 $x > 0$，$f\'(x)=2x-\\frac{2}{x}$，递减区间为 $(0, 1)$';

  // 1. Open Home page on mobile viewport (390x844)
  await page.goto('/');
  await expect(page.locator('main').getByText('今日待复练').first()).toBeVisible();
  await expect(page.getByTestId('mobile-nav-home')).toBeVisible();

  // Verify zero horizontal overflow on mobile
  const overflowPx = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflowPx).toBeLessThanOrEqual(1);

  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, '01-home-mobile.png'),
    fullPage: true,
  });

  // 2. Navigate to Core and create a fictional wrong problem containing LaTeX $...$
  await page.getByTestId('home-go-core').click();
  await expect(page.getByTestId('core-stem-input')).toBeVisible();

  await page.getByTestId('core-stem-input').fill(latexStem);
  await page.getByTestId('core-my-answer-input').fill(latexWrong);
  await page.getByTestId('core-correct-answer-input').fill(latexCorrect);

  // Confirm live KaTeX preview renders .katex element on Core page
  await expect(page.getByTestId('core-math-preview').locator('.katex').first()).toBeVisible();

  await page.getByTestId('core-submit-btn').click();
  await expect(page.getByTestId('core-saved-notice')).toBeVisible();

  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, '02-core-after-save.png'),
    fullPage: true,
  });

  // 3. Navigate to Knowledge via mobile bottom nav, search for the created problem, verify .katex renders
  await page.getByTestId('mobile-nav-knowledge').click();
  const searchInput = page.getByTestId('knowledge-search-input');
  await expect(searchInput).toBeVisible();
  await searchInput.fill(uniqueTag);

  const cards = page.getByTestId('knowledge-archive-card');
  await expect(cards).toHaveCount(1);

  const card = cards.first();
  await expect(card.locator('.katex').first()).toBeVisible();

  // Expand details and verify correct_answer also renders KaTeX
  await card.getByTestId('knowledge-card-expand').click();
  await expect(card.getByTestId('knowledge-detail-correct').locator('.katex').first()).toBeVisible();

  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, '03-knowledge-archive-katex.png'),
    fullPage: true,
  });

  // 4. Enter Lab from Knowledge card, verify honest mock banner, self-grade "我做对了", check state change
  await card.getByTestId('knowledge-practice-btn').click();
  await expect(page.getByText('模拟模板 · 未接 AI · 未经 SymPy 验证').first()).toBeVisible();
  await expect(page.getByTestId('lab-orig-stem').locator('.katex').first()).toBeVisible();
  await expect(page.getByTestId('lab-attempt-count')).toContainText('本题练习记录（0）');

  // Wait 9s so elapsed_seconds >= 8s (L1 anti-gaming threshold) so review_stage visibly advances from 0 -> 1
  await page.waitForTimeout(9000);

  await page.getByTestId('lab-self-grade-correct').click();
  await expect(page.getByTestId('lab-feedback-banner')).toBeVisible();
  await expect(page.getByTestId('lab-feedback-banner')).toContainText('复练周期已推进');
  await expect(page.getByTestId('lab-attempt-count')).toContainText('本题练习记录（1）');

  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, '04-lab-after-self-grade.png'),
    fullPage: true,
  });
});
