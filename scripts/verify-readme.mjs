// verify-readme.mjs — re-checks every on-chain claim and every live link in
// README.md. Exit 0 = everything still true. Exit 1 = something drifted;
// fix the chain state or the README in the SAME commit.
//
//   node scripts/verify-readme.mjs
//
// What it checks (Diana testnet, EVM chain 9800):
//   - DecisionLog code at 0xdd957eBb… is 1,679 bytes, SHA-256 1cec5974…
//     (byte-identical to the compiled artifact — see README § Evidence)
//   - deploy tx + live-anchor tx receipts: status 1, expected blocks
//   - anchored()/anchoredBy() for the two decision hashes in the README
//   - both live revoke txs: code 0 at the recorded heights, with the
//     recorded memos, and the exact MsgExec{MsgRevoke} payload
//   - owner grants lists: stranger grant gone, agent grants present
//   - agent PQC account: registered, ML-DSA-87 (algorithmId 1), PoP true,
//     2,592-byte public key
//   - re-grant (new agent, deployer owner): both MsgGrant txs code 0 at
//     the recorded heights with the recorded memo, decoding to MsgGrant
//     to the NEW agent; deployer grants list holds exactly those 2 to
//     the new agent and 0 to the retired agent
//   - live revoke by the NEW agent: code 0 at the recorded height, with
//     the recorded memo and the exact MsgExec{MsgRevoke} payload
//   - anchors from the agent itself: anchor-test tx + rotation-revoke
//     anchor tx receipts (status 1, expected blocks, from the agent to
//     DecisionLog) and anchored()/anchoredBy() for the rotation-revoke
//     decision hash
//   - AI stats endpoint answers with numeric counters
//   - every https:// link in README.md returns HTTP 2xx/3xx
//     (the QCAI report link is checked for reachability only — the report
//     itself is a JS app behind auth, so its score is NOT re-verified here;
//     see README § Audit for the honest status of that number.)
//
// It does NOT re-run the test suites (forge/vitest/playwright) — those are
// recorded in the README with the date and command they were run with.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const EVM = 'https://evm-testnet.qore.host';
const REST = 'https://api-testnet.qore.host';
const EXPLORER = 'https://explore.qore.network';

const failures = [];
const passes = [];
const ok = (label, detail = '') => { passes.push(label); console.log(`  PASS ${label}${detail ? ' — ' + detail : ''}`); };
const bad = (label, detail = '') => { failures.push(label); console.log(`  FAIL ${label}${detail ? ' — ' + detail : ''}`); };

async function rpc(method, params) {
  const r = await fetch(EVM, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}
async function rest(path) {
  const r = await fetch(REST + path, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

// ---- Expected values (must match README.md exactly) ----
const DECISION_LOG = '0xdd957eBb73FDE0697b1fAad938b777A3dab56b90';
const CODE_SHA256 = '1cec59740ef9265bba1c301225c6b5e50a74b306f11f52fa1cce7bacc357eff0';
const CODE_BYTES = 1679;
const DEPLOY_TX = '0x13e5e15dc2c62e42bf971ac7e7b178b6235d87666c94793e3596284c2ccbec2b';
const DEPLOY_BLOCK = 10952634;
const ANCHOR_TX = '0x4d5c66f00d87a92bd9ec67f4102088db65431380b845d41664861245dd5a92a0';
const ANCHOR_BLOCK = 10978331;
const AGENT = 'qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9';
const OWNER1 = 'qor1xcex7lr7vmcretdvyh588009qmlqer7shdydfp';
const OWNER2 = 'qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6';
const STRANGER1 = 'qor1j8qgkj0zjnrshgy7qt927vqwelseg69rzrqj29';
const STRANGER2 = 'qor1u5drj2kmcgy8cauh0ypv2prekysrsukjvpx22s';
const REVOKES = [
  { hash: '8EB60B6545EDD62BB38A5CC99F4EB878F5679247420205F9401DDD1AF83CCE2B', height: 10978102, memo: 'clawback:03fc6f728e1f59fa' },
  { hash: 'A153118C9F291B86348E8C2283EE3A99D0DCD076781A2EA9A69FD1F3D66630F5', height: 10982398, memo: 'clawback:80442613807af547' },
];
const ANCHORS = [
  { hash: '0xdd2dcd791d43abf412531d772127b7948ad6c139a79456ef7f4560a42ca7f1cc', by: '0x36326F7c7E66f03caDAc25e873BdE506FE0c8fD0' },
  { hash: '0xe181e81fa535cc7fda87b4e0493f595c9f9904c5e2e90e3a8d6bfd6449ceb061', by: '0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48' },
];
// Agent rotation (30 Nov 2026, docs/EVIDENCE.md §13): the agent was rotated
// to a fresh unified coin-60 account because the legacy coin-118 key could
// not sign EVM txs for its own account. The new agent opened its own
// DecisionLog-only window and anchored a decision from its OWN EVM address.
const NEW_AGENT = 'qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l';
const NEW_AGENT_EVM = '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d';
const ROTATION_TXS = [
  { label: 'rotation funding (old agent -> new agent)', hash: 'A660ED6247470A9C4268BD16D9D714882AF36118F72CBEF374BBECA3EF0A9715', height: 11009607 },
  { label: 'rotation PQ registration (MsgRegisterPQCKeyV2)', hash: 'F3EB019FE8AEBB345D7301709AB91FEB3CBFDDA5FC10FF3AD3BF79B3A7B8FF2C', height: 11009738 },
  { label: 'rotation scoped window (MsgOpenEVMWindow)', hash: '8E481968396FEED0E6487CB52BF4D48466EA99200C849ABF65CF6633AA4C376C', height: 11009740 },
];
const ANCHOR_AGENT_TX = '0x11ec9311d64dbecb5906a85a71878184ad83ab85068575742a5631fd7e482109';
const ANCHOR_AGENT_BLOCK = 11009742;
const ANCHOR_AGENT_HASH = '0x1618c0ad25cdb32dc535f300fefa9e2b2d8f6f276fc04c5dc8180ea208d9a693';
// Owner re-grant (30 Nov 2026, docs/EVIDENCE.md §13): the deployer granted
// the NEW agent revoke authority; the new agent then revoked live under
// the §8b test owner and anchored the decision from its own EVM address.
const DEPLOYER = 'qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz';
const REGRANT_MEMO = 'clawback: grant rotated agent revoke-only';
const REGRANT_TXS = [
  { label: 're-grant MsgRevoke', hash: 'BD109362A4A58C393C85EF7A7F7482DC845618BA1FA3C42A492BFF374E212A5E', height: 11014366, msg: '/cosmos.authz.v1beta1.MsgRevoke' },
  { label: 're-grant MsgRevokeAllowance', hash: '8CB63E40C424D29F1AC0CFFE7DB998D55359BB203389B560E7D2AD9541C511CC', height: 11014373, msg: '/cosmos.feegrant.v1beta1.MsgRevokeAllowance' },
];
const ROTATION_REVOKE = { hash: '61DD9C240BD89C92507C4D0BF0A35928765A2500DEF59E3F9BFE2CD1A5996907', height: 11014795, memo: 'clawback:dcacf789768fda9c' };
const ROTATION_REVOKE_HASH = '0x7720bd174a8cf89d998ace0d09dfcfaf86d94679b55d00f1b41ba92c4d2305c8';
const ANCHOR_TEST_TX = '0x2a11382adad844d2d4228f56f9d585471ab91733ae81c27c40074d60147591d1';
const ANCHOR_TEST_BLOCK = 11014653;
const ROTATION_REVOKE_ANCHOR_TX = '0xcfdfd0e8a7f25d75582e89aa48d95a4ce46850c667f0939cced9de6d6e3c5f25';
const ROTATION_REVOKE_ANCHOR_BLOCK = 11014798;

console.log('Clawback README verification — Diana testnet');
console.log('== contract ==');
try {
  const code = await rpc('eth_getCode', [DECISION_LOG, 'latest']);
  const bytes = Buffer.from(code.slice(2), 'hex');
  const sha = createHash('sha256').update(bytes).digest('hex');
  bytes.length === CODE_BYTES ? ok(`DecisionLog code is ${CODE_BYTES} bytes`) : bad('DecisionLog code length', `${bytes.length} != ${CODE_BYTES}`);
  sha === CODE_SHA256 ? ok('DecisionLog code SHA-256 matches artifact') : bad('DecisionLog code SHA-256', sha);
} catch (e) { bad('DecisionLog eth_getCode', String(e)); }

for (const [label, tx, block] of [['deploy tx', DEPLOY_TX, DEPLOY_BLOCK], ['live anchor tx', ANCHOR_TX, ANCHOR_BLOCK]]) {
  try {
    const r = await rpc('eth_getTransactionReceipt', [tx]);
    if (!r) { bad(`${label} receipt`, 'not found'); continue; }
    r.status === '0x1' ? ok(`${label} status 1`) : bad(`${label} status`, r.status);
    parseInt(r.blockNumber, 16) === block ? ok(`${label} block ${block}`) : bad(`${label} block`, `${parseInt(r.blockNumber, 16)} != ${block}`);
  } catch (e) { bad(label, String(e)); }
}

console.log('== anchors ==');
for (const a of ANCHORS) {
  try {
    const anchored = await rpc('eth_call', [{ to: DECISION_LOG, data: '0xdd649146' + a.hash.slice(2) }, 'latest']);
    anchored.endsWith('1') ? ok(`anchored(${a.hash.slice(0, 10)}…) true`) : bad(`anchored(${a.hash.slice(0, 10)}…)`, anchored);
    const by = await rpc('eth_call', [{ to: DECISION_LOG, data: '0x95b29602' + a.hash.slice(2) }, 'latest']);
    const addr = '0x' + by.slice(-40);
    addr.toLowerCase() === a.by.toLowerCase() ? ok(`anchoredBy(${a.hash.slice(0, 10)}…) = ${a.by.slice(0, 10)}…`) : bad(`anchoredBy(${a.hash.slice(0, 10)}…)`, `${addr} != ${a.by}`);
  } catch (e) { bad(`anchor ${a.hash.slice(0, 10)}`, String(e)); }
}

console.log('== live revokes ==');
for (const rev of REVOKES) {
  try {
    const d = await rest(`/cosmos/tx/v1beta1/txs/${rev.hash}`);
    const t = d.tx_response;
    Number(t.code) === 0 ? ok(`revoke ${rev.hash.slice(0, 8)}… code 0`) : bad(`revoke ${rev.hash.slice(0, 8)}… code`, String(t.code));
    Number(t.height) === rev.height ? ok(`revoke ${rev.hash.slice(0, 8)}… height ${rev.height}`) : bad(`revoke ${rev.hash.slice(0, 8)}… height`, `${t.height} != ${rev.height}`);
    d.tx.body.memo === rev.memo ? ok(`revoke ${rev.hash.slice(0, 8)}… memo ${rev.memo}`) : bad(`revoke ${rev.hash.slice(0, 8)}… memo`, String(d.tx.body.memo));
    const msg = d.tx.body.messages?.[0];
    const inner = msg?.msgs?.[0];
    msg?.['@type'] === '/cosmos.authz.v1beta1.MsgExec' && inner?.['@type'] === '/cosmos.authz.v1beta1.MsgRevoke'
      ? ok(`revoke ${rev.hash.slice(0, 8)}… decodes to MsgExec{MsgRevoke}`)
      : bad(`revoke ${rev.hash.slice(0, 8)}… payload`, JSON.stringify(msg?.['@type']));
  } catch (e) { bad(`revoke ${rev.hash.slice(0, 8)}`, String(e)); }
}

console.log('== grants + agent identity ==');
try {
  const g1 = await rest(`/cosmos/authz/v1beta1/grants/granter/${OWNER1}`);
  const list1 = g1.grants ?? [];
  list1.some((g) => g.grantee === STRANGER1)
    ? bad('owner1 stranger grant gone', 'stranger grant still present')
    : ok('owner1 stranger grant gone (revoke held)');
  list1.filter((g) => g.grantee === AGENT).length === 2
    ? ok('owner1 agent holds exactly its 2 install grants')
    : bad('owner1 agent grants', JSON.stringify(list1.map((g) => g.grantee)));
  const g2 = await rest(`/cosmos/authz/v1beta1/grants/granter/${OWNER2}`);
  const list2 = g2.grants ?? [];
  list2.some((g) => g.grantee === STRANGER2)
    ? bad('owner2 stranger grant gone', 'stranger grant still present')
    : ok('owner2 stranger grant gone (revoke held)');
  list2.filter((g) => g.grantee === NEW_AGENT).length === 2
    ? ok('owner2 agent holds exactly its 2 install grants')
    : bad('owner2 agent grants', JSON.stringify(list2.map((g) => g.grantee)));
} catch (e) { bad('grants lists', String(e)); }

try {
  const p = await rest(`/qorechain/pqc/v1/account/${AGENT}`);
  p.found === true ? ok('agent PQC account found') : bad('agent PQC account found', JSON.stringify(p.found));
  p.account?.algorithm_id === 1 || p.account?.algorithmId === 1 ? ok('agent algorithmId 1 (ML-DSA-87)') : bad('agent algorithmId', JSON.stringify(p.account?.algorithm_id ?? p.account?.algorithmId));
  (p.account?.possession_proven ?? p.account?.possessionProven) === true ? ok('agent possession proven (PoP true)') : bad('agent PoP', 'not true');
  const pkBytes = Buffer.from(p.account.public_key, 'base64').length;
  pkBytes === 2592 ? ok('agent public key 2,592 bytes') : bad('agent public key bytes', String(pkBytes));
} catch (e) { bad('agent PQC account', String(e)); }

console.log('== agent rotation (new unified agent) ==');
try {
  const p = await rest(`/qorechain/pqc/v1/account/${NEW_AGENT}`);
  p.found === true ? ok('new agent PQC account found') : bad('new agent PQC account found', JSON.stringify(p.found));
  p.account?.algorithm_id === 1 || p.account?.algorithmId === 1 ? ok('new agent algorithmId 1 (ML-DSA-87)') : bad('new agent algorithmId', JSON.stringify(p.account?.algorithm_id ?? p.account?.algorithmId));
  (p.account?.possession_proven ?? p.account?.possessionProven) === true ? ok('new agent possession proven (PoP true)') : bad('new agent PoP', 'not true');
  const pkBytes = Buffer.from(p.account.public_key, 'base64').length;
  pkBytes === 2592 ? ok('new agent public key 2,592 bytes') : bad('new agent public key bytes', String(pkBytes));
} catch (e) { bad('new agent PQC account', String(e)); }
for (const t of ROTATION_TXS) {
  try {
    const d = await rest(`/cosmos/tx/v1beta1/txs/${t.hash}`);
    const tr = d.tx_response;
    Number(tr.code) === 0 ? ok(`rotation ${t.label} code 0`) : bad(`rotation ${t.label} code`, String(tr.code));
    Number(tr.height) === t.height ? ok(`rotation ${t.label} height ${t.height}`) : bad(`rotation ${t.label} height`, `${tr.height} != ${t.height}`);
  } catch (e) { bad(`rotation ${t.label}`, String(e)); }
}
try {
  const r = await rpc('eth_getTransactionReceipt', [ANCHOR_AGENT_TX]);
  if (!r) bad('anchor-from-agent receipt', 'not found');
  else {
    r.status === '0x1' ? ok('anchor-from-agent status 1') : bad('anchor-from-agent status', r.status);
    parseInt(r.blockNumber, 16) === ANCHOR_AGENT_BLOCK ? ok(`anchor-from-agent block ${ANCHOR_AGENT_BLOCK}`) : bad('anchor-from-agent block', `${parseInt(r.blockNumber, 16)} != ${ANCHOR_AGENT_BLOCK}`);
    r.from.toLowerCase() === NEW_AGENT_EVM.toLowerCase() ? ok('anchor-from-agent sent by the agent itself') : bad('anchor-from-agent from', `${r.from} != ${NEW_AGENT_EVM}`);
    r.to.toLowerCase() === DECISION_LOG.toLowerCase() ? ok('anchor-from-agent to DecisionLog') : bad('anchor-from-agent to', String(r.to));
  }
  const anchored = await rpc('eth_call', [{ to: DECISION_LOG, data: '0xdd649146' + ANCHOR_AGENT_HASH.slice(2) }, 'latest']);
  anchored.endsWith('1') ? ok('rotation anchor anchored() true') : bad('rotation anchor anchored()', anchored);
  const by = await rpc('eth_call', [{ to: DECISION_LOG, data: '0x95b29602' + ANCHOR_AGENT_HASH.slice(2) }, 'latest']);
  const addr = '0x' + by.slice(-40);
  addr.toLowerCase() === NEW_AGENT_EVM.toLowerCase() ? ok(`rotation anchor anchoredBy = agent ${NEW_AGENT_EVM.slice(0, 10)}…`) : bad('rotation anchor anchoredBy', `${addr} != ${NEW_AGENT_EVM}`);
} catch (e) { bad('anchor-from-agent', String(e)); }

console.log('== re-grant + rotation revoke (new agent, deployer owner) ==');
for (const t of REGRANT_TXS) {
  try {
    const d = await rest(`/cosmos/tx/v1beta1/txs/${t.hash}`);
    const tr = d.tx_response;
    Number(tr.code) === 0 ? ok(`re-grant ${t.label} code 0`) : bad(`re-grant ${t.label} code`, String(tr.code));
    Number(tr.height) === t.height ? ok(`re-grant ${t.label} height ${t.height}`) : bad(`re-grant ${t.label} height`, `${tr.height} != ${t.height}`);
    d.tx.body.memo === REGRANT_MEMO ? ok(`re-grant ${t.label} memo`) : bad(`re-grant ${t.label} memo`, String(d.tx.body.memo));
    const msg = d.tx.body.messages?.[0];
    msg?.['@type'] === '/cosmos.authz.v1beta1.MsgGrant' && msg?.granter === DEPLOYER && msg?.grantee === NEW_AGENT && msg?.grant?.authorization?.msg === t.msg
      ? ok(`re-grant ${t.label} decodes to MsgGrant deployer -> new agent (${t.msg})`)
      : bad(`re-grant ${t.label} payload`, JSON.stringify(msg));
  } catch (e) { bad(`re-grant ${t.label}`, String(e)); }
}
try {
  const g = await rest(`/cosmos/authz/v1beta1/grants/granter/${DEPLOYER}`);
  const list = g.grants ?? [];
  // No exact total: the hosted watcher (render.yaml, live 30 Nov 2026)
  // revokes the stale probe leftovers, so the count falls from 14
  // toward 2 over its first polls. The load-bearing facts are the
  // two grants to the new agent and zero to the retired agent.
  list.length >= 2 ? ok(`deployer grants list holds ${list.length} grants`) : bad('deployer grants count', String(list.length));
  list.filter((gr) => gr.grantee === NEW_AGENT).length === 2
    ? ok('deployer grants exactly 2 to the new agent')
    : bad('deployer grants to new agent', JSON.stringify(list.filter((gr) => gr.grantee === NEW_AGENT).map((gr) => gr.authorization?.msg)));
  list.some((gr) => gr.grantee === AGENT)
    ? bad('deployer grants to retired agent', 'retired agent still holds deployer grants')
    : ok('deployer grants 0 to the retired agent');
} catch (e) { bad('deployer grants list', String(e)); }
try {
  const d = await rest(`/cosmos/tx/v1beta1/txs/${ROTATION_REVOKE.hash}`);
  const t = d.tx_response;
  Number(t.code) === 0 ? ok(`rotation revoke ${ROTATION_REVOKE.hash.slice(0, 8)}… code 0`) : bad(`rotation revoke ${ROTATION_REVOKE.hash.slice(0, 8)}… code`, String(t.code));
  Number(t.height) === ROTATION_REVOKE.height ? ok(`rotation revoke height ${ROTATION_REVOKE.height}`) : bad('rotation revoke height', `${t.height} != ${ROTATION_REVOKE.height}`);
  d.tx.body.memo === ROTATION_REVOKE.memo ? ok(`rotation revoke memo ${ROTATION_REVOKE.memo}`) : bad('rotation revoke memo', String(d.tx.body.memo));
  const msg = d.tx.body.messages?.[0];
  const inner = msg?.msgs?.[0];
  msg?.['@type'] === '/cosmos.authz.v1beta1.MsgExec' && inner?.['@type'] === '/cosmos.authz.v1beta1.MsgRevoke'
    ? ok('rotation revoke decodes to MsgExec{MsgRevoke}')
    : bad('rotation revoke payload', JSON.stringify(msg?.['@type']));
} catch (e) { bad('rotation revoke', String(e)); }
for (const [label, tx, block] of [['anchor-test (agent itself)', ANCHOR_TEST_TX, ANCHOR_TEST_BLOCK], ['rotation-revoke anchor', ROTATION_REVOKE_ANCHOR_TX, ROTATION_REVOKE_ANCHOR_BLOCK]]) {
  try {
    const r = await rpc('eth_getTransactionReceipt', [tx]);
    if (!r) { bad(`${label} receipt`, 'not found'); continue; }
    r.status === '0x1' ? ok(`${label} status 1`) : bad(`${label} status`, r.status);
    parseInt(r.blockNumber, 16) === block ? ok(`${label} block ${block}`) : bad(`${label} block`, `${parseInt(r.blockNumber, 16)} != ${block}`);
    r.from.toLowerCase() === NEW_AGENT_EVM.toLowerCase() ? ok(`${label} sent by the agent itself`) : bad(`${label} from`, `${r.from} != ${NEW_AGENT_EVM}`);
    r.to.toLowerCase() === DECISION_LOG.toLowerCase() ? ok(`${label} to DecisionLog`) : bad(`${label} to`, String(r.to));
  } catch (e) { bad(label, String(e)); }
}
try {
  const anchored = await rpc('eth_call', [{ to: DECISION_LOG, data: '0xdd649146' + ROTATION_REVOKE_HASH.slice(2) }, 'latest']);
  anchored.endsWith('1') ? ok('rotation-revoke decision anchored() true') : bad('rotation-revoke decision anchored()', anchored);
  const by = await rpc('eth_call', [{ to: DECISION_LOG, data: '0x95b29602' + ROTATION_REVOKE_HASH.slice(2) }, 'latest']);
  const addr = '0x' + by.slice(-40);
  addr.toLowerCase() === NEW_AGENT_EVM.toLowerCase() ? ok(`rotation-revoke anchoredBy = agent ${NEW_AGENT_EVM.slice(0, 10)}…`) : bad('rotation-revoke anchoredBy', `${addr} != ${NEW_AGENT_EVM}`);
} catch (e) { bad('rotation-revoke anchor read-back', String(e)); }

console.log('== AI stats endpoint ==');
try {
  const s = await rest('/qorechain/ai/v1/stats');
  const st = s.stats ?? s;
  Number.isFinite(Number(st.txs_routed)) && Number.isFinite(Number(st.txs_flagged))
    ? ok(`AI stats live (txs_routed ${st.txs_routed}, txs_flagged ${st.txs_flagged})`)
    : bad('AI stats shape', JSON.stringify(st));
} catch (e) { bad('AI stats', String(e)); }

console.log('== README links ==');
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const urls = [...new Set([...readme.matchAll(/https:\/\/[^\s)"'`\]>]+/g)].map((m) => m[0].replace(/[.,;]+$/, '')))].filter((u) => /^https:\/\/[A-Za-z0-9]/.test(u));
for (const u of urls) {
  try {
    const r = await fetch(u, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'clawback-verify-readme/1.0' } });
    // Drain a little so the connection closes cleanly; full body not needed.
    await r.body?.cancel().catch(() => {});
    r.ok || (r.status >= 300 && r.status < 400)
      ? ok(`link ${r.status} ${u.slice(0, 90)}`)
      : bad(`link HTTP ${r.status}`, u);
  } catch (e) { bad('link unreachable', `${u} — ${String(e).slice(0, 120)}`); }
}

console.log(`\n${passes.length} passed, ${failures.length} failed.`);
if (failures.length) { console.log('Failures:', failures.join(' | ')); process.exit(1); }
console.log('README verified against the live chain.');
