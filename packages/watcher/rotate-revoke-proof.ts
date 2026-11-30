// Rotation revoke proof (30 Nov 2026) — the NEW unified agent revokes live.
// Same cycle as substitute-cycle.ts, but with the rotated agent
// (qor10f54…, key data/keys/agent-unified.json) under the §8b test owner
// qor178777… (key on disk; test owner only — never the deployer seed):
//   owner grants stranger SendAuthorization 10 QOR
//   -> stranger spends 0.01 QOR under it (code 0, grant proven live)
//   -> watcher scan (new agent key, old agent allow-listed so its
//      test-owner grants are untouched) revokes it (MsgExec{MsgRevoke})
//   -> stranger spends again -> refused on chain (code 2)
// Usage: npx tsx rotate-revoke-proof.ts
// (writes rotate-revoke-proof.json next to this file)
import { writeFileSync } from "node:fs";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { msg } from "@qorechain/sdk";
import { loadConfig } from "./src/config.js";
import { connectKey, plantSendGrant, type AgentConnection } from "./src/signer.js";
import { runScanPass } from "./src/watch.js";
import { Store } from "./src/store.js";
import { loadKeyFile } from "./src/keys.js";

const OUT = new URL("./rotate-revoke-proof.json", import.meta.url).pathname;
const OWNER_ADDR = "qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6";
const STRANGER_ADDR = "qor1q5j6aelh2qccya3j09py2wt9w2gv26k8af3thm";
const OLD_AGENT_ADDR = "qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9";
const NEW_AGENT_ADDR = "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l";
const cfg = loadConfig({
  ...process.env,
  CLAWBACK_OWNER: OWNER_ADDR,
  CLAWBACK_AGENT_KEY: "data/keys/agent-unified.json",
  CLAWBACK_ALLOWLIST: OLD_AGENT_ADDR, // keep the old agent's test-owner grants
});
const out: Record<string, unknown> = {
  startedAt: new Date().toISOString(),
  owner: OWNER_ADDR,
  stranger: STRANGER_ADDR,
  agent: NEW_AGENT_ADDR,
};

const ownerKey = await loadKeyFile("data/keys/verify2-owner.json");
const strangerKey = await loadKeyFile("data/keys/pass2-stranger.json");
const agentKey = await loadKeyFile("data/keys/agent-unified.json");
const ownerConn = await connectKey(cfg, ownerKey);
const strangerConn: AgentConnection = await connectKey(cfg, strangerKey);
const agentConn = await connectKey(cfg, agentKey);
console.log(`connected owner/stranger/agent=${agentConn.agentAddress} (hybrid-signed)`);

// 1. Plant the dangerous grant.
const plant = await plantSendGrant(ownerConn.tx, OWNER_ADDR, STRANGER_ADDR, "10000000");
console.log(`plant grant tx=${plant.transactionHash} height=${plant.height} code=${plant.code}`);
out.plantTx = { hash: plant.transactionHash, height: plant.height, code: plant.code };
if (plant.code !== 0) throw new Error("plant grant failed");

// 2. Stranger spends 0.01 QOR under the grant (proves it live).
const spendExec = () =>
  msg.authz.exec({
    grantee: STRANGER_ADDR,
    msgs: [
      {
        typeUrl: "/cosmos.bank.v1beta1.MsgSend",
        value: MsgSend.encode({
          fromAddress: OWNER_ADDR,
          toAddress: NEW_AGENT_ADDR,
          amount: [{ denom: "uqor", amount: "10000" }],
        }).finish(),
      },
    ],
  });
const spend1 = await strangerConn.tx.signAndBroadcast([spendExec()], "auto");
console.log(`spend-before tx=${spend1.transactionHash} height=${spend1.height} code=${spend1.code}`);
out.spendBeforeTx = { hash: spend1.transactionHash, height: spend1.height, code: spend1.code };
if (spend1.code !== 0) throw new Error("spend-before failed — grant not live");

// 3. Watcher scan with the NEW agent revokes it.
const store = new Store(cfg.dataDir);
const report = await runScanPass(cfg, store, agentConn);
const revoke = report.decisions.find(
  (d: { grantee: string; decision: string }) => d.grantee === STRANGER_ADDR && d.decision === "revoke",
);
console.log(`scan decisions: ${report.decisions.map((d: { grantee: string; decision: string }) => `${d.grantee.slice(0, 10)}:${d.decision}`).join(" ")}`);
console.log(`revoke decision: ${revoke ? `tx=${revoke.txHash} rules=${revoke.rulesHit.join(",")}` : "NONE"}`);
out.revokeDecision = revoke
  ? { txHash: revoke.txHash, rules: revoke.rulesHit, id: revoke.id }
  : null;
if (!revoke?.txHash) throw new Error("watcher did not revoke the planted grant");

// 4. Stranger spends again -> must be refused (code 2, authorization not found).
let spend2: { transactionHash: string; height?: number; code: number; rawLog?: string };
try {
  const r = await strangerConn.tx.signAndBroadcast([spendExec()], { gas: "400000", amount: [{ denom: "uqor", amount: "40000" }] });
  spend2 = { transactionHash: r.transactionHash, height: r.height, code: r.code, rawLog: r.rawLog };
} catch (e: unknown) {
  const err = e as { transactionHash?: string; code?: number; message?: string };
  spend2 = { transactionHash: err.transactionHash ?? "", code: err.code ?? -1, rawLog: err.message ?? "" };
}
console.log(`spend-after tx=${spend2.transactionHash} code=${spend2.code}`);
out.spendAfterTx = spend2;
if (spend2.code !== 2) throw new Error(`expected spend-after code 2, got ${spend2.code}`);

writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
console.log(`wrote ${OUT}`);
