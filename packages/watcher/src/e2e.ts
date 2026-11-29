/**
 * Live end-to-end run on qorechain-diana testnet:
 *   grant (owner -> stranger, 10 QOR send) -> watcher detects -> agent revokes
 *   -> verify grant gone -> stranger spend refused.
 *
 * Uses fresh throwaway accounts stored in data/e2e-keys.json (chmod 600,
 * gitignored). Funding: the accounts need testnet QOR. The dashboard faucet
 * (dashboard.qorechain.io/faucet) is sign-in only — there is no public
 * faucet endpoint — so set CLAWBACK_FAUCET_URL to a working faucet, or fund
 * the three addresses once from a funded account and re-run. If no funds are
 * available the run stops after the read-only checks and says so honestly.
 *
 * Run: npm run e2e   (or: clawback e2e)
 * Report: data/e2e-report.json (tx hashes, heights, step outcomes).
 */

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  createClient,
  msg,
  requestFaucet,
  type BroadcastResult,
} from "@qorechain/sdk";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import type { WatcherConfig } from "./config.js";
import { loadConfig } from "./config.js";
import { generateKeyFile, type KeyFile } from "./keys.js";
import {
  agentRevokeGrant,
  connectKey,
  grantAgentRevokeOnly,
  plantSendGrant,
  type AgentConnection,
} from "./signer.js";
import { getJson, listAuthzGrants } from "./indexer.js";
import { runScanPass } from "./watch.js";
import { Store } from "./store.js";
import { existsSync } from "node:fs";

const E2E_KEYS = "data/e2e-keys.json";

interface E2EReport {
  ranAt: string;
  chainId: string;
  owner: string;
  agent: string;
  stranger: string;
  funded: boolean;
  fundingNote: string;
  steps: Array<{ name: string; ok: boolean; txHash?: string; height?: number; detail: string }>;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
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

async function waitForBalance(
  cfg: WatcherConfig,
  address: string,
  minUqor: bigint,
  tries = 10,
): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    if ((await balanceUqor(cfg, address)) >= minUqor) return true;
    await sleep(5000);
  }
  return false;
}

async function loadOrCreateE2EKeys(): Promise<{ owner: KeyFile; agent: KeyFile; stranger: KeyFile }> {
  if (existsSync(E2E_KEYS)) {
    const raw = JSON.parse(await readFile(E2E_KEYS, "utf8")) as {
      owner: KeyFile;
      agent: KeyFile;
      stranger: KeyFile;
    };
    return raw;
  }
  const owner = await generateKeyFile("data/keys/e2e-owner.json", "e2e-owner");
  const agent = await generateKeyFile("data/keys/e2e-agent.json", "e2e-agent");
  const stranger = await generateKeyFile("data/keys/e2e-stranger.json", "e2e-stranger");
  const all = { owner, agent, stranger };
  await writeFile(E2E_KEYS, JSON.stringify(all, null, 2), { mode: 0o600 });
  return all;
}

export async function runE2E(cfg: WatcherConfig): Promise<E2EReport> {
  const report: E2EReport = {
    ranAt: new Date().toISOString(),
    chainId: "qorechain-diana",
    owner: "",
    agent: "",
    stranger: "",
    funded: false,
    fundingNote: "",
    steps: [],
  };
  const step = (name: string, ok: boolean, detail: string, tx?: BroadcastResult) => {
    report.steps.push({
      name,
      ok,
      detail,
      txHash: tx?.transactionHash,
      height: tx?.height,
    });
    console.log(`[${ok ? "ok  " : "FAIL"}] ${name}: ${detail}${tx ? ` tx=${tx.transactionHash} height=${tx.height}` : ""}`);
  };

  const keys = await loadOrCreateE2EKeys();
  report.owner = keys.owner.address;
  report.agent = keys.agent.address;
  report.stranger = keys.stranger.address;
  console.log(`Owner:    ${keys.owner.address}`);
  console.log(`Agent:    ${keys.agent.address}`);
  console.log(`Stranger: ${keys.stranger.address}`);

  // --- Funding ---------------------------------------------------------------
  const faucetUrl = process.env.CLAWBACK_FAUCET_URL?.trim();
  const minFunds = 2_000_000n; // 2 QOR each is plenty for fees + the demo spends.
  let funded = true;
  for (const k of [keys.owner, keys.agent, keys.stranger]) {
    if ((await balanceUqor(cfg, k.address)) < minFunds) funded = false;
  }
  if (!funded && faucetUrl) {
    const client = createClient();
    for (const k of [keys.owner, keys.agent, keys.stranger]) {
      try {
        await requestFaucet(client.network, k.address, { faucetUrl });
        console.log(`Faucet requested for ${k.address}`);
      } catch (err) {
        console.log(`Faucet request failed for ${k.address}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    await sleep(15000);
  }
  funded = true;
  for (const k of [keys.owner, keys.agent, keys.stranger]) {
    if (!(await waitForBalance(cfg, k.address, minFunds, 6))) funded = false;
  }
  report.funded = funded;
  if (!funded) {
    report.fundingNote =
      "E2E accounts are unfunded. The dashboard faucet is sign-in only (no public endpoint). " +
      "Fund these three addresses with testnet QOR (dashboard.qorechain.io/faucet, 100 QOR each) " +
      "or set CLAWBACK_FAUCET_URL to a working faucet, then re-run `clawback e2e`. " +
      "Keys are in data/e2e-keys.json (chmod 600, gitignored); only the addresses are printed here.";
    step("funding", false, report.fundingNote);
    console.log(`\nBLOCKED: ${report.fundingNote}`);
    await writeFile(path.join(cfg.dataDir, "e2e-report.json"), JSON.stringify(report, null, 2));
    return report;
  }
  step("funding", true, "All three E2E accounts hold >= 2 QOR.");

  // --- Connect (hybrid signing, PQC registration) ---------------------------
  const e2eCfg: WatcherConfig = { ...cfg, owner: keys.owner.address, allowlist: [] };
  const ownerConn = await connectKey(e2eCfg, keys.owner);
  const agentConn = await connectKey(e2eCfg, keys.agent);
  const strangerConn: AgentConnection = await connectKey(e2eCfg, keys.stranger);
  step("connect-hybrid", true, "Owner, agent and stranger connected with hybrid signatures (PQC registered).");

  // --- 1. Owner grants the agent revoke-only authority ----------------------
  const grantAgentTx = await grantAgentRevokeOnly(ownerConn.tx, keys.owner.address, keys.agent.address, 7);
  step("grant-agent", true, "Owner granted agent ONLY GenericAuthorization(MsgRevoke), 7-day expiry.", grantAgentTx);

  // --- 2. Owner plants a dangerous grant: stranger may send up to 10 QOR ---
  const plantTx = await plantSendGrant(ownerConn.tx, keys.owner.address, keys.stranger.address, "10000000");
  step("plant-grant", true, "Owner granted stranger SendAuthorization, limit 10 QOR.", plantTx);

  // NOTE: the nested MsgSend must be protobuf-encoded bytes — the SDK's
  // msg.* composers return { typeUrl, value: <plain object> }, and a plain
  // object nested inside MsgExec encodes as EMPTY bytes on chain (the
  // chain then refuses with "empty address string is not allowed").
  // Same fix as agentRevokeGrant in signer.ts (live run 29 Nov 2026).
  const spendExec = (grantee: string) =>
    msg.authz.exec({
      grantee,
      msgs: [
        {
          typeUrl: "/cosmos.bank.v1beta1.MsgSend",
          value: MsgSend.encode({
            fromAddress: keys.owner.address,
            toAddress: keys.agent.address,
            amount: [{ denom: "uqor", amount: "10000" }],
          }).finish(),
        },
      ],
    });

  // --- 3. Prove the planted grant works: stranger spends 0.01 QOR ----------
  let spendOk = false;
  try {
    const spendTx = await strangerConn.tx.signAndBroadcast(
      [spendExec(keys.stranger.address)],
      "auto",
      "clawback e2e: spend under grant",
    );
    spendOk = spendTx.code === 0;
    step("spend-under-grant", spendOk, spendOk ? "Stranger spent 0.01 QOR under the grant (grant is live)." : "Spend did not succeed.", spendTx);
  } catch (err) {
    step("spend-under-grant", false, `Spend failed unexpectedly: ${err instanceof Error ? err.message : String(err)}`);
  }

  // --- 4. Watcher detects + agent revokes -----------------------------------
  const store = new Store(cfg.dataDir);
  const pass = await runScanPass(e2eCfg, store, agentConn);
  const revoke = pass.revokesSubmitted.find((r) => r.grantee === keys.stranger.address);
  step(
    "watcher-revoke",
    Boolean(revoke),
    revoke
      ? `Watcher flagged the unknown-grantee grant and the agent revoked it.`
      : `Watcher did NOT revoke the stranger grant. Decisions: ${JSON.stringify(pass.decisions.map((d) => ({ g: d.grantee, d: d.decision, r: d.rulesHit })))}`,
    revoke ? { transactionHash: revoke.txHash, code: 0, height: undefined } : undefined,
  );
  if (!revoke) {
    await writeFile(path.join(cfg.dataDir, "e2e-report.json"), JSON.stringify(report, null, 2));
    return report;
  }

  // --- 5. Verify the grant is gone ------------------------------------------
  await sleep(3000);
  const grantsAfter = await listAuthzGrants(e2eCfg, keys.owner.address);
  const stillThere = grantsAfter.some(
    (g) => g.grantee === keys.stranger.address && (g.authorization?.msg ?? "") === "/cosmos.bank.v1beta1.MsgSend",
  );
  step("verify-grant-gone", !stillThere, stillThere ? "Stranger grant STILL listed after revoke." : "Grants list no longer contains the stranger grant.");

  // --- 6. Stranger spend is now refused --------------------------------------
  try {
    const tx = await strangerConn.tx.signAndBroadcast(
      [spendExec(keys.stranger.address)],
      "auto",
      "clawback e2e: spend after revoke",
    );
    step("spend-after-revoke", tx.code !== 0, `Spend after revoke returned code ${tx.code} (expected non-zero refusal).`, tx);
  } catch (err) {
    step("spend-after-revoke", true, `Spend after revoke refused on chain: ${err instanceof Error ? err.message : String(err)}`);
  }

  // --- 7. Negative probe: agent cannot close an EVM window via authz --------
  // (Documents the scope limit with a real refusal. Expected: chain refuses.)
  try {
    const exec = msg.authz.exec({
      grantee: keys.agent.address,
      msgs: [
        {
          typeUrl: "/qorechain.pqc.v1.MsgCloseEVMWindow",
          value: new Uint8Array(0),
        } as unknown as { typeUrl: string; value: Uint8Array },
      ],
    });
    const tx = await agentConn.tx.signAndBroadcast([exec], "auto", "clawback e2e: negative close-window");
    step("negative-close-window", tx.code !== 0, `MsgCloseEVMWindow via authz returned code ${tx.code} (expected refusal).`, tx);
  } catch (err) {
    step("negative-close-window", true, `MsgCloseEVMWindow via authz refused: ${err instanceof Error ? err.message : String(err)}`);
  }

  void spendOk;
  await writeFile(path.join(cfg.dataDir, "e2e-report.json"), JSON.stringify(report, null, 2));
  console.log(`\nE2E report written to ${path.join(cfg.dataDir, "e2e-report.json")}`);
  return report;
}

// Run directly: `npx tsx src/e2e.ts` (also wired as `npm run e2e` / `clawback e2e`).
const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runE2E(loadConfig())
    .then((r) => {
      const failed = r.steps.filter((s) => !s.ok);
      process.exitCode = failed.length > 0 ? 1 : 0;
    })
    .catch((err) => {
      console.error(`[clawback e2e] fatal: ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
    });
}
