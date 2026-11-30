// Screenshots of the LIVE Vercel site — no wallet, no transaction, read-only.
// Uses the VM's existing Chrome-for-Testing instance over CDP (port 9226),
// because Playwright's bundled Chromium cannot tunnel through this VM's
// egress proxy. Opens a FRESH tab per shot, screenshots, closes the tab;
// existing tabs/sessions are never touched.
//
// Tiles, not full pages: viewport 1440x900, fullPage FALSE — one real
// screen per tile, tightly cropped, each with one short caption in the
// README (see README § Screenshots). No mobile shots in the README.
// Run: node apps/web/shot-live.mjs — writes docs/screenshots/tile-*.png,
// then convert to WebP (<180 KB each), cropping the proof-log tile 14px
// off the top to drop the half-cut header sliver:
//   python3 -c "
//   from PIL import Image
//   jobs = [('tile-hero-raw','tile-hero',None),('tile-proofband-raw','tile-proof',None),
//           ('tile-install-raw','tile-install',None),('tile-livelab-raw','tile-livelab',None),
//           ('tile-prooflog-raw','tile-prooflog',(0,14,1440,900))]
//   for s,d,b in jobs:
//       im = Image.open(s+'.png')
//       if b: im = im.crop(b)
//       im.save(d+'.webp','WEBP',quality=82,method=6)"
// then delete the *-raw.png files.
// If the browser fails with ERR_TUNNEL_CONNECTION_FAILED, the :9226
// instance was relaunched without its proxy flag — see
// ~/workspace/chrome-machine/scripts/relaunch-qx-real.sh (do NOT restart
// the shared real-wallet browser yourself while other agents hold tabs).
import { chromium } from 'playwright';

const OUT = new URL('../../docs/screenshots/', import.meta.url).pathname;
const BASE = 'https://clawback-qorechain.vercel.app';

const browser = await chromium.connectOverCDP('http://127.0.0.1:9226');
const context = browser.contexts()[0];

async function shot(name, url, waitFor, element) {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  if (waitFor) await page.waitForSelector(waitFor, { timeout: 30000 }).catch(() => console.log(name, 'waitFor missed:', waitFor));
  await page.waitForTimeout(4500);
  if (element) {
    await page.locator(element).scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    await page.locator(element).screenshot({ path: OUT + name + '.png' });
  } else {
    await page.screenshot({ path: OUT + name + '.png', fullPage: false });
  }
  console.log('saved', name, '| title:', await page.title());
  await page.close();
}

await shot('tile-hero-raw', BASE + '/', 'h1');
await shot('tile-proofband-raw', BASE + '/app#overview', '[data-testid="proof-band"]', '[data-testid="proof-band"]');
await shot('tile-install-raw', BASE + '/app#install-agent', '[data-testid="panel-install-agent"]');
await shot('tile-livelab-raw', BASE + '/app#live-lab', '[data-testid="panel-live-lab"]');
await shot('tile-prooflog-raw', BASE + '/app#proof-log', '[data-testid="panel-proof-log"]');
await browser.close();
console.log('done — convert the *-raw.png files to tile-*.webp (<180 KB each) and delete the raws');
