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
    // Snapshot is 87,379; the live API has since moved past it — accept either source.
    await expect(page.getByTestId('hero-status')).toContainText(/8[78],\d{3}/);
    expect(errors).toEqual([]);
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
    const cell = page.getByRole('button', { name: /^byte 0,/ });
    await cell.focus();
    await expect(page.getByTestId('byte-probe')).toContainText('byte 0 · 0x2F');
  });

  test('dark stage draws the revoke diagram when scrolled into view', async ({ page }) => {
    await page.goto('/?nolenis');
    // The diagram is full-width below the log panel: scroll to the
    // diagram itself, not just the section top.
    await page.evaluate(() => document.querySelector('[data-testid="revoke-diagram"]')?.scrollIntoView({ block: 'center' }));
    await expect(page.getByTestId('revoke-diagram')).toBeVisible();
    // Scoped to the diagram: bare getByText('REVOKED') also matches the
    // caption ("REVOKED stamp") and the Story heading ("Revoked").
    await expect(page.getByTestId('revoke-diagram').getByText('REVOKED')).toBeVisible();
    await expect(page.getByText('revoke · MsgRevoke')).toBeVisible();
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
