#!/usr/bin/env node
/**
 * clawback CLI — local-first. The owner runs this on their own machine.
 *
 *   clawback init [--key <path>]            create the agent key file (chmod 600)
 *   clawback scan --owner <addr>            one scan pass, print decisions (no signing without a key)
 *   clawback watch --owner <addr>           loop: scan, explain, revoke, log
 *   clawback status [--owner <addr>]        grants + recent decisions + resume height
 *   clawback grant-agent --owner-key <file> owner grants the agent its revoke authority:
 *                                         BOTH GenericAuthorization(MsgRevoke) and
 *                                         GenericAuthorization(MsgRevokeAllowance), 7 days
 *                                         by default (--days <n> for longer, e.g.
 *                                         --days 45 for ~6 weeks of cover through
 *                                         judging week; --revoke-only / --allowance-only
 *                                         grant one half)
 *   clawback pause --owner-key <file>       owner revokes the agent's own grant
 *   clawback e2e                            live end-to-end run on Diana testnet
 *   clawback anchor-test --owner <addr>     live: agent opens its own scoped
 *                                           EVM window + anchors a logged test
 *                                           decision on DecisionLog
 *   clawback seal-status                     KEM registry status for the seal
 *                                           recipient (registers the agent's
 *                                           key first when it is the recipient)
 *   clawback seal-verify                     re-open every sealed decision in
 *                                           the local log with the agent's seal
 *                                           keys (read-only, no chain writes)
 *   clawback heartbeat [--force]             fire one heartbeat anchor now
 *                                           (when due, or with --force)
 *   clawback spending-rules --print         owner-side MsgUpdateSpendingRules:
 *                                           print the message + install steps
 *                                           (no signing, no broadcast)
 *   clawback spending-rules --owner-key <file> owner submits the spending
 *                                           rules (their own machine; refused
 *                                           unless they have an abstract acct)
 *
 * No command ever prints a mnemonic or private key. Only addresses are shown.
 */

import { existsSync } from "node:fs";
import path from "node:path";
import { fetchEvmWindow, fetchKemKey } from "@qorechain/sdk";
import { getAiStats, getJson, getLatestHeight, listAuthzGrants } from "./indexer.js";
import { loadConfig } from "./config.js";
import { describeKey, loadKeyFile, loadOrGenerateKeyFile, loadOrGenerateUnifiedKeyFile } from "./keys.js";
import { connectKey, grantAgentRevokeAllowance, grantAgentRevokeOnly, ownerRevokeAgent, resolveGrantHalves } from "./signer.js";
import { anchorDecision } from "./evmAnchor.js";
import { HEARTBEAT_INTERVAL_BLOCKS } from "./heartbeat.js";
import { Sealer, sha256Hex } from "./seal.js";
import {
  buildUpdateSpendingRules,
  clawbackDefaultRules,
  describeSpendingRules,
  SPENDING_RULES_TYPE_URL,
} from "./spending-rules.js";
import { Store } from "./store.js";
import {
  buildSealedEntry,
  maybeHeartbeat,
  runDiscoveryPasses,
  runScanPass,
  watchLoop,
  type ScanPassOptions,
} from "./watch.js";
import { runE2E } from "./e2e.js";

function arg(name: string, def?: string): string | undefined {
  const idx = process.argv.indexOf(name);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return def;
}

function usage(): void {
  console.log(`clawback — revoke-only watcher agent (qorechain-diana testnet)

Usage:
  clawback init [--key <path>] [--unified] Create the agent key file (chmod 600)
                                           --unified: coin-60 unified key (key
                                           address == EVM address, can anchor)
  clawback scan --owner <addr>             One scan pass (decisions printed; revokes only with an agent key)
  clawback watch --owner <addr>            Continuous watch loop
  clawback status [--owner <addr>]         Show grants, recent decisions, resume height
  clawback grant-agent --owner-key <file>  Owner grants the agent its revoke authority — BOTH
                                           GenericAuthorization(MsgRevoke) and GenericAuthorization
                                           (MsgRevokeAllowance) (7 days by default;
                                           --days <n> for longer, e.g. --days 45).
                                           --revoke-only / --allowance-only grant a single half.
  clawback pause --owner-key <file>        Owner revokes the agent's own grant
  clawback e2e                             Live grant -> detect -> revoke -> verify run on testnet
  clawback anchor-test --owner <addr>      Live: agent opens its own scoped EVM window and anchors
                                           a logged test decision on DecisionLog (proves proposal A)
  clawback spending-rules --print          Print the owner-side MsgUpdateSpendingRules message and
                                           install steps (no signing, no broadcast)
  clawback spending-rules --owner-key <file> Owner submits the spending rules (refused unless the
                                           owner already has an abstract account)

Env: CLAWBACK_REST, CLAWBACK_OWNER, CLAWBACK_ALLOWLIST, CLAWBACK_LIMIT_UQOR,
     CLAWBACK_FLAG_BUDGET, CLAWBACK_POLL_SECONDS, CLAWBACK_LLM_ENDPOINT,
     CLAWBACK_AGENT_KEY (default: data/keys/agent-unified.json when it exists,
     else data/keys/agent.json — the retired agent; never rely on the fallback),
     CLAWBACK_SEAL_RECIPIENT (default: the agent itself),
     CLAWBACK_LAB_STRANGER_KEY (default data/keys/attack-lab-stranger.json),
     CLAWBACK_WATCHER_MODE (local | hosted, default local).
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
    const unified = process.argv.includes("--unified");
    const { key, created } = unified
      ? await loadOrGenerateUnifiedKeyFile(keyPath, "agent")
      : await loadOrGenerateKeyFile(keyPath, "agent");
    console.log(
      created
        ? `Agent key created at ${keyPath} (chmod 600, ${unified ? "unified coin-60" : "native coin-118"}). Address: ${key.address}`
        : `Agent key already exists at ${keyPath}. Address: ${key.address}`,
    );
    console.log(
      "Fund this address with testnet QOR (dashboard faucet), then have the owner run:\n" +
        `  clawback grant-agent --owner-key <owner key file>\n` +
        "The owner grants BOTH GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke) and " +
        "GenericAuthorization(/cosmos.feegrant.v1beta1.MsgRevokeAllowance).",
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
    let agentKey = null;
    if (existsSync(runCfg.agentKeyPath)) {
      const key = await loadKeyFile(runCfg.agentKeyPath);
      agentKey = key;
      console.log(`Agent key loaded: ${describeKey(key)}`);
      agent = await connectKey(runCfg, key);
      console.log(`Agent connected (hybrid-signed): ${agent.agentAddress}`);
    } else {
      console.log(
        "No agent key found — running in READ-ONLY mode (decisions printed, no revokes submitted). " +
          `Run 'clawback init' to create one.`,
      );
    }
    // KEM sealing (seal.ts): resolve the recipient's registered key;
    // registers the agent's own key first when it is the recipient.
    // A null sealer means "log unsealed" — revokes never wait on it.
    const scanOpts: ScanPassOptions = {};
    if (agent && agentKey) {
      try {
        scanOpts.sealer = await Sealer.resolve(runCfg, agent, agentKey, runCfg.sealRecipient);
        if (scanOpts.sealer) {
          console.log(
            `KEM sealing ON: recipient ${scanOpts.sealer.recipient.address} ` +
              `(mlkem1024, registered height ${scanOpts.sealer.recipient.registeredHeight})`,
          );
        }
      } catch (err) {
        console.error(
          `[clawback] sealer resolution failed: ${err instanceof Error ? err.message : String(err)} — continuing unsealed.`,
        );
      }
      // Attack Lab spend probe (labSpend.ts): the stranger signs HYBRID
      // via connectKey, which registers its canonical PQC key first
      // when missing. Classical signing was the original design, but
      // the chain refused a classical stranger spend live 30 Nov 2026
      // ("account has no PQC key and classical fallback is disabled",
      // hybrid_signature_mode: required, allow_classical_fallback:
      // false) — a unified account's only classical message is the
      // PQC-registration bootstrap itself. Without its key file the
      // probe is disabled.
      const strangerPath =
        runCfg.labStrangerKeyPath ?? "data/keys/attack-lab-stranger.json";
      if (existsSync(strangerPath)) {
        try {
          const strangerKey = await loadKeyFile(strangerPath);
          const conn = await connectKey(runCfg, strangerKey);
          scanOpts.labStranger = { tx: conn.tx, address: conn.agentAddress };
          console.log(`Lab stranger connected (hybrid): ${conn.agentAddress}`);
        } catch (err) {
          console.error(
            `[clawback] lab stranger connect failed: ${err instanceof Error ? err.message : String(err)} — probe disabled.`,
          );
        }
      }
    }
    if (cmd === "scan") {
      const report = await runScanPass(runCfg, store, agent, { ...scanOpts, heartbeat: true });
      printReport(report);
      await runDiscoveryPasses(runCfg, store, agent, scanOpts, printReport);
      return;
    }
    console.log(
      `Watching ${owner} every ${runCfg.pollSeconds}s. Press Ctrl+C to stop. ` +
        `The agent can ONLY revoke (MsgExec{MsgRevoke}); it can never spend.`,
    );
    const controller = new AbortController();
    process.on("SIGINT", () => controller.abort());
    await watchLoop(runCfg, store, agent, printReport, controller.signal, scanOpts);
    return;
  }

  if (cmd === "status") {
    const state = await store.loadState();
    const decisions = await store.loadDecisions();
    const check = Store.verifyDecisions(decisions);
    console.log(`Resume height: ${state.lastHeight || "(not started)"}`);
    console.log(`Decisions logged: ${decisions.length} (hash check: ${check.ok ? "OK" : `BAD: ${check.bad.join(", ")}`})`);
    console.log(`  sealed (QoreSeal ML-KEM-1024): ${decisions.filter((d) => d.sealed).length} of ${decisions.length}`);
    console.log(`  heartbeats: ${decisions.filter((d) => d.kind === "heartbeat").length} (last heartbeat height: ${state.lastHeartbeatHeight || "none yet"}; interval ${HEARTBEAT_INTERVAL_BLOCKS} blocks)`);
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
      console.error("Usage: clawback grant-agent --owner-key <file> --owner <qor1...> [--revoke-only | --allowance-only] [--days <n>]");
      process.exitCode = 2;
      return;
    }
    // Expiry: 7 days by default; --days <n> extends it (e.g. --days 45 for
    // ~6 weeks of cover through judging week). Funding audit 1 Dec 2026:
    // the live grants expire 2026-12-07, mid-judging — re-grant with
    // --days 45 so the watcher cannot lapse during judging (6–15 Dec).
    const daysRaw = arg("--days");
    const days = daysRaw === undefined ? 7 : Number(daysRaw);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      console.error(`Invalid --days ${JSON.stringify(daysRaw)}: expected an integer 1..365.`);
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
    const halves = resolveGrantHalves(process.argv);
    if (halves !== "allowance-only") {
      const res = await grantAgentRevokeOnly(conn.tx, owner, agentKey.address, days);
      console.log(`Owner granted agent ${agentKey.address} GenericAuthorization(MsgRevoke) for ${days} days.`);
      console.log(`Tx: ${res.transactionHash} (height ${res.height})`);
    }
    if (halves !== "revoke-only") {
      const res = await grantAgentRevokeAllowance(conn.tx, owner, agentKey.address, days);
      console.log(`Owner granted agent ${agentKey.address} GenericAuthorization(MsgRevokeAllowance) for ${days} days.`);
      console.log(`Tx: ${res.transactionHash} (height ${res.height})`);
    }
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

  if (cmd === "anchor-test") {
    // Live proof of DecisionLogV2 anchoring: the agent opens its OWN
    // scoped EVM window (DecisionLogV2 only), signs the decision
    // locally with its PQC key, pre-checks verifyAnchor, and anchors a
    // real, logged decision hash through it. The decision is a labelled
    // test entry — it evaluates no live grant, so the test has no side
    // effects on real grants. The hash is real (SHA-256 of the logged
    // entry) and the anchor is real (agent-signed, agent-submitted EVM
    // tx through its own window, verified by anchoredBy read-back).
    if (!owner) {
      console.error("Missing owner address: pass --owner <qor1...> or set CLAWBACK_OWNER.");
      process.exitCode = 2;
      return;
    }
    const grantee = arg("--grantee") ?? "qor1ayx8pet0nr4hf98uk0fnyplpljfxjj4ngwxdq9"; // e2e stranger (test account)
    const msgTypeUrl = arg("--msg-type-url") ?? "/cosmos.bank.v1beta1.MsgSend";
    if (!existsSync(cfg.agentKeyPath)) {
      console.error(`No agent key at ${cfg.agentKeyPath}. Run 'clawback init' first.`);
      process.exitCode = 2;
      return;
    }
    const key = await loadKeyFile(cfg.agentKeyPath);
    console.log(`Agent key loaded: ${describeKey(key)}`);
    const agent = await connectKey({ ...cfg, owner }, key);
    console.log(`Agent connected (hybrid-signed): ${agent.agentAddress} (EVM ${agent.evmAddress})`);
    let anchorSealer = null;
    try {
      anchorSealer = await Sealer.resolve(cfg, agent, key, cfg.sealRecipient);
    } catch (err) {
      console.error(
        `[clawback] sealer resolution failed: ${err instanceof Error ? err.message : String(err)} — anchor-test entry unsealed.`,
      );
    }
    const before = await fetchEvmWindow({ rest: cfg.rest, address: agent.agentAddress });
    console.log(
      `Agent window before: found=${before.found} live=${before.live} ` +
        `remainingTxs=${before.remainingTxs} remainingValue=${before.remainingValue} ` +
        `targets=${JSON.stringify(before.allowedTargets)}`,
    );
    const entry = buildSealedEntry(
      {
        owner,
        grantee,
        kind: "test",
        msgTypeUrl,
        decision: "revoke",
        rulesHit: ["ANCHOR-TEST"],
        explanation:
          "LIVE ANCHOR TEST: this entry evaluates no live grant — it exists to prove " +
          "the agent anchors decision hashes through its own scoped EVM window " +
          "(DecisionLog only). The hash below is the real SHA-256 of this entry; " +
          "the anchor tx is a real value-0 EVM call from the agent account.",
        llmText: null,
        llmPrompt: null,
        aiFlagged: false,
        txHash: null,
      },
      anchorSealer,
    );
    console.log(`Test decision: ${entry.id} hash=${entry.hash}`);
    try {
      const res = await anchorDecision(agent, cfg, entry);
      entry.anchorTxHash = res.txHash;
      await store.appendDecision(entry);
      console.log(`ANCHORED: decision ${entry.hash.slice(0, 16)}…`);
      if (res.openTxHash) console.log(`  window opened tx: ${res.openTxHash}`);
      console.log(`  anchor tx: ${res.txHash} (block ${res.blockNumber}, gas ${res.gasUsed})`);
      console.log(`  nonce: ${res.nonce} (agentNonce on chain is now ${res.nonce + 1n})`);
      console.log(`  anchoredBy: ${res.anchoredBy}`);
      console.log(`  anchorStatus: ${res.anchorStatus} (1 LIVE) · reputation: ${res.reputation}`);
      console.log(`  verify: cast call ${cfg.decisionLog} "anchored(bytes32)" 0x${entry.hash} --rpc-url ${cfg.evmRpc}`);
    } catch (err) {
      await store.appendDecision(entry);
      console.error(
        `ANCHOR FAILED: ${err instanceof Error ? err.message : String(err)} ` +
          `(entry logged with anchorTxHash null)`,
      );
      process.exitCode = 1;
    }
    return;
  }

  if (cmd === "seal-status") {
    // KEM registry status for the seal recipient (seal.ts). Resolves
    // the sealer — which REGISTERS the agent's key first when the
    // agent is the recipient and no key is registered yet (one
    // MsgRegisterKEMKey, ~40,000 uqor). Also reports the granter's
    // registry state, so the missing step for sealing-to-granter is
    // visible in one command.
    if (!existsSync(cfg.agentKeyPath)) {
      console.error(`No agent key at ${cfg.agentKeyPath}. Run 'clawback init' first.`);
      process.exitCode = 2;
      return;
    }
    const key = await loadKeyFile(cfg.agentKeyPath);
    const agent = await connectKey({ ...cfg, owner: owner || cfg.owner }, key);
    const recipient = cfg.sealRecipient ?? agent.agentAddress;
    const granterKem = owner
      ? await fetchKemKey({ rest: cfg.rest, address: owner })
      : null;
    if (granterKem) {
      console.log(
        `Granter ${owner}: KEM ${granterKem.found ? `registered (algorithm ${granterKem.key?.algorithmName ?? "?"}, height ${granterKem.key?.registeredHeight})` : "NOT registered (found:false)"}`,
      );
    }
    const sealer = await Sealer.resolve(cfg, agent, key, recipient);
    if (!sealer) {
      console.log(
        `Seal recipient ${recipient}: NO registered KEM key — decisions are logged UNSEALED.`,
      );
      return;
    }
    console.log(`Seal recipient: ${sealer.recipient.address}`);
    console.log(`  algorithm: mlkem1024 (id 2), registered height ${sealer.recipient.registeredHeight}`);
    console.log(`  pubkey sha256: ${sha256Hex(sealer.recipient.mlkemPublicKey)}`);
    console.log(`  recipient is the agent itself: ${sealer.recipient.isAgent}`);
    return;
  }

  if (cmd === "seal-verify") {
    // Re-open every sealed decision in the local log with the agent's
    // seal keys and check the plaintext matches the stored entry
    // field-for-field. Read-only: no registration, no broadcast.
    if (!existsSync(cfg.agentKeyPath)) {
      console.error(`No agent key at ${cfg.agentKeyPath}. Run 'clawback init' first.`);
      process.exitCode = 2;
      return;
    }
    const key = await loadKeyFile(cfg.agentKeyPath);
    const agent = await connectKey({ ...cfg, owner: owner || cfg.owner }, key);
    const sealer = await Sealer.openOnly(cfg, agent, key);
    if (!sealer) {
      console.log("No KEM key registered for the agent — nothing sealed can be verified.");
      process.exitCode = 1;
      return;
    }
    const decisions = await store.loadDecisions();
    const sealed = decisions.filter((d) => d.sealed);
    let ok = 0;
    const bad: string[] = [];
    for (const d of sealed) {
      try {
        const plain = sealer.openDecision(d.sealed!);
        const match =
          plain.owner === d.owner &&
          plain.grantee === d.grantee &&
          plain.kind === d.kind &&
          plain.msgTypeUrl === d.msgTypeUrl &&
          plain.decision === d.decision &&
          JSON.stringify(plain.rulesHit) === JSON.stringify(d.rulesHit) &&
          plain.explanation === d.explanation &&
          plain.ts === d.ts;
        if (!match) throw new Error("plaintext fields do not match the stored entry");
        ok++;
      } catch (err) {
        bad.push(`${d.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    console.log(`Sealed decisions: ${sealed.length} (of ${decisions.length} total)`);
    console.log(`Opened + field-matched: ${ok}`);
    if (bad.length > 0) {
      console.log(`FAILED: ${bad.length}`);
      for (const b of bad) console.log(`  - ${b}`);
      process.exitCode = 1;
    } else {
      console.log("All sealed envelopes open to exactly the stored decision content.");
    }
    return;
  }

  if (cmd === "heartbeat") {
    // Fire one heartbeat anchor now (heartbeat.ts). Respects the
    // interval unless --force is given. Registers the agent KEM key
    // first when sealing is on and the key is missing (sealer
    // resolution, same as scan/watch).
    if (!owner) {
      console.error("Missing owner address: pass --owner <qor1...> or set CLAWBACK_OWNER.");
      process.exitCode = 2;
      return;
    }
    if (!existsSync(cfg.agentKeyPath)) {
      console.error(`No agent key at ${cfg.agentKeyPath}. Run 'clawback init' first.`);
      process.exitCode = 2;
      return;
    }
    const key = await loadKeyFile(cfg.agentKeyPath);
    const agent = await connectKey({ ...cfg, owner }, key);
    let sealer = null;
    try {
      sealer = await Sealer.resolve(cfg, agent, key, cfg.sealRecipient);
    } catch (err) {
      console.error(
        `[clawback] sealer resolution failed: ${err instanceof Error ? err.message : String(err)} — heartbeat unsealed.`,
      );
    }
    if (process.argv.includes("--force")) {
      const state = await store.loadState();
      state.lastHeartbeatHeight = 0;
      await store.saveState(state);
    }
    const height = await getLatestHeight(cfg);
    const decisions = await store.loadDecisions();
    const hb = await maybeHeartbeat({ ...cfg, owner }, store, agent, height, decisions.length, sealer);
    if (!hb) {
      const state = await store.loadState();
      console.log(
        `Heartbeat not due: last=${state.lastHeartbeatHeight || "none"} height=${height} ` +
          `interval=${HEARTBEAT_INTERVAL_BLOCKS} blocks — next at ${(state.lastHeartbeatHeight || 0) + HEARTBEAT_INTERVAL_BLOCKS}. Use --force to fire one now.`,
      );
      return;
    }
    console.log(`Heartbeat decision ${hb.entryHash.slice(0, 16)}… height=${hb.height}`);
    console.log(hb.anchorTxHash ? `  anchor tx: ${hb.anchorTxHash}` : "  anchor FAILED (entry stored unanchored)");
    return;
  }

  if (cmd === "spending-rules") {
    // Proposal B: owner-side MsgUpdateSpendingRules. --print builds and
    // prints the message with the install steps (no key, no signing, no
    // broadcast). --owner-key submits it from the owner's own machine.
    // The chain refuses the message unless the owner already has an
    // abstract account — checked first, so a missing account fails here
    // with the prerequisite instead of a refused tx.
    if (!owner) {
      console.error("Missing owner address: pass --owner <qor1...> or set CLAWBACK_OWNER.");
      process.exitCode = 2;
      return;
    }
    const accountAddress = arg("--account") ?? owner;
    const rules = clawbackDefaultRules(cfg.decisionLog);
    const message = buildUpdateSpendingRules(owner, accountAddress, rules);
    const ownerKeyPath = arg("--owner-key");
    if (!ownerKeyPath) {
      console.log(`Message: ${SPENDING_RULES_TYPE_URL}`);
      console.log(`  owner: ${owner}`);
      console.log(`  account: ${accountAddress}`);
      console.log(`  rules:\n${describeSpendingRules(rules)}`);
      console.log(`  value (protobuf JSON): ${JSON.stringify(message.value)}`);
      console.log(
        `\nDRY RUN ONLY — nothing signed, nothing broadcast.\n` +
          `Install steps (docs/SPENDING_RULES.md):\n` +
          `  1. The owner needs an abstract account first (MsgCreateAbstractAccount).\n` +
          `     Verified 30 Nov 2026: ${owner} has NO abstract account yet.\n` +
          `  2. Review the rules above, edit them if needed, then run:\n` +
          `       clawback spending-rules --owner <qor1...> --owner-key <owner key file>\n` +
          `  3. Verify: GET /qorechain/abstractaccount/v1/accounts/${accountAddress}/spending_rules`,
      );
      return;
    }
    const acct = await getJson<{ code?: number; message?: string }>(
      `${cfg.rest}/qorechain/abstractaccount/v1/accounts/${accountAddress}`,
    ).catch(() => ({ code: 5, message: "not found" }));
    if (acct.code === 5) {
      console.error(
        `REFUSED (no tx attempted): ${accountAddress} has no abstract account yet. ` +
          `Create one first (MsgCreateAbstractAccount), then re-run this command.`,
      );
      process.exitCode = 2;
      return;
    }
    const ownerKey = await loadKeyFile(ownerKeyPath);
    const conn = await connectKey({ ...cfg, owner }, ownerKey);
    console.log(
      `WARNING: submitting spending rules changes ${accountAddress}'s account limits. ` +
        `Rules:\n${describeSpendingRules(rules)}`,
    );
    const res = await conn.tx.signAndBroadcast([message], "auto", "clawback: set owner spending rules");
    console.log(`Spending rules submitted. Tx: ${res.transactionHash} (height ${res.height}, code ${res.code})`);
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  usage();
  process.exitCode = 2;
}

function printReport(report: Awaited<ReturnType<typeof runScanPass>>): void {
  console.log(`\n[clawback] owner ${report.owner} — height ${report.height} — ${report.grantsSeen} grant(s) seen`);
  if (report.aiStats) {
    console.log(
      `  chain AI (aggregate only): routed ${report.aiStats.txsRouted}, flagged ${report.aiStats.txsFlagged}, rejected ${report.aiStats.txsRejected}`,
    );
  }
  for (const d of report.decisions) {
    console.log(`  [${d.decision}] ${d.grantee} ${d.msgTypeUrl} rules=${d.rulesHit.join(",") || "none"} tx=${d.txHash ?? "-"} sealed=${d.sealed ? "yes" : "no"}`);
    console.log(`      ${d.explanation}`);
  }
  for (const n of report.evmNotes) console.log(`  NOTE (cannot revoke): ${n}`);
  for (const r of report.revokesSubmitted) {
    console.log(`  REVOKED ${r.grantee} ${r.msgTypeUrl} tx=${r.txHash}`);
  }
  for (const a of report.anchorsSubmitted) {
    console.log(`  ANCHORED decision ${a.decisionHash.slice(0, 16)}… tx=${a.txHash}`);
  }
  for (const h of report.heartbeats) {
    console.log(
      `  HEARTBEAT decision ${h.entryHash.slice(0, 16)}… height=${h.height} ` +
        (h.anchorTxHash ? `anchor tx=${h.anchorTxHash}` : "anchor FAILED (entry stored unanchored)"),
    );
  }
  for (const s of report.labSpends) {
    console.log(`  LAB ${s.phase}: tx=${s.txHash} code=${s.code}${s.rawLog ? ` log=${s.rawLog.slice(0, 160)}` : ""}`);
  }
}

main().catch((err) => {
  console.error(`[clawback] fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
