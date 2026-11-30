// Operator anchor for a Clawback round-3 decision (30 Nov 2026).
// The production agent cannot anchor: its legacy coin-118 key cannot sign
// EVM txs for its own account (see docs/EVIDENCE.md §11 — rotating the
// agent to a unified account is a user/owner decision, not done here).
// DecisionLog.anchor() is permissionless, so the OPERATOR (deployer,
// unified account qor1h8zf7 / 0xB9c49f02…) anchors the decision hash
// instead, and the record says so — anchoredBy is the deployer, NOT the
// agent. The revoke itself stands on its own tx + memo either way.
// Usage: npx tsx anchor-operator.ts <decision-id>   (e.g. dec-bc8bbd988ffc)
// The operator seed is read transiently from ~/workspace/user/files/env.txt
// (same pattern as packages/probes/src/chain.mjs) and never printed,
// logged, or written anywhere.
import { readFileSync, writeFileSync } from "node:fs";
import { deriveUnifiedAccount } from "@qorechain/sdk";
import { anchorDecision } from "./src/evmAnchor.js";
import { loadConfig, DECISION_LOG_DEFAULT } from "./src/config.js";
import type { DecisionEntry } from "./src/store.js";

const id = process.argv[2];
if (!id) {
  console.error("usage: npx tsx anchor-operator.ts <decision-id>");
  process.exit(2);
}
const lines = readFileSync("data/decisions.jsonl", "utf8").split("\n").filter(Boolean);
const entry = lines
  .map((l) => JSON.parse(l) as DecisionEntry)
  .find((e) => e.id === id || e.hash.startsWith(id.replace(/^0x/, "")));
if (!entry) {
  console.error(`decision ${id} not found in data/decisions.jsonl`);
  process.exit(1);
}
console.log(`decision ${entry.id} hash=${entry.hash} rules=${entry.rulesHit.join(",")} tx=${entry.txHash}`);

const env = readFileSync(process.env.HOME + "/workspace/user/files/env.txt", "utf8");
const seed = env.split(/\r?\n/).find((l) => l.startsWith("seed="))!.slice(5).trim();
const unified = await deriveUnifiedAccount(seed);
console.log(`operator (unified deployer): ${unified.cosmos} / ${unified.evm}`);
if (unified.cosmos !== "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz") {
  console.error("operator seed does not derive the deployer account — aborting");
  process.exit(1);
}
// The deployer holds a live unscoped EVM window, so ensureAgentWindow
// inside anchorDecision will NOT open one (no Cosmos tx). The tx client
// is a stub that throws if ever called — the anchor leg is EVM-only.
const agent = {
  client: null,
  tx: {
    signAndBroadcast: () => {
      throw new Error("operator anchor must not need a Cosmos tx (live window expected)");
    },
  },
  agentAddress: unified.cosmos,
  evmAddress: unified.evm,
  evmPrivateKey: Buffer.from(unified.privateKey.slice(2), "hex"),
} as never;
const cfg = loadConfig({ ...process.env, CLAWBACK_OWNER: entry.owner });
const res = await anchorDecision(agent, cfg, entry);
console.log(`ANCHORED decision ${entry.hash.slice(0, 16)}…`);
console.log(`  anchor tx: ${res.txHash} block=${res.blockNumber} gas=${res.gasUsed}`);
console.log(`  anchoredBy: ${res.anchoredBy} (operator deployer, NOT the agent)`);
console.log(`  window opened this call: ${res.openTxHash ?? "no — used the deployer's live window"}`);
console.log(`  verify: cast call ${DECISION_LOG_DEFAULT} "anchored(bytes32)" 0x${entry.hash} --rpc-url https://evm-testnet.qore.host`);
const record = {
  project: "clawback",
  version: "decision-v1",
  probe: "round3-2026-11-30",
  decision: entry.decision,
  rule: entry.rulesHit.join(","),
  granter: entry.owner,
  grantee: entry.grantee,
  msgTypeUrl: entry.msgTypeUrl,
  revokeTx: entry.txHash,
  decisionHash: `0x${entry.hash}`,
  anchorTx: res.txHash,
  anchorBlock: res.blockNumber.toString(),
  anchoredBy: res.anchoredBy,
  anchoredByNote: "operator deployer (unified account) — the production agent key cannot sign EVM txs for its own account (EVIDENCE §11); anchor() is permissionless",
  decisionLog: DECISION_LOG_DEFAULT,
  explorer: `https://explore.qore.network/tx/${res.txHash}`,
};
writeFileSync("../../contracts/anchor-round3.json", JSON.stringify(record, null, 2) + "\n");
console.log("record: contracts/anchor-round3.json");
