/**
 * Local Attack Lab spend-proof runner (live test, 30 Nov 2026).
 *
 * Why this script exists: the hosted watcher can never run the lab
 * spend probe — the probe only fires if (isLab && opts.labStranger),
 * and the stranger key (data/keys/attack-lab-stranger.json, gitignored,
 * VM-only) is never injected into Render. So the probe runs HERE, on
 * the operator machine, around the HOSTED watcher's revoke.
 *
 * Second live finding (30 Nov 2026, this run): the stranger must be
 * PQC-registered and sign HYBRID. Its first attempt signed classically
 * (connectClassicalKey) and the chain refused it before inclusion —
 * "invalid public key (account has no PQC key and classical fallback
 * is disabled: classical fallback not allowed)" (attempt tx
 * 06838917D87643E10433DE619A24B69C4C19A9AD18E9DC7A1BC933E183F8BB7D,
 * never indexed). The chain runs hybrid_signature_mode: required,
 * allow_classical_fallback: false, so a unified account's only
 * classical message is the PQC-registration bootstrap itself
 * (Tillmark step5 precedent). connectKey registers the stranger's
 * canonical PQC key first, then the spends go hybrid. The stranger
 * is topped up from the agent key when short: registration (60k) +
 * two spends (40k each) need 140k; it held 120k.
 *
 *   1. (optional) fund the lab owner from the agent key — the
 *      throwaway owners are all nearly drained; funding is free.
 *   2. plant the lab grant from the owner key: SendAuthorization,
 *      50,000 uqor (0.05 QOR), 7-day expiry, to the TEAM stranger —
 *      the same grant the /lab page plants, same memo, built with the
 *      same construction as signer.ts plantSendGrant.
 *   3. poll the grants list every 2s; the instant the grant is visible,
 *      fire spend-before via labSpend.ts attemptLabSpend (the watcher's
 *      own probe — this script invents no probe). Expect code 0.
 *   4. poll until the grant disappears (the hosted watcher revoked it),
 *      find the revoke tx via CometBFT tx_search
 *      (message.sender = the agent), and verify it on chain.
 *   5. fire spend-after via attemptLabSpend. Expect code 2,
 *      "authorization not found".
 *
 * This script NEVER revokes and NEVER anchors — only the plant, the
 * funding, and the two spends. The revoke and the DecisionLog anchor
 * are the hosted watcher's work; this script only reads them.
 *
 * Run ONLY while holding the rig-lock. One attempt per invocation: if
 * spend-before comes back refused, the hosted watcher won the race —
 * re-run for a fresh grant (new expiry = new revoke instance).
 *
 * Usage (from packages/watcher):
 *   npx tsx src/lab-run.ts [--owner-key data/keys/verify2-owner.json]
 *                           [--fund-uqor 200000] [--no-fund]
 * Resume a run that planted + spend-before'd but died before
 * spend-after (pass the verified values; no re-plant):
 *   npx tsx src/lab-run.ts --resume-plant-tx <hash> --resume-plant-height <n>
 *     --resume-before-tx <hash> --resume-before-height <n>
 *     [--resume-revoke-tx <hash> --resume-revoke-height <n> --resume-revoke-memo <memo>]
 */
import { SendAuthorization } from "cosmjs-types/cosmos/bank/v1beta1/authz";
import { msg } from "@qorechain/sdk";
import { loadConfig, AGENT_ADDRESS, MSG_SEND } from "./config.js";
import { loadKeyFile } from "./keys.js";
import { connectKey, expiryTimestamp } from "./signer.js";
import { attemptLabSpend, ATTACK_LAB_STRANGER } from "./labSpend.js";
import { listAuthzGrants } from "./indexer.js";

const REST = "https://api-testnet.qore.host";
const RPC = "https://rpc-testnet.qore.host";
const OWNER = "qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6"; // verify2-owner (§8b owner): throwaway, local key, agent installed
const FUND_UQOR_DEFAULT = "200000";
const LAB_LIMIT_UQOR = "50000";
const PLANT_MEMO = "Clawback lab: risky test grant (TEAM stranger)";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return (await res.json()) as T;
}
async function balanceOf(address: string): Promise<bigint> {
  const d = await getJson<{ balances?: { denom: string; amount: string }[] }>(
    `${REST}/cosmos/bank/v1beta1/balances/${address}`,
  );
  return BigInt(d.balances?.find((b) => b.denom === "uqor")?.amount ?? "0");
}
async function labGrantLive(cfg: ReturnType<typeof loadConfig>): Promise<boolean> {
  const grants = await listAuthzGrants(cfg, OWNER);
  return grants.some(
    (g) =>
      g.grantee === ATTACK_LAB_STRANGER &&
      ((g.authorization?.msg ?? "") === MSG_SEND ||
        (g.authorization?.["@type"] ?? "") === "/cosmos.bank.v1beta1.SendAuthorization"),
  );
}
/** Find the hosted revoke for this run: the newest agent-sent tx whose
 * decoded body names this granter+grantee and carries a clawback: memo.
 * Fallback: a clawback:-memo agent tx that landed after spend-before
 * (the nested MsgRevoke is not always decoded in the REST body).
 * Transient RPC failures (the endpoint 500s occasionally) return null
 * so the caller retries instead of dying mid-run. */
async function findRevokeTx(spendBeforeHeight: number): Promise<{ hash: string; height: number; memo: string } | null> {
  const q = encodeURIComponent(`message.sender='${AGENT_ADDRESS}'`);
  let d: { result?: { txs?: { hash: string; height: string }[] } } | null = null;
  for (let i = 0; i < 5; i++) {
    try {
      d = await getJson<{ result?: { txs?: { hash: string; height: string }[] } }>(
        `${RPC}/tx_search?query=${q}&prove=false&page=1&per_page=10&order_by=%22desc%22`,
      );
      break;
    } catch (err) {
      console.log(`[lab-run] tx_search attempt ${i + 1} failed: ${err instanceof Error ? err.message : String(err)}`);
      await sleep(3000);
    }
  }
  if (!d) return null;
  let fallback: { hash: string; height: number; memo: string } | null = null;
  for (const t of d.result?.txs ?? []) {
    let full: { tx?: { body?: { memo?: string } }; tx_response?: { height?: string } };
    try {
      full = await getJson<{ tx?: { body?: { memo?: string } }; tx_response?: { height?: string } }>(
        `${REST}/cosmos/tx/v1beta1/txs/${t.hash}`,
      );
    } catch {
      continue;
    }
    const memo = full.tx?.body?.memo ?? "";
    const height = Number(full.tx_response?.height ?? t.height);
    if (!memo.startsWith("clawback:")) continue;
    const raw = JSON.stringify(full.tx?.body ?? {});
    if (raw.includes(OWNER) && raw.includes(ATTACK_LAB_STRANGER)) {
      return { hash: t.hash, height, memo };
    }
    if (!fallback && height > spendBeforeHeight) fallback = { hash: t.hash, height, memo };
  }
  if (fallback) console.log("[lab-run] note: revoke matched by memo + height window (nested MsgRevoke not decoded in REST body).");
  return fallback;
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  const ownerKeyPath = arg("--owner-key") ?? "data/keys/verify2-owner.json";
  const noFund = process.argv.includes("--no-fund");
  const fundUqor = arg("--fund-uqor") ?? FUND_UQOR_DEFAULT;
  const record: Record<string, unknown> = {
    owner: OWNER,
    stranger: ATTACK_LAB_STRANGER,
    agent: AGENT_ADDRESS,
    ranAt: new Date().toISOString(),
  };

  // 0. Stranger connection (hybrid — connectKey registers its canonical
  // PQC key first when missing; classical spends are refused on chain).
  // Top the stranger up from the agent key when short: registration
  // (60k) + two spends (40k each) need 140k; top up to 200k.
  const strangerBal = await balanceOf(ATTACK_LAB_STRANGER);
  console.log(`[lab-run] stranger balance: ${strangerBal} uqor`);
  let agentConn: Awaited<ReturnType<typeof connectKey>> | null = null;
  const agentKey = await loadKeyFile(cfg.agentKeyPath);
  if (strangerBal < 150000n) {
    agentConn = await connectKey(cfg, agentKey);
    console.log(`[lab-run] agent connected: ${agentConn.agentAddress}`);
    const topUp = String(200000n - strangerBal);
    const send = msg.bank.send({
      fromAddress: agentConn.agentAddress,
      toAddress: ATTACK_LAB_STRANGER,
      amount: [{ denom: "uqor", amount: topUp }],
    });
    const res = await agentConn.tx.signAndBroadcast([send], "auto", "clawback lab: fund attack-lab stranger");
    console.log(`[lab-run] stranger fund tx=${res.transactionHash} height=${res.height} code=${res.code}`);
    if (res.code !== 0) throw new Error(`Stranger funding failed (code ${res.code}): ${res.rawLog ?? ""}`);
    record.strangerFundTx = res.transactionHash;
    record.strangerFundHeight = res.height;
    record.strangerFundAmountUqor = topUp;
  }
  const strangerKey = await loadKeyFile("data/keys/attack-lab-stranger.json");
  const stranger = await connectKey(cfg, strangerKey);
  console.log(`[lab-run] stranger connected (hybrid): ${stranger.agentAddress}`);
  if (stranger.agentAddress !== ATTACK_LAB_STRANGER) throw new Error("Stranger key address mismatch.");

  // --resume: a previous run planted and spend-before'd but died before
  // spend-after (e.g. a transient tx_search 500). Resume from the known
  // plant + spend-before instead of planting a fresh grant:
  //   --resume-plant-tx <hash> --resume-plant-height <n>
  //   --resume-before-tx <hash> --resume-before-height <n>
  const resumePlantTx = arg("--resume-plant-tx");
  const resume =
    resumePlantTx === undefined
      ? null
      : {
          plantTx: resumePlantTx,
          plantHeight: Number(arg("--resume-plant-height") ?? "0"),
          spendBeforeTx: arg("--resume-before-tx") ?? "",
          spendBeforeHeight: Number(arg("--resume-before-height") ?? "0"),
        };
  if (resume) {
    record.plantTx = resume.plantTx;
    record.plantHeight = resume.plantHeight;
    record.spendBeforeTx = resume.spendBeforeTx;
    record.spendBeforeHeight = resume.spendBeforeHeight;
    record.spendBeforeCode = 0;
    console.log(`[lab-run] resuming: plant ${resume.plantTx} h${resume.plantHeight}, spend-before ${resume.spendBeforeTx} h${resume.spendBeforeHeight}`);
  }

  // 1. Fund the owner from the agent key when it is short.
  const ownerBal = await balanceOf(OWNER);
  console.log(`[lab-run] owner balance: ${ownerBal} uqor`);
  if (!resume && !noFund && ownerBal < 150000n) {
    agentConn = agentConn ?? (await connectKey(cfg, agentKey));
    if (!agentConn) throw new Error("Agent connection missing.");
    const send = msg.bank.send({
      fromAddress: agentConn.agentAddress,
      toAddress: OWNER,
      amount: [{ denom: "uqor", amount: fundUqor }],
    });
    const res = await agentConn.tx.signAndBroadcast([send], "auto", "clawback lab: fund verify2 owner");
    console.log(`[lab-run] fund tx=${res.transactionHash} height=${res.height} code=${res.code}`);
    if (res.code !== 0) throw new Error(`Funding failed (code ${res.code}): ${res.rawLog ?? ""}`);
    record.fundTx = res.transactionHash;
    record.fundHeight = res.height;
    record.fundAmountUqor = fundUqor;
  }

  // 2. Owner connection (hybrid path — same as the watcher) + plant.
  // Skipped on --resume: the grant is already planted (and by now
  // probably already revoked — step 4 only needs it gone).
  let before: Awaited<ReturnType<typeof attemptLabSpend>> | null = null;
  if (!resume) {
    const ownerKey = await loadKeyFile(ownerKeyPath);
    const owner = await connectKey(cfg, ownerKey);
    console.log(`[lab-run] owner connected: ${owner.agentAddress}`);
    const authValue = SendAuthorization.encode({
      spendLimit: [{ denom: "uqor", amount: LAB_LIMIT_UQOR }],
      allowList: [],
    }).finish();
    const grant = msg.authz.grant({
      granter: OWNER,
      grantee: ATTACK_LAB_STRANGER,
      grant: {
        authorization: { typeUrl: "/cosmos.bank.v1beta1.SendAuthorization", value: authValue },
        expiration: expiryTimestamp(7),
      },
    });
    const plant = await owner.tx.signAndBroadcast([grant], "auto", PLANT_MEMO);
    console.log(`[lab-run] plant tx=${plant.transactionHash} height=${plant.height} code=${plant.code}`);
    if (plant.code !== 0) throw new Error(`Plant failed (code ${plant.code}): ${plant.rawLog ?? ""}`);
    record.plantTx = plant.transactionHash;
    record.plantHeight = plant.height;

    // 3. Spend-before: the instant the grant is visible on chain.
    for (let i = 0; i < 30; i++) {
      if (await labGrantLive(cfg)) break;
      await sleep(2000);
    }
    if (!(await labGrantLive(cfg))) throw new Error("Lab grant never appeared in the grants list.");
    before = await attemptLabSpend(stranger.tx, stranger.agentAddress, OWNER, "spend-before");
    console.log(
      `[lab-run] spend-before tx=${before.txHash} height=${before.height} code=${before.code} rawLog=${(before.rawLog ?? "").slice(0, 200)}`,
    );
    record.spendBeforeTx = before.txHash;
    record.spendBeforeHeight = before.height;
    record.spendBeforeCode = before.code;
    if (before.code !== 0) {
      throw new Error(
        `spend-before REFUSED (code ${before.code}): the hosted watcher revoked before the probe fired — re-run for a fresh grant.`,
      );
    }
  }

  // 4. Wait for the hosted revoke (grant disappears), then find its tx.
  // --resume-revoke-tx/height/memo skips the tx_search lookup entirely
  // (the RPC 500s persistently under load — the revoke can be found
  // instead by scanning block txs for the granter+stranger+memo).
  const resumeRevokeTx = arg("--resume-revoke-tx");
  let revoked: { hash: string; height: number; memo: string } | null = null;
  if (resumeRevokeTx) {
    revoked = {
      hash: resumeRevokeTx,
      height: Number(arg("--resume-revoke-height") ?? "0"),
      memo: arg("--resume-revoke-memo") ?? "",
    };
    console.log(`[lab-run] revoke supplied directly: tx=${revoked.hash} height=${revoked.height} memo=${revoked.memo}`);
  }
  if (!revoked) {
    for (let i = 0; i < 100; i++) {
      if (!(await labGrantLive(cfg))) break;
      if (i % 10 === 9) console.log(`[lab-run] still waiting for the revoke (${(i + 1) * 3}s)…`);
      await sleep(3000);
    }
    if (await labGrantLive(cfg)) {
      throw new Error("No revoke landed in 5 minutes — the hosted watcher did not revoke the lab grant.");
    }
    for (let i = 0; i < 10; i++) {
      revoked = await findRevokeTx(Number(record.spendBeforeHeight ?? 0));
      if (revoked) break;
      await sleep(5000);
    }
  }
  if (!revoked) throw new Error("Grant is gone but no matching agent revoke tx was found via tx_search.");
  console.log(`[lab-run] revoke tx=${revoked.hash} height=${revoked.height} memo=${revoked.memo}`);
  record.revokeTx = revoked.hash;
  record.revokeHeight = revoked.height;
  record.revokeMemo = revoked.memo;

  // 5. Spend-after: the identical spend — the chain must refuse it.
  // NOTE: the SDK's signAndBroadcast THROWS on a non-zero DeliverTx
  // code instead of returning it — so a refused spend-after arrives
  // here as an exception carrying the broadcast hash. That is the
  // EXPECTED outcome: extract the hash, re-read the tx from the LCD,
  // and record the chain's own verdict (code 2, "authorization not
  // found"). The tx DOES land in a block (verified live 30 Nov 2026).
  let after: Awaited<ReturnType<typeof attemptLabSpend>> | null = null;
  try {
    after = await attemptLabSpend(stranger.tx, stranger.agentAddress, OWNER, "spend-after");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const m = msg.match(/([0-9A-Fa-f]{64})/);
    if (!m) throw err;
    const tx = await getJson<{
      tx_response?: { height?: string; code?: number; raw_log?: string };
    }>(`${REST}/cosmos/tx/v1beta1/txs/${m[1]}`);
    const t = tx.tx_response;
    if (t === undefined || Number(t.code) === 0) throw err;
    after = {
      phase: "spend-after",
      txHash: m[1].toUpperCase(),
      code: Number(t.code),
      height: Number(t.height),
      rawLog: t.raw_log ?? "",
    };
    console.log(`[lab-run] spend-after refused at broadcast (SDK throws on code != 0) — re-read from chain: tx=${after.txHash} height=${after.height} code=${after.code}`);
  }
  console.log(
    `[lab-run] spend-after tx=${after.txHash} height=${after.height} code=${after.code} rawLog=${(after.rawLog ?? "").slice(0, 300)}`,
  );
  record.spendAfterTx = after.txHash;
  record.spendAfterHeight = after.height;
  record.spendAfterCode = after.code;
  record.spendAfterRawLog = after.rawLog ?? "";
  if (after.code === 0) {
    throw new Error("spend-after SUCCEEDED (code 0) — the grant is still live after the revoke!");
  }
  console.log("[lab-run] RECORD " + JSON.stringify(record, null, 2));
}

main().catch((err) => {
  console.error(`[lab-run] FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
