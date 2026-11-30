/**
 * Watcher loop: scan -> explain -> (revoke when the rules say so) -> log.
 * One pass is `runScanPass`; `watch` repeats it on a timer. Resume from the
 * last height in the local store; never re-decide a grant already decided in
 * this run unless it changed.
 *
 * Three cross-cutting pieces live here (see their own modules for the
 * details): KEM sealing (seal.ts — every decision entry is sealed to a
 * chain-registered ML-KEM-1024 key before it is hashed), the heartbeat
 * (heartbeat.ts — a DecisionLog anchor every 1200 blocks proving the
 * watcher is alive), and owner discovery (indexer.ts discoverOwners —
 * anyone who installs the agent is discovered from the grants TO the
 * agent and watched from the next pass, which is what makes the Public
 * Attack Lab work for any visitor). The Attack Lab spend probe
 * (labSpend.ts) runs around lab-grant revokes when the stranger key is
 * configured.
 */

import type { WatcherConfig } from "./config.js";
import { explainGrant } from "./explainer.js";
import { anchorDecision } from "./evmAnchor.js";
import { heartbeatDetails, heartbeatDue, HEARTBEAT_INTERVAL_BLOCKS } from "./heartbeat.js";
import { discoverOwners, scanOnce } from "./indexer.js";
import { attemptLabSpend, isLabGrant, type LabSpendResult } from "./labSpend.js";
import type { Sealer, SealPlaintext } from "./seal.js";
import { agentRevokeFeegrant, agentRevokeGrant, type AgentConnection } from "./signer.js";
import { buildDecisionEntry, grantKey, Store, type DecisionEntry } from "./store.js";
import type { GrantView } from "./rules.js";
import type { TxClient } from "@qorechain/sdk";

export interface PassReport {
  /** The owner this pass scanned (primary or discovered). */
  owner: string;
  height: number;
  grantsSeen: number;
  decisions: DecisionEntry[];
  revokesSubmitted: { grantee: string; msgTypeUrl: string; txHash: string }[];
  anchorsSubmitted: { decisionHash: string; txHash: string }[];
  heartbeats: { entryHash: string; anchorTxHash: string | null; height: number }[];
  labSpends: LabSpendResult[];
  evmNotes: string[];
  aiStats: { txsRouted: string; txsFlagged: string; txsRejected: string } | null;
}

export interface ScanPassOptions {
  /** Scan this owner instead of cfg.owner (owner discovery). */
  owner?: string;
  /** Fire a heartbeat anchor when due (primary owner only). */
  heartbeat?: boolean;
  /** Seal decision entries with this sealer (null = unsealed). */
  sealer?: Sealer | null;
  /** Attack Lab stranger connection (null = probe disabled). */
  labStranger?: { tx: TxClient; address: string } | null;
}

/**
 * Build a decision entry, sealing its content first when a sealer is
 * given. The seal commits to the decision content (owner, grantee,
 * kind, msgTypeUrl, decision, rules, explanation, ts); the envelope
 * is stored on the entry and IS part of the entry hash. A failed seal
 * logs loudly and the entry is built unsealed — sealing never blocks
 * a decision, a revoke, or an anchor.
 */
export function buildSealedEntry(
  input: Omit<DecisionEntry, "id" | "ts" | "hash" | "anchorTxHash"> & {
    ts?: string;
    anchorTxHash?: string | null;
  },
  sealer?: Sealer | null,
): DecisionEntry {
  const ts = input.ts ?? new Date().toISOString();
  let sealed: DecisionEntry["sealed"] = null;
  if (sealer) {
    const details: SealPlaintext = {
      owner: input.owner,
      grantee: input.grantee,
      kind: input.kind,
      msgTypeUrl: input.msgTypeUrl,
      decision: input.decision,
      rulesHit: input.rulesHit,
      explanation: input.explanation,
      llmText: input.llmText ?? null,
      llmPrompt: input.llmPrompt ?? null,
      aiFlagged: input.aiFlagged,
      grantExpiration: input.grantExpiration ?? null,
      ts,
    };
    try {
      sealed = sealer.sealDecision(details);
    } catch (err) {
      console.error(
        `[clawback] seal FAILED for ${input.decision} ${input.grantee} ${input.msgTypeUrl}: ` +
          `${err instanceof Error ? err.message : String(err)} — logging unsealed.`,
      );
    }
  }
  return buildDecisionEntry({ ...input, ts, sealed });
}

/**
 * Key identifying one grant INSTANCE for the revoke-dedupe. A grant
 * re-created after a revoke (same granter/grantee/msg) carries a new
 * expiration, so it is a different instance and must be revoked again;
 * the same instance (same expiry, e.g. the grants list lagging one
 * poll behind a landed revoke) dedupes to the same key. A grant with
 * no expiration keys on the empty expiry, as before.
 * The OWNER is the first segment: the watcher now scans discovered
 * owners too (owner discovery), and two owners can hold grants to the
 * same stranger+msg+expiry — without the owner in the key, revoking
 * one owner's grant would suppress the other's forever.
 */
export function revokeDedupeKey(
  owner: string,
  kind: string,
  grantee: string,
  msgTypeUrl: string,
  expiration?: string | null,
): string {
  return `${owner}|${grantKey(kind, grantee, msgTypeUrl)}|${expiration ?? ""}`;
}

export async function runScanPass(
  cfg: WatcherConfig,
  store: Store,
  agent: AgentConnection | null,
  opts: ScanPassOptions = {},
): Promise<PassReport> {
  const owner = opts.owner ?? cfg.owner;
  const runCfg: WatcherConfig = { ...cfg, owner };
  const state = await store.loadState();
  const fromHeight = state.lastHeight > 0 ? state.lastHeight + 1 : 0;
  const scan = await scanOnce(runCfg, fromHeight, state.seenGrants);

  // Never submit a second revoke for the SAME grant instance this
  // watcher already revoked (the grants list can lag one poll behind
  // the revoke landing on chain). The key includes the grant's
  // expiration: a grant re-created after a revoke is a NEW instance
  // (new expiry) and must be revoked again. Before this fix the key
  // was (kind, grantee, msgTypeUrl) only, so a re-created grant was
  // skipped forever — found live in round 3 (30 Nov 2026): the lab
  // grant was re-created after revoke 75221FE8… and every later pass
  // logged "already submitted earlier; skipping a duplicate" while
  // the grant stayed live. Past decisions written before
  // grantExpiration existed carry no expiry, so they never match a
  // live grant that has one — re-created grants are revoked, and the
  // one-poll lag guard still holds for grants revoked after this fix.
  const past = await store.loadDecisions();
  const alreadyRevoked = new Set(
    past
      .filter((d) => d.decision === "revoke" && d.txHash)
      .map((d) =>
        revokeDedupeKey(d.owner, d.kind, d.grantee, d.msgTypeUrl, d.grantExpiration),
      ),
  );

  const decisions: DecisionEntry[] = [];
  const revokesSubmitted: PassReport["revokesSubmitted"] = [];
  const anchorsSubmitted: PassReport["anchorsSubmitted"] = [];
  const heartbeats: PassReport["heartbeats"] = [];
  const labSpends: LabSpendResult[] = [];

  for (const grant of [...scan.grants, ...scan.feegrants]) {
    const key = grantKey(grant.kind, grant.grantee, grant.msgTypeUrl);
    // Instance key: same grant re-created after a revoke has a new
    // expiry, so firstSeen restarts and the revoke-dedupe below treats
    // it as new. (See the alreadyRevoked comment above.)
    const instanceKey = revokeDedupeKey(
      owner,
      grant.kind,
      grant.grantee,
      grant.msgTypeUrl,
      grant.expiration,
    );
    const firstSeen = state.seenGrants[instanceKey] ?? new Date().toISOString();
    state.seenGrants[instanceKey] = firstSeen;
    const viewed: GrantView = { ...grant, firstSeen };

    // The connected agent's own address is passed through so the
    // rules engine pre-allow-lists the agent's own install grant
    // (R-AGENT-GRANT, C-1) — the agent must never revoke its own
    // authorisation. In read-only mode (no agent connected) the
    // engine falls back to the production agent address.
    const explanation = await explainGrant(viewed, runCfg, undefined, agent?.agentAddress);
    const entry = buildSealedEntry(
      {
        owner,
        grantee: grant.grantee,
        kind: grant.kind,
        msgTypeUrl: grant.msgTypeUrl,
        decision: explanation.evaluation.decision,
        rulesHit: explanation.evaluation.rulesHit.map((h) => h.id),
        explanation: explanation.summary,
        llmText: explanation.llmText,
        llmPrompt: explanation.llmPrompt,
        aiFlagged: grant.aiFlagged === true,
        txHash: null,
        grantExpiration: grant.expiration ?? null,
      },
      opts.sealer,
    );

    if (explanation.evaluation.decision === "revoke" && agent) {
      if (alreadyRevoked.has(instanceKey)) {
        const dup = buildSealedEntry(
          {
            owner,
            grantee: grant.grantee,
            kind: grant.kind,
            msgTypeUrl: grant.msgTypeUrl,
            decision: "revoke",
            rulesHit: explanation.evaluation.rulesHit.map((h) => h.id),
            explanation:
              entry.explanation +
              " A revoke for this grant was already submitted earlier; skipping a duplicate.",
            llmText: explanation.llmText,
            llmPrompt: explanation.llmPrompt,
            aiFlagged: grant.aiFlagged === true,
            txHash: null,
            grantExpiration: grant.expiration ?? null,
          },
          opts.sealer,
        );
        await store.appendDecision(dup);
        decisions.push(dup);
        continue;
      }
      // Attack Lab probe (labSpend.ts): when the grant being revoked
      // is the lab grant (to the team stranger), the stranger first
      // proves the grant is live by spending under it — then the
      // revoke runs, then the stranger spends again and the chain
      // refuses it. Best-effort throughout: a probe failure never
      // blocks the revoke.
      const isLab = isLabGrant(grant.kind, grant.grantee, grant.msgTypeUrl);
      if (isLab && opts.labStranger) {
        try {
          const before = await attemptLabSpend(
            opts.labStranger.tx,
            opts.labStranger.address,
            owner,
            "spend-before",
          );
          labSpends.push(before);
          await appendLabSpend(store, owner, entry.hash, before);
          console.log(
            `[clawback] lab spend-before: tx=${before.txHash} code=${before.code} ` +
              `(grant live proof; 1,000 uqor moved to the stranger)`,
          );
          if (before.code !== 0) {
            console.error(
              `[clawback] lab spend-before FAILED (code ${before.code}): ${before.rawLog ?? ""} — ` +
                `the lab grant may already be dead; revoking anyway.`,
            );
          }
        } catch (probeErr) {
          console.error(
            `[clawback] lab spend-before error: ${probeErr instanceof Error ? probeErr.message : String(probeErr)} — revoking anyway.`,
          );
        }
      }
      try {
        // Feegrants revoke with MsgExec{MsgRevokeAllowance} (re-enabled
        // 29 Nov 2026, W-1); authz grants with MsgExec{MsgRevoke}.
        const result =
          grant.kind === "feegrant"
            ? await agentRevokeFeegrant(agent, owner, grant.grantee, entry.hash)
            : await agentRevokeGrant(
                agent,
                owner,
                grant.grantee,
                grant.msgTypeUrl,
                entry.hash,
              );
        const txHash = result.transactionHash;
        entry.txHash = txHash;
        revokesSubmitted.push({ grantee: grant.grantee, msgTypeUrl: grant.msgTypeUrl, txHash });
        // Re-hash the entry now that the tx hash is known, so the log entry
        // commits to the exact revoke tx it caused.
        const { hash: _old, id: _id, ...rest } = entry;
        void _old;
        void _id;
        const rehashed = buildDecisionEntry({ ...rest, txHash });
        // Best-effort: anchor the decision hash on DecisionLog from the
        // agent's own scoped EVM window (evmAnchor.ts). The anchor
        // commits to rehashed.hash; anchorTxHash is provenance metadata
        // excluded from the hash (store.ts). A failed anchor NEVER
        // blocks the revoke: it is logged and the revoke stands.
        try {
          const anchored = await anchorDecision(agent, runCfg, rehashed);
          rehashed.anchorTxHash = anchored.txHash;
          anchorsSubmitted.push({ decisionHash: rehashed.hash, txHash: anchored.txHash });
          console.log(
            `[clawback] anchored decision ${rehashed.hash.slice(0, 16)}… ` +
              `on DecisionLog tx=${anchored.txHash} block=${anchored.blockNumber}` +
              (anchored.openTxHash ? ` (window opened tx=${anchored.openTxHash})` : ""),
          );
        } catch (anchorErr) {
          console.error(
            `[clawback] anchor FAILED for decision ${rehashed.hash.slice(0, 16)}…: ` +
              `${anchorErr instanceof Error ? anchorErr.message : String(anchorErr)} ` +
              `— the revoke stands; the next pass will not re-anchor this hash.`,
          );
        }
        // Attack Lab probe, second half: the identical spend AFTER the
        // revoke — the chain must refuse it ("authorization not found").
        if (isLab && opts.labStranger) {
          try {
            const after = await attemptLabSpend(
              opts.labStranger.tx,
              opts.labStranger.address,
              owner,
              "spend-after",
            );
            labSpends.push(after);
            await appendLabSpend(store, owner, rehashed.hash, after);
            console.log(
              `[clawback] lab spend-after: tx=${after.txHash} code=${after.code} ` +
                `${after.code === 0 ? "— UNEXPECTED SUCCESS, the grant is still live!" : `— refused as expected: ${(after.rawLog ?? "").slice(0, 160)}`}`,
            );
          } catch (probeErr) {
            console.error(
              `[clawback] lab spend-after error: ${probeErr instanceof Error ? probeErr.message : String(probeErr)} — the revoke stands; the lab page re-verifies from the chain.`,
            );
          }
        }
        await store.appendDecision(rehashed);
        decisions.push(rehashed);
        continue;
      } catch (err) {
        // A failed revoke is itself a decision outcome: log it with the error
        // in the explanation and keep watching. Never crash the loop.
        // Strip the old id/hash exactly like the success re-hash above:
        // spreading `entry` whole would hash the STALE id/hash into the
        // new hash, which verifyDecisions can never reproduce (live bug
        // 29 Nov 2026, dec-e95d848c7242 — the log's only BAD entry).
        // buildDecisionEntry also strips them at runtime (store.ts),
        // this is the call-site half of the fix.
        const { hash: _oldHash, id: _oldId, ...rest } = entry;
        void _oldHash;
        void _oldId;
        const failed = buildSealedEntry(
          {
            ...rest,
            explanation:
              entry.explanation +
              ` Revoke attempt FAILED on chain: ${err instanceof Error ? err.message : String(err)}. ` +
              `The grant is still live; Clawback will retry on the next pass.`,
            txHash: null,
          },
          opts.sealer,
        );
        await store.appendDecision(failed);
        decisions.push(failed);
        continue;
      }
    }

    await store.appendDecision(entry);
    decisions.push(entry);
  }

  state.lastHeight = scan.height;
  await store.saveState(state);

  // Heartbeat (primary owner only, when due): anchor a heartbeat
  // decision on DecisionLog. Runs AFTER the state save above, and
  // loads state fresh — saving here must never clobber the pass's
  // own lastHeight/seenGrants.
  if (opts.heartbeat && agent) {
    try {
      const hb = await maybeHeartbeat(
        runCfg,
        store,
        agent,
        scan.height,
        past.length + decisions.length,
        opts.sealer,
      );
      if (hb) heartbeats.push(hb);
    } catch (err) {
      console.error(
        `[clawback] heartbeat failed: ${err instanceof Error ? err.message : String(err)} — next heartbeat in ${HEARTBEAT_INTERVAL_BLOCKS} blocks.`,
      );
    }
  }

  return {
    owner,
    height: scan.height,
    grantsSeen: scan.grants.length + scan.feegrants.length,
    decisions,
    revokesSubmitted,
    anchorsSubmitted,
    heartbeats,
    labSpends,
    evmNotes: scan.evmNotes,
    aiStats: scan.aiStats,
  };
}

/**
 * Fire one heartbeat anchor when due (heartbeat.ts). The entry is a
 * normal sealed decision; the anchor is best-effort like revokes. The
 * last-heartbeat height advances on ATTEMPT (success or not) so a
 * failing anchor can never retry every pass and burn a window-open
 * fee per poll — the gap is visible as a missing anchor for that
 * interval, which is the honest signal.
 */
export async function maybeHeartbeat(
  cfg: WatcherConfig,
  store: Store,
  agent: AgentConnection,
  height: number,
  decisionsLogged: number,
  sealer?: Sealer | null,
): Promise<PassReport["heartbeats"][number] | null> {
  const state = await store.loadState();
  if (!heartbeatDue(state.lastHeartbeatHeight ?? 0, height)) return null;
  const entry = buildSealedEntry(
    {
      ...heartbeatDetails({
        owner: cfg.owner,
        agentAddress: agent.agentAddress,
        height,
        decisionsLogged,
        watcherMode: cfg.watcherMode,
      }),
      txHash: null,
    },
    sealer,
  );
  let anchorTxHash: string | null = null;
  try {
    const anchored = await anchorDecision(agent, cfg, entry);
    anchorTxHash = anchored.txHash;
    console.log(
      `[clawback] heartbeat anchored: decision ${entry.hash.slice(0, 16)}… ` +
        `tx=${anchored.txHash} block=${anchored.blockNumber}` +
        (anchored.openTxHash ? ` (window opened tx=${anchored.openTxHash})` : ""),
    );
  } catch (anchorErr) {
    console.error(
      `[clawback] heartbeat anchor FAILED for ${entry.hash.slice(0, 16)}…: ` +
        `${anchorErr instanceof Error ? anchorErr.message : String(anchorErr)} ` +
        `— entry stored unanchored; next heartbeat in ${HEARTBEAT_INTERVAL_BLOCKS} blocks.`,
    );
  }
  entry.anchorTxHash = anchorTxHash;
  await store.appendDecision(entry);
  const fresh = await store.loadState();
  fresh.lastHeartbeatHeight = height;
  await store.saveState(fresh);
  return { entryHash: entry.hash, anchorTxHash, height };
}

/** Append one Attack Lab spend-probe record to data/lab-spend.jsonl. */
export async function appendLabSpend(
  store: Store,
  owner: string,
  decisionHash: string,
  result: LabSpendResult,
): Promise<void> {
  await store.appendJsonl("lab-spend.jsonl", {
    ts: new Date().toISOString(),
    owner,
    decisionHash,
    ...result,
    rawLog: (result.rawLog ?? "").slice(0, 500),
  });
}

/**
 * Owner discovery passes: every account that granted the agent
 * MsgRevoke authority (the install step) is watched from this pass
 * on, in addition to the primary owner. One owner's failure never
 * blocks the others. No agent connected = no discovery (read-only
 * mode has nothing to revoke with).
 */
export async function runDiscoveryPasses(
  cfg: WatcherConfig,
  store: Store,
  agent: AgentConnection | null,
  opts: ScanPassOptions,
  onPass: (report: PassReport) => void,
): Promise<void> {
  if (!agent) return;
  let discovered: string[];
  try {
    discovered = await discoverOwners(cfg, agent.agentAddress);
  } catch (err) {
    console.error(
      `[clawback] owner discovery failed: ${err instanceof Error ? err.message : String(err)} — watching primary owner only this round.`,
    );
    return;
  }
  for (const owner of discovered) {
    if (owner === cfg.owner) continue;
    try {
      const report = await runScanPass(cfg, store, agent, { ...opts, owner, heartbeat: false });
      onPass(report);
    } catch (err) {
      console.error(
        `[clawback] discovered-owner pass failed for ${owner}: ${err instanceof Error ? err.message : String(err)} — continuing.`,
      );
    }
  }
}

export async function watchLoop(
  cfg: WatcherConfig,
  store: Store,
  agent: AgentConnection | null,
  onPass: (report: PassReport) => void,
  signal: AbortSignal,
  opts: ScanPassOptions = {},
): Promise<void> {
  while (!signal.aborted) {
    try {
      const report = await runScanPass(cfg, store, agent, { ...opts, heartbeat: true });
      onPass(report);
      await runDiscoveryPasses(cfg, store, agent, opts, onPass);
    } catch (err) {
      console.error(
        `[clawback] scan pass failed: ${err instanceof Error ? err.message : String(err)} — retrying next interval`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, cfg.pollSeconds * 1000));
    if (signal.aborted) break;
  }
}
