/**
 * Watcher loop: scan -> explain -> (revoke when the rules say so) -> log.
 * One pass is `runScanPass`; `watch` repeats it on a timer. Resume from the
 * last height in the local store; never re-decide a grant already decided in
 * this run unless it changed.
 */

import type { WatcherConfig } from "./config.js";
import { explainGrant } from "./explainer.js";
import { anchorDecision } from "./evmAnchor.js";
import { scanOnce } from "./indexer.js";
import { agentRevokeFeegrant, agentRevokeGrant, type AgentConnection } from "./signer.js";
import { buildDecisionEntry, grantKey, Store, type DecisionEntry } from "./store.js";
import type { GrantView } from "./rules.js";

export interface PassReport {
  height: number;
  grantsSeen: number;
  decisions: DecisionEntry[];
  revokesSubmitted: { grantee: string; msgTypeUrl: string; txHash: string }[];
  anchorsSubmitted: { decisionHash: string; txHash: string }[];
  evmNotes: string[];
  aiStats: { txsRouted: string; txsFlagged: string; txsRejected: string } | null;
}

/**
 * Key identifying one grant INSTANCE for the revoke-dedupe. A grant
 * re-created after a revoke (same granter/grantee/msg) carries a new
 * expiration, so it is a different instance and must be revoked again;
 * the same instance (same expiry, e.g. the grants list lagging one
 * poll behind a landed revoke) dedupes to the same key. A grant with
 * no expiration keys on the empty expiry, as before.
 */
export function revokeDedupeKey(
  kind: string,
  grantee: string,
  msgTypeUrl: string,
  expiration?: string | null,
): string {
  return `${grantKey(kind, grantee, msgTypeUrl)}|${expiration ?? ""}`;
}

export async function runScanPass(
  cfg: WatcherConfig,
  store: Store,
  agent: AgentConnection | null,
): Promise<PassReport> {
  const state = await store.loadState();
  const fromHeight = state.lastHeight > 0 ? state.lastHeight + 1 : 0;
  const scan = await scanOnce(cfg, fromHeight, state.seenGrants);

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
        revokeDedupeKey(d.kind, d.grantee, d.msgTypeUrl, d.grantExpiration),
      ),
  );

  const decisions: DecisionEntry[] = [];
  const revokesSubmitted: PassReport["revokesSubmitted"] = [];
  const anchorsSubmitted: PassReport["anchorsSubmitted"] = [];

  for (const grant of [...scan.grants, ...scan.feegrants]) {
    const key = grantKey(grant.kind, grant.grantee, grant.msgTypeUrl);
    // Instance key: same grant re-created after a revoke has a new
    // expiry, so firstSeen restarts and the revoke-dedupe below treats
    // it as new. (See the alreadyRevoked comment above.)
    const instanceKey = revokeDedupeKey(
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
    const explanation = await explainGrant(viewed, cfg, undefined, agent?.agentAddress);
    const entry = buildDecisionEntry({
      owner: cfg.owner,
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
    });

    if (explanation.evaluation.decision === "revoke" && agent) {
      if (alreadyRevoked.has(instanceKey)) {
        const dup = buildDecisionEntry({
          owner: cfg.owner,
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
        });
        await store.appendDecision(dup);
        decisions.push(dup);
        continue;
      }
      try {
        // Feegrants revoke with MsgExec{MsgRevokeAllowance} (re-enabled
        // 29 Nov 2026, W-1); authz grants with MsgExec{MsgRevoke}.
        const result =
          grant.kind === "feegrant"
            ? await agentRevokeFeegrant(agent, cfg.owner, grant.grantee, entry.hash)
            : await agentRevokeGrant(
                agent,
                cfg.owner,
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
          const anchored = await anchorDecision(agent, cfg, rehashed);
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
        const failed = buildDecisionEntry({
          ...rest,
          explanation:
            entry.explanation +
            ` Revoke attempt FAILED on chain: ${err instanceof Error ? err.message : String(err)}. ` +
            `The grant is still live; Clawback will retry on the next pass.`,
          txHash: null,
        });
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

  return {
    height: scan.height,
    grantsSeen: scan.grants.length + scan.feegrants.length,
    decisions,
    revokesSubmitted,
    anchorsSubmitted,
    evmNotes: scan.evmNotes,
    aiStats: scan.aiStats,
  };
}

export async function watchLoop(
  cfg: WatcherConfig,
  store: Store,
  agent: AgentConnection | null,
  onPass: (report: PassReport) => void,
  signal: AbortSignal,
): Promise<void> {
  while (!signal.aborted) {
    try {
      const report = await runScanPass(cfg, store, agent);
      onPass(report);
    } catch (err) {
      console.error(
        `[clawback] scan pass failed: ${err instanceof Error ? err.message : String(err)} — retrying next interval`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, cfg.pollSeconds * 1000));
    if (signal.aborted) break;
  }
}
