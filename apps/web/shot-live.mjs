// Screenshots of the LIVE Vercel site — no wallet, no transaction, read-only.
// Uses the VM's existing Chrome-for-Testing instance over CDP (port 9226),
// because Playwright's bundled Chromium cannot tunnel through this VM's
// egress proxy. Opens a FRESH tab, screenshots, closes the tab; existing
// tabs/sessions are never touched.
// Run: node apps/web/shot-live.mjs — writes docs/screenshots/*.png
import { chromium } from 'playwright';

const OUT = new URL('../../docs/screenshots/', import.meta.url).pathname;
const shots = [
  { name: 'landing-desktop-1920', url: 'https://clawback-qorechain.vercel.app/', w: 1920, h: 1080 },
  { name: 'landing-mobile-390', url: 'https://clawback-qorechain.vercel.app/', w: 390, h: 844 },
  { name: 'app-desktop-1920', url: 'https://clawback-qorechain.vercel.app/app', w: 1920, h: 1080 },
  { name: 'app-mobile-390', url: 'https://clawback-qorechain.vercel.app/app', w: 390, h: 844 },
];

const browser = await chromium.connectOverCDP('http://127.0.0.1:9226');
const context = browser.contexts()[0];
for (const s of shots) {
  const page = await context.newPage();
  await page.setViewportSize({ width: s.w, height: s.h });
  await page.goto(s.url, { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('h1', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(5000);
  await page.screenshot({ path: OUT + s.name + '.png', fullPage: true });
  console.log('saved', s.name, '| title:', await page.title());
  await page.close();
}
await browser.close();
