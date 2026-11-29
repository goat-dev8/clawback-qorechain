#!/usr/bin/env node
/**
 * sloplint — design lint for Clawback, adapted from Hallmark's sloplint
 * discipline and Taste Skill's copy lint (both MIT). Runs over src/ and
 * fails the build's `lint` step on any hit:
 *   1. Hype words (never in copy): seamless, effortless, revolutionize,
 *      next-gen, 10x, game-changing, cutting-edge, unlock the future.
 *   2. Emoji in UI strings.
 *   3. External hotlinked images (no http(s) image URLs in src; only
 *      self-hosted /public assets).
 *   4. Purple/blue gradients (banned palette).
 *   5. Tracked-caps eyebrows as a heading style (uppercase + wide
 *      tracking used as a section eyebrow) — allowed only for tiny
 *      mono labels (cb-mono, text-[12px]).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = new URL('../src', import.meta.url).pathname;

const HYPE = /\b(seamless|effortless|revolutioni[sz]e|next-gen|10x|game-?changing|cutting-edge|unlock the future|world-class|best-in-class)\b/i;
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const HOTLINK = /(?:src|backgroundImage|url)\s*[:=]\s*['"]?https?:\/\//i;
const PURPLE_GRADIENT = /linear-gradient\([^)]*(?:purple|violet|indigo|#(?:7c3aed|4f46e5|6366f1|8b5cf6|3b82f6|2563eb))/i;

let failures = 0;
function fail(file, line, rule, snippet) {
  failures += 1;
  console.error(`sloplint: ${file}:${line} [${rule}] ${snippet.trim().slice(0, 100)}`);
}

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(tsx?|css)$/.test(name)) check(p);
  }
}

function check(file) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((text, i) => {
    const n = i + 1;
    if (HYPE.test(text)) fail(file, n, 'hype-word', text);
    if (EMOJI.test(text)) fail(file, n, 'emoji', text);
    if (HOTLINK.test(text)) fail(file, n, 'hotlink', text);
    if (PURPLE_GRADIENT.test(text)) fail(file, n, 'purple-gradient', text);
    // Tracked-caps eyebrow: uppercase + tracking on a non-mono, non-tiny element.
    if (/uppercase/.test(text) && /tracking-(wide|wider|widest|\[)/.test(text) && !/cb-mono/.test(text) && !/text-\[1[0-2]px\]/.test(text)) {
      fail(file, n, 'tracked-caps-eyebrow', text);
    }
  });
}

walk(SRC);
if (failures > 0) {
  console.error(`sloplint: ${failures} violation(s) — fix before shipping.`);
  process.exit(1);
}
console.log('sloplint: clean.');
