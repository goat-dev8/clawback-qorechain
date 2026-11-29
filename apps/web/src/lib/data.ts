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
    return {
      granter: String(g.granter ?? granter),
      grantee: String(g.grantee ?? ''),
      authorizationType: authType,
      msgTypeUrl:
        typeof auth.msg_type_url === 'string'
          ? auth.msg_type_url
          : authType === '/cosmos.authz.v1beta1.GenericAuthorization'
            ? String(auth.msg ?? '')
            : undefined,
      expiration: typeof g.expiration === 'string' ? g.expiration : undefined,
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

export const EXPLORER_TX = (hash: string) => `https://explore.qore.network/tx/${hash}`;
