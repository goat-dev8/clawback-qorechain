#!/usr/bin/env node
/**
 * clawback CLI — local-first. The owner runs this on their own machine.
 *
 *   clawback init [--key <path>]            create the agent key file (chmod 600)
 *   clawback scan --owner <addr>            one scan pass, print decisions (no signing without a key)
 *   clawback watch --owner <addr>           loop: scan, explain, revoke, log
 *   clawback status [--owner <addr>]        grants + recent decisions + resume height
 *   clawback grant-agent --owner-key <file> owner grants the agent revoke-only authority
 *   clawback pause --owner-key <file>       owner revokes the agent's own grant
 *   clawback e2e                            live end-to-end run on Diana testnet
 *
 * No command ever prints a mnemonic or private key. Only addresses are shown.
 */

import { existsSync } from "node:fs";
import path from "node:path";
import { getAiStats, listAuthzGrants } from "./indexer.js";
import { loadConfig } from "./config.js";
import { describeKey, loadKeyFile, loadOrGenerateKeyFile } from "./keys.js";
import { connectKey, grantAgentRevokeOnly, ownerRevokeAgent } from "./signer.js";
import { Store } from "./store.js";
import { runScanPass, watchLoop } from "./watch.js";
import { runE2E } from "./e2e.js";

function arg(name: string, def?: string): string | undefined {
  const idx = process.argv.indexOf(name);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return def;
}

function usage(): void {
  console.log(`clawback — revoke-only watcher agent (qorechain-diana testnet)

Usage:
  clawback init [--key <path>]             Create the agent key file (chmod 600)
  clawback scan --owner <addr>             One scan pass (decisions printed; revokes only with an agent key)
  clawback watch --owner <addr>            Continuous watch loop
  clawback status [--owner <addr>]         Show grants, recent decisions, resume height
  clawback grant-agent --owner-key <file>  Owner grants the agent revoke-only authority (7 days)
  clawback pause --owner-key <file>        Owner revokes the agent's own grant
  clawback e2e                             Live grant -> detect -> revoke -> verify run on testnet

Env: CLAWBACK_REST, CLAWBACK_OWNER, CLAWBACK_ALLOWLIST, CLAWBACK_LIMIT_UQOR,
     CLAWBACK_FLAG_BUDGET, CLAWBACK_POLL_SECONDS, CLAWBACK_LLM_ENDPOINT,
     CLAWBACK_AGENT_KEY (default data/keys/agent.json).
Keys live in local files (chmod 600) and are never printed.`);
}

async function main(): Promise<void> {
  const cmd = process.argv[2];
  const cfg = loadConfig();
  const owner = arg("--owner") ?? cfg.owner;
  const store = new Store(cfg.dataDir);

  if (!cmd || cmd === "help" || cmd === "--help") {
    usage();
    return;
  }

  if (cmd === "init") {
    const keyPath = arg("--key") ?? cfg.agentKeyPath;
    const { key, created } = await loadOrGenerateKeyFile(keyPath, "agent");
    console.log(
      created
        ? `Agent key created at ${keyPath} (chmod 600). Address: ${key.address}`
        : `Agent key already exists at ${keyPath}. Address: ${key.address}`,
    );
    console.log(
      "Fund this address with testnet QOR (dashboard faucet), then have the owner run:\n" +
        `  clawback grant-agent --owner-key <owner key file>\n` +
        "The owner grants ONLY GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke).",
    );
    return;
  }

  if (cmd === "scan" || cmd === "watch") {
    if (!owner) {
      console.error("Missing owner address: pass --owner <qor1...> or set CLAWBACK_OWNER.");
      process.exitCode = 2;
      return;
    }
    const runCfg = { ...cfg, owner };
    let agent = null;
    if (existsSync(runCfg.agentKeyPath)) {
      const key = await loadKeyFile(runCfg.agentKeyPath);
      console.log(`Agent key loaded: ${describeKey(key)}`);
      agent = await connectKey(runCfg, key);
      console.log(`Agent connected (hybrid-signed): ${agent.agentAddress}`);
    } else {
      console.log(
        "No agent key found — running in READ-ONLY mode (decisions printed, no revokes submitted). " +
          `Run 'clawback init' to create one.`,
      );
    }
    if (cmd === "scan") {
      const report = await runScanPass(runCfg, store, agent);
      printReport(report);
      return;
    }
    console.log(
      `Watching ${owner} every ${runCfg.pollSeconds}s. Press Ctrl+C to stop. ` +
        `The agent can ONLY revoke (MsgExec{MsgRevoke}); it can never spend.`,
    );
    const controller = new AbortController();
    process.on("SIGINT", () => controller.abort());
    await watchLoop(runCfg, store, agent, printReport, controller.signal);
    return;
  }

  if (cmd === "status") {
    const state = await store.loadState();
    const decisions = await store.loadDecisions();
    const check = Store.verifyDecisions(decisions);
    console.log(`Resume height: ${state.lastHeight || "(not started)"}`);
    console.log(`Decisions logged: ${decisions.length} (hash check: ${check.ok ? "OK" : `BAD: ${check.bad.join(", ")}`})`);
    if (owner) {
      const grants = await listAuthzGrants(cfg, owner);
      console.log(`Live authz grants for ${owner}: ${grants.length}`);
      for (const g of grants) {
        console.log(
          `  - ${g.grantee} :: ${g.authorization?.msg ?? g.authorization?.["@type"] ?? "?"} expires ${g.expiration ?? "never"}`,
        );
      }
      const stats = await getAiStats(cfg);
      if (stats) {
        console.log(
          `Chain AI stats (aggregate counters, not protection): routed ${stats.txsRouted}, flagged ${stats.txsFlagged}, rejected ${stats.txsRejected}.`,
        );
      }
    }
    for (const d of decisions.slice(-5)) {
      console.log(`  [${d.ts}] ${d.decision} ${d.grantee} ${d.msgTypeUrl} rules=${d.rulesHit.join(",")} tx=${d.txHash ?? "-"}`);
    }
    return;
  }

  if (cmd === "grant-agent") {
    const ownerKeyPath = arg("--owner-key");
    if (!ownerKeyPath || !owner) {
      console.error("Usage: clawback grant-agent --owner-key <file> --owner <qor1...>");
      process.exitCode = 2;
      return;
    }
    const agentKeyPath = arg("--key") ?? cfg.agentKeyPath;
    if (!existsSync(agentKeyPath)) {
      console.error(`No agent key at ${agentKeyPath}. Run 'clawback init' first.`);
      process.exitCode = 2;
      return;
    }
    const ownerKey = await loadKeyFile(ownerKeyPath);
    const agentKey = await loadKeyFile(agentKeyPath);
    const conn = await connectKey({ ...cfg, owner }, ownerKey);
    const res = await grantAgentRevokeOnly(conn.tx, owner, agentKey.address, 7);
    console.log(`Owner granted agent ${agentKey.address} revoke-only authority.`);
    console.log(`Tx: ${res.transactionHash} (height ${res.height})`);
    return;
  }

  if (cmd === "pause") {
    const ownerKeyPath = arg("--owner-key");
    if (!ownerKeyPath || !owner) {
      console.error("Usage: clawback pause --owner-key <file> --owner <qor1...>");
      console.error("Without an owner key file, pause in your wallet: submit MsgRevoke");
      console.error(`  granter=${owner} grantee=<agent address> msg_type_url=/cosmos.authz.v1beta1.MsgRevoke`);
      process.exitCode = 2;
      return;
    }
    const agentKeyPath = arg("--key") ?? cfg.agentKeyPath;
    const ownerKey = await loadKeyFile(ownerKeyPath);
    const agentKey = existsSync(agentKeyPath) ? await loadKeyFile(agentKeyPath) : null;
    const agentAddress = agentKey?.address ?? arg("--agent");
    if (!agentAddress) {
      console.error("Cannot determine the agent address: no agent key file and no --agent <addr>.");
      process.exitCode = 2;
      return;
    }
    const conn = await connectKey({ ...cfg, owner }, ownerKey);
    const res = await ownerRevokeAgent(conn.tx, owner, agentAddress);
    console.log(`Agent ${agentAddress} paused (its revoke-only grant was revoked by the owner).`);
    console.log(`Tx: ${res.transactionHash} (height ${res.height})`);
    return;
  }

  if (cmd === "e2e") {
    await runE2E(cfg);
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  usage();
  process.exitCode = 2;
}

function printReport(report: Awaited<ReturnType<typeof runScanPass>>): void {
  console.log(`\n[clawback] height ${report.height} — ${report.grantsSeen} grant(s) seen`);
  if (report.aiStats) {
    console.log(
      `  chain AI (aggregate only): routed ${report.aiStats.txsRouted}, flagged ${report.aiStats.txsFlagged}, rejected ${report.aiStats.txsRejected}`,
    );
  }
  for (const d of report.decisions) {
    console.log(`  [${d.decision}] ${d.grantee} ${d.msgTypeUrl} rules=${d.rulesHit.join(",") || "none"} tx=${d.txHash ?? "-"}`);
    console.log(`      ${d.explanation}`);
  }
  for (const n of report.evmNotes) console.log(`  NOTE (cannot revoke): ${n}`);
  for (const r of report.revokesSubmitted) {
    console.log(`  REVOKED ${r.grantee} ${r.msgTypeUrl} tx=${r.txHash}`);
  }
}

main().catch((err) => {
  console.error(`[clawback] fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
