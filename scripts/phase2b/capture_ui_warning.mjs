#!/usr/bin/env node
/**
 * Phase 2B Module C: Real 390x844 Mobile UI Domain-Warning Screenshot & DOM Verification.
 *
 * Starts:
 *   1. Real local Python SymPy service (server/sympy_service.py on 127.0.0.1:8796)
 *   2. Real Vite dev server (127.0.0.1:4174) with VITE_SYMPY_ENDPOINT=http://127.0.0.1:8796
 *
 * Uses Playwright Chromium (390x844) with ZERO mocked routes or fake AI responses:
 *   - Creates a fictional math-deriv-02 problem in Core
 *   - Switches to Lab (L1 tangent line variant)
 *   - Submits an algebraically equivalent expression with a removable discontinuity
 *     ((k*x + c)*(x - 1))/(x - 1) so real SymPy /grade returns correct + domain_warning
 *   - Verifies lab-domain-warning-banner, positive attempt recording (做对 + 定义域提醒),
 *     and zero horizontal overflow
 *   - Saves screenshot to phase2b-evidence/C-ui-warning-mobile-390x844.png
 *     and JSON verification trace to phase2b-evidence/C-ui-warning-trace.json
 */

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, devices } from '@playwright/test';

const ROOT = process.cwd();
const EVIDENCE_DIR = join(ROOT, 'phase2b-evidence');
const SYMPY_PORT = 8796;
const VITE_PORT = 4174;
const SYMPY_URL = `http://127.0.0.1:${SYMPY_PORT}`;
const APP_URL = `http://127.0.0.1:${VITE_PORT}`;

async function waitForUrl(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true });

  const sympyProc = spawn('python3', ['server/sympy_service.py'], {
    cwd: ROOT,
    env: { ...process.env, COSMO_SYMPY_PORT: String(SYMPY_PORT), COSMO_SYMPY_QUIET: '1' },
    stdio: 'ignore',
  });

  const viteProc = spawn(
    'npx',
    ['vite', '--host', '127.0.0.1', '--port', String(VITE_PORT), '--strictPort'],
    {
      cwd: ROOT,
      env: { ...process.env, VITE_SYMPY_ENDPOINT: SYMPY_URL },
      stdio: 'ignore',
    }
  );

  let browser;
  try {
    const healthRes = await waitForUrl(`${SYMPY_URL}/health`);
    const healthJson = await healthRes.json();
    await waitForUrl(APP_URL);

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      ...devices['iPhone 13'],
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();

    const gradeResponses = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error('[browser console.error]', msg.text());
    });
    page.on('pageerror', (err) => {
      console.error('[browser pageerror]', err);
    });
    page.on('response', async (resp) => {
      if (resp.url().startsWith(`${SYMPY_URL}/grade`)) {
        try {
          gradeResponses.push({
            url: resp.url(),
            status: resp.status(),
            body: await resp.json(),
          });
        } catch {
          // ignore
        }
      }
    });

    await page.goto(APP_URL, { waitUntil: 'networkidle' });

    // 1. Create a fictional math-deriv-02 problem in Core
    await page.getByTestId('mobile-nav-core').click();
    await page.getByTestId('core-chapter-select').selectOption('ch-deriv');
    await page.getByTestId('core-node-select').selectOption('math-deriv-02');
    await page
      .getByTestId('core-stem-input')
      .fill('Phase2B测试切线题：求曲线 $f(x)=x^2+2x+3$ 在点 $(1,6)$ 处的切线方程');
    await page.getByTestId('core-my-answer-input').fill('y = 4x');
    await page.getByTestId('core-correct-answer-input').fill('y = 4x + 2');
    await page.getByTestId('core-submit-btn').click();
    await page.getByTestId('core-saved-notice').waitFor({ state: 'visible' });

    // 2. Navigate to Lab and read the generated L1 variant stem (x^2 + a*x + b)
    await page.getByTestId('mobile-nav-lab').click();
    const variantStem = page.getByTestId('lab-variant-stem');
    try {
      await variantStem.waitFor({ state: 'visible', timeout: 10_000 });
    } catch (e) {
      console.error('LAB BODY TEXT:', (await page.locator('body').innerText()).slice(0, 1200));
      throw e;
    }
    const stemText = await variantStem.innerText();

    // Parse a and b from rendered stem "f(x) = x^2 + ax + b" to construct genuine equivalent expression
    // with removable discontinuity x != 1: ((k*x + c)*(x - 1))/(x - 1), where k = 2+a, c = b-1.
    // Fallback: click "查看参考解析" only if needed? No — wait to avoid viewed_full_solution=true!
    // Read k, c cleanly from stemText (KaTeX renders "x^2 + 2x + 3" or similar).
    const m = stemText.replace(/\s+/g, '').match(/x2\+(\d*)x\+(\d+)/);
    if (!m) {
      throw new Error(`Could not parse quadratic coefficients from stem: ${stemText}`);
    }
    const a = m[1] === '' ? 1 : Number(m[1]);
    const b = Number(m[2]);
    const k = 2 + a;
    const c = b - 1;
    const studentExpr = `((${k}*x + ${c})*(x - 1))/(x - 1)`;

    // 3. Wait past L1 anti-gaming threshold (8s) so positive mastery weight is visibly recorded,
    //    then submit student answer through real AiGateway -> real SymPy /grade
    await page.getByTestId('lab-answer-input').fill(studentExpr);
    await page.waitForTimeout(8500);
    await page.getByTestId('lab-grade-submit').click();

    const warningBanner = page.getByTestId('lab-domain-warning-banner');
    await warningBanner.waitFor({ state: 'visible', timeout: 10_000 });
    const warningMsg = await page.getByTestId('lab-domain-warning-message').innerText();
    const feedbackText = await page.getByTestId('lab-feedback-banner').innerText();
    const attemptRow = page.getByTestId('lab-attempt-row').first();
    const attemptRowText = await attemptRow.innerText();
    const attemptWarningVisible = await page
      .getByTestId('lab-attempt-domain-warning')
      .first()
      .isVisible();

    const overflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );

    if (overflowPx > 1) {
      throw new Error(`Mobile horizontal overflow detected: ${overflowPx}px`);
    }
    if (!warningMsg.includes('化简后定义域扩大') || !warningMsg.includes('1')) {
      throw new Error(`Unexpected domain warning message: ${warningMsg}`);
    }
    if (!attemptRowText.includes('做对') || !attemptWarningVisible) {
      throw new Error(`Attempt row did not record correct + domain warning: ${attemptRowText}`);
    }

    // Center warning card + feedback banner + attempt row cleanly above the bottom nav bar
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="lab-domain-warning-banner"]');
      if (el) {
        const rect = el.getBoundingClientRect();
        window.scrollTo({ top: window.scrollY + rect.top - 110, behavior: 'instant' });
      }
    });
    await page.waitForTimeout(200);
    const screenshotPath = join(EVIDENCE_DIR, 'C-ui-warning-mobile-390x844.png');
    await page.screenshot({ path: screenshotPath, fullPage: false });

    const trace = {
      captured_at: new Date().toISOString(),
      viewport: { width: 390, height: 844 },
      sympy_health: healthJson,
      variant_stem_text: stemText,
      submitted_student_answer: studentExpr,
      expected_linear_answer: `${k}*x + ${c}`,
      real_sympy_grade_responses: gradeResponses,
      ui_assertions: {
        domain_warning_banner_visible: true,
        domain_warning_message: warningMsg,
        feedback_banner_text: feedbackText,
        attempt_row_text: attemptRowText,
        attempt_domain_warning_chip_visible: attemptWarningVisible,
        mobile_horizontal_overflow_px: overflowPx,
      },
      screenshot: 'phase2b-evidence/C-ui-warning-mobile-390x844.png',
    };

    writeFileSync(
      join(EVIDENCE_DIR, 'C-ui-warning-trace.json'),
      JSON.stringify(trace, null, 2),
      'utf-8'
    );
    console.log('UI WARNING CAPTURE PASS:', JSON.stringify(trace.ui_assertions, null, 2));
  } finally {
    if (browser) await browser.close();
    viteProc.kill();
    sympyProc.kill();
  }
}

main().catch((err) => {
  console.error('UI WARNING CAPTURE FAILED:', err);
  process.exit(1);
});
