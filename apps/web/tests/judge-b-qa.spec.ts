// Judge B — frontend QA gate spec for Clawback (SKILL.md §10 + patterns.md §6).
// Run from apps/web once the app exists:
//   npx playwright test tests/judge-b-qa.spec.ts
// Requires the dev server up: BASE_URL env or http://127.0.0.1:5173 (Vite default).
// If the server is not up, every test fails with a connection error — that is the
// intended gate signal, not a Playwright bug. Do NOT weaken these assertions to
// make an unfinished app pass.
import { test, expect } from '@playwright/test';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5173';

function collectErrors(page: any) {
  const errors: string[] = [];
  page.on('console', (m: any) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e: any) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

test.describe('Judge B — routing', () => {
  test('/ serves the landing page, /app serves the dashboard', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(BASE + '/', { waitUntil: 'networkidle' });
    await expect(page.locator('main, [data-testid="landing"], header').first()).toBeVisible();
    await page.goto(BASE + '/app', { waitUntil: 'networkidle' });
    await expect(page.locator('main, [data-testid="dashboard"], [data-testid="app"]').first()).toBeVisible();
    expect(errors, `errors on / and /app:\n${errors.join('\n')}`).toEqual([]);
  });
});

test.describe('Judge B — reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });
  test('Lenis off, marquees static, full content readable, 0 errors', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(BASE + '/', { waitUntil: 'networkidle' });
    // Lenis must not be active under reduced motion (patterns.md §6).
    const lenisOn = await page.evaluate(
      () => document.documentElement.classList.contains('lenis')
    );
    expect(lenisOn, 'Lenis must be disabled under prefers-reduced-motion: reduce').toBe(false);
    // Marquees must be static: animation none or paused.
    const marqueeAnims = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[class*="marquee"] [class*="track"], .xx-marquee__track')).map((el) => {
        const cs = getComputedStyle(el as HTMLElement);
        return cs.animationName + '/' + cs.animationPlayState;
      })
    );
    for (const a of marqueeAnims) {
      expect(a === 'none/none' || a.endsWith('/paused') || a.startsWith('none/'), `marquee still animating: ${a}`).toBe(true);
    }
    // Full content readable: page has real height and bottom content is reachable.
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    expect(h).toBeGreaterThan(800);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(page.locator('footer').first()).toBeVisible();
    expect(errors, `errors under reduced motion:\n${errors.join('\n')}`).toEqual([]);
  });
});

test.describe('Judge B — mobile 4x CPU throttle + overflow + errors', () => {
  test('390x844, 4x throttle: FPS + long frames, zero horizontal overflow, 0 errors', async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const page = await ctx.newPage();
    const errors = collectErrors(page);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.goto(BASE + '/?nolenis', { waitUntil: 'networkidle' });
    const perf = await page.evaluate(async () => {
      const H = document.documentElement.scrollHeight - window.innerHeight;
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
          window.scrollTo(0, H * Math.min(k, 1));
          if (k < 1) requestAnimationFrame(f);
          else res();
        };
        requestAnimationFrame(f);
      });
      return { fps: Number((frames / 8).toFixed(1)), longFrames };
    });
    // Recorded, not asserted hard: report real numbers in judge-b.md.
    // Gate: long frames must stay low; scroll must not jank badly on a phone.
    console.log('JUDGE-B mobile 4x throttle:', JSON.stringify(perf));
    expect(perf.longFrames, `long frames (>50ms) in 8s throttled scroll: ${perf.longFrames}`).toBeLessThan(40);
    const overflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    expect(overflow.scrollW, `horizontal overflow at 390px: scrollWidth ${overflow.scrollW} > innerWidth ${overflow.innerW}`).toBeLessThanOrEqual(overflow.innerW);
    expect(errors, `mobile errors:\n${errors.join('\n')}`).toEqual([]);
    await ctx.close();
  });
});

test.describe('Judge B — desktop errors + CLS + targets', () => {
  test('desktop 1280x800: 0 console/page errors, CLS < 0.1', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(BASE + '/', { waitUntil: 'networkidle' });
    const cls = await page.evaluate(async () => {
      let sum = 0;
      const po = new PerformanceObserver((list) => {
        for (const e of list.getEntries() as any[]) if (!e.hadRecentInput) sum += e.value;
      });
      po.observe({ type: 'layout-shift', buffered: true });
      await new Promise((r) => setTimeout(r, 2000));
      await window.scrollTo(0, document.documentElement.scrollHeight);
      await new Promise((r) => setTimeout(r, 1000));
      po.disconnect();
      return Number(sum.toFixed(4));
    });
    console.log('JUDGE-B desktop CLS:', cls);
    expect(cls, `CLS ${cls} must be < 0.1`).toBeLessThan(0.1);
    expect(errors, `desktop errors:\n${errors.join('\n')}`).toEqual([]);
  });

  test('touch targets >= 44px (spot-check nav + primary CTAs)', async ({ page }) => {
    await page.goto(BASE + '/', { waitUntil: 'networkidle' });
    const small = await page.evaluate(() => {
      const bad: string[] = [];
      for (const el of Array.from(document.querySelectorAll('header a, header button, main a[class*="btn"], main button'))) {
        const r = (el as HTMLElement).getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && r.height < 44) {
          bad.push(`${el.tagName}.${(el as HTMLElement).className} ${Math.round(r.width)}x${Math.round(r.height)} "${(el.textContent || '').trim().slice(0, 40)}"`);
        }
      }
      return bad;
    });
    expect(small, `targets under 44px tall:\n${small.join('\n')}`).toEqual([]);
  });
});
