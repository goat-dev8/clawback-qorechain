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
    says which minute a number belongs to. */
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
