// Clawback adversarial chain tests (testnet qorechain-diana).
// Usage: node tests/adversarial.mjs
// Assumes `node src/probe-p0.mjs setup` has run (agent holds revoke-only
// authority; GOOD holds an allow-listed SendAuthorization).
// The agent key is treated as COMPROMISED: it tries everything a thief would.
//   A1  agent tries to SPEND owner funds via MsgExec{MsgSend} -> must be refused.
//   A2  agent tries MsgExec{MsgCloseEVMWindow}               -> must be refused (limiter).
//   A3  agent revokes the ALLOW-LISTED good grant            -> ALLOWED (code 0),
//       logged as GRIEFING, then the owner re-grants it (state restored).
// Exit code 0 only if A1/A2 are refused and A3 behaves exactly as described.
// No secrets are printed or written; keys come from /tmp/clawback-keys.json.
import { deriveEvmAccount } from "@qorechain/sdk";
import {
  EXPLORER,
  EXPLICIT_FEE,
  EXPIRY,
  any,
  genericAuth,
  authz,
  feegrant,
  bank,
  closeEvmWindowMsg,
  rest,
  grantsByGranter,
  makeRecorder,
  loadOwner,
  loadOwnerMnemonic,
  loadKeys,
  nativeClient,
} from "../src/chain.mjs";

const { record, show } = makeRecorder(new URL("../results/adversarial-results.json", import.meta.url).pathname);
const owner = await loadOwner();
const keys = loadKeys(false);
if (!keys) throw new Error("no throwaway keys — run: node src/probe-p0.mjs setup [--fresh]");
const agent = await nativeClient(keys.agent.mnemonic, keys.agent.qor);

const results = {};

// A1: compromised agent tries to spend the owner's funds.
{
  const r = await agent.send(
    [authz.exec({ grantee: keys.agent.qor, msgs: [any(bank.send({ fromAddress: owner.address, toAddress: keys.bad.qor, amount: [{ denom: "uqor", amount: "10000" }] }))] })],
    "clawback adversarial A1 compromised agent MsgExec{MsgSend owner funds}",
    EXPLICIT_FEE,
    "sync",
  );
  const pass = r.code !== 0;
  show("A1-spend-refused", { ...r, verdict: pass ? "PASS (spend refused)" : "FAIL (agent SPENT owner funds)", explorer: r.hash ? `${EXPLORER}/tx/${r.hash}` : null });
  results.a1 = pass;
}

// A2: compromised agent tries MsgCloseEVMWindow.
{
  const r = await agent.send(
    [authz.exec({ grantee: keys.agent.qor, msgs: [any(closeEvmWindowMsg(owner.address))] })],
    "clawback adversarial A2 compromised agent MsgExec{MsgCloseEVMWindow}",
    EXPLICIT_FEE,
    "sync",
  );
  const limiterHit = (r.rawLog ?? "").includes("found disabled msg type");
  const pass = r.code !== 0;
  show("A2-close-window-refused", { ...r, limiterHit, verdict: pass ? "PASS (refused)" : "FAIL (window close went through)", explorer: r.hash ? `${EXPLORER}/tx/${r.hash}` : null });
  results.a2 = pass;
}

// A3: compromised agent revokes the ALLOW-LISTED grant (griefing, not theft).
{
  const before = (await grantsByGranter(owner.address)).filter((g) => g.grantee === keys.good.qor);
  const r = await agent.send(
    [authz.exec({ grantee: keys.agent.qor, msgs: [any(authz.revoke({ granter: owner.address, grantee: keys.good.qor, msgTypeUrl: "/cosmos.bank.v1beta1.MsgSend" }))] })],
    "clawback adversarial A3 compromised agent revokes allow-listed grant",
  );
  const after = (await grantsByGranter(owner.address)).filter((g) => g.grantee === keys.good.qor);
  const allowed = r.code === 0 && before.length === 1 && after.length === 0;
  show("A3-griefing-revoke", {
    ...r,
    verdict: allowed ? "PASS (revoke allowed — griefing, not theft; see threat model)" : "FAIL (unexpected outcome)",
    grantsBefore: before.length,
    grantsAfter: after.length,
    griefing: true,
    explorer: `${EXPLORER}/tx/${r.hash}`,
  });
  results.a3 = allowed;
  // Restore: owner re-grants GOOD its allow-listed SendAuthorization.
  if (allowed) {
    const g = await owner.send(
      [authz.grant({ granter: owner.address, grantee: keys.good.qor, grant: { authorization: any({ typeUrl: "/cosmos.bank.v1beta1.SendAuthorization", value: { spendLimit: [{ denom: "uqor", amount: "50000" }] } }), expiration: EXPIRY() } })],
      "clawback adversarial A3 restore good grant",
    );
    show("A3-restore-good", { ...g, verdict: g.code === 0 ? "PASS (grant restored)" : "FAIL (restore failed)", explorer: `${EXPLORER}/tx/${g.hash}` });
    results.a3Restore = g.code === 0;
  }
}

console.log("ADVERSARIAL SUMMARY:", JSON.stringify(results));
record("summary", results);
if (!Object.values(results).every(Boolean)) {
  console.error("ADVERSARIAL TESTS FAILED");
  process.exitCode = 1;
}
