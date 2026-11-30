/**
 * sweep-old-agent.ts — one-off: move the RETIRED agent's remaining balance
 * to the production (rotated) agent so the hosted watcher can pay revoke
 * fees. 30 Nov 2026.
 *
 *   npx tsx src/sweep-old-agent.ts
 *
 * Why: the rotation (docs/EVIDENCE.md §13) left the old agent
 * `qor12gcm3…` with ~271k uqor of testnet dust and the new agent
 * `qor10f54…` with ~125k uqor — about 3 revoke fees. A live watcher
 * against the deployer meets 12 stale probe grants on its first polls
 * (12 × 40,000 uqor in fees), so the production agent needs the
 * retired balance first. The sweep is signed with the OLD agent's own
 * key file (data/keys/agent.json) — the deployer/env seed is never
 * used or read. Fee is the fixed 40,000 uqor from the signer's table.
 *
 * Sends (balance - 40,000) uqor and leaves the old agent at 0. Prints
 * addresses and the tx hash only — never a key.
 */
import { msg } from "@qorechain/sdk";
import { loadConfig } from "./config.js";
import { loadKeyFile } from "./keys.js";
import { connectKey } from "./signer.js";

const OLD_KEY = "data/keys/agent.json";
const NEW_AGENT = "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l";
const FEE_UQOR = 40_000n;

async function main(): Promise<void> {
  const cfg = loadConfig();
  const key = await loadKeyFile(OLD_KEY);
  console.log(`old agent: ${key.address}`);
  console.log(`new agent: ${NEW_AGENT}`);

  const balRes = await fetch(
    `${cfg.rest}/cosmos/bank/v1beta1/balances/${key.address}`,
  );
  if (!balRes.ok) throw new Error(`balance read failed: HTTP ${balRes.status}`);
  const balJson = (await balRes.json()) as {
    balances: { denom: string; amount: string }[];
  };
  const balance = BigInt(
    balJson.balances.find((b) => b.denom === "uqor")?.amount ?? "0",
  );
  console.log(`old agent balance: ${balance} uqor`);
  if (balance <= FEE_UQOR + 10_000n) {
    console.log("Nothing worth sweeping — leaving the balance alone.");
    return;
  }
  const amount = balance - FEE_UQOR;
  console.log(`sending: ${amount} uqor (fee ${FEE_UQOR} uqor)`);

  const conn = await connectKey(cfg, key);
  // Top-level messages use the SDK's composer (plain object value) —
  // pre-encoded MsgSend bytes encode as EMPTY on chain ("empty address
  // string is not allowed"; same trap as the D2 failed-revoke entry).
  const send = msg.bank.send({
    fromAddress: key.address,
    toAddress: NEW_AGENT,
    amount: [{ denom: "uqor", amount: amount.toString() }],
  });
  const res = await conn.tx.signAndBroadcast(
    [send],
    "auto",
    "clawback: sweep retired agent balance to production agent",
  );
  console.log(`tx: ${res.transactionHash} code=${res.code} height=${res.height} gasUsed=${res.gasUsed}`);
  if (res.code !== 0) {
    console.log(`raw log: ${res.rawLog}`);
    throw new Error(`sweep failed with code ${res.code}`);
  }
  console.log("Sweep landed.");
}

main().catch((e) => {
  console.error(String(e?.message ?? e));
  process.exit(1);
});
