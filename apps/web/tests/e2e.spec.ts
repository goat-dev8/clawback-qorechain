import { expect, test, type Page } from '@playwright/test';

/** Fake QoreX for tests: EIP-6963 announcement + window.qorex.evm +
 * native lane. The native address is the stub owner
 * qor1f5yzt3au8nkgmswey6cszhfyre573duqy60x2m. */
async function stubQorex(page: Page) {
  await page.addInitScript(() => {
    const provider = {
      request: async ({ method }: { method: string }) => {
        if (method === 'eth_requestAccounts') return ['0xAbC1230000000000000000000000000000000001'];
        if (method === 'eth_chainId') return '0x2648';
        return null;
      },
    };
    (window as unknown as { qorex: unknown }).qorex = {
      evm: provider,
      native: {
        enable: async () => undefined,
        getKey: async () => ({ bech32Address: 'qor1f5yzt3au8nkgmswey6cszhfyre573duqy60x2m', algo: 'secp256k1' }),
      },
    };
    window.addEventListener('eip6963:requestProvider', () => {
      window.dispatchEvent(
        new CustomEvent('eip6963:announceProvider', {
          detail: { info: { uuid: 'qorex-stub', name: 'QoreX', icon: '', rdns: 'network.qore.qorex' }, provider },
        }),
      );
    });
  });
}

/** Open a dashboard tab by its accessible name. */
async function openTab(page: Page, name: string) {
  await page.getByRole('tab', { name }).click();
}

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
    await expect(preview.getByText('The agent, at work — a recorded run')).toBeVisible();
    // Real revoke transactions, linked to the explorer — not a mock.
    await expect(preview.locator('a[href*="ED4B77B7F454607BB8C2C9E256F85CCE8A115A239A874165C49E9C44F4B016BE"]')).toHaveCount(1);
    await expect(preview.locator('a[href*="DACEE91BE147BB210CD15AA41977817068CAA18C69314EFF8F74C471172DAEC4"]')).toHaveCount(1);
    await expect(preview.getByText('Agent: revoke-only')).toBeVisible();
  });

  test('/app renders the tabbed dashboard: overview proof, grants, log and pause', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/app?nolenis');
    await expect(page.getByRole('heading', { name: 'Your grants, checked live.' })).toBeVisible();
    await expect(page.getByTestId('pause-agent')).toBeVisible();
    // Default tab is Overview: the proof band is visible, the other
    // flows are one tap away — not stacked below in a long scroll.
    await expect(page.getByTestId('proof-band')).toBeVisible();
    await expect(page.getByTestId('install-agent')).toHaveCount(0);
    await openTab(page, 'Grants');
    await expect(page.getByTestId('granter-input')).toBeVisible();
    await openTab(page, 'Proof log');
    await expect(page.getByText('Decision log')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('/about redirects to /', async ({ page }) => {
    await page.goto('/about?nolenis');
    await expect(page).toHaveURL('http://127.0.0.1:5173/');
    await expect(page.getByRole('heading', { name: 'Take a permission back.' })).toBeVisible();
  });

  test('pause-agent opens a confirm sheet; Escape cancels, and without QoreX it asks to connect', async ({ page }) => {
    await page.goto('/app?nolenis');
    await page.getByTestId('pause-agent').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText('GenericAuthorization(MsgRevoke)')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByTestId('pause-agent').click();
    await expect(page.getByTestId('pause-connect-wallet')).toBeVisible();
    await expect(page.getByText('QoreX is not connected')).toBeVisible();
  });

  test('pause-agent with stubbed QoreX signs the pause and verifies the grant is gone', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      const provider = {
        request: async ({ method }: { method: string }) => {
          if (method === 'eth_requestAccounts') return ['0xAbC1230000000000000000000000000000000001'];
          if (method === 'eth_chainId') return '0x2648';
          return null;
        },
      };
      (window as unknown as { qorex: unknown }).qorex = {
        evm: provider,
        native: {
          enable: async () => undefined,
          getKey: async () => ({ bech32Address: 'qor1f5yzt3au8nkgmswey6cszhfyre573duqy60x2m', algo: 'secp256k1' }),
          signAndBroadcast: async () => ({ txHash: 'AB12CD34EF56', code: 0, height: 10941003 }),
        },
      };
      window.addEventListener('eip6963:requestProvider', () => {
        window.dispatchEvent(
          new CustomEvent('eip6963:announceProvider', {
            detail: { info: { uuid: 'qorex-stub', name: 'QoreX', icon: '', rdns: 'network.qore.qorex' }, provider },
          }),
        );
      });
    });
    // No grants left for the owner after the pause: the agent grant is gone.
    await page.route('**/api/qore/cosmos/authz/**', (route) =>
      route.fulfill({ json: { grants: [] } }),
    );
    await page.route('**/api/qore/cosmos/feegrant/**', (route) =>
      route.fulfill({ json: { allowances: [] } }),
    );
    await page.route('**/api/qore/qorechain/ai/v1/stats', (route) =>
      route.fulfill({ json: { stats: { txs_routed: '88711', txs_flagged: '848', txs_rejected: '0', anomalies_detected: '0', contracts_scored: '0' } } }),
    );
    await page.goto('/app?nolenis');
    await openTab(page, 'Install the agent');
    await page.getByTestId('connect-wallet').click();
    await expect(page.getByTestId('wallet-connected')).toBeVisible({ timeout: 10_000 });
    await openTab(page, 'Overview');
    await page.getByTestId('pause-agent').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByTestId('pause-agent-address').fill('qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9');
    await page.getByTestId('confirm-pause').click();
    await openTab(page, 'Overview');
    await expect(page.getByTestId('paused-banner')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('paused-banner')).toContainText('AB12CD34');
    await expect(page.getByTestId('paused-banner')).toContainText('Verified live');
    await expect(page.getByTestId('agent-status')).toContainText('Paused');
    expect(errors).toEqual([]);
  });

  test('live grant lookup with a nonsense address fails honestly (no crash, no spinner forever)', async ({ page }) => {
    await page.goto('/app?nolenis');
    await openTab(page, 'Grants');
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
    await expect(page.getByTestId('agent-status')).toContainText('Agent status: Not watching this address');
    await page.getByTestId('pause-agent').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('pause-agent')).toBeFocused();
  });

  test('dashboard install link jumps to the Protect me section', async ({ page }) => {
    await page.goto('/app?nolenis');
    await page.getByRole('link', { name: 'Protect me — install the agent' }).click();
    await expect(page).toHaveURL(/#install-agent/);
    await expect(page.getByTestId('install-agent')).toBeVisible();
    await expect(page.getByTestId('install-live-verified')).toContainText('LIVE');
    await expect(page.getByTestId('install-live-verified')).toContainText('2027-01-15T20:04:53.442Z');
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

  test('verify section fits the viewport at 390px (D-A4)', async ({ page }) => {
    // Regression: #verify is a grid whose second column holds the CLI-receipt
    // PRE (1440px longest line). With an implicit `auto` track the grid sized
    // to max-content, the text column laid out 1480px wide, and body
    // overflow-x:hidden clipped every paragraph mid-word at the viewport edge
    // — while documentElement.scrollWidth stayed 0, so the page-level check
    // above never caught it. Assert element-level: no text may extend past
    // the viewport, and the PRE must scroll internally instead.
    await page.goto('/?nolenis');
    await page.evaluate(() => document.querySelector('#verify')?.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(800);
    const m = await page.evaluate(() => {
      const vw = window.innerWidth;
      const sec = document.querySelector('#verify');
      const h2 = sec?.querySelector('h2');
      const ps = [...(sec?.querySelectorAll('p') ?? [])];
      const pre = sec?.querySelector('pre');
      return {
        vw,
        secW: Math.round(sec?.getBoundingClientRect().width ?? 0),
        h2Right: Math.round(h2?.getBoundingClientRect().right ?? 0),
        pRightMax: Math.round(Math.max(...ps.map((p) => p.getBoundingClientRect().right))),
        preClientW: pre?.clientWidth ?? 0,
        preScrollW: pre?.scrollWidth ?? 0,
      };
    });
    expect(m.secW).toBeLessThanOrEqual(m.vw);
    expect(m.h2Right).toBeLessThanOrEqual(m.vw);
    expect(m.pRightMax).toBeLessThanOrEqual(m.vw);
    expect(m.preClientW).toBeLessThanOrEqual(m.vw);
    expect(m.preScrollW).toBeGreaterThan(m.preClientW);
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
    await openTab(page, 'Grants');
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
    await openTab(page, 'Grants');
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

test.describe('wallet connect', () => {
  test('connect button is visible; with no wallet it fails honestly, no crash', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/app?nolenis');
    await openTab(page, 'Install the agent');
    await expect(page.getByTestId('connect-wallet')).toBeVisible();
    await expect(page.getByTestId('install-live-verified')).toContainText('LIVE');
    await expect(page.getByTestId('install-live-verified')).toContainText('2027-01-15T20:04:53.442Z');
    await expect(page.getByTestId('install-agent')).toContainText('Protect me');
    await page.getByTestId('connect-wallet').click();
    await expect(page.getByTestId('wallet-error')).toContainText('No wallet detected', { timeout: 10_000 });
    expect(errors).toEqual([]);
  });

  test('stubbed QoreX connects via EIP-6963 and shows live grants with verdicts', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // Fake QoreX: EIP-6963 announcement + window.qorex.evm + native lane.
    await page.addInitScript(() => {
      const provider = {
        request: async ({ method }: { method: string }) => {
          if (method === 'eth_requestAccounts') return ['0xAbC1230000000000000000000000000000000001'];
          if (method === 'eth_chainId') return '0x2648';
          return null;
        },
      };
      (window as unknown as { qorex: unknown }).qorex = {
        evm: provider,
        native: {
          enable: async () => undefined,
          getKey: async () => ({ bech32Address: 'qor1f5yzt3au8nkgmswey6cszhfyre573duqy60x2m', algo: 'secp256k1' }),
        },
      };
      window.addEventListener('eip6963:requestProvider', () => {
        window.dispatchEvent(
          new CustomEvent('eip6963:announceProvider', {
            detail: { info: { uuid: 'qorex-stub', name: 'QoreX', icon: '', rdns: 'network.qore.qorex' }, provider },
          }),
        );
      });
    });
    // Mock the chain reads (same proxy paths the app uses) so the test
    // does not depend on the live API.
    await page.route('**/api/qore/cosmos/authz/**', (route) =>
      route.fulfill({
        json: {
          grants: [
            {
              granter: 'qor1f5yzt3au8nkgmswey6cszhfyre573duqy60x2m',
              grantee: 'qor1h3y6anqt9ptsft95xeuvluqvdy7909f4lk9prn',
              authorization: { '@type': '/cosmos.bank.v1beta1.SendAuthorization', spend_limit: [{ denom: 'uqor', amount: '50000' }] },
            },
          ],
        },
      }),
    );
    await page.route('**/api/qore/cosmos/feegrant/**', (route) =>
      route.fulfill({
        json: {
          allowances: [
            {
              granter: 'qor1f5yzt3au8nkgmswey6cszhfyre573duqy60x2m',
              grantee: 'qor1h3y6anqt9ptsft95xeuvluqvdy7909f4lk9prn',
              allowance: { '@type': '/cosmos.feegrant.v1beta1.BasicAllowance', spend_limit: [{ denom: 'uqor', amount: '1000000' }] },
            },
          ],
        },
      }),
    );
    await page.route('**/api/qore/qorechain/ai/v1/stats', (route) =>
      route.fulfill({ json: { stats: { txs_routed: '88711', txs_flagged: '848', txs_rejected: '0', anomalies_detected: '0', contracts_scored: '0' } } }),
    );
    await page.goto('/app?nolenis');
    await openTab(page, 'Install the agent');
    await page.getByTestId('connect-wallet').click();
    const connected = page.getByTestId('wallet-connected');
    await expect(connected).toBeVisible({ timeout: 10_000 });
    await expect(connected).toContainText('0xAbC1230000000000000000000000000000000001');
    await expect(connected).toContainText('qor1f5yzt3au8nkgmswey6cszhfyre573duqy60x2m');
    await expect(connected).toContainText('QoreX via EIP-6963');
    await expect(connected).toContainText('Diana testnet (EVM 9800)');
    const grants = page.getByTestId('connected-grants');
    await expect(grants).toContainText('1 live authz grant', { timeout: 10_000 });
    await expect(grants).toContainText('1 live feegrant');
    // FactRow renders the verdict chip after the detail text, so the
    // label and the chip are not adjacent: assert each in place.
    await expect(grants).toContainText('rules hit: unknown-grantee, send-to-unknown');
    // Feegrants are revocable by the watcher since W-1 (29 Nov 2026
    // evening): proven live C184A33E… height 10986637, code 0 —
    // Dashboard copy updated in 5877327; the pre-W-1 "gated / on hold"
    // copy this test asserted is stale since that commit.
    await expect(grants).toContainText('Revocable by the watcher — proven live 29 Nov 2026');
    await expect(grants).toContainText('Revocable');
    await expect(grants).toContainText('The watcher revokes feegrant allowances that break the rules');
    await expect(grants).toContainText('0.05 QOR');
    await expect(grants).toContainText('1 QOR');
    await page.getByTestId('disconnect-wallet').click();
    await expect(page.getByTestId('connect-wallet')).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe('install (Protect me) + live lab', () => {
  const AGENT = 'qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l';
  const OWNER = 'qor1f5yzt3au8nkgmswey6cszhfyre573duqy60x2m';
  const STRANGER = 'qor1lwde06upms3923ldzcurtt5ex2xujg6kcpl55l';

  test('install section is verified live; without QoreX it asks to connect', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/app?nolenis');
    await openTab(page, 'Install the agent');
    const install = page.getByTestId('install-agent');
    await expect(page.getByTestId('install-live-verified')).toContainText('LIVE');
    await expect(page.getByTestId('install-live-verified')).toContainText('2027-01-15T20:04:53.442Z');
    await expect(install).toContainText('GenericAuthorization');
    await expect(install).toContainText('can never spend');
    await expect(install).toContainText('No feegrant is granted here');
    await expect(page.getByTestId('install-agent-address')).toHaveValue(AGENT);
    await expect(page.getByTestId('install-connect-wallet')).toBeVisible();
    await expect(page.getByTestId('protect-me')).toHaveCount(0);
    await page.getByTestId('install-connect-wallet').click();
    await expect(page.getByTestId('wallet-error')).toContainText('No wallet detected', { timeout: 10_000 });
    expect(errors).toEqual([]);
  });

  test('live lab renders the TEAM stranger and asks to connect first', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/app?nolenis');
    await openTab(page, 'Live lab');
    const lab = page.getByTestId('live-lab');
    await expect(page.getByTestId('lab-live-verified')).toContainText('LIVE');
    await expect(page.getByTestId('lab-live-verified')).toContainText('2027-01-15T20:04:53.442Z');
    await expect(lab).toContainText('TEAM stranger');
    await expect(lab).toContainText(STRANGER);
    await expect(lab).toContainText('0.05 QOR');
    await expect(page.getByTestId('lab-connect-wallet')).toBeVisible();
    await page.getByTestId('lab-connect-wallet').click();
    await openTab(page, 'Install the agent');
    await expect(page.getByTestId('wallet-error')).toContainText('No wallet detected', { timeout: 10_000 });
    expect(errors).toEqual([]);
  });

  test('lab spend verification accepts a refusal bound to this lab grant', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await stubQorex(page);
    await page.route('**/api/qore/cosmos/authz/**', (route) =>
      route.fulfill({ json: { grants: [] } }),
    );
    await page.route('**/api/qore/cosmos/feegrant/**', (route) =>
      route.fulfill({ json: { allowances: [] } }),
    );
    // A refusal bound to THIS lab grant: the TEAM stranger executing
    // a MsgSend from the owner's account, within the lab limit, and
    // the chain's raw log naming the same granter/grantee/msgType.
    await page.route('**/api/qore/cosmos/tx/v1beta1/txs/SPENDHASH', (route) =>
      route.fulfill({
        json: {
          tx: {
            body: {
              memo: '',
              messages: [
                {
                  '@type': '/cosmos.authz.v1beta1.MsgExec',
                  grantee: STRANGER,
                  msgs: [
                    {
                      '@type': '/cosmos.bank.v1beta1.MsgSend',
                      from_address: OWNER,
                      to_address: 'qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw',
                      amount: [{ denom: 'uqor', amount: '10000' }],
                    },
                  ],
                },
              ],
            },
          },
          tx_response: {
            txhash: 'SPENDHASH',
            code: 2,
            height: '10945938',
            raw_log: `failed to get grant with given granter: ${OWNER}, grantee: ${STRANGER} & msgType: /cosmos.bank.v1beta1.MsgSend : authorization not found`,
          },
        },
      }),
    );
    await page.goto('/app?nolenis');
    await openTab(page, 'Live lab');
    await page.getByTestId('lab-connect-wallet').click();
    await openTab(page, 'Install the agent');
    await expect(page.getByTestId('wallet-connected')).toBeVisible({ timeout: 10_000 });
    await openTab(page, 'Live lab');
    await page.getByTestId('lab-spend-tx').fill('SPENDHASH');
    await page.getByTestId('lab-verify-refusal').click();
    await expect(page.getByTestId('lab-spend-refused')).toContainText('Refused on chain', { timeout: 10_000 });
    await expect(page.getByTestId('lab-spend-refused')).toContainText('authorization not found');
    expect(errors).toEqual([]);
  });

  test('lab spend verification rejects a historical refusal from another owner', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await stubQorex(page);
    await page.route('**/api/qore/cosmos/authz/**', (route) =>
      route.fulfill({ json: { grants: [] } }),
    );
    await page.route('**/api/qore/cosmos/feegrant/**', (route) =>
      route.fulfill({ json: { allowances: [] } }),
    );
    // Code 2, "authorization not found" — but for a different owner
    // and stranger. The old check accepted this; the bound check must not.
    const otherOwner = 'qor1otherowner000000000000000000000000000000';
    const otherStranger = 'qor1otherstranger00000000000000000000000000';
    await page.route('**/api/qore/cosmos/tx/v1beta1/txs/OLDHASH', (route) =>
      route.fulfill({
        json: {
          tx: {
            body: {
              memo: '',
              messages: [
                {
                  '@type': '/cosmos.authz.v1beta1.MsgExec',
                  grantee: otherStranger,
                  msgs: [
                    {
                      '@type': '/cosmos.bank.v1beta1.MsgSend',
                      from_address: otherOwner,
                      to_address: 'qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw',
                      amount: [{ denom: 'uqor', amount: '10000' }],
                    },
                  ],
                },
              ],
            },
          },
          tx_response: {
            txhash: 'OLDHASH',
            code: 2,
            height: '10945938',
            raw_log: `failed to get grant with given granter: ${otherOwner}, grantee: ${otherStranger} & msgType: /cosmos.bank.v1beta1.MsgSend : authorization not found`,
          },
        },
      }),
    );
    await page.goto('/app?nolenis');
    await openTab(page, 'Live lab');
    await page.getByTestId('lab-connect-wallet').click();
    await openTab(page, 'Install the agent');
    await expect(page.getByTestId('wallet-connected')).toBeVisible({ timeout: 10_000 });
    await openTab(page, 'Live lab');
    await page.getByTestId('lab-spend-tx').fill('OLDHASH');
    await page.getByTestId('lab-verify-refusal').click();
    await expect(page.getByTestId('lab-spend-error')).toContainText(/not the lab stranger|different grant/, { timeout: 10_000 });
    await expect(page.getByTestId('lab-spend-refused')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('stubbed QoreX installs the agent and verifies the grant live; downgraded shield warns', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // The §8b test owner granted the ROTATED agent both halves (re-grant
    // 30 Nov 2026, MsgRevoke exp 2026-12-07T07:01:16Z). The Round-1 owner
    // granted only the retired agent, never the new one — so 'already
    // installed' correctly never shows for them; the fixture must be
    // the owner who actually granted the current agent.
    const CURRENT_OWNER = 'qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6';
    await page.addInitScript(() => {
      const provider = {
        request: async ({ method }: { method: string }) => {
          if (method === 'eth_requestAccounts') return ['0xAbC1230000000000000000000000000000000001'];
          if (method === 'eth_chainId') return '0x2648';
          return null;
        },
      };
      (window as unknown as { qorex: unknown }).qorex = {
        evm: provider,
        native: {
          enable: async () => undefined,
          getKey: async () => ({ bech32Address: 'qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6', algo: 'secp256k1' }),
          signAndBroadcast: async () => ({ txHash: 'INSTALLHASH1234', code: 0, height: 10950000, shield: 'downgraded' }),
        },
      };
      window.addEventListener('eip6963:requestProvider', () => {
        window.dispatchEvent(
          new CustomEvent('eip6963:announceProvider', {
            detail: { info: { uuid: 'qorex-stub', name: 'QoreX', icon: '', rdns: 'network.qore.qorex' }, provider },
          }),
        );
      });
    });
    // The agent grant is live for this owner, so verification passes.
    await page.route('**/api/qore/cosmos/authz/**', (route) =>
      route.fulfill({
        json: {
          grants: [
            {
              granter: CURRENT_OWNER,
              grantee: AGENT,
              authorization: { '@type': '/cosmos.authz.v1beta1.GenericAuthorization', msg: '/cosmos.authz.v1beta1.MsgRevoke' },
              expiration: '2026-12-07T07:01:16Z',
            },
          ],
        },
      }),
    );
    await page.route('**/api/qore/cosmos/feegrant/**', (route) =>
      route.fulfill({ json: { allowances: [] } }),
    );
    await page.route('**/api/qore/qorechain/ai/v1/stats', (route) =>
      route.fulfill({ json: { stats: { txs_routed: '88711', txs_flagged: '848', txs_rejected: '0', anomalies_detected: '0', contracts_scored: '0' } } }),
    );
    await page.goto('/app?nolenis');
    await openTab(page, 'Install the agent');
    await page.getByTestId('connect-wallet').click();
    await expect(page.getByTestId('wallet-connected')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('install-already')).toContainText('already installed');
    await page.getByTestId('protect-me').click();
    const done = page.getByTestId('install-done');
    await expect(done).toBeVisible({ timeout: 10_000 });
    await expect(done).toContainText('INSTALLH');
    await expect(done).toContainText('downgraded');
    // Downgraded is a real state, not success: the warning must show.
    await expect(done).toContainText('not PQ-shielded');
    await expect(done).toContainText('Verified live');
    expect(errors).toEqual([]);
  });
});

test.describe('read-only browser identity', () => {
  test('create shows the seed once, reload locks it, unlock restores the addresses', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/qore/cosmos/authz/**', (route) => route.fulfill({ json: { grants: [] } }));
    await page.route('**/api/qore/cosmos/feegrant/**', (route) => route.fulfill({ json: { allowances: [] } }));
    await page.route('**/api/qore/qorechain/ai/v1/stats', (route) =>
      route.fulfill({ json: { stats: { txs_routed: '88711', txs_flagged: '848', txs_rejected: '0', anomalies_detected: '0', contracts_scored: '0' } } }),
    );
    await page.goto('/app?nolenis');
    await openTab(page, 'Install the agent');
    await expect(page.getByTestId('browser-identity')).toContainText('read-only');
    await expect(page.getByTestId('browser-identity')).toContainText('cannot pause');
    await page.getByTestId('identity-password').fill('correct horse battery staple');
    await page.getByTestId('identity-password-confirm').fill('correct horse battery staple');
    await page.getByTestId('create-identity').click();
    const seed = page.getByTestId('identity-seed');
    await expect(seed).toBeVisible({ timeout: 10_000 });
    const words = (await seed.textContent())?.trim().split(/\s+/) ?? [];
    expect(words).toHaveLength(12);
    await expect(page.getByTestId('browser-identity')).toContainText('shown once');
    const connected = page.getByTestId('identity-connected');
    await expect(connected).toContainText(/qor1[0-9a-z]{38}/);
    await expect(connected).toContainText(/0x[0-9a-fA-F]{40}/);
    await page.getByTestId('hide-seed').click();
    await expect(seed).toHaveCount(0);
    await expect(connected).toBeVisible();

    await page.reload();
    await openTab(page, 'Install the agent');
    await expect(page.getByTestId('unlock-identity')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('identity-unlock-password').fill('wrong password');
    await page.getByTestId('unlock-identity').click();
    await expect(page.getByTestId('browser-identity')).toContainText('Wrong password');
    await page.getByTestId('identity-unlock-password').fill('correct horse battery staple');
    await page.getByTestId('unlock-identity').click();
    await expect(page.getByTestId('identity-connected')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('identity-connected')).toContainText(/qor1[0-9a-z]{38}/);
    expect(errors).toEqual([]);
  });
});

test.describe('auto-reconnect', () => {
  test('a previous QoreX connection resumes on load without a click or prompt', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('clawback.wallet.reconnect.v1', JSON.stringify({ source: 'eip6963' }));
      const provider = {
        request: async ({ method }: { method: string }) => {
          if (method === 'eth_accounts') return ['0xAbC1230000000000000000000000000000000001'];
          if (method === 'eth_requestAccounts') throw new Error('must not prompt on reconnect');
          if (method === 'eth_chainId') return '0x2648';
          return null;
        },
      };
      (window as unknown as { qorex: unknown }).qorex = {
        evm: provider,
        native: {
          enable: async () => {
            throw new Error('must not enable on reconnect');
          },
          getKey: async () => ({ bech32Address: 'qor1f5yzt3au8nkgmswey6cszhfyre573duqy60x2m', algo: 'secp256k1' }),
        },
      };
      window.addEventListener('eip6963:requestProvider', () => {
        window.dispatchEvent(
          new CustomEvent('eip6963:announceProvider', {
            detail: { info: { uuid: 'qorex-stub', name: 'QoreX', icon: '', rdns: 'network.qore.qorex' }, provider },
          }),
        );
      });
    });
    await page.route('**/api/qore/cosmos/authz/**', (route) => route.fulfill({ json: { grants: [] } }));
    await page.route('**/api/qore/cosmos/feegrant/**', (route) => route.fulfill({ json: { allowances: [] } }));
    await page.route('**/api/qore/qorechain/ai/v1/stats', (route) =>
      route.fulfill({ json: { stats: { txs_routed: '88711', txs_flagged: '848', txs_rejected: '0', anomalies_detected: '0', contracts_scored: '0' } } }),
    );
    await page.goto('/app?nolenis');
    await openTab(page, 'Install the agent');
    await expect(page.getByTestId('wallet-connected')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('wallet-connected')).toContainText('qor1f5yzt3au8nkgmswey6cszhfyre573duqy60x2m');
    expect(errors).toEqual([]);
  });
});

test.describe('dashboard tabs', () => {
  test('five tabs; Overview is default with the proof band and at least 4 tx chips, install hidden', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/app?nolenis');
    const tabs = page.getByRole('tab');
    await expect(tabs).toHaveCount(5);
    await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: 'Install the agent' })).toHaveAttribute('aria-selected', 'false');
    await expect(page.getByTestId('proof-band')).toBeVisible();
    // The proof band grows as the watcher revokes: 4 chips at last count
    // (a hardcoded 3 went stale when the rotation revoke chip landed).
    // A floor, not an exact count — a 5th revoke must not redden the gate.
    expect(await page.getByTestId('tx-chip').count()).toBeGreaterThanOrEqual(4);
    await expect(page.getByTestId('install-agent')).toHaveCount(0);
    await expect(page.getByTestId('live-lab')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('clicking a tab shows only its flow and updates the URL hash', async ({ page }) => {
    await page.goto('/app?nolenis');
    await openTab(page, 'Install the agent');
    await expect(page).toHaveURL(/#install-agent/);
    await expect(page.getByTestId('install-agent')).toBeVisible();
    await expect(page.getByTestId('connect-wallet')).toBeVisible();
    await expect(page.getByTestId('proof-band')).toHaveCount(0);
    await openTab(page, 'Live lab');
    await expect(page).toHaveURL(/#live-lab/);
    await expect(page.getByTestId('live-lab')).toBeVisible();
    await expect(page.getByTestId('install-agent')).toHaveCount(0);
    await openTab(page, 'Grants');
    await expect(page).toHaveURL(/#grants/);
    await expect(page.getByTestId('granter-input')).toBeVisible();
    await openTab(page, 'Proof log');
    await expect(page).toHaveURL(/#proof-log/);
    await expect(page.getByTestId('decision-log-contract')).toBeVisible();
    await openTab(page, 'Overview');
    await expect(page).toHaveURL(/#overview/);
    await expect(page.getByTestId('proof-band')).toBeVisible();
  });

  test('every deep link opens its tab on a fresh load — #install-agent lands on the install flow', async ({ page }) => {
    await page.goto('/app?nolenis#install-agent');
    await expect(page.getByRole('tab', { name: 'Install the agent' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('install-agent')).toBeVisible();
    await expect(page.getByTestId('connect-wallet')).toBeVisible();
    // The tab bar is stuck to the top of the viewport: the deep link
    // lands on the install flow, not the top of a long page.
    const box = await page.getByTestId('dashboard-tabs').boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeLessThanOrEqual(2);
    await page.goto('/app?nolenis#live-lab');
    await expect(page.getByTestId('live-lab')).toBeVisible();
    await page.goto('/app?nolenis#grants');
    await expect(page.getByTestId('granter-input')).toBeVisible();
    await page.goto('/app?nolenis#proof-log');
    await expect(page.getByTestId('decision-log-contract')).toBeVisible();
    await page.goto('/app?nolenis#overview');
    await expect(page.getByTestId('proof-band')).toBeVisible();
    // An unknown hash falls back to Overview instead of a blank page.
    await page.goto('/app?nolenis#nope');
    await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('proof-band')).toBeVisible();
  });

  test('back and forward move between tabs', async ({ page }) => {
    await page.goto('/app?nolenis#install-agent');
    await expect(page.getByTestId('install-agent')).toBeVisible();
    await openTab(page, 'Live lab');
    await expect(page.getByTestId('live-lab')).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId('install-agent')).toBeVisible();
    await expect(page).toHaveURL(/#install-agent/);
    await page.goForward();
    await expect(page.getByTestId('live-lab')).toBeVisible();
    await expect(page).toHaveURL(/#live-lab/);
  });

  test('keyboard: ArrowRight moves to the next tab, ArrowLeft back', async ({ page }) => {
    await page.goto('/app?nolenis');
    await page.getByRole('tab', { name: 'Overview' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Install the agent' })).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/#install-agent/);
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('End');
    await expect(page.getByRole('tab', { name: 'Proof log' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Home');
    await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  });

  test('the selected tab stays fully visible in the scrollable tab bar', async ({ page }) => {
    await page.goto('/app?nolenis');
    // Scroll the bar right by opening the last tab, then deep-link back
    // to Install (same-document navigation — the bar keeps its scroll).
    await openTab(page, 'Proof log');
    await page.goto('/app?nolenis#install-agent');
    await expect(page.getByRole('tab', { name: 'Install the agent' })).toHaveAttribute('aria-selected', 'true');
    const box = await page.getByRole('tab', { name: 'Install the agent' }).boundingBox();
    const vw = page.viewportSize()?.width ?? 1280;
    expect(box).not.toBeNull();
    // ±1px tolerance: the scroll lands on a sub-pixel boundary.
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(vw + 1);
  });

  test('no horizontal overflow on any tab', async ({ page }) => {
    await page.goto('/app?nolenis');
    for (const name of ['Overview', 'Install the agent', 'Live lab', 'Grants', 'Proof log']) {
      await openTab(page, name);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBe(0);
    }
  });
});
