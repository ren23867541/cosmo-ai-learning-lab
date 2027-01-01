import { expect, test } from '@playwright/test';

// Minimal 1x1 transparent PNG buffer (fictional test image, zero PII)
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

test('Phase 2A Module D mobile flow (390x844): Core OCR fallback & rule diagnosis -> Lab A/B/C badges & uncertain fallback -> Knowledge weak-node stats', async ({
  page,
}) => {
  await page.goto('/');

  // 1. Navigate to Core via mobile bottom nav
  await page.getByTestId('mobile-nav-core').click();
  await expect(page.getByTestId('core-ocr-banner')).toContainText('OCR 服务未接入');

  // Verify >= 8 formula shortcut buttons exist in math toolbar
  const mathButtons = page.getByTestId('math-toolbar').locator('button');
  expect(await mathButtons.count()).toBeGreaterThanOrEqual(8);

  // Upload fictional tiny PNG -> verify honest OCR unavailable notice & image preview retained
  await page.getByTestId('core-image-input').setInputFiles({
    name: 'fictional-math.png',
    mimeType: 'image/png',
    buffer: Buffer.from(TINY_PNG_BASE64, 'base64'),
  });
  await expect(page.getByTestId('core-image-preview')).toBeVisible();
  await expect(page.getByTestId('core-ocr-unconnected-chip')).toContainText('OCR 服务未接入');

  // Confirm manual verification checkbox -> badge shows "用户已确认" and NEVER "识别正确"
  await page.getByTestId('core-confirm-ocr-checkbox').check();
  await expect(page.getByTestId('ocr-status-badge-confirmed').first()).toHaveText('用户已确认');
  const bodyTextCore = await page.locator('body').innerText();
  expect(bodyTextCore).not.toContain('识别正确');

  // Select A-level derivative monotonicity node & use math shortcut button
  await page.getByTestId('core-chapter-select').selectOption('ch-deriv');
  await page.getByTestId('core-node-select').selectOption('math-deriv-03');
  await page.getByTestId('core-stem-input').fill('Phase2A测试导数题：求函数 ');
  await page.getByTestId('math-btn-ln').click();
  await expect(page.getByTestId('core-stem-input')).toHaveValue(/\\ln x/);

  await page
    .getByTestId('core-stem-input')
    .fill('Phase2A测试导数题：求函数 $f(x) = \\ln x - x$ 的单调递增区间');
  await page.getByTestId('core-my-answer-input').fill('(-∞, 1)');
  await page.getByTestId('core-correct-answer-input').fill('(0, 1)');

  // Save without manually touching error reason -> AiGateway local rule diagnosis runs
  await page.getByTestId('core-submit-btn').click();
  await expect(page.getByTestId('core-saved-notice')).toBeVisible();
  await expect(page.getByTestId('core-saved-notice')).toContainText('用户已确认');

  // Verify local rule diagnosis label + confidence + user override changing error_reason_source
  const diagCard = page.getByTestId('core-diagnosis-card');
  await expect(diagCard).toBeVisible();
  await expect(page.getByTestId('core-diagnosis-label')).toContainText('本地规则诊断·非AI');
  await expect(page.getByTestId('core-diagnosis-confidence')).toContainText('置信度');
  await expect(diagCard.getByTestId('error-source-rule')).toBeVisible();

  await page.getByTestId('core-saved-error-override').selectOption('概念理解偏差');
  await expect(diagCard.getByTestId('error-source-user')).toHaveText('用户已编辑');

  // Create a B-level problem (math-trig-03) and a C-level fallback problem (math-other-00)
  await page.getByTestId('core-chapter-select').selectOption('ch-trig');
  await page.getByTestId('core-node-select').selectOption('math-trig-03');
  await page
    .getByTestId('core-stem-input')
    .fill('Phase2A测试B级解三角形：在三角形 ABC 中已知两边求第三边');
  await page.getByTestId('core-submit-btn').click();
  await expect(page.getByTestId('core-saved-notice')).toBeVisible();

  await page.getByTestId('core-chapter-select').selectOption('ch-other');
  await page.getByTestId('core-node-select').selectOption('math-other-00');
  await page
    .getByTestId('core-stem-input')
    .fill('Phase2A测试C级兜底题：立体几何线面垂直判定证明');
  await page.getByTestId('core-submit-btn').click();
  await expect(page.getByTestId('core-saved-notice')).toBeVisible();

  // Check zero horizontal overflow on Core mobile viewport
  const coreOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(coreOverflow).toBeLessThanOrEqual(1);

  // 2. Navigate to Lab -> verify rule-generated variants & C/B/A badges
  await page.getByTestId('mobile-nav-lab').click();
  await expect(page.getByTestId('lab-rule-banner')).toContainText('规则生成·非AI模型');
  await expect(page.getByTestId('lab-origin-chip')).toContainText('规则生成·非AI模型');

  // Active problem is the latest created C-level fallback problem (math-other-00)
  await expect(page.getByTestId('verify-badge-c')).toContainText('未经自动验算，请人工复核');
  await expect(page.getByTestId('lab-c-level-notice')).toContainText('未经自动验算，请人工复核');
  await page.getByTestId('lab-c-dispute-btn').click();
  await expect(page.getByTestId('lab-c-dispute-btn')).toContainText('已标记疑似有误');

  // Switch to B-level problem (math-trig-03) -> verify B badge
  await page.getByTestId('lab-picker-math-trig-03').first().click();
  await expect(page.getByTestId('verify-badge-b-passed')).toContainText(
    '规则已核查（非完全符号证明）'
  );

  // Switch to A-level problem (math-deriv-03) -> verify A badge NEVER fakes SymPy passed when unconnected
  await page.getByTestId('lab-picker-math-deriv-03').first().click();
  await expect(page.getByTestId('verify-badge-a-unconnected')).toContainText(
    '验算服务未连接·未验证'
  );
  await expect(page.getByTestId('verify-badge-a-passed')).toHaveCount(0);

  // Test grade uncertain path -> submits symbolic/ambiguous answer, MUST NOT mark wrong, enters self_checked_fallback
  await page.getByTestId('lab-answer-input').fill('区间在零到一之间');
  await page.getByTestId('lab-grade-submit').click();
  await expect(page.getByTestId('lab-uncertain-panel')).toBeVisible();
  await expect(page.getByTestId('lab-uncertain-panel')).toContainText('uncertain（未判错）');
  await expect(page.getByTestId('lab-uncertain-panel')).toContainText('self_checked_fallback');

  await page.getByTestId('lab-fallback-correct').click();
  await expect(page.getByTestId('lab-attempt-count')).toContainText('本题练习记录（1）');
  await expect(page.getByTestId('lab-attempt-row').first()).toContainText('self_checked_fallback');

  // Verify original Phase 1 mock template switcher still works with unchanged honest label
  await page.getByTestId('lab-mode-mock').click();
  await expect(page.getByTestId('lab-mock-banner')).toContainText(
    '模拟模板 · 未接 AI · 未经 SymPy 验证'
  );

  const labOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(labOverflow).toBeLessThanOrEqual(1);

  // 3. Navigate to Knowledge -> verify weak-node analysis section (pure local stats, no AI claims)
  await page.getByTestId('mobile-nav-knowledge').click();
  const weakPanel = page.getByTestId('knowledge-weak-analysis');
  await expect(weakPanel).toBeVisible();
  await expect(page.getByTestId('knowledge-local-stats-badge')).toContainText('纯本地统计');
  await expect(weakPanel).toContainText('可靠性说明');
  await expect(weakPanel).toContainText('学习中');

  const knowledgeOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(knowledgeOverflow).toBeLessThanOrEqual(1);
});
