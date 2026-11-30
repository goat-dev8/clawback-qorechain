// Round-3 substitute spend-refusal cycle (30 Nov 2026).
// The LAB stranger key (qor1lwde06…) was lost from disk, so the lab's own
// step 3 (the stranger spends after the revoke) cannot run as designed.
// This runs the IDENTICAL cycle with pass2-stranger (key on disk, funded)
// under the §8b owner qor178777… (key on disk; the production agent still
// holds MsgRevoke + MsgRevokeAllowance from them), via the watcher itself:
//   owner grants stranger SendAuthorization 10 QOR
//   -> stranger spends 0.01 QOR under it (code 0, grant proven live)
//   -> watcher scan revokes it (agent MsgExec{MsgRevoke})
//   -> stranger spends again -> refused on chain (code 2, "authorization not found")
// The refusal hash is then pasted into the lab page's step 3, which binds
// refusals to the lab grant (owner -> TEAM stranger) — so the page is
// EXPECTED to reject this substitute hash with a mismatch. That rejection
// is itself the live proof the binding check works; the substitute cycle's
// own txs are the refusal evidence. No user wallets touched.
// Usage: npx tsx substitute-cycle.ts   (writes substitute-cycle.json here)
import { readFileSync, writeFileSync } from "node:fs";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { msg } from "@qorechain/sdk";
import { loadConfig } from "./src/config.js";
import { connectKey, plantSendGrant, type AgentConnection } from "./src/signer.js";
import { runScanPass } from "./src/watch.js";
import { Store } from "./src/store.js";
import { loadKeyFile } from "./src/keys.js";

const OUT = "/home/hatch/workspace/qorechain-friend/outside-sim/clawback-sim/substitute-cycle.json";
const OWNER_ADDR = "qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6";
const STRANGER_ADDR = "qor1q5j6aelh2qccya3j09py2wt9w2gv26k8af3thm";
const AGENT_ADDR = "qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9";
const cfg = loadConfig({ ...process.env, CLAWBACK_OWNER: OWNER_ADDR });
const out: Record<string, unknown> = { startedAt: new Date().toISOString(), owner: OWNER_ADDR, stranger: STRANGER_ADDR, agent: AGENT_ADDR };

const ownerKey = await loadKeyFile("data/keys/verify2-owner.json");
const strangerKey = await loadKeyFile("data/keys/pass2-stranger.json");
const agentKey = await loadKeyFile("data/keys/agent.json");
const ownerConn = await connectKey(cfg, ownerKey);
const strangerConn: AgentConnection = await connectKey(cfg, strangerKey);
const agentConn = await connectKey(cfg, agentKey);
console.log("connected owner/stranger/agent (hybrid-signed)");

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
          toAddress: AGENT_ADDR,
          amount: [{ denom: "uqor", amount: "10000" }],
        }).finish(),
      },
    ],
  });
const spendOk = await strangerConn.tx.signAndBroadcast([spendExec()], "auto", "clawback round3 substitute: spend under grant");
console.log(`spend-under-grant tx=${spendOk.transactionHash} height=${spendOk.height} code=${spendOk.code}`);
out.spendOkTx = { hash: spendOk.transactionHash, height: spendOk.height, code: spendOk.code };
if (spendOk.code !== 0) throw new Error("spend under grant failed — grant not live?");

// 3. Watcher scan (single pass) revokes it.
const store = new Store(cfg.dataDir);
const pass = await runScanPass(cfg, store, agentConn);
const revoke = pass.revokesSubmitted.find((r) => r.grantee === STRANGER_ADDR);
console.log(`watcher revoke: ${revoke ? `tx=${revoke.txHash}` : "NONE — " + JSON.stringify(pass.decisions.map((d) => ({ g: d.grantee.slice(0, 12), d: d.decision, r: d.rulesHit })))}`);
out.watcherRevokeTx = revoke?.txHash ?? null;
if (!revoke) throw new Error("watcher did not revoke the substitute grant");

// 4. Stranger spends again — must be refused on chain.
// NOTE: with fee "auto" the SDK simulates first, and the simulation
// itself throws "authorization not found" (keeper.go:146) before any
// broadcast — so the refusal never becomes a tx. An explicit fee skips
// simulation and the tx lands included with code 2 (same as P0.5's
// spend-after tx CC6D939B…). The SDK then THROWS a QoreTxError on the
// non-zero code, so catch it and read the tx hash off the error.
const explicitFee = { amount: [{ denom: "uqor", amount: "37500" }], gas: "250000" };
let spendAfter: { transactionHash: string; height?: number; code: number; rawLog?: string };
try {
  spendAfter = await strangerConn.tx.signAndBroadcast(
    [spendExec()],
    explicitFee,
    "clawback round3 substitute: spend after revoke",
  );
} catch (err) {
  const e = err as { txHash?: string; transactionHash?: string; code?: number; rawLog?: string };
  const hash = e.txHash ?? e.transactionHash;
  if (!hash) throw err;
  spendAfter = { transactionHash: hash, code: e.code ?? 2, rawLog: e.rawLog ?? "" };
  console.log(`(spend-after threw QoreTxError as expected for code ${spendAfter.code}; tx ${hash} is on chain)`);
}
console.log(`spend-after-revoke tx=${spendAfter.transactionHash} height=${spendAfter.height} code=${spendAfter.code}`);
console.log(`rawLog: ${(spendAfter.rawLog ?? "").slice(0, 300)}`);
out.spendRefusedTx = { hash: spendAfter.transactionHash, height: spendAfter.height, code: spendAfter.code, rawLog: spendAfter.rawLog ?? "" };
if (spendAfter.code !== 2 || !(spendAfter.rawLog ?? "").includes("authorization not found")) {
  throw new Error(`expected code 2 "authorization not found", got code ${spendAfter.code}`);
}
console.log("SUBSTITUTE CYCLE COMPLETE: grant -> spend OK -> watcher revoke -> spend refused (code 2)");
writeFileSync(OUT, JSON.stringify(out, null, 2));
