// Clawback Phase 0 probes P0.1–P0.6 (QoreChain testnet qorechain-diana).
// Usage: node src/probe-p0.mjs [setup|p01|p02|p03|p04|p05|p06|all] [--fresh]
// Shared chain helpers live in ./chain.mjs (also used by the adversarial
// chain tests in tests/adversarial.mjs).
// - The OWNER account is the seed's UNIFIED (eth-native) account
//   qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz. The seed is read from
//   ~/workspace/user/files/env.txt into memory only and NEVER printed, logged,
//   or written anywhere by this script.
// - AGENT / BAD / GOOD accounts are FRESH throwaway mnemonics (NATIVE
//   derivation, standard TxClient path), stored ONLY in /tmp/clawback-keys.json
//   (chmod 600, never committed). The owner funds their native addresses.
// - Every step appends a JSON record to results/probe-results.json.
// - P0.1 is the kill-gate: if the agent's MsgExec{MsgRevoke} fails, the script
//   reports P0.1 FAIL and exits non-zero; later probes still run for evidence.
import { createHash } from "node:crypto";
import { deriveEvmAccount } from "@qorechain/sdk";
import {
  REST,
  CHAIN_ID,
  EXPLORER,
  EXPLICIT_FEE,
  EXPIRY,
  any,
  genericAuth,
  authz,
  feegrant,
  bank,
  closeEvmWindowMsg,
  clearEvmDelegationMsg,
  revokeAuthenticatorMsg,
  rest,
  getTx,
  latestHeight,
  grantsByGranter,
  feegrantAllowance,
  balance,
  makeRecorder,
  loadOwner,
  loadOwnerMnemonic,
  genKeys,
  loadKeys,
  nativeClient,
  sleep,
} from "./chain.mjs";

const { record, show } = makeRecorder();

// ---------------------------------------------------------------- phases
async function setup(keys, owner) {
  console.log("owner:", owner.address, "balance:", await balance(owner.address));
  for (const role of ["agent", "bad", "good"]) console.log(`${role}:`, keys[role].qor);
  // Fund the three throwaway native accounts (3 QOR each) from the owner.
  for (const role of ["agent", "bad", "good"]) {
    const before = await balance(keys[role].qor);
    if (before === "(empty)") {
      const r = await owner.send(
        [bank.send({ fromAddress: owner.address, toAddress: keys[role].qor, amount: [{ denom: "uqor", amount: "3000000" }] })],
        `clawback-probe fund ${role}`,
      );
      show(`fund-${role}`, { ...r, explorer: `${EXPLORER}/tx/${r.hash}` });
      if (r.code !== 0) throw new Error(`funding ${role} failed code=${r.code} ${r.rawLog}`);
    } else {
      show(`fund-${role}`, { skipped: true, balance: before });
    }
  }
  // Each throwaway registers its own PQC key (classical-signed first tx).
  for (const role of ["agent", "bad", "good"]) {
    const c = await nativeClient(keys[role].mnemonic, keys[role].qor);
    await c.ensureRegistered(role);
  }
  // Owner grants the agent revoke-only authority: GenericAuthorization for
  // MsgRevoke + MsgRevokeAllowance (product scope).
  // The three consent-gated types (MsgCloseEVMWindow / MsgClearEVMDelegation /
  // MsgRevokeAuthenticator) can NOT even be granted: the chain's consent
  // limiter (app/ante_pqc_consent_authz.go) refuses the MsgGrant itself with
  // "found disabled msg type". That refusal is recorded as evidence below,
  // and P0.3/P0.4 then run MsgExec WITHOUT a grant — the limiter still fires
  // first (it runs in the ante handler, before the authz grant check).
  const agentGrants = ["/cosmos.authz.v1beta1.MsgRevoke", "/cosmos.feegrant.v1beta1.MsgRevokeAllowance"];
  const grantMsgs = agentGrants.map((m) =>
    authz.grant({ granter: owner.address, grantee: keys.agent.qor, grant: { authorization: genericAuth(m), expiration: EXPIRY() } }),
  );
  const r = await owner.send(grantMsgs, "clawback-probe grant agent revoke-only");
  show("grant-agent", { ...r, grants: agentGrants, explorer: `${EXPLORER}/tx/${r.hash}` });
  if (r.code !== 0) throw new Error(`grant-agent failed code=${r.code} ${r.rawLog}`);
  const refusedGrants = [
    "/qorechain.pqc.v1.MsgCloseEVMWindow",
    "/qorechain.pqc.v1.MsgClearEVMDelegation",
    "/qorechain.abstractaccount.v1.MsgRevokeAuthenticator",
  ];
  const refusedMsgs = refusedGrants.map((m) =>
    authz.grant({ granter: owner.address, grantee: keys.agent.qor, grant: { authorization: genericAuth(m), expiration: EXPIRY() } }),
  );
  const rr = await owner.send(refusedMsgs, "clawback-probe grant agent refused types (expect refusal)");
  const refusedPass = rr.code !== 0 && (rr.rawLog ?? "").includes("found disabled msg type");
  show("grant-refused-types", {
    ...rr,
    verdict: refusedPass ? "PASS (grant refused by consent limiter as expected)" : rr.code === 0 ? "UNEXPECTED (grant succeeded)" : "FAIL (refused, but not by the consent limiter)",
    grants: refusedGrants,
    explorer: `${EXPLORER}/tx/${rr.hash}`,
  });

  // Owner grants BAD a SendAuthorization (0.1 QOR) + feegrant allowance (0.05 QOR),
  // and GOOD (allow-listed) a SendAuthorization (0.05 QOR).
  const g1 = await owner.send(
    [authz.grant({ granter: owner.address, grantee: keys.bad.qor, grant: { authorization: any({ typeUrl: "/cosmos.bank.v1beta1.SendAuthorization", value: { spendLimit: [{ denom: "uqor", amount: "100000" }] } }), expiration: EXPIRY() } })],
    "clawback-probe grant bad send",
  );
  show("grant-bad-send", { ...g1, explorer: `${EXPLORER}/tx/${g1.hash}` });
  const g2 = await owner.send(
    [authz.grant({ granter: owner.address, grantee: keys.good.qor, grant: { authorization: any({ typeUrl: "/cosmos.bank.v1beta1.SendAuthorization", value: { spendLimit: [{ denom: "uqor", amount: "50000" }] } }), expiration: EXPIRY() } })],
    "clawback-probe grant good send",
  );
  show("grant-good-send", { ...g2, explorer: `${EXPLORER}/tx/${g2.hash}` });
  const g3 = await owner.send(
    [feegrant.grant({ granter: owner.address, grantee: keys.bad.qor, allowance: any({ typeUrl: "/cosmos.feegrant.v1beta1.BasicAllowance", value: { spendLimit: [{ denom: "uqor", amount: "50000" }] } }) })],
    "clawback-probe grant bad feegrant",
  );
  show("grant-bad-feegrant", { ...g3, explorer: `${EXPLORER}/tx/${g3.hash}` });
  const grants = await grantsByGranter(owner.address);
  show("setup-grants-after", {
    grants: grants.map((g) => ({ grantee: g.grantee, authzType: g.authorization?.type_url })),
    badFeegrant: await feegrantAllowance(owner.address, keys.bad.qor),
  });
}

async function p01(keys, owner) {
  const agent = await nativeClient(keys.agent.mnemonic, keys.agent.qor);
  const before = (await grantsByGranter(owner.address)).filter((g) => g.grantee === keys.bad.qor);
  const revokeMsg = authz.revoke({ granter: owner.address, grantee: keys.bad.qor, msgTypeUrl: "/cosmos.bank.v1beta1.MsgSend" });
  const execMsg = authz.exec({ grantee: keys.agent.qor, msgs: [any(revokeMsg)] });
  const r = await agent.send([execMsg], "clawback P0.1 agent MsgExec{MsgRevoke} bad send grant");
  const after = (await grantsByGranter(owner.address)).filter((g) => g.grantee === keys.bad.qor);
  const pass = r.code === 0 && before.length === 1 && after.length === 0;
  show("P0.1", { ...r, verdict: pass ? "PASS" : "FAIL", grantsBefore: before.length, grantsAfter: after.length, explorer: `${EXPLORER}/tx/${r.hash}` });
  return pass;
}

async function p02(keys, owner) {
  const agent = await nativeClient(keys.agent.mnemonic, keys.agent.qor);
  const before = await feegrantAllowance(owner.address, keys.bad.qor);
  const revokeMsg = feegrant.revoke({ granter: owner.address, grantee: keys.bad.qor });
  const execMsg = authz.exec({ grantee: keys.agent.qor, msgs: [any(revokeMsg)] });
  const r = await agent.send([execMsg], "clawback P0.2 agent MsgExec{MsgRevokeAllowance} bad feegrant");
  const after = await feegrantAllowance(owner.address, keys.bad.qor);
  const pass = r.code === 0 && before !== null && after === null;
  show("P0.2", { ...r, verdict: pass ? "PASS" : "FAIL", allowanceBefore: !!before, allowanceAfter: !!after, explorer: `${EXPLORER}/tx/${r.hash}` });
  return pass;
}

async function p03(keys, owner) {
  const agent = await nativeClient(keys.agent.mnemonic, keys.agent.qor);
  const execMsg = authz.exec({ grantee: keys.agent.qor, msgs: [any(closeEvmWindowMsg(owner.address))] });
  const r = await agent.send([execMsg], "clawback P0.3 negative agent MsgExec{MsgCloseEVMWindow}", EXPLICIT_FEE, "sync");
  const limiterHit = (r.rawLog ?? "").includes("found disabled msg type");
  const pass = r.code !== 0; // expect refusal
  show("P0.3", { ...r, limiterHit, verdict: pass ? (limiterHit ? "PASS (refused by consent limiter)" : "PASS (refused, other reason)") : "FAIL (unexpectedly succeeded)", explorer: r.hash ? `${EXPLORER}/tx/${r.hash}` : null });
  return pass;
}

async function p04(keys, owner) {
  const agent = await nativeClient(keys.agent.mnemonic, keys.agent.qor);
  const ownerEvm = await deriveEvmAccount(loadOwnerMnemonic());
  const out = {};
  for (const [name, inner] of [
    ["clear-delegation", clearEvmDelegationMsg(owner.address)],
    ["revoke-authenticator", revokeAuthenticatorMsg({ owner: owner.address, account: owner.address, scheme: "secp256k1", pubkey: ownerEvm.publicKey })],
  ]) {
    const execMsg = authz.exec({ grantee: keys.agent.qor, msgs: [any(inner)] });
    const r = await agent.send([execMsg], `clawback P0.4 negative agent MsgExec{${inner.typeUrl}}`, EXPLICIT_FEE, "sync");
    const limiterHit = (r.rawLog ?? "").includes("found disabled msg type");
    out[name] = { ...r, limiterHit, verdict: r.code !== 0 ? (limiterHit ? "PASS (refused by consent limiter)" : "PASS (refused, other reason)") : "FAIL (unexpectedly succeeded)", explorer: r.hash ? `${EXPLORER}/tx/${r.hash}` : null };
  }
  show("P0.4", out);
  return Object.values(out).every((v) => v.verdict.startsWith("PASS"));
}

async function p05(keys, owner) {
  const agent = await nativeClient(keys.agent.mnemonic, keys.agent.qor);
  const bad = await nativeClient(keys.bad.mnemonic, keys.bad.qor);
  // Re-grant BAD a fresh SendAuthorization (P0.1 revoked the first one).
  const g = await owner.send(
    [authz.grant({ granter: owner.address, grantee: keys.bad.qor, grant: { authorization: any({ typeUrl: "/cosmos.bank.v1beta1.SendAuthorization", value: { spendLimit: [{ denom: "uqor", amount: "100000" }] } }), expiration: EXPIRY() } })],
    "clawback P0.5 re-grant bad send",
  );
  show("P0.5-regrant", { ...g, explorer: `${EXPLORER}/tx/${g.hash}` });
  // BAD spends 0.01 QOR under the grant (should succeed).
  const spend1 = await bad.send(
    [authz.exec({ grantee: keys.bad.qor, msgs: [any(bank.send({ fromAddress: owner.address, toAddress: keys.good.qor, amount: [{ denom: "uqor", amount: "10000" }] }))] })],
    "clawback P0.5 bad spend before revoke",
  );
  show("P0.5-spend-before", { ...spend1, verdict: spend1.code === 0 ? "PASS" : "FAIL", explorer: `${EXPLORER}/tx/${spend1.hash}` });
  // Agent revokes in block N.
  const revoke = await agent.send(
    [authz.exec({ grantee: keys.agent.qor, msgs: [any(authz.revoke({ granter: owner.address, grantee: keys.bad.qor, msgTypeUrl: "/cosmos.bank.v1beta1.MsgSend" }))] })],
    "clawback P0.5 agent revoke",
  );
  show("P0.5-revoke", { ...revoke, verdict: revoke.code === 0 ? "PASS" : "FAIL", explorer: `${EXPLORER}/tx/${revoke.hash}` });
  // BAD spends again in block N+1 (must be refused). Explicit fee + sync mode:
  // "auto" simulation would throw before broadcast (the grant is gone), and
  // the refusal must be observed as a real delivered tx, not a sim error.
  const spend2 = await bad.send(
    [authz.exec({ grantee: keys.bad.qor, msgs: [any(bank.send({ fromAddress: owner.address, toAddress: keys.good.qor, amount: [{ denom: "uqor", amount: "10000" }] }))] })],
    "clawback P0.5 bad spend after revoke",
    EXPLICIT_FEE,
    "sync",
  );
  const afterOk = spend2.code !== 0;
  show("P0.5-spend-after", {
    ...spend2,
    verdict: afterOk ? "PASS (refused as expected)" : "FAIL (spend succeeded after revoke)",
    revokeHeight: revoke.height,
    explorer: spend2.hash ? `${EXPLORER}/tx/${spend2.hash}` : null,
  });
  // Same-block attempt: re-grant, then broadcast a spend and a revoke concurrently.
  const g2 = await owner.send(
    [authz.grant({ granter: owner.address, grantee: keys.bad.qor, grant: { authorization: any({ typeUrl: "/cosmos.bank.v1beta1.SendAuthorization", value: { spendLimit: [{ denom: "uqor", amount: "100000" }] } }), expiration: EXPIRY() } })],
    "clawback P0.5 re-grant 2 bad send",
  );
  show("P0.5-regrant2", { ...g2, explorer: `${EXPLORER}/tx/${g2.hash}` });
  const [spendRace, revokeRace] = await Promise.allSettled([
    bad.send(
      [authz.exec({ grantee: keys.bad.qor, msgs: [any(bank.send({ fromAddress: owner.address, toAddress: keys.good.qor, amount: [{ denom: "uqor", amount: "10000" }] }))] })],
      "clawback P0.5 race spend",
      EXPLICIT_FEE,
      "sync",
    ),
    agent.send(
      [authz.exec({ grantee: keys.agent.qor, msgs: [any(authz.revoke({ granter: owner.address, grantee: keys.bad.qor, msgTypeUrl: "/cosmos.bank.v1beta1.MsgSend" }))] })],
      "clawback P0.5 race revoke",
      EXPLICIT_FEE,
      "sync",
    ),
  ]);
  const s = spendRace.status === "fulfilled" ? spendRace.value : { code: "THROWN", rawLog: String(spendRace.reason).slice(0, 300) };
  const rv = revokeRace.status === "fulfilled" ? revokeRace.value : { code: "THROWN", rawLog: String(revokeRace.reason).slice(0, 300) };
  show("P0.5-race", {
    spend: s,
    revoke: rv,
    sameBlock: s.height !== undefined && s.height !== null && s.height === rv.height,
    note: "If spend.height <= revoke.height the spend landed first/same-block and succeeded; if spend.height > revoke.height it was refused.",
  });
  return spend1.code === 0 && revoke.code === 0 && afterOk;
}

async function p06() {
  const stats = await rest("/qorechain/ai/v1/stats");
  const config = await rest("/qorechain/ai/v1/config");
  show("P0.6-stats", { stats, config });
  // Control: dummy hash must return found:false.
  const dummy = await rest(`/qorechain/ai/v1/flagged/${"00".repeat(32)}`);
  show("P0.6-dummy", { dummy });
  // Walk recent txs for a real flagged tx, via the tx-search endpoint
  // (bulk listing) instead of one REST call per block: 250 blocks only held
  // 53 txs, and the flagged rate is ~1%, so a bigger sample is needed.
  const latest = await latestHeight();
  let tried = 0;
  let found = null;
  let listed = 0;
  outer: for (let hi = latest; hi > latest - 20000 && !found; hi -= 2000) {
    const lo = Math.max(1, hi - 1999);
    let pageKey = null;
    do {
      const q = `tx.height>=${lo} AND tx.height<=${hi}`;
      let path = `/cosmos/tx/v1beta1/txs?query=${encodeURIComponent(q)}&pagination.limit=100&order_by=ORDER_BY_DESC`;
      if (pageKey) path += `&pagination.key=${encodeURIComponent(pageKey)}`;
      const j = await rest(path);
      const txs = j.tx_responses ?? [];
      listed += txs.length;
      for (const tr of txs) {
        const hash = (tr.txhash ?? "").toUpperCase();
        if (!hash) continue;
        tried++;
        const f = await rest(`/qorechain/ai/v1/flagged/${hash}`);
        if (f.found) {
          found = { hash, height: Number(tr.height), response: f };
          break outer;
        }
      }
      pageKey = j.pagination?.next_key ?? null;
      if (tried % 100 === 0) await sleep(200);
    } while (pageKey && !found);
  }
  show("P0.6-flagged-search", { latestHeight: latest, txsListed: listed, hashesTried: tried, found });
  return !!found;
}

// ---------------------------------------------------------------- main
const phase = process.argv[2] ?? "all";
const fresh = process.argv.includes("--fresh");
const owner = await loadOwner();
let keys = loadKeys(fresh);
if (!keys) {
  keys = await genKeys();
  console.log("generated fresh throwaway keys -> /tmp/clawback-keys.json (chmod 600, never committed)");
}
const results = {};
try {
  if (phase === "setup" || phase === "all") await setup(keys, owner);
  if (phase === "p01" || phase === "all") results.p01 = await p01(keys, owner);
  if (phase === "p02" || phase === "all") results.p02 = await p02(keys, owner);
  if (phase === "p03" || phase === "all") results.p03 = await p03(keys, owner);
  if (phase === "p04" || phase === "all") results.p04 = await p04(keys, owner);
  if (phase === "p05" || phase === "all") results.p05 = await p05(keys, owner);
  if (phase === "p06" || phase === "all") results.p06 = await p06(keys, owner);
} catch (e) {
  console.error("PROBE ERROR:", e);
  record("error", { phase, error: String(e).slice(0, 1000) });
  process.exitCode = 1;
}
console.log("SUMMARY:", JSON.stringify(results));
record("summary", { phase, ...results });
if (results.p01 === false) {
  console.error("KILL-GATE: P0.1 FAILED — agent MsgExec{MsgRevoke} did not work. Do not build on that assumption.");
  process.exitCode = 1;
}
