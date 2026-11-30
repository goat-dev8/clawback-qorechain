import snapshot from '../../public/snapshot.json';

export interface AiStats {
  txs_routed: number;
  txs_flagged: number;
  txs_rejected: number;
  anomalies_detected: number;
  contracts_scored: number;
}

export interface SnapshotData {
  captured: string;
  captured_note: string;
  source: string;
  stats: AiStats;
  config: { anomaly_threshold: number; risk_threshold: number; anomaly_action: string };
  recent_txs: { hash: string; height: number; code: number }[];
  recent_txs_note: string;
  decision_log_sample: { sha256: string; [k: string]: unknown };
}

export const SNAPSHOT = snapshot as unknown as SnapshotData;

/** The bytes of the one true object: the MsgRevoke type URL. */
export const MSG_REVOKE_TYPE_URL = '/cosmos.authz.v1beta1.MsgRevoke';
export const MSG_REVOKE_BYTES: number[] = Array.from(
  new TextEncoder().encode(MSG_REVOKE_TYPE_URL),
);

/** Default fetch timeout (pro-max: never hang the UI on a dead API).
    Callers may pass their own signal instead; otherwise every chain
    fetch aborts after 20 s and the UI falls back to the snapshot. */
const FETCH_TIMEOUT_MS = 20_000;

function withDefaultTimeout(signal?: AbortSignal): { signal: AbortSignal; clear: () => void } {
  if (signal) return { signal, clear: () => undefined };
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), FETCH_TIMEOUT_MS);
  return { signal: c.signal, clear: () => clearTimeout(t) };
}

/** Human clock time in the VISITOR's own timezone, e.g. "05:41".
    Never hardcode a timezone: the visitor's browser knows theirs. */
export function formatClock(when: string | number): string {
  const d = typeof when === 'number' ? new Date(when) : new Date(when);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

/** Human clock time WITH seconds, e.g. "05:41:37" — for LIVE reads only.
    Why seconds matter (nightly QA 29 Nov 2026, C-1): the hero read
    89,969 routed "Live as of 08:52" and /app read 89,973 "Live as of
    08:52" — two real live reads seconds apart inside one minute, but
    the minute-precision label made them look contradictory. The chain
    grows ~tens of transactions a minute, so a live number is only
    unambiguous with its exact second. Never use the minute-only
    formatClock for a live "as of" label. */
export function formatClockSeconds(when: string | number): string {
  const d = typeof when === 'number' ? new Date(when) : new Date(when);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

/** Human date + time for a recorded capture, e.g. "29 Nov 2026, 05:41".
    FUTURE GUARD: a capture timestamp must never read as a future time.
    If the recorded time is ahead of the visitor's clock (clock skew
    between the machine that captured it and the visitor), show "just now"
    instead of a time that has not happened yet. */
export function formatCaptured(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  if (d.getTime() > Date.now()) return 'just now';
  return `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}, ${formatClock(d.getTime())}`;
}

/** ONE live fetch, shared by every page in this session. The landing and
    the dashboard used to fetch separately at different moments, so the
    same counter read 88,636 on one page and 88,677 on the other — both
    true at their own instant, but it read as a contradiction. Now the
    first fetch is cached for 60 s with its timestamp; every page renders
    the same numbers from the same object, labelled with the same
    "live as of" time. The chain grows ~tens of transactions a minute,
    so numbers from different minutes legitimately differ — the timestamp
    says which minute a number belongs to. And across separate page
    loads (a fresh load has a fresh cache) two reads seconds apart in
    one minute still differ — so the label carries SECONDS
    (formatClockSeconds), never minute-only, or the two pages again
    look contradictory under one shared minute (nightly QA C-1). */
let liveCache: { data: AiStats; fetchedAt: number } | null = null;

export function getLiveFetchedAt(): number | null {
  return liveCache ? liveCache.fetchedAt : null;
}

/** Fetch live AI stats through the same-origin proxy (/api/qore). Returns null on any failure. */
export async function fetchLiveStats(signal?: AbortSignal): Promise<AiStats | null> {
  if (liveCache && Date.now() - liveCache.fetchedAt < 60_000) return liveCache.data;
  const { signal: sig, clear } = withDefaultTimeout(signal);
  try {
    const res = await fetch('/api/qore/qorechain/ai/v1/stats', { signal: sig });
    if (!res.ok) return null;
    const json = await res.json();
    const s = json.stats ?? json;
    const n = (v: unknown) => (typeof v === 'string' ? parseInt(v, 10) : Number(v));
    if (!Number.isFinite(n(s.txs_routed))) return null;
    const data = {
      txs_routed: n(s.txs_routed),
      txs_flagged: n(s.txs_flagged),
      txs_rejected: n(s.txs_rejected),
      anomalies_detected: n(s.anomalies_detected),
      contracts_scored: n(s.contracts_scored),
    };
    liveCache = { data, fetchedAt: Date.now() };
    return data;
  } catch {
    return null;
  } finally {
    clear();
  }
}

export interface AuthzGrantRow {
  granter: string;
  grantee: string;
  authorizationType: string;
  msgTypeUrl?: string;
  expiration?: string;
  /** Spend limit in uqor, when the grant carries one (SendAuthorization spend_limit). */
  spendLimitUqor?: number | null;
  /** Human spend limit, e.g. "0.05 QOR", when the grant carries one. */
  spendLimitText?: string;
}

export interface FeegrantRow {
  granter: string;
  grantee: string;
  authorizationType: string;
  spendLimitUqor?: number | null;
  spendLimitText?: string;
  expiration?: string;
}

/** Sum a Cosmos spend_limit / max_tokens list for the uqor denom. */
export function sumUqorLimit(coins: unknown): number | null {
  if (!Array.isArray(coins)) return null;
  let total = 0;
  let found = false;
  for (const c of coins) {
    const coin = c as { denom?: unknown; amount?: unknown };
    if (coin?.denom === 'uqor' && typeof coin.amount === 'string') {
      const n = parseInt(coin.amount, 10);
      if (Number.isFinite(n)) {
        total += n;
        found = true;
      }
    }
  }
  return found ? total : null;
}

export function formatUqor(uqor: number): string {
  const whole = Math.floor(uqor / 1_000_000);
  const frac = uqor % 1_000_000;
  if (frac === 0) return `${whole} QOR`;
  return `${whole}.${String(frac).padStart(6, '0').replace(/0+$/, '')} QOR`;
}

/** Fetch authz grants for a granter address through the proxy. Throws with a plain message on failure. */
export async function fetchGrants(granter: string, signal?: AbortSignal): Promise<AuthzGrantRow[]> {
  const { signal: sig, clear } = withDefaultTimeout(signal);
  try {
    const res = await fetch(`/api/qore/cosmos/authz/v1beta1/grants/granter/${encodeURIComponent(granter)}`, { signal: sig });
  if (!res.ok) throw new Error(`Chain returned HTTP ${res.status}`);
  const json = await res.json();
  const grants = Array.isArray(json.grants) ? json.grants : [];
  return grants.map((g: Record<string, unknown>) => {
    const auth = (g.authorization ?? {}) as Record<string, unknown>;
    const authType = String(auth['@type'] ?? 'unknown');
    const limitUqor = sumUqorLimit(auth.spend_limit ?? auth.max_tokens);
    return {
      granter: String(g.granter ?? granter),
      grantee: String(g.grantee ?? ''),
      authorizationType: authType,
      msgTypeUrl:
        typeof auth.msg_type_url === 'string'
          ? auth.msg_type_url
          : authType === '/cosmos.authz.v1beta1.GenericAuthorization'
            ? String(auth.msg ?? '')
            : // Same mapping as the watcher indexer: a SendAuthorization
              // authorises MsgSend, even though it carries no msg field.
              authType === '/cosmos.bank.v1beta1.SendAuthorization'
              ? '/cosmos.bank.v1beta1.MsgSend'
              : undefined,
      expiration: typeof g.expiration === 'string' ? g.expiration : undefined,
      spendLimitUqor: limitUqor,
      spendLimitText: limitUqor != null ? formatUqor(limitUqor) : undefined,
    };
  });
  } catch (e) {
    // A timeout is a plain-English error, not a DOMException name.
    if (e instanceof DOMException && e.name === 'AbortError') {
      throw new Error('Lookup timed out after 20 s — the chain API may be unreachable');
    }
    throw e;
  } finally {
    clear();
  }
}

/**
 * Fetch feegrant allowances for a granter through the proxy, same path
 * the watcher reads. The LIST endpoint
 * /cosmos/feegrant/v1beta1/allowances/{granter} is the right one here:
 * the single-allowance endpoint /allowance/{granter}/{grantee} answers
 * HTTP 500 when no allowance exists, so it cannot be used to probe.
 */
export async function fetchFeegrants(granter: string, signal?: AbortSignal): Promise<FeegrantRow[]> {
  const { signal: sig, clear } = withDefaultTimeout(signal);
  try {
    const res = await fetch(`/api/qore/cosmos/feegrant/v1beta1/allowances/${encodeURIComponent(granter)}`, { signal: sig });
    if (!res.ok) throw new Error(`Chain returned HTTP ${res.status}`);
    const json = await res.json();
    const allowances = Array.isArray(json.allowances) ? json.allowances : [];
    return allowances.map((a: Record<string, unknown>) => {
      const allow = (a.allowance ?? {}) as Record<string, unknown>;
      const limitUqor = sumUqorLimit(allow.spend_limit);
      return {
        granter: String(a.granter ?? granter),
        grantee: String(a.grantee ?? ''),
        authorizationType: String(allow['@type'] ?? '/cosmos.feegrant.v1beta1.BasicAllowance'),
        spendLimitUqor: limitUqor,
        spendLimitText: limitUqor != null ? formatUqor(limitUqor) : undefined,
        expiration: typeof allow.expiration === 'string' ? allow.expiration : undefined,
      };
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      throw new Error('Lookup timed out after 20 s — the chain API may be unreachable');
    }
    throw e;
  } finally {
    clear();
  }
}

export interface ConnectedGrants {
  authz: AuthzGrantRow[];
  feegrants: FeegrantRow[];
}

/** Live authz grants + feegrants for one granter, same two reads as the watcher scan. */
export async function fetchConnectedGrants(granter: string, signal?: AbortSignal): Promise<ConnectedGrants> {
  const [authz, feegrants] = await Promise.all([fetchGrants(granter, signal), fetchFeegrants(granter, signal)]);
  return { authz, feegrants };
}

/** Map a live grant row onto the rules engine input, for a keep/revoke verdict. */
export function grantRowToInput(
  row: AuthzGrantRow | FeegrantRow,
  kind: 'authz' | 'feegrant',
): { kind: 'authz' | 'feegrant'; grantee: string; msgTypeUrl?: string; limitUqor?: number | null; expiration?: string | null } {
  return {
    kind,
    grantee: row.grantee,
    msgTypeUrl: kind === 'authz' ? (row as AuthzGrantRow).msgTypeUrl : '/cosmos.feegrant.v1beta1.MsgGrantAllowance',
    limitUqor: row.spendLimitUqor ?? null,
    expiration: row.expiration ?? null,
  };
}

export const EXPLORER_TX = (hash: string) => `https://explore.qore.network/tx/${hash}`;
export const EXPLORER_ADDRESS = (address: string) => `https://explore.qore.network/address/${address}?network=testnet`;

/**
 * DecisionLog — the on-chain anchor contract for Clawback decisions
 * (contracts/DecisionLog.sol, Diana EVM chain 9800, deployed block
 * 10952634, deploy tx 0x13e5e15d…, 1,679 bytes, byte-identical to the
 * audited source). It holds no funds and grants no permissions; it
 * only records that a decision hash existed, and who anchored it
 * first (anchoredBy — the attribution mitigation for the permissionless
 * first-write-wins anchor, QCAI ETH-001, by design).
 *
 * Until T-2 (29 Nov 2026) this address appeared nowhere on the site
 * except a comment in lib/agent.ts — the dashboard showed the decision
 * log as a sample entry only. Now the contract and its three live
 * anchors are read on every visit (see fetchDecisionLogAnchors).
 */
export const DECISION_LOG_ADDRESS = '0xdd957eBb73FDE0697b1fAad938b777A3dab56b90';
export const DECISION_LOG_DEPLOY_TX = '0x13e5e15dc2c62e42bf971ac7e7b178b6235d87666c94793e3596284c2ccbec2b';
export const DECISION_LOG_DEPLOY_BLOCK = 10952634;
/** Diana EVM JSON-RPC endpoint — same-origin proxy, not the direct
 * host: the browser used to fetch https://evm-testnet.qore.host
 * directly, and that direct fetch fails intermittently with
 * net::ERR_TUNNEL_CONNECTION_FAILED in sandboxed browsers (see
 * vite.config.ts). The proxy forwards to evm-testnet.qore.host
 * (vercel.json rewrite in production, vite middleware locally). */export const EVM_RPC_URL = '/api/qore-evm';

/** One decision hash ever anchored on DecisionLog. The recorded
    values come from contracts/anchor-p01.json, anchor-p02.json and
    anchor-live-unblock.json — verified live 29 Nov 2026 (eth_call:
    anchored() == true and anchoredBy() matches the recorded address
    for all three). The second live cycle's revoke (A153118C…, height
    10982398) is deliberately NOT in this list: it was never anchored
    — the new owner had no EVM twin in use — and the pages say so
    instead of hiding it. The three rotation anchors (30 Nov 2026,
    docs/EVIDENCE.md §13) were verified live the same way
    (anchored() == true, anchoredBy() = the new agent
    0x7a69502382a0288041e1c1584faefb4ce2a1cc3d for all three): the
    rotation anchor itself, the anchor-test decision, and the live
    revoke by the new agent (61DD9C24…, height 11014795). */
export interface KnownDecisionLogAnchor {
  /** Short label used on the pages. */
  label: string;
  /** Full decision hash (bytes32). */
  hash: string;
  /** The anchor() transaction on Diana EVM. */
  anchorTx: string;
  anchorBlock: number;
  /** Who first anchored it, as recorded at anchor time. */
  anchoredBy: string;
}

export const DECISION_LOG_ANCHORS: KnownDecisionLogAnchor[] = [
  {
    label: 'P0.1',
    hash: '0xe181e81fa535cc7fda87b4e0493f595c9f9904c5e2e90e3a8d6bfd6449ceb061',
    anchorTx: '0x1ec35d6ab1ff079957faa47742dc5b9c478b735c2edd4a6905ed2b1ed0b922b8',
    anchorBlock: 10952800,
    anchoredBy: '0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48',
  },
  {
    label: 'P0.2',
    hash: '0xbb8203a6f5e1b2d85b62cc355ebc8fafb7f88b627fd889e308024b12ad22d375',
    anchorTx: '0x7e6cf5878f300bb614e4dae42139c2e9bb6f4bc95aac9cb36d7c1eca99149407',
    anchorBlock: 10952802,
    anchoredBy: '0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48',
  },
  {
    label: 'live-unblock',
    hash: '0xdd2dcd791d43abf412531d772127b7948ad6c139a79456ef7f4560a42ca7f1cc',
    anchorTx: '0x4d5c66f00d87a92bd9ec67f4102088db65431380b845d41664861245dd5a92a0',
    anchorBlock: 10978331,
    anchoredBy: '0x36326F7c7E66f03caDAc25e873BdE506FE0c8fD0',
  },
  {
    label: 'rotation',
    hash: '0x1618c0ad25cdb32dc535f300fefa9e2b2d8f6f276fc04c5dc8180ea208d9a693',
    anchorTx: '0x11ec9311d64dbecb5906a85a71878184ad83ab85068575742a5631fd7e482109',
    anchorBlock: 11009742,
    anchoredBy: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d',
  },
  {
    label: 'rotation anchor-test',
    hash: '0xc3c7f0e1f8691a98344ef6570ef65a3afd055c77e3126df306b8c566c9bef581',
    anchorTx: '0x2a11382adad844d2d4228f56f9d585471ab91733ae81c27c40074d60147591d1',
    anchorBlock: 11014653,
    anchoredBy: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d',
  },
  {
    label: 'rotation revoke',
    hash: '0x7720bd174a8cf89d998ace0d09dfcfaf86d94679b55d00f1b41ba92c4d2305c8',
    anchorTx: '0xcfdfd0e8a7f25d75582e89aa48d95a4ce46850c667f0939cced9de6d6e3c5f25',
    anchorBlock: 11014798,
    anchoredBy: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d',
  },
  {
    // First heartbeat anchor (30 Nov 2026): decision dec-e6ec8a687f80,
    // msg clawback.v1/Heartbeat, sealed with QoreSeal ML-KEM-1024 to the
    // agent's registered key (registry height 11018742). Verified live
    // via anchored() = true + anchoredBy() = agent, and the
    // DecisionAnchored event at block 11018779. Heartbeat interval:
    // every 1,200 blocks (~29 min); this is the first of the series.
    label: 'heartbeat-1',
    hash: '0xe6ec8a687f806047a7d8e5477ded94851902e35848babe0921e1ded73768332e',
    anchorTx: '0xb313674fe652a14b20cdcd44b4ac38b60a436ef56bda360f8d9d6dfa632f0f40',
    anchorBlock: 11018779,
    anchoredBy: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d',
  },
];

export interface DecisionLogAnchorStatus extends KnownDecisionLogAnchor {
  /** Live anchored() read (true for all three recorded anchors). */
  anchored: boolean;
  /** Live anchoredBy() read; the recorded checksummed spelling when it matches. */
  anchoredByLive: string;
  /** 'live' when both eth_calls landed on this visit; 'recorded'
      when the read failed and the page shows the recorded values. */
  source: 'live' | 'recorded';
  fetchedAt: number | null;
}

// Selectors from the compiled artifact (contracts/out/DecisionLog.sol/DecisionLog.json):
// anchored(bytes32) = dd649146, anchoredBy(bytes32) = 95b29602.
const ANCHORED_SELECTOR = 'dd649146';
const ANCHORED_BY_SELECTOR = '95b29602';

/** One eth_call against the Diana EVM RPC. Returns the raw 32-byte
    result hex, or null on any failure (never throws — the caller
    falls back to the recorded values instead). */
async function evmCall(selector: string, hash: string, signal: AbortSignal): Promise<string | null> {
  try {
    const res = await fetch(EVM_RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_call',
        params: [{ to: DECISION_LOG_ADDRESS, data: `0x${selector}${hash.slice(2)}` }, 'latest'],
      }),
      signal,
    });
    if (!res.ok) return null;
    const json = await res.json();
    const result = typeof json?.result === 'string' ? json.result : null;
    return result && /^0x[0-9a-fA-F]{64}$/.test(result) ? result : null;
  } catch {
    return null;
  }
}

/**
 * Read DecisionLog live: anchored(hash) + anchoredBy(hash) for the
 * three known hashes, via eth_call to the Diana EVM RPC. Per-entry
 * fallback: when either call fails (or returns a malformed result),
 * that entry shows the recorded values from contracts/anchor-*.json
 * with source 'recorded' — never a live claim that never happened,
 * never a blank. A live anchoredBy that matches the recorded address
 * (case-insensitive) keeps the recorded checksummed spelling.
 */
export async function fetchDecisionLogAnchors(signal?: AbortSignal): Promise<DecisionLogAnchorStatus[]> {
  const { signal: sig, clear } = withDefaultTimeout(signal);
  try {
    return await Promise.all(
      DECISION_LOG_ANCHORS.map(async (known) => {
        const fetchedAt = Date.now();
        const [anchoredRaw, anchoredByRaw] = await Promise.all([
          evmCall(ANCHORED_SELECTOR, known.hash, sig),
          evmCall(ANCHORED_BY_SELECTOR, known.hash, sig),
        ]);
        if (anchoredRaw !== null && anchoredByRaw !== null) {
          const liveBy = `0x${anchoredByRaw.slice(-40)}`;
          return {
            ...known,
            anchored: anchoredRaw.slice(-2) !== '00',
            anchoredByLive: liveBy.toLowerCase() === known.anchoredBy.toLowerCase() ? known.anchoredBy : liveBy,
            source: 'live' as const,
            fetchedAt,
          };
        }
        return { ...known, anchored: true, anchoredByLive: known.anchoredBy, source: 'recorded' as const, fetchedAt: null };
      }),
    );
  } finally {
    clear();
  }
}

/** One transaction read from the chain, decoded enough to check it. */
export interface ChainTx {
  hash: string;
  code: number;
  height: number;
  rawLog: string;
  memo: string;
  /** Decoded body messages, as returned by the LCD (JSON form). */
  messages: Record<string, unknown>[];
  /** The inner MsgRevoke, when the tx is a MsgExec{MsgRevoke}. */
  innerRevoke?: { granter: string; grantee: string; msgTypeUrl: string };
  /**
   * The inner spend, when the tx is a MsgExec{MsgSend} (an authz spend
   * executed by the grantee) or a bare MsgSend. `executor` is the
   * MsgExec grantee — the account that executed the spend; a bare
   * MsgSend has no executor on chain, so it is undefined there.
   */
  innerSpend?: { executor?: string; msgTypeUrl: string; fromAddress: string; toAddress?: string; amountUqor: number | null };
}

/** Fetch one tx by hash through the proxy. Throws with a plain message on failure. */
export async function fetchTxByHash(hash: string, signal?: AbortSignal): Promise<ChainTx> {
  const { signal: sig, clear } = withDefaultTimeout(signal);
  try {
    const res = await fetch(`/api/qore/cosmos/tx/v1beta1/txs/${encodeURIComponent(hash)}`, { signal: sig });
    if (!res.ok) throw new Error(`Chain returned HTTP ${res.status}`);
    const json = await res.json();
    const tx = (json.tx ?? {}) as Record<string, unknown>;
    const body = (tx.body ?? {}) as Record<string, unknown>;
    const resp = (json.tx_response ?? {}) as Record<string, unknown>;
    const messages = Array.isArray(body.messages) ? (body.messages as Record<string, unknown>[]) : [];
    let innerRevoke: ChainTx['innerRevoke'];
    let innerSpend: ChainTx['innerSpend'];
    for (const m of messages) {
      if (m['@type'] === '/cosmos.authz.v1beta1.MsgExec' && Array.isArray(m.msgs)) {
        const inner = (m.msgs as Record<string, unknown>[])[0];
        if (inner && inner['@type'] === '/cosmos.authz.v1beta1.MsgRevoke') {
          innerRevoke = {
            granter: String(inner.granter ?? ''),
            grantee: String(inner.grantee ?? ''),
            msgTypeUrl: String(inner.msg_type_url ?? ''),
          };
        }
        // An authz spend: the stranger executes MsgSend from the
        // granter's account. The MsgExec grantee IS the executor.
        if (inner && typeof inner.from_address === 'string') {
          innerSpend = {
            executor: typeof m.grantee === 'string' ? m.grantee : undefined,
            msgTypeUrl: String(inner['@type'] ?? ''),
            fromAddress: String(inner.from_address ?? ''),
            toAddress: typeof inner.to_address === 'string' ? inner.to_address : undefined,
            amountUqor: sumUqorLimit(inner.amount),
          };
        }
      }
      if (m['@type'] === '/cosmos.bank.v1beta1.MsgSend' && typeof m.from_address === 'string' && !innerSpend) {
        innerSpend = {
          msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
          fromAddress: String(m.from_address ?? ''),
          toAddress: typeof m.to_address === 'string' ? m.to_address : undefined,
          amountUqor: sumUqorLimit(m.amount),
        };
      }
    }
    return {
      hash: String(resp.txhash ?? hash),
      code: typeof resp.code === 'number' ? resp.code : -1,
      height: parseInt(String(resp.height ?? '0'), 10) || 0,
      rawLog: String(resp.raw_log ?? ''),
      memo: typeof body.memo === 'string' ? body.memo : '',
      messages,
      innerRevoke,
      innerSpend,
    };
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      throw new Error('Lookup timed out after 20 s — the chain API may be unreachable');
    }
    throw e;
  } finally {
    clear();
  }
}

/** Latest chain height, through the proxy. */
export async function fetchLatestHeight(signal?: AbortSignal): Promise<number> {
  const { signal: sig, clear } = withDefaultTimeout(signal);
  try {
    const res = await fetch('/api/qore/cosmos/base/tendermint/v1beta1/blocks/latest', { signal: sig });
    if (!res.ok) throw new Error(`Chain returned HTTP ${res.status}`);
    const json = await res.json();
    const height = parseInt(String(json?.block?.header?.height ?? ''), 10);
    if (!Number.isFinite(height) || height <= 0) throw new Error('Chain returned no latest height');
    return height;
  } finally {
    clear();
  }
}

/**
 * The agent's recent transactions, via the CometBFT RPC tx_search
 * (the LCD tx search returns "query cannot be empty" on this chain,
 * but rpc-testnet.qore.host indexes txs — verified live 29 Nov 2026).
 * Proxied as /api/qore-rpc. Newest first.
 */
export async function searchAgentTxs(
  agentAddress: string,
  perPage = 10,
  signal?: AbortSignal,
  page = 1,
): Promise<{ hash: string; height: number }[]> {
  const { signal: sig, clear } = withDefaultTimeout(signal);
  try {
    const query = encodeURIComponent(`"message.sender='${agentAddress}'"`);
    const res = await fetch(
      `/api/qore-rpc/tx_search?query=${query}&prove=false&page=${page}&per_page=${perPage}&order_by=%22desc%22`,
      { signal: sig },
    );
    if (!res.ok) throw new Error(`Chain RPC returned HTTP ${res.status}`);
    const json = await res.json();
    const txs = Array.isArray(json?.result?.txs) ? json.result.txs : [];
    return txs.map((t: Record<string, unknown>) => ({
      hash: String(t.hash ?? ''),
      height: parseInt(String(t.height ?? '0'), 10) || 0,
    })).filter((t: { hash: string }) => t.hash.length > 0);
  } finally {
    clear();
  }
}

/**
 * Find the agent's revoke of one grant: the agent's MsgExec txs at or
 * after `minHeight`, checked one by one for an inner MsgRevoke
 * matching owner → grantee. Returns the tx hash, height and memo
 * (the memo carries the decision-log hash, `clawback:<hash16>`).
 *
 * PAGED, not first-10-only (outside-sim L1, 29 Nov 2026): the old
 * code searched only the agent's 10 most recent txs, so a busy agent
 * could revoke the grant and the lab would still report
 * "not-revoked". Now it pages newest-first, 50 per page, up to
 * 5 pages (250 txs), and stops early once a page's oldest tx is
 * below `minHeight` — no revoke at or after the grant height can
 * hide past that point. Callers may pass maxPages to widen it.
 */
export async function findAgentRevokeTx(
  opts: { owner: string; agent: string; grantee: string; minHeight: number; maxPages?: number },
  signal?: AbortSignal,
): Promise<{ txHash: string; height: number; memo: string } | null> {
  const perPage = 50;
  const maxPages = opts.maxPages ?? 5;
  for (let page = 1; page <= maxPages; page++) {
    const candidates = await searchAgentTxs(opts.agent, perPage, signal, page);
    if (candidates.length === 0) return null;
    for (const c of candidates) {
      if (c.height < opts.minHeight) continue;
      let tx: ChainTx;
      try {
        tx = await fetchTxByHash(c.hash, signal);
      } catch {
        continue;
      }
      if (
        tx.code === 0 &&
        tx.innerRevoke &&
        tx.innerRevoke.granter === opts.owner &&
        tx.innerRevoke.grantee === opts.grantee
      ) {
        return { txHash: tx.hash, height: tx.height, memo: tx.memo };
      }
    }
    // Newest-first pages: once the oldest tx on this page is below
    // the grant height, every later page is older still — stop.
    const oldest = candidates[candidates.length - 1];
    if (oldest.height < opts.minHeight) return null;
    if (candidates.length < perPage) return null;
  }
  return null;
}

/**
 * What a refusal must be bound to. Without this, ANY historical
 * "authorization not found" tx — e.g. CC6D939B… from another owner —
 * pasted into the lab would yield a green "Refused on chain"
 * (outside-sim L2, 29 Nov 2026). The expected spend is the one the
 * lab itself created: the TEAM stranger executing a MsgSend from the
 * owner's account, within the lab grant's limit.
 */
export interface SpendRefusalExpectation {
  /** The lab grant's granter (the owner who ran the lab). */
  granter: string;
  /** The lab grant's grantee (the TEAM stranger). */
  grantee: string;
  /** The granted message type, e.g. /cosmos.bank.v1beta1.MsgSend. */
  msgTypeUrl: string;
  /** The lab grant's spend cap in uqor (the attempt must be within it). */
  maxAmountUqor?: number;
}

/**
 * Verify a stranger's spend attempt was refused UNDER THIS LAB GRANT.
 * The tx must have failed (code != 0) with the chain's "authorization
 * not found" refusal — AND the refusal must name this grant: the tx
 * body must be the expected grantee executing the expected message
 * from the expected granter's account (MsgExec{MsgSend}), within the
 * grant's limit, and the chain's own raw log must name the same
 * granter / grantee / msgType triple. A refusal that fails the
 * binding returns refused: false with a plain-English `mismatch`
 * reason, so the page can say WHY it does not count instead of
 * showing a green "Refused".
 *
 * `expected` is optional only for callers that genuinely have no lab
 * context; the dashboard lab always passes it. Without it, only the
 * bare code + raw-log check runs, and the result is NOT bound to any
 * grant.
 */
export async function verifySpendRefusal(
  txHash: string,
  expected?: SpendRefusalExpectation,
  signal?: AbortSignal,
): Promise<{ refused: boolean; code: number; height: number; rawLog: string; mismatch?: string }> {
  const tx = await fetchTxByHash(txHash, signal);
  const base = { code: tx.code, height: tx.height, rawLog: tx.rawLog };
  if (tx.code === 0 || !/authorization not found/i.test(tx.rawLog)) {
    return { ...base, refused: false };
  }
  if (!expected) return { ...base, refused: true };
  // 1. The tx body: the expected grantee executing the expected
  //    message from the expected granter's account.
  const spend = tx.innerSpend;
  if (!spend) {
    return { ...base, refused: false, mismatch: 'that transaction is not a spend attempt (no MsgSend in it)' };
  }
  if (spend.executor !== undefined && spend.executor !== expected.grantee) {
    return { ...base, refused: false, mismatch: `that spend was executed by ${spend.executor}, not the lab stranger ${expected.grantee}` };
  }
  if (spend.msgTypeUrl !== expected.msgTypeUrl) {
    return { ...base, refused: false, mismatch: `that spend used ${spend.msgTypeUrl}, not the lab grant's ${expected.msgTypeUrl}` };
  }
  if (spend.fromAddress !== expected.granter) {
    return { ...base, refused: false, mismatch: `that spend drew on ${spend.fromAddress}, not the lab owner's account ${expected.granter}` };
  }
  if (
    expected.maxAmountUqor !== undefined &&
    spend.amountUqor !== null &&
    spend.amountUqor > expected.maxAmountUqor
  ) {
    return { ...base, refused: false, mismatch: `that spend was ${spend.amountUqor} uqor, above the lab grant's ${expected.maxAmountUqor} uqor limit` };
  }
  // 2. The chain's own words: the raw log names the missing grant's
  //    granter, grantee and msgType (verified live on tx CC6D939B…,
  //    code 2, height 10952715, redeploy probe run 29 Nov 2026).
  //    The triple must match the lab grant — a refusal for another
  //    owner's grant does not count, even if the body check above
  //    could not tell them apart.
  const triple = tx.rawLog.match(/granter:\s*(\S+),\s*grantee:\s*(\S+)\s*& msgType:\s*(\S+)/i);
  if (triple) {
    const [, logGranter, logGrantee, logMsg] = triple;
    if (logGranter !== expected.granter || logGrantee !== expected.grantee || logMsg !== expected.msgTypeUrl) {
      return {
        ...base,
        refused: false,
        mismatch: `the chain refused a different grant (granter ${logGranter}, grantee ${logGrantee}, ${logMsg}), not this lab grant`,
      };
    }
  }
  return { ...base, refused: true };
}
