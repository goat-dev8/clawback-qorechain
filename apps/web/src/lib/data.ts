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

/** Fetch live AI stats through the same-origin proxy (/api/qore). Returns null on any failure. */
export async function fetchLiveStats(signal?: AbortSignal): Promise<AiStats | null> {
  const { signal: sig, clear } = withDefaultTimeout(signal);
  try {
    const res = await fetch('/api/qore/qorechain/ai/v1/stats', { signal: sig });
    if (!res.ok) return null;
    const json = await res.json();
    const s = json.stats ?? json;
    const n = (v: unknown) => (typeof v === 'string' ? parseInt(v, 10) : Number(v));
    if (!Number.isFinite(n(s.txs_routed))) return null;
    return {
      txs_routed: n(s.txs_routed),
      txs_flagged: n(s.txs_flagged),
      txs_rejected: n(s.txs_rejected),
      anomalies_detected: n(s.anomalies_detected),
      contracts_scored: n(s.contracts_scored),
    };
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
