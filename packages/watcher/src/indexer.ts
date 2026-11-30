/**
 * Indexer: polls the Cosmos REST (LCD) for new blocks/txs and collects
 * authz grants + feegrant allowances for the watched owner, plus EIP-7702
 * consent / EVM windows READ-ONLY (explain-only — the agent cannot act on them).
 *
 * Chain AI flags: aggregate counters only at /qorechain/ai/v1/stats; per-tx
 * flags need GET /qorechain/ai/v1/flagged/{tx_hash} and there is NO list
 * endpoint (list-style routes return 501). So the indexer walks txs itself
 * and calls flagged/{hash} only for txs touching owner grants, within budget.
 */

import { fetchEvmDelegationConsent, fetchEvmWindow } from "@qorechain/sdk";
import type { WatcherConfig } from "./config.js";
import type { GrantView, SpendLimit } from "./rules.js";

export interface AiStats {
  txsRouted: string;
  txsFlagged: string;
  txsRejected: string;
  contractsScored: string;
}

export interface FlaggedResult {
  found: boolean;
  flagged: unknown;
}

export interface TxTouch {
  hash: string;
  height: number;
  messages: string[];
  /** Grantee addresses named in the tx's messages (for flag attribution). */
  grantees: string[];
}

export interface ScanResult {
  height: number;
  grants: GrantView[];
  feegrants: GrantView[];
  /** Txs in the scanned range that touch the owner or its grantees. */
  touchingTxs: TxTouch[];
  /** tx hash -> flagged lookup result (only for txs within the flag budget). */
  flagged: Record<string, FlaggedResult>;
  aiStats: AiStats | null;
  evmNotes: string[];
}

interface RestGrant {
  granter: string;
  grantee: string;
  authorization?: {
    "@type"?: string;
    msg?: string;
    spend_limit?: SpendLimit[];
    max_tokens?: SpendLimit[];
    allow_list?: { addresses?: string[] };
  };
  expiration?: string;
}

function parseAuthzGrant(g: RestGrant, firstSeen?: string): GrantView {
  const auth = g.authorization ?? {};
  const type = auth["@type"] ?? "";
  // SendAuthorization carries spend_limit; GenericAuthorization carries msg.
  const msgTypeUrl =
    auth.msg ??
    (type === "/cosmos.bank.v1beta1.SendAuthorization"
      ? "/cosmos.bank.v1beta1.MsgSend"
      : type);
  return {
    kind: "authz",
    granter: g.granter,
    grantee: g.grantee,
    msgTypeUrl,
    authorizationType: type,
    spendLimit: auth.spend_limit ?? auth.max_tokens,
    expiration: g.expiration,
    firstSeen,
    raw: g,
  };
}

function parseFeegrantAllowance(
  granter: string,
  grantee: string,
  allowance: { "@type"?: string; spend_limit?: SpendLimit[]; expiration?: string },
  firstSeen?: string,
): GrantView {
  return {
    kind: "feegrant",
    granter,
    grantee,
    msgTypeUrl: "/cosmos.feegrant.v1beta1.MsgGrantAllowance",
    authorizationType: allowance["@type"] ?? "/cosmos.feegrant.v1beta1.BasicAllowance",
    spendLimit: allowance.spend_limit,
    expiration: allowance.expiration,
    firstSeen,
    raw: allowance,
  };
}

export async function getJson<T>(url: string, fetchFn: typeof fetch = fetch): Promise<T> {
  const res = await fetchFn(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return (await res.json()) as T;
}

export async function getLatestHeight(
  cfg: WatcherConfig,
  fetchFn: typeof fetch = fetch,
): Promise<number> {
  const data = await getJson<{ block: { header: { height: string } } }>(
    `${cfg.rest}/cosmos/base/tendermint/v1beta1/blocks/latest`,
    fetchFn,
  );
  return Number(data.block.header.height);
}

export async function getAiStats(
  cfg: WatcherConfig,
  fetchFn: typeof fetch = fetch,
): Promise<AiStats | null> {
  try {
    const data = await getJson<{ stats?: Record<string, string> }>(
      `${cfg.rest}/qorechain/ai/v1/stats`,
      fetchFn,
    );
    const s = data.stats ?? {};
    return {
      txsRouted: s.txs_routed ?? "?",
      txsFlagged: s.txs_flagged ?? "?",
      txsRejected: s.txs_rejected ?? "?",
      contractsScored: s.contracts_scored ?? "?",
    };
  } catch {
    return null;
  }
}

export async function getFlagged(
  cfg: WatcherConfig,
  txHash: string,
  fetchFn: typeof fetch = fetch,
): Promise<FlaggedResult> {
  const data = await getJson<{ found?: boolean; flagged?: unknown }>(
    `${cfg.rest}/qorechain/ai/v1/flagged/${txHash}`,
    fetchFn,
  );
  return { found: data.found === true, flagged: data.flagged ?? null };
}

export async function listAuthzGrants(
  cfg: WatcherConfig,
  granter: string,
  fetchFn: typeof fetch = fetch,
): Promise<RestGrant[]> {
  const data = await getJson<{ grants?: RestGrant[] }>(
    `${cfg.rest}/cosmos/authz/v1beta1/grants/granter/${granter}?pagination.limit=100`,
    fetchFn,
  );
  return data.grants ?? [];
}

/**
 * Owner discovery for the Public Attack Lab: every account that granted
 * THE AGENT GenericAuthorization(MsgRevoke) is an owner the agent is
 * installed on — the install grant IS the registration, so any visitor
 * who installs the agent is discovered on the next pass with no other
 * step. Verified live 30 Nov 2026: the endpoint returns the deployer's
 * two grants (MsgRevoke + MsgRevokeAllowance, exp 2026-12-07) and the
 * §8b owner's MsgRevoke grant. Returns distinct granter addresses
 * holding a live MsgRevoke grant to the agent.
 */
export async function discoverOwners(
  cfg: WatcherConfig,
  agentAddress: string,
  fetchFn: typeof fetch = fetch,
): Promise<string[]> {
  const data = await getJson<{ grants?: RestGrant[] }>(
    `${cfg.rest}/cosmos/authz/v1beta1/grants/grantee/${agentAddress}?pagination.limit=100`,
    fetchFn,
  );
  const owners = new Set<string>();
  for (const g of data.grants ?? []) {
    if (g.authorization?.msg === "/cosmos.authz.v1beta1.MsgRevoke") {
      owners.add(g.granter);
    }
  }
  return [...owners];
}

/** Feegrant allowances are keyed by grantee, not granter: check each known
 * grantee for an allowance granted by the owner. */
export async function getFeegrantAllowance(
  cfg: WatcherConfig,
  granter: string,
  grantee: string,
  fetchFn: typeof fetch = fetch,
): Promise<GrantView | null> {
  try {
    const data = await getJson<{
      allowance?: { granter?: string; grantee?: string; allowance?: { "@type"?: string; spend_limit?: SpendLimit[]; expiration?: string } };
    }>(
      `${cfg.rest}/cosmos/feegrant/v1beta1/allowance/${granter}/${grantee}`,
      fetchFn,
    );
    if (!data.allowance?.allowance) return null;
    return parseFeegrantAllowance(granter, grantee, data.allowance.allowance);
  } catch {
    return null;
  }
}

export interface RawTx {
  txhash: string;
  height?: string;
  tx?: { body?: { messages?: Array<{ "@type"?: string; granter?: string; grantee?: string; sender?: string }> } };
}

/** Walk txs in [fromHeight, toHeight] and return those touching the owner
 * (as granter, grantee, or sender) or any of the known grantees. */
export async function findTouchingTxs(
  cfg: WatcherConfig,
  fromHeight: number,
  toHeight: number,
  knownGrantees: string[],
  fetchFn: typeof fetch = fetch,
): Promise<TxTouch[]> {
  const out: TxTouch[] = [];
  const query = encodeURIComponent(`tx.height>=${fromHeight} AND tx.height<=${toHeight}`);
  let pageKey: string | undefined;
  for (let page = 0; page < 5; page++) {
    const url =
      `${cfg.rest}/cosmos/tx/v1beta1/txs?query=${query}&limit=100` +
      (pageKey ? `&pagination.key=${encodeURIComponent(pageKey)}` : "");
    let data: { txs?: RawTx[]; pagination?: { next_key?: string | null } };
    try {
      data = await getJson(url, fetchFn);
    } catch {
      break;
    }
    for (const t of data.txs ?? []) {
      const msgs = t.tx?.body?.messages ?? [];
      const types = msgs.map((m) => m["@type"] ?? "");
      const touches = msgs.some(
        (m) =>
          m.granter === cfg.owner ||
          m.grantee === cfg.owner ||
          m.sender === cfg.owner ||
          (m.grantee && knownGrantees.includes(m.grantee)) ||
          (m.granter && knownGrantees.includes(m.granter)),
      );
      if (touches) {
        const grantees = [...new Set(msgs.map((m) => m.grantee).filter(Boolean) as string[])];
        out.push({ hash: t.txhash, height: Number(t.height ?? 0), messages: types, grantees });
      }
    }
    pageKey = data.pagination?.next_key ?? undefined;
    if (!pageKey) break;
  }
  return out;
}

/** Read-only EVM window / EIP-7702 consent notes for the owner. Explain-only:
 * the agent cannot close a window or clear a delegation (see README). */
export async function getEvmNotes(
  cfg: WatcherConfig,
  fetchFn: typeof fetch = fetch,
): Promise<string[]> {
  const notes: string[] = [];
  try {
    const win = await fetchEvmWindow({ rest: cfg.rest, address: cfg.owner, fetch: fetchFn });
    const w = win as unknown as Record<string, unknown>;
    const open = w.open ?? w.is_open ?? w.active;
    if (open) {
      notes.push(
        `EVM window OPEN for ${cfg.owner} (${JSON.stringify(w)}). ` +
          `Clawback cannot close it — only the owner's own signature can.`,
      );
    }
  } catch {
    // No window endpoint data: not an error, just no note.
  }
  try {
    const consent = await fetchEvmDelegationConsent({
      rest: cfg.rest,
      address: cfg.owner,
      fetch: fetchFn,
    });
    const c = consent as unknown as Record<string, unknown>;
    if (c.delegate && c.delegate !== "0x0000000000000000000000000000000000000000") {
      notes.push(
        `EIP-7702 delegation consent exists for delegate ${String(c.delegate)}. ` +
          `Clawback cannot clear it — only the owner's own signature can.`,
      );
    }
  } catch {
    // No consent data: not an error.
  }
  return notes;
}

/** One full scan pass: grants + feegrants + touching txs + budgeted flag checks. */
export async function scanOnce(
  cfg: WatcherConfig,
  fromHeight: number,
  firstSeen: Record<string, string>,
  fetchFn: typeof fetch = fetch,
): Promise<ScanResult> {
  const height = await getLatestHeight(cfg, fetchFn);
  const rawGrants = await listAuthzGrants(cfg, cfg.owner, fetchFn);
  const grants = rawGrants.map((g) => {
    const key = `${g.grantee}:${g.authorization?.msg ?? g.authorization?.["@type"] ?? ""}`;
    return parseAuthzGrant(g, firstSeen[key]);
  });
  const knownGrantees = [...new Set(rawGrants.map((g) => g.grantee))];
  const feegrants: GrantView[] = [];
  for (const grantee of knownGrantees) {
    const fg = await getFeegrantAllowance(cfg, cfg.owner, grantee, fetchFn);
    if (fg) feegrants.push(fg);
  }
  const touchingTxs =
    fromHeight > 0 && height >= fromHeight
      ? await findTouchingTxs(cfg, fromHeight, height, knownGrantees, fetchFn)
      : [];
  const flagged: Record<string, FlaggedResult> = {};
  let budget = cfg.flagBudget;
  for (const tx of touchingTxs) {
    if (budget <= 0) break;
    budget--;
    try {
      flagged[tx.hash] = await getFlagged(cfg, tx.hash, fetchFn);
    } catch {
      // A failed flag lookup is not a decision input; skip it.
    }
  }
  // Attribute AI flags to grants: a flagged tx names the grantee it touches.
  const flaggedGrantees = new Set<string>();
  for (const [hash, r] of Object.entries(flagged)) {
    if (r.found && r.flagged) {
      for (const tx of touchingTxs) {
        if (tx.hash === hash) tx.grantees.forEach((g) => flaggedGrantees.add(g));
      }
    }
  }
  for (const g of [...grants, ...feegrants]) {
    if (flaggedGrantees.has(g.grantee)) g.aiFlagged = true;
  }
  const aiStats = await getAiStats(cfg, fetchFn);
  const evmNotes = await getEvmNotes(cfg, fetchFn);
  return { height, grants, feegrants, touchingTxs, flagged, aiStats, evmNotes };
}
