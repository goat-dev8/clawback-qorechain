// verify-readme.mjs — re-checks every on-chain claim and every live link in
// README.md. Exit 0 = everything still true. Exit 1 = something drifted;
// fix the chain state or the README in the SAME commit.
//
//   node scripts/verify-readme.mjs
//
// What it checks (Diana testnet, EVM chain 9800):
//   - DecisionLogV2 code at 0x53EBdEe0… is 16,492 bytes, SHA-256 44f0faa9…
//     (byte-identical to the compiled artifact with the owner immutable
//     patched in — see contracts/deployment-v2.json)
//   - deploy tx + watcher-v2 anchor tx receipts: status 1, expected blocks
//   - the eleven v2 anchors: anchored()/anchoredBy()/anchorStatus()/
//     challengeDeadline() per hash, receipt (status 1, expected block,
//     from the agent to DecisionLogV2), agentNonce >= 11 (live heartbeats
//     keep moving it — the recorded value is a floor, not an exact
//     match), reputation = 81
//   - both v2 challenges (owner veto, contradiction) + the settle tx:
//     status 1, expected blocks; the clean bad-signature test: status 0
//   - the watcher's own v2 window-open tx: code 0, MsgOpenEVMWindow
//     scoped to DecisionLogV2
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
// DecisionLogV2 (production switch 30 Nov 2026, docs/MIGRATION_V2.md):
// the v1 contract (0xdd957eBb…, 1,679 bytes) stays live as history;
// verify-readme now asserts the v2 proofs instead of the v1 ones.
const DECISION_LOG = '0x53EBdEe08096D256ce37C62442fc35C976F68691';
const DECISION_LOG_V1 = '0xdd957eBb73FDE0697b1fAad938b777A3dab56b90';
// On-chain code SHA-256 (owner immutable patched into the artifact's
// deployedBytecode reproduces it exactly — see
// contracts/deployment-v2.json; the raw artifact hash is 351166f4…).
const CODE_SHA256 = '44f0faa94f49ad7a0ec030e7236df059d67a983416da1798529818f4f01249cc';
const CODE_BYTES = 16492;
const DEPLOY_TX = '0x55b8acdcebf0255ba46b4100b92b842dd0ea1f941c0e07ebe8fc70a07fb775c8';
const DEPLOY_BLOCK = 11017665;
// The watcher-v2 anchor: the first anchor the watcher itself submitted
// through the new v2 path (nonce 3, 30 Nov 2026).
const ANCHOR_TX = '0xabc56f848bcca0508d84b927d108068edd3bc558f00e9b558b873cf003ae9cd9';
const ANCHOR_BLOCK = 11019584;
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
  // anchor-1: challenged by owner veto (rep 100 -> 90). Submitted by
  // the deployer as relayer (v2 relayer model: submitter pays gas,
  // the agent's signature does the trusting); anchoredBy is the agent.
  { hash: '0x758bb2b00125f8f6919cc704ebd0320ed53135c2e3585e8b0258b11c55d72f24', by: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', from: '0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48', status: 2, deadline: 11018761, tx: '0xcceed30cc9914907bfdfc970bd0cb79437d956a1a999efceb6a4e16f9d7cf22f', block: 11017761 },
  // anchor-2: settled unchallenged (rep 80 -> 81). Relayer: deployer.
  { hash: '0x0360ad299d36b5e191cccc3ddd2d492fc2b78b5f10cd41c38fbcbfd48efa4452', by: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', from: '0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48', status: 3, deadline: 11019155, tx: '0xde929c891d3db15575cb7ba54fe7564ddcbd9b91f1e3e9dc5e8267131d0aac23', block: 11018155 },
  // anchor-3: challenged by self-contradiction (rep 90 -> 80). Relayer: deployer.
  { hash: '0x7ccfbd002d0764dc2e017cee7306c689db100f9e885ffcb12885bd2852c076b8', by: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', from: '0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48', status: 2, deadline: 11019174, tx: '0x50a67f0b5fe07cf7c5afdcb4ffe22023ec75ceee1295cf9a75fada1f89022568', block: 11018174 },
  // watcher-v2: first anchor from the watcher itself via the v2 path (nonce 3, LIVE, rep 81).
  { hash: '0x78364db8456cff90c2a6c148ace055866209c1d96c05d1b5ce785dd880bff342', by: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', from: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', status: 1, deadline: 11020584, tx: '0xabc56f848bcca0508d84b927d108068edd3bc558f00e9b558b873cf003ae9cd9', block: 11019584 },
  // heartbeat-4: hosted watcher heartbeat (nonce 4, 30 Nov 2026). Decision
  // dec-0d1ee938d7b7, msg clawback.v1/Heartbeat, decision 0; submitted by
  // the agent itself. LIVE, challenge deadline 11021654. First v2 heartbeat
  // from the hosted watcher — the v1 stream went silent after 11020417.
  { hash: '0x0d1ee938d7b7d9c9658bf8ef021a849c0fbd02f7068a0537eade1a9ba819cfdc', by: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', from: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', status: 1, deadline: 11021654, tx: '0xea658a722f58aa3d150f88070ce5974aaaa5950a3db392789293b246997f3f00', block: 11020654 },
  // heartbeat-5: hosted watcher heartbeat (nonce 5, 30 Nov 2026). Decision
  // dec-8a97fbb88a80, msg clawback.v1/Heartbeat, decision 0; submitted by
  // the agent itself. LIVE, challenge deadline 11021998.
  { hash: '0x8a97fbb88a805875ff466670690fec04c7894be0330fb0f418e2b7a1e09c3f75', by: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', from: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', status: 1, deadline: 11021998, tx: '0xc7009eb0a809dec40cf21a944ee4a1f62573625ca491bfee7a1f28669b975843', block: 11020998 },
  // heartbeat-6: hosted watcher heartbeat (nonce 6, 30 Nov 2026). Decision
  // dec-6e23603a8f11, msg clawback.v1/Heartbeat, decision 0; submitted by
  // the agent itself. LIVE, challenge deadline 11023209.
  { hash: '0x6e23603a8f11a591f287181d2867ff1edaaa734201ec2c95bb9dd1290db77891', by: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', from: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', status: 1, deadline: 11023209, tx: '0x4a50c4ca7d04ae0c5e4f717238fb46759508db3bf793c7728355506f4a653a17', block: 11022209 },
  // heartbeat-7: hosted watcher heartbeat (nonce 7, 30 Nov 2026). Decision
  // dec-29bebc3a3653, msg clawback.v1/Heartbeat, decision 0; submitted by
  // the agent itself. LIVE, challenge deadline 11023379.
  { hash: '0x29bebc3a365387cc877065e10caea7abaae142add3cc88f42ab00aa30fdc6acc', by: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', from: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', status: 1, deadline: 11023379, tx: '0xdf088bd475aaab599e837db312a95989623218a1530f93ac5d508729cd77863e', block: 11022379 },
  // heartbeat-8: hosted watcher heartbeat (nonce 8, 30 Nov 2026). Decision
  // dec-2c3b2428167e, msg clawback.v1/Heartbeat, decision 0; submitted by
  // the agent itself. LIVE, challenge deadline 11023580.
  { hash: '0x2c3b2428167e1d0e75c68e8cba7ec5d1a7738e4be435f6745fe44e8dcbbe77fc', by: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', from: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', status: 1, deadline: 11023580, tx: '0x18170486d9c13f0e7255d08c57ff714e3c0b67e3816a6cb21a68dd0ed7d254eb', block: 11022580 },
  // heartbeat-9: hosted watcher heartbeat (nonce 9, 30 Nov 2026). Decision
  // dec-4b13ab6ac522, msg clawback.v1/Heartbeat, decision 0; submitted by
  // the agent itself. LIVE, challenge deadline 11024797.
  { hash: '0x4b13ab6ac522a987f1dbef1535bf040a6f2bca213e200ad22353ebd8483bb68f', by: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', from: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', status: 1, deadline: 11024797, tx: '0x5acba103d334d64363693633e0d0848dcf34880e7766a119ea3018b232f0a90b', block: 11023797 },
  // heartbeat-10: hosted watcher heartbeat (nonce 10, 30 Nov 2026). Decision
  // dec-d1d7301879a1, msg clawback.v1/Heartbeat, decision 0; submitted by
  // the agent itself. LIVE, challenge deadline 11026010.
  { hash: '0xd1d7301879a1f62102c23f09d42ee61951a40123bdc6a00fd5f4babbc24b7834', by: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', from: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d', status: 1, deadline: 11026010, tx: '0x84fb854798155c2fc8f7ce555a3859b7649d82a849f8dbd1eb9f3ada1ef9a781', block: 11025010 },
];
// v2 challenges + settle + clean bad-signature proof (contracts/deployment-v2.json).
const V2_CHALLENGES = [
  { label: 'owner-veto challenge (anchor-1)', tx: '0x1507844312830f1c8b9567c5a39cb27aabc3febe0f8bfbea7f0643c583d09745', block: 11018146 },
  { label: 'contradiction challenge (anchor-3)', tx: '0xeb272275ff58c78a1f1dbc3d06025b0efb9365a51c59908260074aac2b7e34e8', block: 11018183 },
];
const V2_SETTLE = { label: 'settle (anchor-2)', tx: '0x39c7d1c2ee5fba28a65bcfb534001b4683b43903ec540eb476fd3886a320b978', block: 11019174 };
const V2_BAD_FRESH = { label: 'bad-fresh (clean bad-signature test)', tx: '0xf49e55dda284c3fad87cbf79655a1cf73447f43acbebb6f8d005b9e671dfa17a', block: 11018262 };
// Floor, not an exact value: the hosted watcher's heartbeats keep
// anchoring (nonces 6-10 landed 30 Nov 2026), so live agentNonce only
// ever moves up from here. Asserting >= keeps the check green across
// heartbeats; the five heartbeat anchors above are recorded exactly.
const V2_AGENT_NONCE = 11;
const V2_REPUTATION = 81;
// v1 window the watcher opened for its own v2 anchor (DecisionLogV2-only).
const V2_WATCHER_WINDOW_TX = 'B319DC6B881706B4668BDC1CB9A82240865100506C8983CE599C80F39A6FA0C9';
const V2_WATCHER_WINDOW_HEIGHT = 11019581;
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
// Owner re-grant (30 Nov 2026, docs/EVIDENCE.md §13): the deployer granted
// the NEW agent revoke authority; the new agent then revoked live under
// the §8b test owner (61DD9C24…, height 11014795 — verified below).
const DEPLOYER = 'qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz';
const REGRANT_MEMO = 'clawback: grant rotated agent revoke-only';
const REGRANT_TXS = [
  { label: 're-grant MsgRevoke', hash: 'BD109362A4A58C393C85EF7A7F7482DC845618BA1FA3C42A492BFF374E212A5E', height: 11014366, msg: '/cosmos.authz.v1beta1.MsgRevoke' },
  { label: 're-grant MsgRevokeAllowance', hash: '8CB63E40C424D29F1AC0CFFE7DB998D55359BB203389B560E7D2AD9541C511CC', height: 11014373, msg: '/cosmos.feegrant.v1beta1.MsgRevokeAllowance' },
];
const ROTATION_REVOKE = { hash: '61DD9C240BD89C92507C4D0BF0A35928765A2500DEF59E3F9BFE2CD1A5996907', height: 11014795, memo: 'clawback:dcacf789768fda9c' };

console.log('Clawback README verification — Diana testnet');
console.log('== contract ==');
try {
  const code = await rpc('eth_getCode', [DECISION_LOG, 'latest']);
  const bytes = Buffer.from(code.slice(2), 'hex');
  const sha = createHash('sha256').update(bytes).digest('hex');
  bytes.length === CODE_BYTES ? ok(`DecisionLogV2 code is ${CODE_BYTES} bytes`) : bad('DecisionLogV2 code length', `${bytes.length} != ${CODE_BYTES}`);
  sha === CODE_SHA256 ? ok('DecisionLogV2 code SHA-256 matches artifact (owner immutable patched)') : bad('DecisionLogV2 code SHA-256', sha);
} catch (e) { bad('DecisionLogV2 eth_getCode', String(e)); }

for (const [label, tx, block] of [['deploy tx', DEPLOY_TX, DEPLOY_BLOCK], ['watcher-v2 anchor tx', ANCHOR_TX, ANCHOR_BLOCK]]) {
  try {
    const r = await rpc('eth_getTransactionReceipt', [tx]);
    if (!r) { bad(`${label} receipt`, 'not found'); continue; }
    r.status === '0x1' ? ok(`${label} status 1`) : bad(`${label} status`, r.status);
    parseInt(r.blockNumber, 16) === block ? ok(`${label} block ${block}`) : bad(`${label} block`, `${parseInt(r.blockNumber, 16)} != ${block}`);
  } catch (e) { bad(label, String(e)); }
}

console.log('== anchors (v2) ==');
for (const a of ANCHORS) {
  try {
    const anchored = await rpc('eth_call', [{ to: DECISION_LOG, data: '0xdd649146' + a.hash.slice(2) }, 'latest']);
    anchored.endsWith('1') ? ok(`anchored(${a.hash.slice(0, 10)}…) true`) : bad(`anchored(${a.hash.slice(0, 10)}…)`, anchored);
    const by = await rpc('eth_call', [{ to: DECISION_LOG, data: '0x95b29602' + a.hash.slice(2) }, 'latest']);
    const addr = '0x' + by.slice(-40);
    addr.toLowerCase() === a.by.toLowerCase() ? ok(`anchoredBy(${a.hash.slice(0, 10)}…) = ${a.by.slice(0, 10)}…`) : bad(`anchoredBy(${a.hash.slice(0, 10)}…)`, `${addr} != ${a.by}`);
    const status = await rpc('eth_call', [{ to: DECISION_LOG, data: '0xd36ad825' + a.hash.slice(2) }, 'latest']);
    parseInt(status.slice(-2), 16) === a.status ? ok(`anchorStatus(${a.hash.slice(0, 10)}…) = ${a.status}`) : bad(`anchorStatus(${a.hash.slice(0, 10)}…)`, `${parseInt(status.slice(-2), 16)} != ${a.status}`);
    const deadline = await rpc('eth_call', [{ to: DECISION_LOG, data: '0xc6a2397a' + a.hash.slice(2) }, 'latest']);
    parseInt(deadline, 16) === a.deadline ? ok(`challengeDeadline(${a.hash.slice(0, 10)}…) = ${a.deadline}`) : bad(`challengeDeadline(${a.hash.slice(0, 10)}…)`, `${parseInt(deadline, 16)} != ${a.deadline}`);
    const r = await rpc('eth_getTransactionReceipt', [a.tx]);
    if (!r) bad(`anchor tx ${a.hash.slice(0, 10)}… receipt`, 'not found');
    else {
      r.status === '0x1' ? ok(`anchor tx ${a.hash.slice(0, 10)}… status 1`) : bad(`anchor tx ${a.hash.slice(0, 10)}… status`, r.status);
      parseInt(r.blockNumber, 16) === a.block ? ok(`anchor tx ${a.hash.slice(0, 10)}… block ${a.block}`) : bad(`anchor tx ${a.hash.slice(0, 10)}… block`, `${parseInt(r.blockNumber, 16)} != ${a.block}`);
      r.from.toLowerCase() === a.from.toLowerCase() ? ok(`anchor tx ${a.hash.slice(0, 10)}… sent by ${a.from === a.by ? 'the agent itself' : 'the deployer (relayer)'}`) : bad(`anchor tx ${a.hash.slice(0, 10)}… from`, `${r.from} != ${a.from}`);
      r.to.toLowerCase() === DECISION_LOG.toLowerCase() ? ok(`anchor tx ${a.hash.slice(0, 10)}… to DecisionLogV2`) : bad(`anchor tx ${a.hash.slice(0, 10)}… to`, String(r.to));
    }
  } catch (e) { bad(`anchor ${a.hash.slice(0, 10)}`, String(e)); }
}
try {
  const nonce = await rpc('eth_call', [{ to: DECISION_LOG, data: '0xc439fb3d' + '000000000000000000000000' + NEW_AGENT_EVM.slice(2).toLowerCase() }, 'latest']);
  parseInt(nonce, 16) >= V2_AGENT_NONCE ? ok(`agentNonce >= ${V2_AGENT_NONCE} (live ${parseInt(nonce, 16)})`) : bad('agentNonce', `${parseInt(nonce, 16)} < ${V2_AGENT_NONCE}`);
  const rep = await rpc('eth_call', [{ to: DECISION_LOG, data: '0xb9f79451' + '000000000000000000000000' + NEW_AGENT_EVM.slice(2).toLowerCase() }, 'latest']);
  parseInt(rep, 16) === V2_REPUTATION ? ok(`reputation(agent) = ${V2_REPUTATION}`) : bad('reputation(agent)', `${parseInt(rep, 16)} != ${V2_REPUTATION}`);
} catch (e) { bad('agentNonce/reputation', String(e)); }
for (const c of V2_CHALLENGES) {
  try {
    const r = await rpc('eth_getTransactionReceipt', [c.tx]);
    if (!r) { bad(`${c.label} receipt`, 'not found'); continue; }
    r.status === '0x1' ? ok(`${c.label} status 1`) : bad(`${c.label} status`, r.status);
    parseInt(r.blockNumber, 16) === c.block ? ok(`${c.label} block ${c.block}`) : bad(`${c.label} block`, `${parseInt(r.blockNumber, 16)} != ${c.block}`);
  } catch (e) { bad(c.label, String(e)); }
}
try {
  const r = await rpc('eth_getTransactionReceipt', [V2_SETTLE.tx]);
  if (!r) bad('settle receipt', 'not found');
  else {
    r.status === '0x1' ? ok(`${V2_SETTLE.label} status 1`) : bad(`${V2_SETTLE.label} status`, r.status);
    parseInt(r.blockNumber, 16) === V2_SETTLE.block ? ok(`${V2_SETTLE.label} block ${V2_SETTLE.block}`) : bad(`${V2_SETTLE.label} block`, `${parseInt(r.blockNumber, 16)} != ${V2_SETTLE.block}`);
  }
} catch (e) { bad(V2_SETTLE.label, String(e)); }
try {
  const r = await rpc('eth_getTransactionReceipt', [V2_BAD_FRESH.tx]);
  if (!r) bad('bad-fresh receipt', 'not found');
  else {
    r.status === '0x0' ? ok('bad-fresh status 0 (bad signature refused on chain)') : bad('bad-fresh status', r.status);
    parseInt(r.blockNumber, 16) === V2_BAD_FRESH.block ? ok(`bad-fresh block ${V2_BAD_FRESH.block}`) : bad('bad-fresh block', `${parseInt(r.blockNumber, 16)} != ${V2_BAD_FRESH.block}`);
  }
} catch (e) { bad(V2_BAD_FRESH.label, String(e)); }
try {
  const d = await rest(`/cosmos/tx/v1beta1/txs/${V2_WATCHER_WINDOW_TX}`);
  const t = d.tx_response;
  Number(t.code) === 0 ? ok('watcher-v2 window-open (MsgOpenEVMWindow) code 0') : bad('watcher-v2 window-open code', String(t.code));
  Number(t.height) === V2_WATCHER_WINDOW_HEIGHT ? ok(`watcher-v2 window-open height ${V2_WATCHER_WINDOW_HEIGHT}`) : bad('watcher-v2 window-open height', `${t.height} != ${V2_WATCHER_WINDOW_HEIGHT}`);
  const msg = d.tx.body.messages?.[0];
  msg?.['@type'] === '/qorechain.pqc.v1.MsgOpenEVMWindow' && JSON.stringify(msg).toLowerCase().includes('53ebdee08096d256ce37c62442fc35c976f68691')
    ? ok('watcher-v2 window-open scoped to DecisionLogV2')
    : bad('watcher-v2 window-open payload', JSON.stringify(msg));
} catch (e) { bad('watcher-v2 window-open', String(e)); }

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
  // Owner2 was re-granted to the NEW agent (rotation re-grant, expiry
  // 2026-12-07 — parallel work on the fix/owner2-feegrant branch, 30 Nov
  // 2026): the load-bearing facts are the two grants to the new agent
  // and zero to the retired agent. Owner1 still grants the retired
  // agent (checked above) — that re-grant has not happened for owner1.
  list2.filter((g) => g.grantee === NEW_AGENT).length === 2
    ? ok('owner2 new agent holds exactly its 2 grants (MsgRevoke + MsgRevokeAllowance)')
    : bad('owner2 new agent grants', JSON.stringify(list2.map((g) => g.grantee)));
  list2.some((g) => g.grantee === AGENT)
    ? bad('owner2 retired agent grants', 'retired agent still holds owner2 grants')
    : ok('owner2 grants 0 to the retired agent');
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
// (The rotation anchors on the v1 contract are history now; the v2
// anchors — including the watcher-v2 anchor from the agent itself —
// are asserted in the '== anchors (v2) ==' section above.)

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
// (The v1 anchor-test / rotation-revoke anchor receipts were asserted
// here before the switch; they are v1 history now. The v2 watcher
// anchor is asserted in the '== anchors (v2) ==' section above.)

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
    const r = await fetch(u, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36' } });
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
