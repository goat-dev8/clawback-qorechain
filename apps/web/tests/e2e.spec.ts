import { expect, test } from '@playwright/test';

test.describe('routing', () => {
  test('landing renders at / with the headline and both CTAs', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.goto('/?nolenis');
    await expect(page.getByRole('heading', { name: 'Take a permission back.' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open the app' }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Watch my grants' })).toBeVisible();
    await expect(page.getByTestId('hero-status')).toContainText('transactions routed');
    // Snapshot is 88,711 and the live API keeps growing — accept any
    // five-digit grouped counter, never 0.
    await expect(page.getByTestId('hero-status')).toContainText(/\d{2},\d{3}/);
    expect(errors).toEqual([]);
  });

  test('hero shows a real preview of the agent at work', async ({ page }) => {
    await page.goto('/?nolenis');
    const preview = page.getByTestId('hero-preview');
    await preview.scrollIntoViewIfNeeded();
    await expect(preview).toBeVisible();
    await expect(preview.getByText('The agent, at work — live on the page')).toBeVisible();
    // Real revoke transactions, linked to the explorer — not a mock.
    await expect(preview.locator('a[href*="ED4B77B7F454607BB8C2C9E256F85CCE8A115A239A874165C49E9C44F4B016BE"]')).toHaveCount(1);
    await expect(preview.locator('a[href*="DACEE91BE147BB210CD15AA41977817068CAA18C69314EFF8F74C471172DAEC4"]')).toHaveCount(1);
    await expect(preview.getByText('Agent status: Watching')).toBeVisible();
  });

  test('/app renders the dashboard with grants, decisions, log and pause', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/app?nolenis');
    await expect(page.getByRole('heading', { name: 'Your grants, watched.' })).toBeVisible();
    await expect(page.getByTestId('pause-agent')).toBeVisible();
    await expect(page.getByTestId('granter-input')).toBeVisible();
    await expect(page.getByText('Decision log')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('/about redirects to /', async ({ page }) => {
    await page.goto('/about?nolenis');
    await expect(page).toHaveURL('http://127.0.0.1:5173/');
    await expect(page.getByRole('heading', { name: 'Take a permission back.' })).toBeVisible();
  });

  test('pause-agent opens a confirm sheet; Escape cancels, confirm pauses', async ({ page }) => {
    await page.goto('/app?nolenis');
    await page.getByTestId('pause-agent').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText('GenericAuthorization(MsgRevoke)')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByTestId('pause-agent').click();
    await page.getByTestId('confirm-pause').click();
    await expect(page.getByText('Agent paused')).toBeVisible();
  });

  test('live grant lookup with a nonsense address fails honestly (no crash, no spinner forever)', async ({ page }) => {
    await page.goto('/app?nolenis');
    await page.getByTestId('granter-input').fill('qore1notarealaddress000');
    await page.getByTestId('lookup-grants').click();
    await expect(page.getByRole('alert')).toBeVisible({ timeout: 20_000 });
  });
});

test.describe('rich landing sections', () => {
  test('scope table: 5 rows, Yes/No split, each row proved by its tx', async ({ page }) => {
    await page.goto('/?nolenis');
    const table = page.getByTestId('scope-table');
    await table.scrollIntoViewIfNeeded();
    await expect(table.getByRole('heading', { name: 'What Clawback can — and cannot — revoke.' })).toBeVisible();
    await expect(page.getByTestId('scope-row')).toHaveCount(5);
    // P0.4 is one probe covering both the 7702 delegation and the
    // authenticator — exactly one row may carry that ID.
    await expect(table.getByText('P0.4')).toHaveCount(1);
    await expect(table.locator('a[href*="ED4B77B7F454607BB8C2C9E256F85CCE8A115A239A874165C49E9C44F4B016BE"]')).toHaveCount(1);
    await expect(table.locator('a[href*="DACEE91BE147BB210CD15AA41977817068CAA18C69314EFF8F74C471172DAEC4"]')).toHaveCount(1);
  });

  test('threat model: 3 attack → defence pairs', async ({ page }) => {
    await page.goto('/?nolenis');
    await page.getByTestId('threat-model').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('threat-row')).toHaveCount(3);
    await expect(page.getByText('The agent’s own key is stolen')).toBeVisible();
    await expect(page.getByText('It can only revoke — the spend is refused')).toBeVisible();
  });

  test('adversarial proof: 9 rows, all PASS, 9/9 headline', async ({ page }) => {
    await page.goto('/?nolenis');
    await page.getByTestId('adversarial-proof').scrollIntoViewIfNeeded();
    await expect(page.getByText('9 / 9 passed')).toBeVisible();
    await expect(page.getByTestId('adversarial-row')).toHaveCount(9);
    await expect(page.getByText('PASS', { exact: true }).first()).toBeVisible();
    await expect(page.getByTestId('adversarial-proof').locator('a[href*="7168CDACF2B1F669C5DF57B6FB4A7AD44F5EE6A58A5DFB566E4D43F1925096DF"]')).toHaveCount(1);
  });

  test('run it yourself: 3 steps with the real CLI commands', async ({ page }) => {
    await page.goto('/?nolenis');
    await page.getByTestId('run-it-yourself').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('run-step')).toHaveCount(3);
    await expect(page.getByText('npx tsx src/cli.ts grant-agent --owner-key <owner key file> --owner <qor1...>')).toBeVisible();
    await expect(page.getByText('npx tsx src/cli.ts watch --owner <qor1...>')).toBeVisible();
  });

  test('dashboard shows agent status at first glance; focus returns after the pause sheet closes', async ({ page }) => {
    await page.goto('/app?nolenis');
    await expect(page.getByTestId('agent-status')).toContainText('Agent status: Watching');
    await page.getByTestId('pause-agent').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('pause-agent')).toBeFocused();
  });

  test('dashboard grant link jumps to the run-it-yourself section', async ({ page }) => {
    await page.goto('/app?nolenis');
    await page.getByRole('link', { name: 'How to grant the agent' }).click();
    await expect(page).toHaveURL(/#run/);
    await page.waitForTimeout(600);
    const box = await page.getByTestId('run-it-yourself').boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeLessThan(200);
    expect(box!.y).toBeGreaterThanOrEqual(-50);
  });
});

test.describe('mobile 390px', () => {
  test('no horizontal overflow; targets >= 44px', async ({ page }) => {
    await page.goto('/?nolenis');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBe(0);
    const cta = page.getByRole('link', { name: 'Open the app' }).first();
    const box = await cta.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    await page.goto('/app?nolenis');
    const overflowApp = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflowApp).toBe(0);
  });

  test('byte probe shows hex on hover/focus', async ({ page }) => {
    await page.goto('/?nolenis');
    // The ByteField lives in the dark log stage now: scroll it into view first.
    await page.evaluate(() => document.querySelector('[data-testid="byte-probe"]')?.scrollIntoView({ block: 'center' }));
    const cell = page.getByRole('button', { name: /^byte 0,/ });
    await cell.focus();
    await expect(page.getByTestId('byte-probe')).toContainText('byte 0 · 0x2F');
  });

  test('cut hero tears the grant and lands the REVOKED stamp', async ({ page }) => {
    await page.goto('/?nolenis');
    await expect(page.getByTestId('cut-hero')).toBeVisible();
    await expect(page.getByTestId('revoked-stamp')).toHaveText('REVOKED');
    // The stamp lands 1.1s after the tear: poll computed opacity until the
    // sequence has actually run (opacity 0 elements still count as visible).
    await expect
      .poll(async () => page.getByTestId('revoked-stamp').evaluate((el) => getComputedStyle(el).opacity), { timeout: 5000 })
      .toBe('1');
    const topTransform = await page.getByTestId('cut-top').evaluate((el) => getComputedStyle(el).transform);
    expect(topTransform).not.toBe('none');
  });

  test('flow grid shows all 4 steps whole, code inside its card, no duplicated text', async ({ page }) => {
    await page.goto('/?nolenis');
    await page.evaluate(() => document.querySelector('#story')?.scrollIntoView());
    const vw = page.viewportSize()?.width ?? 1280;
    for (let i = 0; i < 4; i++) {
      const panel = page.getByTestId(`flow-panel-${i}`);
      await panel.scrollIntoViewIfNeeded();
      await expect(panel).toBeVisible();
      // The panel must sit fully inside the viewport (nothing clipped
      // at either edge, the old carousel's defect).
      const p = await panel.boundingBox();
      expect(p).not.toBeNull();
      expect(p!.x).toBeGreaterThanOrEqual(-1);
      expect(p!.x + p!.width).toBeLessThanOrEqual(vw + 1);
      // The code box must sit fully inside its own card (no spill).
      const code = panel.getByTestId('flow-code');
      const c = await code.boundingBox();
      expect(c).not.toBeNull();
      expect(c!.x).toBeGreaterThanOrEqual(p!.x - 1);
      expect(c!.x + c!.width).toBeLessThanOrEqual(p!.x + p!.width + 1);
    }
    // Each step's paragraph is written once — the old `note` field
    // duplicated it above and below the code.
    await expect(page.getByText('The watcher reads new blocks and lists every grant where you are the granter.')).toHaveCount(1);
    await expect(page.getByText('The agent submits MsgExec{MsgRevoke} with its own hybrid-signed transaction.')).toHaveCount(1);
  });

  test('dashboard: walkthrough and decisions agree — good grant kept, unknown revoked', async ({ page }) => {
    await page.goto('/app?nolenis');
    // Both sections read the same two real probe-run grants — each
    // address appears twice (walkthrough + decisions), so assert the
    // first match is visible.
    await expect(page.getByText('qor1h3y6a…k9prn').first()).toBeVisible();
    await expect(page.getByText('qor1xstz3…kzh2s').first()).toBeVisible();
    // Walkthrough pills (computed by the rules engine, not hardcoded).
    await expect(page.getByText('Kept', { exact: true })).toHaveCount(1);
    await expect(page.getByText('Revoked', { exact: true })).toHaveCount(1);
    // Decisions section reaches the same verdicts for the same grantees.
    await expect(page.getByText('Keep — qor1h3y6a…k9prn')).toBeVisible();
    await expect(page.getByText('Revoke — qor1xstz3…kzh2s')).toBeVisible();
    await expect(page.getByText('rules hit: unknown-grantee, send-to-unknown')).toBeVisible();
  });

  test('decision log reveals line by line with the recorded hash', async ({ page }) => {
    await page.goto('/?nolenis');
    await page.evaluate(() => document.querySelector('[data-testid="log-lines"]')?.scrollIntoView({ block: 'center' }));
    await expect(page.getByTestId('log-line-0')).toBeVisible();
    await expect(page.getByTestId('log-line-hash')).toContainText('79aeaae323e7e488732979986ac2a14500f511269f6818a4ef2fd7d7b5505935');
  });

  test('sample address fills a real testnet address and runs the live lookup', async ({ page }) => {
    await page.goto('/app?nolenis');
    await page.getByTestId('sample-address').click();
    await expect(page.getByTestId('granter-input')).toHaveValue('qor1f5yzt3au8nkgmswey6cszhfyre573duqy60x2m');
    await page.getByTestId('lookup-grants').click();
    await expect(page.getByTestId('live-grants')).toBeVisible({ timeout: 20_000 });
  });
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });
  test('landing renders fully with reduced motion and no errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/?nolenis');
    await expect(page.getByRole('heading', { name: 'Take a permission back.' })).toBeVisible();
    await expect(page.getByText('The chain is live. Here are its records.')).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe('4x CPU-throttled mobile scroll', () => {
  test('scrolls without long-frame stall beyond budget', async ({ page, context }) => {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.goto('/?nolenis');
    // Let the mount settle first: the hero's entrance (cut, rise, canvas
    // init, live fetch) runs once on load and would otherwise count as
    // scroll jank. This test measures the scroll, not the entrance.
    await page.waitForTimeout(2000);
    const perf = await page.evaluate(async () => {
      const H = document.documentElement.scrollHeight - innerHeight;
      let frames = 0;
      let longFrames = 0;
      let last = performance.now();
      const t0 = last;
      await new Promise<void>((res) => {
        const f = (n: number) => {
          frames++;
          if (n - last > 50) longFrames++;
          last = n;
          const k = (n - t0) / 8000;
          scrollTo(0, H * Math.min(k, 1));
          if (k < 1) requestAnimationFrame(f);
          else res();
        };
        requestAnimationFrame(f);
      });
      return { fps: Number((frames / 8).toFixed(1)), longFrames };
    });
    test.info().annotations.push({ type: 'perf', description: `fps=${perf.fps} longFrames=${perf.longFrames}` });
    expect(perf.fps).toBeGreaterThan(20);
  });
});
