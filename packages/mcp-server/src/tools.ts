/**
 * Tool implementations. Every read tool hits the LIVE chain (Cosmos REST
 * + Diana EVM RPC) or the watcher's LIVE decision log — nothing here is
 * canned, recorded, or asserted. clawback_revoke is the only writing
 * tool, and it runs the watcher's own rules engine and the watcher's
 * own signing code (packages/watcher/src/signer.ts) — the MCP server
 * adds no new authority: the agent key can only ever submit
 * MsgExec{MsgRevoke} / MsgExec{MsgRevokeAllowance}.
 */

import { MsgRevoke } from "cosmjs-types/cosmos/authz/v1beta1/tx";
import { MsgRevokeAllowance } from "cosmjs-types/cosmos/feegrant/v1beta1/tx";
import { msg, qorToEvm } from "@qorechain/sdk";
import {
  createPublicClient,
  decodeFunctionData,
  defineChain,
  http,
  type Address,
  type Hex,
} from "viem";
import {
  AGENT_ADDRESS,
  MSG_REVOKE,
  MSG_REVOKE_ALLOWANCE,
} from "@clawback/watcher/dist/config.js";
import {
  discoverOwners,
  getAiStats,
  getJson,
  getLatestHeight,
  scanOnce,
} from "@clawback/watcher/dist/indexer.js";
import { explainGrant } from "@clawback/watcher/dist/explainer.js";
import {
  evaluateGrant,
  type GrantView,
} from "@clawback/watcher/dist/rules.js";
import {
  agentRevokeFeegrant,
  agentRevokeGrant,
} from "@clawback/watcher/dist/signer.js";
import {
  anchorDecision,
  DECISION_LOG_ABI,
} from "@clawback/watcher/dist/evmAnchor.js";
import {
  buildDecisionEntry,
  hashEntry,
  Store,
  type DecisionEntry,
} from "@clawback/watcher/dist/store.js";
import { revokeDedupeKey } from "@clawback/watcher/dist/watch.js";
import type { McpConfig } from "./config.js";
import type { AgentConnector } from "./agent.js";

export interface ToolContext {
  cfg: McpConfig;
  store: Store;
  agent: AgentConnector;
}

export function makeContext(cfg: McpConfig, agent: AgentConnector): ToolContext {
  return { cfg, store: new Store(cfg.dataDir), agent };
}

function ok(data: unknown): { content: { type: "text"; text: string }[] } {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function fail(error: string, extra: Record<string, unknown> = {}): ReturnType<typeof ok> {
  return ok({ ok: false, error, ...extra });
}

function dianaChain(evmRpc: string) {
  return defineChain({
    id: 9800,
    name: "QoreChain Diana",
    nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
    rpcUrls: { default: { http: [evmRpc] } },
  });
}

function evmClient(cfg: McpConfig) {
  const chain = dianaChain(cfg.evmRpc);
  return createPublicClient({ chain, transport: http(cfg.evmRpc) });
}

/** The agent's EVM address (public): the unified agent's qor1 address
 * converted to its 20-byte account id. */
export function agentEvmAddress(): string {
  return qorToEvm(AGENT_ADDRESS);
}

async function loadGrants(ctx: ToolContext) {
  const scan = await scanOnce(ctx.cfg, 0, {});
  return scan;
}

function verdictFor(grant: GrantView, ctx: ToolContext) {
  return evaluateGrant(grant, {
    allowlist: ctx.cfg.allowlist,
    limitUqor: ctx.cfg.limitUqor,
    agentAddress: ctx.agent.agentAddress ?? AGENT_ADDRESS,
  });
}

function grantSummary(g: GrantView, ctx: ToolContext) {
  const ev = verdictFor(g, ctx);
  return {
    kind: g.kind,
    granter: g.granter,
    grantee: g.grantee,
    msgTypeUrl: g.msgTypeUrl,
    authorizationType: g.authorizationType,
    spendLimit: g.spendLimit ?? null,
    expiration: g.expiration ?? null,
    aiFlagged: g.aiFlagged === true,
    verdict: ev.decision,
    riskScore: ev.riskScore,
    rulesHit: ev.rulesHit.map((h) => h.id),
    reasons: ev.reasons,
  };
}

/** The decision hash BEFORE its revoke tx existed. The watcher logs the
 * entry, submits the revoke with memo `clawback:<first 16 hex of the
 * pre-tx hash>`, then RE-HASHES the entry with the tx hash included —
 * so for any decision with a txHash, the memo prefix is the PRE-tx
 * hash, not the stored hash (README § Evidence, by design). Any memo
 * or anchor lookup must try the pre-tx hash too. */
export function preTxHash(entry: DecisionEntry): string {
  const { hash: _h, id: _i, ...rest } = entry;
  void _h;
  void _i;
  return hashEntry({ ...rest, txHash: null });
}

function findDecisionByHashPrefix(
  decisions: DecisionEntry[],
  prefix: string,
): { entry: DecisionEntry; matchedVia: "storedHash" | "preTxHash" } | null {
  const p = prefix.toLowerCase();
  for (const d of decisions) {
    if (d.hash.toLowerCase().startsWith(p)) return { entry: d, matchedVia: "storedHash" };
  }
  for (const d of decisions) {
    if (d.txHash && preTxHash(d).toLowerCase().startsWith(p)) {
      return { entry: d, matchedVia: "preTxHash" };
    }
  }
  return null;
}

function decisionSummary(d: DecisionEntry) {
  return {
    id: d.id,
    hash: d.hash,
    ts: d.ts,
    owner: d.owner,
    grantee: d.grantee,
    kind: d.kind,
    msgTypeUrl: d.msgTypeUrl,
    decision: d.decision,
    rulesHit: d.rulesHit,
    explanation: d.explanation,
    aiFlagged: d.aiFlagged,
    grantExpiration: d.grantExpiration ?? null,
    txHash: d.txHash,
    anchorTxHash: d.anchorTxHash,
  };
}

/* ------------------------------------------------------------------ */
/* clawback_status                                                     */
/* ------------------------------------------------------------------ */

export async function toolStatus(ctx: ToolContext) {
  const [height, state, decisions, aiStats, discoveredOwners] = await Promise.all([
    getLatestHeight(ctx.cfg),
    ctx.store.loadState(),
    ctx.store.loadDecisions(),
    getAiStats(ctx.cfg),
    // Owner discovery (watcher d6c0000): every account that granted the
    // agent MsgRevoke is an owner the agent is installed on. Best-effort
    // here — a REST failure must not hide the local status.
    discoverOwners(ctx.cfg, AGENT_ADDRESS).catch(() => null),
  ]);
  const check = Store.verifyDecisions(decisions);
  const last = decisions[decisions.length - 1] ?? null;
  const revokes = decisions.filter((d) => d.decision === "revoke" && d.txHash);
  const anchors = decisions.filter((d) => d.anchorTxHash);
  let grants: { authz: number; feegrant: number } | null = null;
  let agentGrantExpiries: string[] | null = null;
  try {
    const scan = await loadGrants(ctx);
    grants = { authz: scan.grants.length, feegrant: scan.feegrants.length };
    agentGrantExpiries = [...scan.grants, ...scan.feegrants]
      .filter((g) => g.grantee.toLowerCase() === AGENT_ADDRESS.toLowerCase())
      .map((g) => g.expiration ?? "never");
  } catch (err) {
    // Grants are live-chain data; a REST failure must not hide the
    // local status. Report it instead of failing the whole tool.
    return ok({
      ok: true,
      owner: ctx.cfg.owner,
      agent: AGENT_ADDRESS,
      agentEvm: agentEvmAddress(),
      decisionLog: ctx.cfg.decisionLog,
      chainHead: height,
      resumeHeight: state.lastHeight,
      lastPassAt: state.updatedAt,
      decisionsLogged: decisions.length,
      decisionLogIntegrity: check,
      revokesSubmitted: revokes.length,
      anchorsSubmitted: anchors.length,
      lastDecision: last ? decisionSummary(last) : null,
      discoveredOwners,
      aiStats,
      agentKeyConfigured: ctx.agent.keyConfigured,
      agentKeyPath: ctx.agent.keyPath,
      grantsError: err instanceof Error ? err.message : String(err),
    });
  }
  return ok({
    ok: true,
    owner: ctx.cfg.owner,
    agent: AGENT_ADDRESS,
    agentEvm: agentEvmAddress(),
    decisionLog: ctx.cfg.decisionLog,
    chainHead: height,
    resumeHeight: state.lastHeight,
    lastPassAt: state.updatedAt,
    decisionsLogged: decisions.length,
    decisionLogIntegrity: check,
    revokesSubmitted: revokes.length,
    anchorsSubmitted: anchors.length,
    lastDecision: last ? decisionSummary(last) : null,
    discoveredOwners,
    liveGrants: grants,
    agentGrantExpiries,
    aiStats,
    agentKeyConfigured: ctx.agent.keyConfigured,
    agentKeyPath: ctx.agent.keyPath,
  });
}

/* ------------------------------------------------------------------ */
/* clawback_list_grants                                                */
/* ------------------------------------------------------------------ */

export async function toolListGrants(ctx: ToolContext) {
  const scan = await loadGrants(ctx);
  const all = [...scan.grants, ...scan.feegrants];
  return ok({
    ok: true,
    owner: ctx.cfg.owner,
    chainHead: scan.height,
    grants: all.map((g) => grantSummary(g, ctx)),
    counts: {
      authz: scan.grants.length,
      feegrant: scan.feegrants.length,
      revokeVerdicts: all.filter((g) => verdictFor(g, ctx).decision === "revoke").length,
      reviewVerdicts: all.filter((g) => verdictFor(g, ctx).decision === "review").length,
    },
    aiStats: scan.aiStats,
    evmNotes: scan.evmNotes,
  });
}

/* ------------------------------------------------------------------ */
/* clawback_list_decisions                                             */
/* ------------------------------------------------------------------ */

export async function toolListDecisions(
  ctx: ToolContext,
  args: { limit?: number; decision?: string; grantee?: string },
) {
  const limit = Math.min(Math.max(args.limit ?? 20, 1), 100);
  const decisions = await ctx.store.loadDecisions();
  const check = Store.verifyDecisions(decisions);
  let filtered = decisions;
  if (args.decision) {
    filtered = filtered.filter((d) => d.decision === args.decision);
  }
  if (args.grantee) {
    const g = args.grantee.toLowerCase();
    filtered = filtered.filter((d) => d.grantee.toLowerCase().includes(g));
  }
  const page = filtered.slice(-limit).reverse();
  return ok({
    ok: true,
    total: decisions.length,
    filtered: filtered.length,
    returned: page.length,
    integrity: check,
    decisions: page.map(decisionSummary),
  });
}

/* ------------------------------------------------------------------ */
/* clawback_verify_decision                                            */
/* ------------------------------------------------------------------ */

export async function toolVerifyDecision(
  ctx: ToolContext,
  args: { decisionId?: string; hash?: string },
) {
  const needle = (args.decisionId ?? args.hash ?? "").trim().toLowerCase();
  if (!needle) return fail("pass decisionId (dec-…) or hash (full or ≥8 hex chars)");
  const decisions = await ctx.store.loadDecisions();
  const entry = decisions.find(
    (d) =>
      d.id.toLowerCase() === needle ||
      d.hash.toLowerCase() === needle ||
      d.hash.toLowerCase().startsWith(needle.replace(/^0x/, "")),
  );
  if (!entry) {
    return fail("decision_not_found", { needle, decisionsLogged: decisions.length });
  }
  const check = Store.verifyDecisions([entry]);
  const result: Record<string, unknown> = {
    ok: true,
    decision: decisionSummary(entry),
    hashRecomputes: check.ok,
    badEntries: check.bad,
  };
  // On-chain: the revoke tx the decision caused, if any.
  if (entry.txHash) {
    try {
      const tx = await getJson<{
        tx_response?: { code?: number; height?: string; raw_log?: string };
        tx?: { body?: { memo?: string } };
      }>(`${ctx.cfg.rest}/cosmos/tx/v1beta1/txs/${entry.txHash}`);
      const preHash = entry.txHash ? preTxHash(entry) : null;
      result.preTxHash = preHash;
      result.revokeTx = {
        hash: entry.txHash,
        code: tx.tx_response?.code,
        height: tx.tx_response?.height,
        memo: tx.tx?.body?.memo ?? null,
        // The memo commits to the PRE-tx hash (see preTxHash): the
        // stored hash includes the tx hash, so it can never match.
        memoMatchesDecisionHash:
          (tx.tx?.body?.memo ?? "").includes(
            `clawback:${(preHash ?? entry.hash).slice(0, 16)}`,
          ),
        memoMatchesVia: preHash ? "preTxHash" : "storedHash",
      };
    } catch (err) {
      result.revokeTx = {
        hash: entry.txHash,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
  // On-chain: the DecisionLog anchor, if any.
  if (entry.anchorTxHash) {
    try {
      const client = evmClient(ctx.cfg);
      const receipt = await client.getTransactionReceipt({
        hash: entry.anchorTxHash as Hex,
      });
      const anchored = (await client.readContract({
        address: ctx.cfg.decisionLog as Address,
        abi: DECISION_LOG_ABI,
        functionName: "anchored",
        args: [`0x${entry.hash}` as Hex],
      })) as boolean;
      const anchoredBy = (await client.readContract({
        address: ctx.cfg.decisionLog as Address,
        abi: DECISION_LOG_ABI,
        functionName: "anchoredBy",
        args: [`0x${entry.hash}` as Hex],
      })) as string;
      result.anchor = {
        txHash: entry.anchorTxHash,
        blockNumber: receipt.blockNumber.toString(),
        status: receipt.status,
        anchored,
        anchoredBy,
        anchoredByIsAgent: anchoredBy.toLowerCase() === agentEvmAddress().toLowerCase(),
      };
    } catch (err) {
      result.anchor = {
        txHash: entry.anchorTxHash,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
  return ok(result);
}

/* ------------------------------------------------------------------ */
/* clawback_verify_anchor — tx hash -> decision                        */
/* ------------------------------------------------------------------ */

export async function toolVerifyAnchor(ctx: ToolContext, args: { txHash: string }) {
  const txHash = args.txHash.trim();
  if (!txHash) return fail("pass txHash (Cosmos 64-hex or EVM 0x…)");
  const isEvm = txHash.startsWith("0x") && txHash.length === 66;
  if (isEvm) {
    try {
      const client = evmClient(ctx.cfg);
      const receipt = await client.getTransactionReceipt({ hash: txHash as Hex });
      const tx = await client.getTransaction({ hash: txHash as Hex });
      const out: Record<string, unknown> = {
        ok: true,
        chain: "evm",
        txHash,
        blockNumber: receipt.blockNumber.toString(),
        status: receipt.status,
        from: receipt.from,
        to: receipt.to,
        isDecisionLog: (receipt.to ?? "").toLowerCase() === ctx.cfg.decisionLog.toLowerCase(),
      };
      if (tx.input && tx.input !== "0x") {
        try {
          const decoded = decodeFunctionData({
            abi: DECISION_LOG_ABI,
            data: tx.input,
          });
          if (decoded.functionName === "anchor") {
            const [decisionHash, owner, grantee, msgTypeUrl, decision] =
              decoded.args as [string, string, string, string, number];
            const anchored = (await client.readContract({
              address: ctx.cfg.decisionLog as Address,
              abi: DECISION_LOG_ABI,
              functionName: "anchored",
              args: [decisionHash as Hex],
            })) as boolean;
            const anchoredBy = (await client.readContract({
              address: ctx.cfg.decisionLog as Address,
              abi: DECISION_LOG_ABI,
              functionName: "anchoredBy",
              args: [decisionHash as Hex],
            })) as string;
            const decisions = await ctx.store.loadDecisions();
            const entry = decisions.find(
              (d) => d.hash.toLowerCase() === decisionHash.slice(2).toLowerCase(),
            );
            out.anchor = {
              decisionHash,
              owner,
              grantee,
              msgTypeUrl,
              decision: ["keep", "revoke", "review"][decision] ?? decision,
              anchored,
              anchoredBy,
              anchoredByIsAgent:
                anchoredBy.toLowerCase() === agentEvmAddress().toLowerCase(),
              decisionInLocalLog: entry ? decisionSummary(entry) : null,
            };
          } else {
            out.decodedFunction = decoded.functionName;
          }
        } catch {
          out.decodedFunction = null;
          out.note = "input data is not a DecisionLog call";
        }
      }
      return ok(out);
    } catch (err) {
      return fail("evm_tx_lookup_failed", {
        txHash,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }
  // Cosmos tx.
  try {
    const tx = await getJson<{
      tx_response?: { code?: number; height?: string; raw_log?: string };
      tx?: {
        body?: {
          memo?: string;
          messages?: Array<{ "@type"?: string }>;
        };
      };
    }>(`${ctx.cfg.rest}/cosmos/tx/v1beta1/txs/${txHash.toUpperCase()}`);
    const memo = tx.tx?.body?.memo ?? "";
    const m = memo.match(/clawback:([0-9a-f]{16})/);
    const out: Record<string, unknown> = {
      ok: true,
      chain: "cosmos",
      txHash: txHash.toUpperCase(),
      code: tx.tx_response?.code,
      height: tx.tx_response?.height,
      memo,
      messages: (tx.tx?.body?.messages ?? []).map((x) => x["@type"] ?? ""),
    };
    if (m) {
      const decisions = await ctx.store.loadDecisions();
      const found = findDecisionByHashPrefix(decisions, m[1]);
      out.decisionHashPrefix = m[1];
      out.decisionInLocalLog = found ? decisionSummary(found.entry) : null;
      out.matchedVia = found?.matchedVia ?? null;
    }
    return ok(out);
  } catch (err) {
    return fail("cosmos_tx_lookup_failed", {
      txHash,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

/* ------------------------------------------------------------------ */
/* clawback_heartbeat                                                  */
/* ------------------------------------------------------------------ */

export async function toolHeartbeat(ctx: ToolContext) {
  const [height, state, decisions] = await Promise.all([
    getLatestHeight(ctx.cfg),
    ctx.store.loadState(),
    ctx.store.loadDecisions(),
  ]);
  const last = decisions[decisions.length - 1] ?? null;
  const lastRevoke = [...decisions].reverse().find((d) => d.decision === "revoke" && d.txHash);
  const lastAnchor = [...decisions].reverse().find((d) => d.anchorTxHash);
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  const decisions24h = decisions.filter((d) => new Date(d.ts).getTime() >= dayAgo).length;
  const out: Record<string, unknown> = {
    ok: true,
    chainHead: height,
    resumeHeight: state.lastHeight,
    lagBlocks: state.lastHeight > 0 ? height - state.lastHeight : null,
    lastPassAt: state.updatedAt,
    lastDecisionAt: last?.ts ?? null,
    decisionsLogged: decisions.length,
    decisionsLast24h: decisions24h,
    lastRevokeTx: lastRevoke?.txHash ?? null,
    lastAnchorTx: lastAnchor?.anchorTxHash ?? null,
  };
  try {
    const bal = await getJson<{ balances?: { denom: string; amount: string }[] }>(
      `${ctx.cfg.rest}/cosmos/bank/v1beta1/balances/${AGENT_ADDRESS}`,
    );
    out.agentCosmosBalance = bal.balances ?? [];
  } catch {
    out.agentCosmosBalance = null;
  }
  try {
    const client = evmClient(ctx.cfg);
    const wei = await client.getBalance({ address: agentEvmAddress() as Address });
    out.agentEvmBalanceQor = (Number(wei) / 1e18).toString();
  } catch {
    out.agentEvmBalanceQor = null;
  }
  return ok(out);
}

/* ------------------------------------------------------------------ */
/* clawback_summary                                                    */
/* ------------------------------------------------------------------ */

export async function toolSummary(ctx: ToolContext) {
  const statusRes = await toolStatus(ctx);
  const status = JSON.parse(statusRes.content[0].text) as Record<string, unknown>;
  const integrity = status.decisionLogIntegrity as { ok: boolean; bad: string[] };
  const last = status.lastDecision as { ts: string; decision: string; grantee: string } | null;
  const text =
    `Clawback watches owner ${ctx.cfg.owner} with revoke-only agent ${AGENT_ADDRESS} ` +
    `(EVM ${agentEvmAddress()}). Chain head ${status.chainHead}; watcher resume height ` +
    `${status.resumeHeight ?? "(not started)"}. ` +
    `${status.decisionsLogged} decisions logged, hash integrity ` +
    `${integrity.ok ? "OK" : `BAD: ${integrity.bad.join(", ")}`}; ` +
    `${status.revokesSubmitted} revokes submitted on chain, ${status.anchorsSubmitted} decision ` +
    `hashes anchored on DecisionLog ${ctx.cfg.decisionLog}. ` +
    `Live grants: ${JSON.stringify(status.liveGrants ?? "unavailable")}. ` +
    `Agent authority expires ${JSON.stringify(status.agentGrantExpiries ?? "unknown")}. ` +
    `Last decision: ${last ? `${last.decision} ${last.grantee} at ${last.ts}` : "none yet"}. ` +
    `Agent key ${status.agentKeyConfigured ? "configured — live revokes enabled" : "NOT configured — revoke tool is dry-run only"}.`;
  return ok({ ok: true, summary: text, status });
}

/* ------------------------------------------------------------------ */
/* clawback_revoke — the only writing tool                             */
/*                                                                     */
/* Safety, in order (same order as the watcher loop, watch.ts):        */
/*  1. the grant must exist LIVE right now;                            */
/*  2. the rules engine must say "revoke" (keep/review/refusals are   */
/*     returned, never executed);                                      */
/*  3. the agent's own install grant is never revoked by this tool     */
/*     (R-AGENT-GRANT — the engine pre-allow-lists it);                */
/*  4. a grant instance already revoked (txHash in the log) is never   */
/*     revoked twice;                                                  */
/*  5. without an agent key the tool only dry-runs;                    */
/*  6. a live revoke is logged as a decision entry (re-hashed with    */
/*     its tx hash, exactly like the watcher) and the anchor is       */
/*     best-effort — a failed anchor never undoes the revoke.          */
/* ------------------------------------------------------------------ */

export interface RevokeArgs {
  grantee: string;
  kind?: "authz" | "feegrant";
  msgTypeUrl?: string;
  dryRun?: boolean;
}

function buildRevokeExec(
  agentAddress: string,
  owner: string,
  grantee: string,
  kind: "authz" | "feegrant",
  msgTypeUrl: string,
) {
  // Byte-identical construction to agentRevokeGrant / agentRevokeFeegrant
  // (watcher/src/signer.ts): the inner message MUST be protobuf-encoded
  // bytes — a plain object nested in MsgExec encodes as empty bytes and
  // the chain refuses it. dryRun returns this object without signing.
  if (kind === "feegrant") {
    const innerValue = MsgRevokeAllowance.encode({ granter: owner, grantee }).finish();
    return {
      exec: msg.authz.exec({
        grantee: agentAddress,
        msgs: [{ typeUrl: MSG_REVOKE_ALLOWANCE, value: innerValue }],
      }),
      innerBase64: Buffer.from(innerValue).toString("base64"),
      revokeMsgTypeUrl: MSG_REVOKE_ALLOWANCE,
    };
  }
  const innerValue = MsgRevoke.encode({ granter: owner, grantee, msgTypeUrl }).finish();
  return {
    exec: msg.authz.exec({
      grantee: agentAddress,
      msgs: [{ typeUrl: MSG_REVOKE, value: innerValue }],
    }),
    innerBase64: Buffer.from(innerValue).toString("base64"),
    revokeMsgTypeUrl: MSG_REVOKE,
  };
}

export async function toolRevoke(ctx: ToolContext, args: RevokeArgs) {
  const grantee = (args.grantee ?? "").trim();
  if (!/^qor1[0-9a-z]{38}$/.test(grantee)) {
    return fail("invalid_grantee", { grantee, hint: "pass a qor1… address" });
  }
  const kind = args.kind ?? "authz";
  const msgTypeUrl =
    kind === "feegrant"
      ? "/cosmos.feegrant.v1beta1.MsgGrantAllowance"
      : (args.msgTypeUrl ?? "").trim();
  if (kind === "authz" && !msgTypeUrl) {
    return fail("missing_msgTypeUrl", {
      hint: "for authz grants pass msgTypeUrl, e.g. /cosmos.bank.v1beta1.MsgSend",
    });
  }

  // 1. The grant must exist live right now.
  const scan = await loadGrants(ctx);
  const grant = [...scan.grants, ...scan.feegrants].find(
    (g) =>
      g.kind === kind &&
      g.grantee.toLowerCase() === grantee.toLowerCase() &&
      g.msgTypeUrl === msgTypeUrl,
  );
  if (!grant) {
    return fail("grant_not_found", {
      grantee,
      kind,
      msgTypeUrl,
      liveGrants: [...scan.grants, ...scan.feegrants].map((g) => ({
        kind: g.kind,
        grantee: g.grantee,
        msgTypeUrl: g.msgTypeUrl,
      })),
    });
  }

  // 2. The rules engine decides — same engine, same context as the watcher.
  const state = await ctx.store.loadState();
  const instanceKey = revokeDedupeKey(ctx.cfg.owner, kind, grantee, msgTypeUrl, grant.expiration);
  const viewed: GrantView = {
    ...grant,
    firstSeen: state.seenGrants[instanceKey] ?? new Date().toISOString(),
  };
  const explanation = await explainGrant(
    viewed,
    ctx.cfg,
    undefined,
    ctx.agent.agentAddress ?? AGENT_ADDRESS,
  );
  const decision = explanation.evaluation.decision;
  if (decision !== "revoke") {
    return fail("verdict_not_revoke", {
      grantee,
      kind,
      msgTypeUrl,
      verdict: decision,
      rulesHit: explanation.evaluation.rulesHit.map((h) => h.id),
      reasons: explanation.evaluation.reasons,
      summary: explanation.summary,
      note: "The watcher only auto-revokes on a revoke verdict; keep/review grants are never revoked by this tool.",
    });
  }

  // 3+4. Dedupe: never revoke the same grant instance twice.
  const past = await ctx.store.loadDecisions();
  const already = past.find(
    (d) =>
      d.decision === "revoke" &&
      d.txHash &&
      revokeDedupeKey(d.owner, d.kind, d.grantee, d.msgTypeUrl, d.grantExpiration) === instanceKey,
  );
  if (already) {
    return fail("already_revoked", {
      grantee,
      kind,
      msgTypeUrl,
      existingTxHash: already.txHash,
      existingDecisionId: already.id,
    });
  }

  const entry = buildDecisionEntry({
    owner: ctx.cfg.owner,
    grantee,
    kind,
    msgTypeUrl,
    decision: "revoke",
    rulesHit: explanation.evaluation.rulesHit.map((h) => h.id),
    explanation: explanation.summary,
    llmText: explanation.llmText,
    llmPrompt: explanation.llmPrompt,
    aiFlagged: grant.aiFlagged === true,
    txHash: null,
    grantExpiration: grant.expiration ?? null,
  });

  const agentAddress = ctx.agent.agentAddress ?? AGENT_ADDRESS;
  // The exact MsgExec the live path would submit (same construction as
  // agentRevokeGrant / agentRevokeFeegrant in the watcher). Dry-run
  // returns it; the live path rebuilds it inside the signer call.
  const { innerBase64, revokeMsgTypeUrl } = buildRevokeExec(
    agentAddress,
    ctx.cfg.owner,
    grantee,
    kind,
    msgTypeUrl,
  );

  // 5. Dry-run: the exact message, no key, no signature, no broadcast.
  if (args.dryRun === true) {
    return ok({
      ok: true,
      dryRun: true,
      grantee,
      kind,
      msgTypeUrl,
      verdict: "revoke",
      rulesHit: explanation.evaluation.rulesHit.map((h) => h.id),
      reasons: explanation.evaluation.reasons,
      decisionId: entry.id,
      decisionHash: entry.hash,
      message: {
        typeUrl: "/cosmos.authz.v1beta1.MsgExec",
        grantee: agentAddress,
        msgs: [
          {
            typeUrl: revokeMsgTypeUrl,
            valueBase64: innerBase64,
            decoded: { granter: ctx.cfg.owner, grantee, msgTypeUrl },
          },
        ],
      },
      memo: `clawback:${entry.hash.slice(0, 16)}`,
      note: "Dry run only: nothing was signed or broadcast. Re-call with dryRun:false (and a configured agent key) to execute.",
    });
  }

  // 6. Live revoke: connect the agent key and submit through the
  // watcher's own signing path (hybrid-signed, like every watcher revoke).
  // agentRevokeGrant / agentRevokeFeegrant build the MsgExec themselves
  // from the connected agent's address.
  let agent;
  try {
    agent = await ctx.agent.connect();
  } catch (err) {
    return fail("agent_key_unavailable", {
      detail: err instanceof Error ? err.message : String(err),
      dryRunHint: "Re-call with dryRun:true to preview the exact message without a key.",
    });
  }
  try {
    const result =
      kind === "feegrant"
        ? await agentRevokeFeegrant(agent, ctx.cfg.owner, grantee, entry.hash)
        : await agentRevokeGrant(agent, ctx.cfg.owner, grantee, msgTypeUrl, entry.hash);
    if (result.code !== 0) {
      const { hash: _old, id: _id, ...rest } = entry;
      void _old;
      void _id;
      const failed = buildDecisionEntry({
        ...rest,
        explanation:
          entry.explanation +
          ` Revoke attempt FAILED on chain (code ${result.code}): ${result.rawLog ?? ""}. ` +
          `The grant is still live; Clawback will retry on the next pass.`,
        txHash: null,
      });
      await ctx.store.appendDecision(failed);
      return fail("revoke_failed_on_chain", {
        code: result.code,
        rawLog: result.rawLog ?? null,
        decisionId: failed.id,
        decisionHash: failed.hash,
      });
    }
    const txHash = result.transactionHash;
    // Re-hash with the tx hash, exactly like the watcher loop.
    const { hash: _oldHash, id: _oldId, ...rest } = entry;
    void _oldHash;
    void _oldId;
    const rehashed = buildDecisionEntry({ ...rest, txHash });
    // Best-effort anchor; a failed anchor never undoes the revoke.
    let anchorTxHash: string | null = null;
    let anchorError: string | null = null;
    try {
      const anchored = await anchorDecision(agent, ctx.cfg, rehashed);
      anchorTxHash = anchored.txHash;
      rehashed.anchorTxHash = anchorTxHash;
    } catch (err) {
      anchorError = err instanceof Error ? err.message : String(err);
    }
    await ctx.store.appendDecision(rehashed);
    // Post-check: is the grant gone from the live list? (The list can
    // lag one block behind the revoke — report honestly either way.)
    let grantStillListed: boolean | null = null;
    try {
      const after = await loadGrants(ctx);
      grantStillListed = [...after.grants, ...after.feegrants].some(
        (g) =>
          g.kind === kind &&
          g.grantee.toLowerCase() === grantee.toLowerCase() &&
          g.msgTypeUrl === msgTypeUrl,
      );
    } catch {
      grantStillListed = null;
    }
    return ok({
      ok: true,
      dryRun: false,
      grantee,
      kind,
      msgTypeUrl,
      verdict: "revoke",
      rulesHit: explanation.evaluation.rulesHit.map((h) => h.id),
      txHash,
      height: result.height,
      decisionId: rehashed.id,
      decisionHash: rehashed.hash,
      anchorTxHash,
      anchorError,
      grantStillListed,
      memo: `clawback:${rehashed.hash.slice(0, 16)}`,
      verifyWith: "clawback_verify_anchor",
    });
  } catch (err) {
    return fail("revoke_error", {
      detail: err instanceof Error ? err.message : String(err),
      decisionId: entry.id,
      decisionHash: entry.hash,
    });
  }
}
