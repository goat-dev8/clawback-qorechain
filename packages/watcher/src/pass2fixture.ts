/**
 * Pass-2 revoke fixture (test loop 1, follow-up to C-1).
 *
 * Plants the deliberately-created risky grant that pass 2 revokes —
 * WITHOUT touching any real authorisation:
 *
 *   test granter (fresh throwaway) --grants--> the REAL agent
 *       GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke), 7-day expiry
 *   test granter (fresh throwaway) --grants--> test stranger (fresh throwaway)
 *       SendAuthorization, limit 10 QOR, 7-day expiry  ("broad" on purpose:
 *       the watcher trips R-UNKNOWN + R-LARGE-LIMIT on it — its limit
 *       threshold is 1 QOR — and the dashboard trips unknown-grantee +
 *       send-to-unknown on it).
 *
 * Pass 2 then runs the watcher with the operator-held agent key,
 * watching the TEST granter:
 *   CLAWBACK_OWNER=<test granter> CLAWBACK_AGENT_KEY=data/keys/agent.json \
 *     npx tsx src/cli.ts watch --owner <test granter>
 * The watcher flags the stranger grant (revoke) and the agent submits
 * MsgExec{MsgRevoke}; pass 2 verifies the tx (code 0), the grant gone
 * from the REST grants list, and a stranger spend refused afterwards.
 *
 * Safety rules (hard):
 * - The granter and the stranger are fresh throwaways created by this
 *   script. The user's real wallet is NEVER the granter of anything
 *   here, and the agent's own install grant (granter qor1h8zf7…,
 *   grantee the agent, expiry 2026-12-06T09:21:16Z) is only READ to
 *   confirm it is untouched — never written.
 * - Key material lives in data/pass2-fixture-keys.json (chmod 600,
 *   gitignored). Only addresses and tx hashes are printed or written
 *   to the report.
 *
 * Funding: the throwaways need testnet QOR (there is no public faucet
 * endpoint; the dashboard faucet is sign-in only). If they are
 * unfunded this script stops after the read-only checks and says so
 * honestly — it prints the exact addresses to fund and exits non-zero.
 * Fund granter AND stranger with >= 2 QOR each (the stranger needs
 * gas for pass 2's spend-refusal check), then re-run.
 *
 * Run: npm run pass2-fixture   (or: npx tsx src/pass2fixture.ts)
 * Report: data/pass2-fixture.json (public: addresses + tx hashes).
 */

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { existsSync } from "node:fs";
import { AGENT_ADDRESS, loadConfig, type WatcherConfig } from "./config.js";
import { generateKeyFile, type KeyFile } from "./keys.js";
import {
  connectKey,
  grantAgentRevokeOnly,
  plantSendGrant,
  type AgentConnection,
} from "./signer.js";
import { evaluateGrant } from "./rules.js";
import { getJson, listAuthzGrants } from "./indexer.js";
import type { BroadcastResult } from "@qorechain/sdk";

const FIXTURE_KEYS = "data/pass2-fixture-keys.json";
const FIXTURE_REPORT = "data/pass2-fixture.json";

/** The real owner's address — READ-ONLY safety check target. Its
 * install grant for the agent (expiry 2026-12-06T09:21:16Z, installed
 * live in test loop 1 pass 1) must still be there after this runs. */
const REAL_OWNER = "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz";
const REAL_OWNER_AGENT_EXPIRY = "2026-12-06T09:21:16.476Z";

/** Broad on purpose: 10 QOR trips the watcher's 1 QOR large-limit rule. */
const STRANGER_LIMIT_UQOR = "10000000";
const MIN_FUNDS_UQOR = 2_000_000n; // 2 QOR each is plenty for fees + demo spends.

interface FixtureReport {
  ranAt: string;
  chainId: string;
  granter: string;
  stranger: string;
  agent: string;
  funded: boolean;
  fundingNote: string;
  rulesCheck: { agentGrant: string; strangerGrant: string };
  realOwnerGrantUntouched: boolean | null;
  steps: Array<{ name: string; ok: boolean; txHash?: string; height?: number; detail: string }>;
  pass2: {
    watcherCommand: string;
    dashboardLookup: string;
    expectedEvidence: string[];
  };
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
  tries = 6,
): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    if ((await balanceUqor(cfg, address)) >= minUqor) return true;
    await sleep(5000);
  }
  return false;
}

async function loadOrCreateFixtureKeys(): Promise<{ granter: KeyFile; stranger: KeyFile }> {
  if (existsSync(FIXTURE_KEYS)) {
    const raw = JSON.parse(await readFile(FIXTURE_KEYS, "utf8")) as {
      granter: KeyFile;
      stranger: KeyFile;
    };
    return raw;
  }
  const granter = await generateKeyFile("data/keys/pass2-granter.json", "pass2-granter");
  const stranger = await generateKeyFile("data/keys/pass2-stranger.json", "pass2-stranger");
  const all = { granter, stranger };
  await writeFile(FIXTURE_KEYS, JSON.stringify(all, null, 2), { mode: 0o600 });
  return all;
}

export async function runPass2Fixture(cfg: WatcherConfig): Promise<FixtureReport> {
  const report: FixtureReport = {
    ranAt: new Date().toISOString(),
    chainId: "qorechain-diana",
    granter: "",
    stranger: "",
    agent: AGENT_ADDRESS,
    funded: false,
    fundingNote: "",
    rulesCheck: { agentGrant: "not run", strangerGrant: "not run" },
    realOwnerGrantUntouched: null,
    steps: [],
    pass2: {
      watcherCommand: "",
      dashboardLookup: "",
      expectedEvidence: [
        "Watcher flags the stranger grant (revoke: R-UNKNOWN, R-LARGE-LIMIT) and keeps the agent's own grant (keep: R-AGENT-GRANT). The dashboard shows the same stranger grant as Revoke (unknown-grantee, send-to-unknown).",
        "Agent submits MsgExec{MsgRevoke} for the stranger grant; tx returns code 0.",
        "GET /cosmos/authz/v1beta1/grants/granter/<test granter> no longer lists the stranger grant.",
        "Stranger spend under the revoked grant is refused on chain (authorization not found, code 2).",
        "The agent's own install grant for the real owner is untouched (still expiring 2026-12-06T09:21:16Z).",
      ],
    },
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

  const keys = await loadOrCreateFixtureKeys();
  report.granter = keys.granter.address;
  report.stranger = keys.stranger.address;
  console.log(`Test granter: ${keys.granter.address}`);
  console.log(`Test stranger: ${keys.stranger.address}`);
  console.log(`Agent (real): ${AGENT_ADDRESS}`);
  report.pass2.watcherCommand =
    `CLAWBACK_OWNER=${keys.granter.address} CLAWBACK_AGENT_KEY=data/keys/agent.json ` +
    `npx tsx src/cli.ts watch --owner ${keys.granter.address}`;
  report.pass2.dashboardLookup =
    `Paste ${keys.granter.address} into the /app grants lookup: the stranger grant reads ` +
    `Verdict: Revoke, the agent's own grant reads Verdict: Keep.`;

  // --- Rules self-check (no chain writes): the fixture must trip the
  // revoke rules for the stranger and the C-1 exemption for the agent.
  const ctx = { allowlist: [] as string[], limitUqor: 1_000_000n };
  const agentEv = evaluateGrant(
    {
      kind: "authz",
      granter: keys.granter.address,
      grantee: AGENT_ADDRESS,
      msgTypeUrl: "/cosmos.authz.v1beta1.MsgRevoke",
      authorizationType: "/cosmos.authz.v1beta1.GenericAuthorization",
    },
    ctx,
  );
  const strangerEv = evaluateGrant(
    {
      kind: "authz",
      granter: keys.granter.address,
      grantee: keys.stranger.address,
      msgTypeUrl: "/cosmos.bank.v1beta1.MsgSend",
      authorizationType: "/cosmos.bank.v1beta1.SendAuthorization",
      spendLimit: [{ denom: "uqor", amount: STRANGER_LIMIT_UQOR }],
    },
    ctx,
  );
  report.rulesCheck = {
    agentGrant: `${agentEv.decision} (${agentEv.rulesHit.map((h) => h.id).join(", ")})`,
    strangerGrant: `${strangerEv.decision} (${strangerEv.rulesHit.map((h) => h.id).join(", ")})`,
  };
  step(
    "rules-check",
    agentEv.decision === "keep" &&
      agentEv.rulesHit.some((h) => h.id === "R-AGENT-GRANT") &&
      strangerEv.decision === "revoke",
    `Agent grant -> ${report.rulesCheck.agentGrant}; stranger grant -> ${report.rulesCheck.strangerGrant}.`,
  );
  if (!report.steps[report.steps.length - 1]?.ok) {
    await writeFile(path.join(cfg.dataDir, "pass2-fixture.json"), JSON.stringify(report, null, 2));
    return report;
  }

  // --- Funding ---------------------------------------------------------------
  let funded = true;
  for (const k of [keys.granter, keys.stranger]) {
    if ((await balanceUqor(cfg, k.address)) < MIN_FUNDS_UQOR) funded = false;
  }
  if (!funded) {
    // Re-check once after a short wait (a funding tx may be in flight).
    funded = true;
    for (const k of [keys.granter, keys.stranger]) {
      if (!(await waitForBalance(cfg, k.address, MIN_FUNDS_UQOR, 6))) funded = false;
    }
  }
  report.funded = funded;
  if (!funded) {
    report.fundingNote =
      "Pass-2 fixture accounts are unfunded. Fund BOTH throwaway addresses with " +
      ">= 2 QOR each (the stranger needs gas for pass 2's spend-refusal check) " +
      "via the dashboard faucet (dashboard.qorechain.io/faucet, sign-in only) " +
      "or from any funded testnet account, then re-run `npm run pass2-fixture`. " +
      `Granter: ${keys.granter.address}. Stranger: ${keys.stranger.address}. ` +
      "Keys are in data/pass2-fixture-keys.json (chmod 600, gitignored); only the " +
      "addresses are printed here. The user's real wallet is never the funder " +
      "unless the operator decides so explicitly — that decision is open, not made here.";
    step("funding", false, report.fundingNote);
    console.log(`\nBLOCKED: ${report.fundingNote}`);
    await writeFile(path.join(cfg.dataDir, "pass2-fixture.json"), JSON.stringify(report, null, 2));
    return report;
  }
  step("funding", true, "Test granter and stranger each hold >= 2 QOR.");

  // --- Connect (hybrid signing, PQC registration) ---------------------------
  const fixtureCfg: WatcherConfig = { ...cfg, owner: keys.granter.address, allowlist: [] };
  const granterConn: AgentConnection = await connectKey(fixtureCfg, keys.granter);
  step("connect-hybrid", true, "Test granter connected with hybrid signatures (PQC registered).");

  // --- 1. Test granter grants the REAL agent revoke-only authority ----------
  // The agent this installs is the production agent (qor1rs0tn…) — the
  // same account pass 2's watcher runs as. The grant is 7 days, exactly
  // like the install flow.
  const grantAgentTx = await grantAgentRevokeOnly(
    granterConn.tx,
    keys.granter.address,
    AGENT_ADDRESS,
    7,
  );
  step(
    "grant-agent",
    grantAgentTx.code === 0,
    "Test granter granted the real agent ONLY GenericAuthorization(MsgRevoke), 7-day expiry.",
    grantAgentTx,
  );
  if (grantAgentTx.code !== 0) {
    await writeFile(path.join(cfg.dataDir, "pass2-fixture.json"), JSON.stringify(report, null, 2));
    return report;
  }

  // --- 2. Test granter plants the risky grant -------------------------------
  const plantTx = await plantSendGrant(
    granterConn.tx,
    keys.granter.address,
    keys.stranger.address,
    STRANGER_LIMIT_UQOR,
    7,
  );
  step(
    "plant-grant",
    plantTx.code === 0,
    `Test granter granted the stranger a BROAD SendAuthorization, limit 10 QOR.`,
    plantTx,
  );
  if (plantTx.code !== 0) {
    await writeFile(path.join(cfg.dataDir, "pass2-fixture.json"), JSON.stringify(report, null, 2));
    return report;
  }

  // --- 3. Verify both grants are live on chain ------------------------------
  await sleep(3000);
  const live = await listAuthzGrants(fixtureCfg, keys.granter.address);
  const agentLive = live.some(
    (g) => g.grantee === AGENT_ADDRESS && (g.authorization?.msg ?? "") === "/cosmos.authz.v1beta1.MsgRevoke",
  );
  const strangerLive = live.some(
    (g) => g.grantee === keys.stranger.address && (g.authorization?.msg ?? "") === "/cosmos.bank.v1beta1.MsgSend",
  );
  step(
    "verify-grants-live",
    agentLive && strangerLive,
    agentLive && strangerLive
      ? "Both grants are live in the REST grants list for the test granter. The fixture is ready for pass 2 — this script stops here and does NOT revoke anything."
      : `Agent grant live: ${agentLive}; stranger grant live: ${strangerLive}. Re-check in a block or two.`,
  );

  // --- 4. Safety check: the real owner's install grant is untouched ---------
  try {
    const realGrants = await listAuthzGrants(fixtureCfg, REAL_OWNER);
    const untouched = realGrants.some(
      (g) =>
        g.grantee === AGENT_ADDRESS &&
        (g.authorization?.msg ?? "") === "/cosmos.authz.v1beta1.MsgRevoke" &&
        (g.expiration ?? "") === REAL_OWNER_AGENT_EXPIRY,
    );
    report.realOwnerGrantUntouched = untouched;
    step(
      "real-owner-untouched",
      untouched,
      untouched
        ? `The real owner's install grant is untouched (still expiring ${REAL_OWNER_AGENT_EXPIRY}).`
        : `WARNING: the real owner's install grant does not match the expected expiry ${REAL_OWNER_AGENT_EXPIRY} — check it before pass 2.`,
    );
  } catch (err) {
    report.realOwnerGrantUntouched = null;
    step(
      "real-owner-untouched",
      false,
      `Could not read the real owner's grants to verify: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  await writeFile(path.join(cfg.dataDir, "pass2-fixture.json"), JSON.stringify(report, null, 2));
  console.log(`\nFixture report written to ${path.join(cfg.dataDir, "pass2-fixture.json")}`);
  console.log(`Pass 2 watcher: ${report.pass2.watcherCommand}`);
  return report;
}

// Run directly: `npx tsx src/pass2fixture.ts` (also wired as `npm run pass2-fixture`).
const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runPass2Fixture(loadConfig())
    .then((r) => {
      const failed = r.steps.filter((s) => !s.ok);
      process.exitCode = failed.length > 0 ? 1 : 0;
    })
    .catch((err) => {
      console.error(`[clawback pass2-fixture] fatal: ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
    });
}
