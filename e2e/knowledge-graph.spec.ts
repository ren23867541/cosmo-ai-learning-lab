import { expect, test } from '@playwright/test';

test('Knowledge Graph cloud-ready flow (390x844): ECharts map, node mastery inspector, custom relations & wrong-problem linking', async ({
  page,
}) => {
  await page.goto('/');

  // 1. Jump directly to Knowledge Graph from Home
  await page.getByTestId('home-go-graph').click();

  const graphPanel = page.getByTestId('knowledge-graph-panel');
  await expect(graphPanel).toBeVisible();
  await expect(page.getByTestId('kg-cloud-status')).toContainText('Supabase');

  // Verify ECharts rendered a real <canvas> with positive dimensions
  const canvas = page.getByTestId('kg-echarts-container').locator('canvas').first();
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThan(200);
  expect(box!.height).toBeGreaterThan(200);

  // Verify zero horizontal overflow on 390x844 mobile viewport
  const overflowPx = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflowPx).toBeLessThanOrEqual(1);

  // 2. Switch layouts (Force -> Circular -> Topology)
  await page.getByTestId('kg-layout-force').click();
  await page.getByTestId('kg-layout-circular').click();
  await page.getByTestId('kg-layout-topology').click();

  // 3. Inspect default seed weak node (math-deriv-03) and its weak prerequisite alert
  await page.getByTestId('kg-node-pill-math-deriv-03').click();
  await expect(page.getByTestId('kg-inspector-node-name')).toContainText('利用导数求函数单调区间');
  await expect(page.getByTestId('kg-linked-problems-list')).toContainText('f(x) = x² - 2ln(x)');
  await expect(page.getByTestId('kg-weak-prereq-alert')).toBeVisible();

  // 4. Add a custom relation from math-deriv-03 -> math-seq-01
  await expect(page.getByTestId('kg-total-relations')).toHaveText('24');
  await page.getByTestId('kg-toggle-add-relation').click();
  await page.getByTestId('kg-rel-other-node-select').selectOption('math-seq-01');
  await page.getByTestId('kg-rel-type-select').selectOption('related');
  await page.getByTestId('kg-rel-rationale-input').fill('导数单调性辅助判断数列单调性');
  await page.getByTestId('kg-add-relation-submit').click();

  await expect(page.getByTestId('kg-notice-banner')).toContainText('已新增自定义知识图谱关系');
  await expect(page.getByTestId('kg-total-relations')).toHaveText('25');

  // 5. Switch to math-trig-02 and link an existing wrong problem as secondary
  await page.getByTestId('kg-node-pill-math-trig-02').click();
  await expect(page.getByTestId('kg-inspector-node-name')).toContainText('三角恒等变换');
  await expect(page.getByTestId('kg-secondary-links')).toHaveText('2');

  await page.getByTestId('kg-toggle-link-problem').click();
  await page.getByTestId('kg-link-role-select').selectOption('secondary');
  await page.getByTestId('kg-link-note-input').fill('综合题涉及三角化简');
  await page.getByTestId('kg-link-problem-submit').click();

  await expect(page.getByTestId('kg-notice-banner')).toContainText('已将错题关联至');
  await expect(page.getByTestId('kg-secondary-links')).toHaveText('3');
  await expect(page.getByTestId('kg-inspector-linked-count')).toContainText('1 道');

  // Verify filtering archive by this node surfaces the secondary-linked wrong problem
  await page.getByTestId('kg-filter-archive-btn').click();
  await expect(page.getByTestId('knowledge-archive-card')).toHaveCount(1);

  // 6. Reload page and verify both custom relation and wrong-problem link persist in localStorage
  await page.reload();
  await page.getByTestId('mobile-nav-knowledge').click();
  await expect(page.getByTestId('kg-total-relations')).toHaveText('25');
  await expect(page.getByTestId('kg-secondary-links')).toHaveText('3');

  // Unlink the newly added secondary link on math-trig-02
  await page.getByTestId('kg-node-pill-math-trig-02').click();
  const unlinkBtn = page.locator('[data-testid^="kg-unlink-btn-"]').first();
  await expect(unlinkBtn).toBeVisible();
  await unlinkBtn.click();
  await expect(page.getByTestId('kg-secondary-links')).toHaveText('2');

  const finalOverflowPx = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(finalOverflowPx).toBeLessThanOrEqual(1);
});
