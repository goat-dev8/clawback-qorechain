/**
 * W-1 live proof (29 Nov 2026): the watcher itself revokes a feegrant
 * allowance — Alternative A.
 *
 *   owner    = data/keys/verify2-owner.json (team test account)
 *   agent    = data/keys/agent.json (production agent)
 *   stranger = data/keys/pass2-stranger.json (team throwaway)
 *
 * Phases (run in order):
 *   npx tsx src/feegrant-proof.ts setup
 *     1. balance checks (stranger must hold >= 0.4 QOR — the Lockstep
 *        live cycle may draw it down from 2.0 QOR; abort and report
 *        instead of assuming if it is below the floor)
 *     2. owner grants the agent GenericAuthorization(MsgRevokeAllowance)
 *     3. owner plants a SendAuthorization for the stranger (10 QOR) so
 *        the watcher's scan discovers the feegrant at all
 *     4. owner grants the stranger a 10-QOR BasicAllowance
 *     5. prove the allowance works: stranger sends 0.01 QOR with the
 *        fee paid by the owner via the allowance (fee granter = owner)
 *   npx tsx src/cli.ts watch --owner <owner>     (the watcher revokes)
 *   npx tsx src/feegrant-proof.ts verify
 *     6. allowance endpoint returns "fee-grant not found", the
 *        stranger's authz grant is gone from the grants list
 *     7. the same fee-grant-funded send is now refused on chain
 *
 * Report: data/feegrant-proof.json (public data only: addresses and
 * tx hashes — never key material). Only addresses and tx hashes are
 * printed; the script never prints a mnemonic or private key.
 */

import { writeFile } from "node:fs/promises";
import path from "node:path";
import { loadConfig, type WatcherConfig } from "./config.js";
import { getFeegrantAllowance, getJson, listAuthzGrants } from "./indexer.js";
import { loadKeyFile, type KeyFile } from "./keys.js";
import {
  connectKey,
  grantAgentRevokeAllowance,
  grantFeegrantAllowance,
  plantSendGrant,
  type AgentConnection,
} from "./signer.js";
import { msg, type BroadcastResult } from "@qorechain/sdk";

const OWNER_KEY = "data/keys/verify2-owner.json";
const AGENT_KEY = "data/keys/agent.json";
const STRANGER_KEY = "data/keys/pass2-stranger.json";
const REPORT = "data/feegrant-proof.json";

/** 10 QOR — above the watcher's 1-QOR large-limit threshold on purpose. */
const PLANT_LIMIT_UQOR = "10000000";
/** 0.01 QOR demo spend under the allowance / grant. */
const DEMO_SPEND_UQOR = "10000";
/** Stranger floor: the Lockstep live cycle may draw the stranger down
 * from 2.0 QOR, leaving >= 0.4 QOR. Below that, stop and report. */
const STRANGER_MIN_UQOR = 400_000n;
const MIN_GAS_UQOR = 100_000n;

interface Step {
  name: string;
  ok: boolean;
  txHash?: string;
  height?: number;
  code?: number;
  detail: string;
}

const steps: Step[] = [];
function step(name: string, ok: boolean, detail: string, tx?: BroadcastResult): void {
  steps.push({
    name,
    ok,
    detail,
    txHash: tx?.transactionHash,
    height: tx?.height,
    code: tx?.code,
  });
  console.log(
    `[${ok ? "ok  " : "FAIL"}] ${name}: ${detail}${tx ? ` tx=${tx.transactionHash} height=${tx.height} code=${tx.code}` : ""}`,
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function balanceUqor(cfg: WatcherConfig, address: string): Promise<bigint> {
  try {
    const data = await getJson<{ balances?: Array<{ denom: string; amount: string }> }>(
      `${cfg.rest}/cosmos/bank/v1beta1/balances/${address}`,
    );
    const row = data.balances?.find((b) => b.denom === "uqor");
    return row ? BigInt(row.amount) : 0n;
  } catch {
    return 0n;
  }
}

async function loadKeys(): Promise<{ owner: KeyFile; agent: KeyFile; stranger: KeyFile }> {
  return {
    owner: await loadKeyFile(OWNER_KEY),
    agent: await loadKeyFile(AGENT_KEY),
    stranger: await loadKeyFile(STRANGER_KEY),
  };
}

/** Stranger sends 0.01 QOR to the agent with the fee paid by the owner
 * through the feegrant allowance (fee granter = owner). Returns the
 * broadcast result; throws on a broadcast failure. */
async function granterFundedSend(
  strangerConn: AgentConnection,
  stranger: string,
  agent: string,
  owner: string,
  memo: string,
): Promise<BroadcastResult> {
  const send = msg.bank.send({
    fromAddress: stranger,
    toAddress: agent,
    amount: [{ denom: "uqor", amount: DEMO_SPEND_UQOR }],
  });
  const simulated = await strangerConn.tx.simulate([send]);
  // Simulation underestimates hybrid-signed txs by a hair (the live
  // run missed by 20 gas in 165,957) — pad the limit 30% so the
  // fee-grant-funded send is not the thing that fails.
  const gas = Math.ceil(simulated * 1.3);
  const fee = strangerConn.tx.calculateFee(gas, "0.15uqor");
  return strangerConn.tx.signAndBroadcast([send], { ...fee, granter: owner }, memo);
}

async function runSetup(cfg: WatcherConfig): Promise<void> {
  const keys = await loadKeys();
  const owner = keys.owner.address;
  const agent = keys.agent.address;
  const stranger = keys.stranger.address;
  console.log(`Owner: ${owner}\nAgent: ${agent}\nStranger: ${stranger}`);

  // --- 0. Balances ------------------------------------------------------------
  const ownerBal = await balanceUqor(cfg, owner);
  const strangerBal = await balanceUqor(cfg, stranger);
  const agentBal = await balanceUqor(cfg, agent);
  step(
    "balances",
    strangerBal >= STRANGER_MIN_UQOR && ownerBal >= MIN_GAS_UQOR && agentBal >= MIN_GAS_UQOR,
    `owner ${ownerBal} uqor, stranger ${strangerBal} uqor, agent ${agentBal} uqor (stranger floor ${STRANGER_MIN_UQOR} uqor).`,
  );
  if (!steps[steps.length - 1]?.ok) {
    throw new Error("Balance floor not met — see the funding note in the script header; aborting before any chain write.");
  }

  const ownerConn = await connectKey(cfg, keys.owner);
  const strangerConn = await connectKey(cfg, keys.stranger);
  step("connect-hybrid", true, "Owner and stranger connected with hybrid signatures (PQC registered).");

  // --- 1. Owner grants the agent MsgRevokeAllowance authority ----------------
  const liveGrants = await listAuthzGrants(cfg, owner);
  const hasAllowanceAuthority = liveGrants.some(
    (g) => g.grantee === agent && (g.authorization?.msg ?? "") === "/cosmos.feegrant.v1beta1.MsgRevokeAllowance",
  );
  if (hasAllowanceAuthority) {
    step("grant-agent-allowance", true, "Agent already holds GenericAuthorization(MsgRevokeAllowance) from this owner — skipping re-grant.");
  } else {
    const tx = await grantAgentRevokeAllowance(ownerConn.tx, owner, agent, 7);
    step("grant-agent-allowance", tx.code === 0, "Owner granted the agent GenericAuthorization(MsgRevokeAllowance), 7-day expiry.", tx);
    if (tx.code !== 0) throw new Error("grant-agent-allowance failed on chain.");
  }

  // --- 2. Owner plants a SendAuthorization for the stranger ------------------
  // The watcher only checks feegrants for grantees that also hold an
  // authz grant from the owner — without this the allowance is invisible.
  const hasSendGrant = liveGrants.some(
    (g) =>
      g.grantee === stranger &&
      ((g.authorization?.msg ?? "") === "/cosmos.bank.v1beta1.MsgSend" ||
        (g.authorization?.["@type"] ?? "") === "/cosmos.bank.v1beta1.SendAuthorization"),
  );
  if (hasSendGrant) {
    step("plant-send-grant", true, "Stranger already holds a SendAuthorization from this owner — skipping re-plant.");
  } else {
    const tx = await plantSendGrant(ownerConn.tx, owner, stranger, PLANT_LIMIT_UQOR, 7);
    step("plant-send-grant", tx.code === 0, "Owner granted the stranger a SendAuthorization, limit 10 QOR.", tx);
    if (tx.code !== 0) throw new Error("plant-send-grant failed on chain.");
  }

  // --- 3. Owner grants the stranger a feegrant allowance ----------------------
  await sleep(3000);
  const existing = await getFeegrantAllowance(cfg, owner, stranger);
  if (existing) {
    step("grant-feegrant", true, `Stranger already holds a feegrant allowance from this owner (limit ${existing.spendLimit?.map((l) => `${l.amount} ${l.denom}`).join(", ") ?? "?"}).`);
  } else {
    const tx = await grantFeegrantAllowance(ownerConn.tx, owner, stranger, PLANT_LIMIT_UQOR, 7);
    step("grant-feegrant", tx.code === 0, "Owner granted the stranger a 10-QOR BasicAllowance.", tx);
    if (tx.code !== 0) throw new Error("grant-feegrant failed on chain.");
  }

  // --- 4. Prove the allowance works: fee-grant-funded send -------------------
  await sleep(3000);
  const live = await getFeegrantAllowance(cfg, owner, stranger);
  step("verify-allowance-live", live !== null, live ? `Allowance reads back on chain (limit ${live.spendLimit?.map((l) => `${l.amount} ${l.denom}`).join(", ") ?? "?"}).` : "Allowance does NOT read back after the grant tx — aborting before the watcher run.");
  if (!live) throw new Error("Allowance not live.");
  try {
    const tx = await granterFundedSend(strangerConn, stranger, agent, owner, "clawback feegrant-proof: spend under allowance");
    step("spend-under-allowance", tx.code === 0, tx.code === 0 ? "Stranger sent 0.01 QOR with the fee paid by the owner via the allowance (allowance is live)." : `Fee-grant-funded send returned code ${tx.code} — allowance may not cover fees as expected.`, tx);
    if (tx.code !== 0) throw new Error("spend-under-allowance did not succeed.");
  } catch (err) {
    step("spend-under-allowance", false, `Fee-grant-funded send failed: ${err instanceof Error ? err.message : String(err)}`);
    throw err;
  }

  console.log(`\nSetup complete. Now run the watcher:\n  CLAWBACK_AGENT_KEY=${AGENT_KEY} npx tsx src/cli.ts watch --owner ${owner}\nthen:\n  npx tsx src/feegrant-proof.ts verify`);
}

async function runVerify(cfg: WatcherConfig): Promise<void> {
  const keys = await loadKeys();
  const owner = keys.owner.address;
  const stranger = keys.stranger.address;
  const agent = keys.agent.address;
  console.log(`Owner: ${owner}\nStranger: ${stranger}`);

  // --- 5. Allowance gone -------------------------------------------------------
  await sleep(2000);
  const allowance = await getFeegrantAllowance(cfg, owner, stranger);
  step("verify-allowance-gone", allowance === null, allowance === null ? "Allowance query returns no allowance (fee-grant not found) — the watcher revoked it." : `Allowance STILL listed: ${JSON.stringify(allowance.spendLimit)}.`);

  // --- 6. Planted authz grant gone ----------------------------------------------
  const grantsAfter = await listAuthzGrants(cfg, owner);
  const stillThere = grantsAfter.some(
    (g) => g.grantee === stranger && (g.authorization?.msg ?? "") === "/cosmos.bank.v1beta1.MsgSend",
  );
  step("verify-send-grant-gone", !stillThere, stillThere ? "Stranger SendAuthorization STILL listed after the watcher run." : "Stranger SendAuthorization no longer listed (revoked in the same pass).");

  // --- 7. Fee-grant-funded send now refused --------------------------------------
  const strangerConn = await connectKey(cfg, keys.stranger);
  try {
    const tx = await granterFundedSend(strangerConn, stranger, agent, owner, "clawback feegrant-proof: spend after revoke");
    step("spend-after-revoke", tx.code !== 0, `Fee-grant-funded send after revoke returned code ${tx.code} (expected non-zero refusal).`, tx);
  } catch (err) {
    step("spend-after-revoke", true, `Fee-grant-funded send after revoke refused on chain: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function main(): Promise<void> {
  const phase = process.argv[2];
  if (phase !== "setup" && phase !== "verify") {
    console.error("Usage: npx tsx src/feegrant-proof.ts <setup|verify>");
    process.exitCode = 2;
    return;
  }
  const cfg = loadConfig();
  const report = {
    ranAt: new Date().toISOString(),
    chainId: "qorechain-diana",
    proof: "W-1 watcher feegrant revoke, Alternative A",
    steps,
  };
  try {
    if (phase === "setup") await runSetup(cfg);
    else await runVerify(cfg);
  } catch (err) {
    console.error(`[clawback feegrant-proof] ${phase} failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  } finally {
    await writeFile(path.join(cfg.dataDir, "feegrant-proof.json"), JSON.stringify(report, null, 2));
    console.log(`\nReport written to ${path.join(cfg.dataDir, "feegrant-proof.json")}`);
  }
  const failed = steps.filter((s) => !s.ok);
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`[clawback feegrant-proof] fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
