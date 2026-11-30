// Generate scripts/v2-browser-deploy.html from the template + the
// compiled DecisionLogV2 artifact (ABI + init bytecode + runtime hash).
// Usage: node scripts/v2-build-deploy-page.mjs
// Re-run after any contract change: the page embeds the exact bytecode
// it deploys, and verifies the on-chain code against it (byte-identical).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const artifact = JSON.parse(
  readFileSync(
    new URL('../contracts/out/DecisionLogV2.sol/DecisionLogV2.json', import.meta.url),
    'utf8',
  ),
);
const template = readFileSync(
  new URL('./v2-browser-deploy.template.html', import.meta.url),
  'utf8',
);
const init = artifact.bytecode.object;
const runtime = artifact.deployedBytecode.object;
if (!init.startsWith('0x') || runtime.length < 10) {
  throw new Error('artifact has no bytecode — run forge build first');
}
const runtimeBytes = Buffer.from(runtime.slice(2), 'hex');
const sha = createHash('sha256').update(runtimeBytes).digest('hex');
const html = template
  .replace('__ABI_JSON__', JSON.stringify(artifact.abi))
  .replace('__INIT_BYTECODE__', init)
  .replace('__RUNTIME_SHA256__', sha)
  .replace('__RUNTIME_BYTES__', String(runtimeBytes.length));
if (html.includes('__')) throw new Error('unreplaced placeholder in deploy page');
writeFileSync(new URL('./v2-browser-deploy.html', import.meta.url), html);
console.log('wrote scripts/v2-browser-deploy.html');
console.log('runtime bytes:', runtimeBytes.length, 'sha256:', sha);
console.log('init bytes:', (init.length - 2) / 2);
