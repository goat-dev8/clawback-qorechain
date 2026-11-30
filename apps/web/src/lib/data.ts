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
 * DecisionLogV2 — the on-chain anchor contract for Clawback decisions
 * (contracts/DecisionLogV2.sol, Diana EVM chain 9800, deployed block
 * 11017665, deploy tx 0x55b8acdc…, 16,492 bytes, byte-identical to the
 * audited source). Production switch 30 Nov 2026 (docs/MIGRATION_V2.md):
 * anchors are PQ-gated — only the agent's own ML-DSA-87 signature
 * lands one — and every anchor carries a lifecycle status (1 LIVE /
 * 2 CHALLENGED / 3 SETTLED), a challenge deadline (anchor block +
 * 1000), and the agent's on-chain reputation (100 start, −10 per
 * upheld challenge, +1 per settle). The v1 contract (0xdd957eBb…,
 * permissionless) stays live as history; its six anchors are no
 * longer read here — the eleven v2 anchors below are.
 *
 * The eleven v2 anchors are read on every visit (see
 * fetchDecisionLogAnchors): anchored() + anchoredBy() (v1-compatible)
 * plus anchorStatus() + challengeDeadline() per anchor, and
 * reputation(agent) once. The list is a RECORDED snapshot — the
 * watcher anchors a heartbeat every ~1200 blocks, so the chain
 * keeps moving past it. That drift is why fetchDecisionLogAnchors
 * also reads the live tail: DecisionAnchored events from the most
 * recent 9,000 blocks (the node rejects wider ranges) merged with
 * this list, and agentNonce(agent) as the live on-chain total.
 * The recorded rows are the labelled, curated core; the live tail
 * keeps the page honest between re-recordings.
 */
export const DECISION_LOG_ADDRESS = '0x53EBdEe08096D256ce37C62442fc35C976F68691';
export const DECISION_LOG_DEPLOY_TX = '0x55b8acdcebf0255ba46b4100b92b842dd0ea1f941c0e07ebe8fc70a07fb775c8';
export const DECISION_LOG_DEPLOY_BLOCK = 11017665;
/** The agent whose PQ key gates v2 anchors (unified coin-60 account). */
export const DECISION_LOG_AGENT_EVM = '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d';
/** The v1 contract, kept as history (its anchors are valid history,
 *  but the site now reads v2). */
export const DECISION_LOG_V1_ADDRESS = '0xdd957eBb73FDE0697b1fAad938b777A3dab56b90';
/** Diana EVM JSON-RPC endpoint — same-origin proxy, not the direct
 * host: the browser used to fetch https://evm-testnet.qore.host
 * directly, and that direct fetch fails intermittently with
 * net::ERR_TUNNEL_CONNECTION_FAILED in sandboxed browsers (see
 * vite.config.ts). The proxy forwards to evm-testnet.qore.host
 * (vercel.json rewrite in production, vite middleware locally). */export const EVM_RPC_URL = '/api/qore-evm';

/** One decision hash ever anchored on DecisionLogV2. The recorded
    values come from contracts/deployment-v2.json — verified live
    30 Nov 2026 (eth_call: anchored() == true and anchoredBy() ==
    the agent for all eleven; anchorStatus() 2/3/2/1/1/1/1/1/1/1/1;
    reputation 81).
    anchor-1 was challenged by owner veto (rep 100→90), anchor-3 by
    self-contradiction (rep 90→80), anchor-2 settled unchallenged
    (rep 80→81), and watcher-v2 is the first anchor the watcher
    itself submitted through the new v2 path (nonce 3, 30 Nov 2026,
    tx 0xabc56f84…, block 11019584). heartbeat-4 and heartbeat-5 are
    the hosted watcher's v2 heartbeats (nonces 4–5, 30 Nov 2026,
    txs 0xea658a72… block 11020654 and 0xc7009eb0… block 11020998),
    both LIVE with challenge deadlines 11021654 / 11021998.
    heartbeat-6 to heartbeat-10 are the next hosted-watcher
    heartbeats (nonces 6–10, 30 Nov 2026, blocks 11022209 / 11022379 /
    11022580 / 11023797 / 11025010, txs 0x4a50c4ca… / 0xdf088bd4… /
    0x18170486… / 0x5acba103… / 0x84fb8547…), all LIVE, deadlines
    block + 1000, agentNonce 11 after nonce 10. The v1 anchors (six, on
    0xdd957eBb…) remain valid history on the v1 contract. */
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
  /** Recorded anchorStatus() at the time of writing (1 LIVE /
   * 2 CHALLENGED / 3 SETTLED) — the live read overrides this. */
  anchorStatus: number;
  /** Recorded challengeDeadline() (anchor block + 1000). */
  challengeDeadline: number;
}

export const DECISION_LOG_ANCHORS: KnownDecisionLogAnchor[] = [
  {
    label: 'anchor-1',
    hash: '0x758bb2b00125f8f6919cc704ebd0320ed53135c2e3585e8b0258b11c55d72f24',
    anchorTx: '0xcceed30cc9914907bfdfc970bd0cb79437d956a1a999efceb6a4e16f9d7cf22f',
    anchorBlock: 11017761,
    anchoredBy: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d',
    anchorStatus: 2,
    challengeDeadline: 11018761,
  },
  {
    label: 'anchor-2',
    hash: '0x0360ad299d36b5e191cccc3ddd2d492fc2b78b5f10cd41c38fbcbfd48efa4452',
    anchorTx: '0xde929c891d3db15575cb7ba54fe7564ddcbd9b91f1e3e9dc5e8267131d0aac23',
    anchorBlock: 11018155,
    anchoredBy: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d',
    anchorStatus: 3,
    challengeDeadline: 11019155,
  },
  {
    label: 'anchor-3',
    hash: '0x7ccfbd002d0764dc2e017cee7306c689db100f9e885ffcb12885bd2852c076b8',
    anchorTx: '0x50a67f0b5fe07cf7c5afdcb4ffe22023ec75ceee1295cf9a75fada1f89022568',
    anchorBlock: 11018174,
    anchoredBy: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d',
    anchorStatus: 2,
    challengeDeadline: 11019174,
  },
  {
    label: 'watcher-v2',
    hash: '0x78364db8456cff90c2a6c148ace055866209c1d96c05d1b5ce785dd880bff342',
    anchorTx: '0xabc56f848bcca0508d84b927d108068edd3bc558f00e9b558b873cf003ae9cd9',
    anchorBlock: 11019584,
    anchoredBy: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d',
    anchorStatus: 1,
    challengeDeadline: 11020584,
  },
  {
    label: 'heartbeat-4',
    hash: '0x0d1ee938d7b7d9c9658bf8ef021a849c0fbd02f7068a0537eade1a9ba819cfdc',
    anchorTx: '0xea658a722f58aa3d150f88070ce5974aaaa5950a3db392789293b246997f3f00',
    anchorBlock: 11020654,
    anchoredBy: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d',
    anchorStatus: 1,
    challengeDeadline: 11021654,
  },
  {
    label: 'heartbeat-5',
    hash: '0x8a97fbb88a805875ff466670690fec04c7894be0330fb0f418e2b7a1e09c3f75',
    anchorTx: '0xc7009eb0a809dec40cf21a944ee4a1f62573625ca491bfee7a1f28669b975843',
    anchorBlock: 11020998,
    anchoredBy: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d',
    anchorStatus: 1,
    challengeDeadline: 11021998,
  },
  {
    label: 'heartbeat-6',
    hash: '0x6e23603a8f11a591f287181d2867ff1edaaa734201ec2c95bb9dd1290db77891',
    anchorTx: '0x4a50c4ca7d04ae0c5e4f717238fb46759508db3bf793c7728355506f4a653a17',
    anchorBlock: 11022209,
    anchoredBy: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d',
    anchorStatus: 1,
    challengeDeadline: 11023209,
  },
  {
    label: 'heartbeat-7',
    hash: '0x29bebc3a365387cc877065e10caea7abaae142add3cc88f42ab00aa30fdc6acc',
    anchorTx: '0xdf088bd475aaab599e837db312a95989623218a1530f93ac5d508729cd77863e',
    anchorBlock: 11022379,
    anchoredBy: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d',
    anchorStatus: 1,
    challengeDeadline: 11023379,
  },
  {
    label: 'heartbeat-8',
    hash: '0x2c3b2428167e1d0e75c68e8cba7ec5d1a7738e4be435f6745fe44e8dcbbe77fc',
    anchorTx: '0x18170486d9c13f0e7255d08c57ff714e3c0b67e3816a6cb21a68dd0ed7d254eb',
    anchorBlock: 11022580,
    anchoredBy: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d',
    anchorStatus: 1,
    challengeDeadline: 11023580,
  },
  {
    label: 'heartbeat-9',
    hash: '0x4b13ab6ac522a987f1dbef1535bf040a6f2bca213e200ad22353ebd8483bb68f',
    anchorTx: '0x5acba103d334d64363693633e0d0848dcf34880e7766a119ea3018b232f0a90b',
    anchorBlock: 11023797,
    anchoredBy: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d',
    anchorStatus: 1,
    challengeDeadline: 11024797,
  },
  {
    label: 'heartbeat-10',
    hash: '0xd1d7301879a1f62102c23f09d42ee61951a40123bdc6a00fd5f4babbc24b7834',
    anchorTx: '0x84fb854798155c2fc8f7ce555a3859b7649d82a849f8dbd1eb9f3ada1ef9a781',
    anchorBlock: 11025010,
    anchoredBy: '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d',
    anchorStatus: 1,
    challengeDeadline: 11026010,
  },
];

/** One decision hash ever anchored on DecisionLog V1 (pre-switch
 *  history). V1 has no anchorStatus()/challengeDeadline() — its
 *  anchors are unchallengeable by construction — so this list carries
 *  only the identity fields, and fetchDecisionLogAnchors never
 *  live-reads these hashes against the v2 contract (a v1 hash reads
 *  anchored=false on v2, which would misreport it). The Attack Lab's
 *  heartbeat strip reads this list for the heartbeat series. */
export interface KnownDecisionLogV1Anchor {
  label: string;
  hash: string;
  anchorTx: string;
  anchorBlock: number;
  anchoredBy: string;
}

export const DECISION_LOG_V1_ANCHORS: KnownDecisionLogV1Anchor[] = [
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

/** Recorded agent reputation at the time of writing (live read
 *  overrides it; 81 after anchor-2 settled). */
export const DECISION_LOG_REPUTATION_RECORDED = 81;

/** How many v2 anchors the recorded list holds (11 after the
 *  heartbeat-6..10 re-recording, 30 Nov 2026). The live total is
 *  agentNonce(agent) — see fetchDecisionLogAnchors. */
export const DECISION_LOG_ANCHORS_RECORDED_COUNT = DECISION_LOG_ANCHORS.length;

export interface DecisionLogAnchorStatus extends KnownDecisionLogAnchor {
  /** Live anchored() read (true for all eleven recorded anchors). */
  anchored: boolean;
  /** Live anchoredBy() read; the recorded checksummed spelling when it matches. */
  anchoredByLive: string;
  /** Live anchorStatus() read (1 LIVE / 2 CHALLENGED / 3 SETTLED);
   * the recorded status when the read failed. */
  anchorStatusLive: number;
  /** 'LIVE' / 'CHALLENGED' / 'SETTLED' for the live status. */
  statusLabel: string;
  /** Live challengeDeadline() read (block); the recorded deadline
   * when the read failed; 0 when never anchored. */
  challengeDeadlineLive: number;
  /** Live reputation(agent) read, shared by all eleven rows; the
   * recorded reputation when the read failed. */
  reputationLive: number;
  /** 'live' when the eth_calls landed on this visit; 'recorded'
      when the read failed and the page shows the recorded values. */
  source: 'live' | 'recorded';
  /** True only for rows discovered live from DecisionAnchored
   *  events on this visit (not in the recorded list): their label
   *  is derived from the event nonce, not curated. */
  liveDiscovered: boolean;
  fetchedAt: number | null;
}

/** What fetchDecisionLogAnchors returns: the rows to render, the
 *  live on-chain anchor count, and how many rows came from live
 *  events. `liveTotal` is null when the agentNonce read failed —
 *  the page then shows the recorded count, labelled as recorded,
 *  never a stale hardcode presented as live. */
export interface DecisionLogAnchorsLive {
  rows: DecisionLogAnchorStatus[];
  liveTotal: number | null;
  liveDiscovered: number;
}

/** Human label for a DecisionLogV2 anchor status (STATUS_*). */
export function anchorStatusLabel(status: number): string {
  return status === 1 ? 'LIVE' : status === 2 ? 'CHALLENGED' : status === 3 ? 'SETTLED' : 'NONE';
}

// Selectors from the compiled artifact (contracts/out/DecisionLogV2.sol/DecisionLogV2.json):
// anchored(bytes32) = dd649146, anchoredBy(bytes32) = 95b29602,
// anchorStatus(bytes32) = d36ad825, challengeDeadline(bytes32) = c6a2397a,
// reputation(address) = b9f79451, agentNonce(address) = c439fb3d.
const ANCHORED_SELECTOR = 'dd649146';
const ANCHORED_BY_SELECTOR = '95b29602';
const ANCHOR_STATUS_SELECTOR = 'd36ad825';
const CHALLENGE_DEADLINE_SELECTOR = 'c6a2397a';
const REPUTATION_SELECTOR = 'b9f79451';
const AGENT_NONCE_SELECTOR = 'c439fb3d';

/** keccak256("DecisionAnchored(bytes32,address,address,address,string,uint8,uint256,uint256)")
 *  — topic0 of the DecisionAnchored event (cast keccak). */
const DECISION_ANCHORED_TOPIC0 = '0x0b593a30339db64c2e3004cc3effcbc7b53074ebefd9aa96ebf990623a2e293f';
/** eth_getLogs window (blocks) for the live anchor tail. The Diana
 *  node rejects [from, to] ranges wider than 10,000 blocks, and a
 *  deploy→latest scan is already past that — so the tail is read
 *  from the most recent 9,000 blocks only (~7 heartbeats at the
 *  ~1200-block cadence). Anything older and unrecorded is still
 *  counted in the live total (agentNonce); it just is not listed
 *  until the next re-recording. */
const LIVE_ANCHOR_LOG_WINDOW = 9000;
/** Cap on live-discovered rows appended to the recorded list, so
 *  one visit never renders (or live-reads) an unbounded tail. */
const MAX_LIVE_DISCOVERED_ANCHORS = 6;

/** One JSON-RPC call against the Diana EVM RPC. Returns the raw
    `result`, or null on any failure (never throws — the caller
    falls back to the recorded values instead). */
async function evmRpc(method: string, params: unknown[], signal: AbortSignal): Promise<unknown | null> {
  try {
    const res = await fetch(EVM_RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal,
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.result ?? null;
  } catch {
    return null;
  }
}

/** One eth_call against the Diana EVM RPC. `data` is the full
    calldata hex (selector + ABI-encoded argument). Returns the raw
    32-byte result hex, or null on any failure (never throws — the
    caller falls back to the recorded values instead). */
async function evmCallData(data: string, signal: AbortSignal): Promise<string | null> {
  const result = await evmRpc('eth_call', [{ to: DECISION_LOG_ADDRESS, data }, 'latest'], signal);
  return typeof result === 'string' && /^0x[0-9a-fA-F]{64}$/.test(result) ? result : null;
}

/** One eth_call for a bytes32 argument (anchored / anchoredBy /
 * anchorStatus / challengeDeadline). */
async function evmCall(selector: string, hash: string, signal: AbortSignal): Promise<string | null> {
  return evmCallData(`0x${selector}${hash.slice(2)}`, signal);
}

/** One eth_call for an address argument (reputation). */
async function evmCallAddress(selector: string, address: string, signal: AbortSignal): Promise<string | null> {
  return evmCallData(`0x${selector}${'00'.repeat(12)}${address.slice(2).toLowerCase()}`, signal);
}

/** Decode a uint256 eth_call result to a JS number (null when the
 * call failed). Reputation and block numbers fit easily. */
function decodeUint(result: string | null): number | null {
  if (result === null) return null;
  const n = parseInt(result.slice(-16), 16);
  return Number.isFinite(n) ? n : null;
}

/** One DecisionAnchored event, decoded from an eth_getLogs row.
 *  Indexed topics: [0] event signature, [1] decisionHash, [2] agent,
 *  [3] owner. Non-indexed data words: [0] grantee, [1] msgTypeUrl
 *  offset, [2] decision (uint8), [3] nonce, [4] anchoredBlock,
 *  then the string bytes. */
interface LiveAnchorEvent {
  hash: string;
  agent: string;
  anchorTx: string;
  anchorBlock: number;
  nonce: number;
  decision: number;
}

function decodeDecisionAnchoredLog(log: unknown): LiveAnchorEvent | null {
  if (typeof log !== 'object' || log === null) return null;
  const { topics, data, transactionHash, blockNumber } = log as {
    topics?: unknown;
    data?: unknown;
    transactionHash?: unknown;
    blockNumber?: unknown;
  };
  if (!Array.isArray(topics) || topics.length < 3) return null;
  if (typeof data !== 'string' || typeof transactionHash !== 'string' || typeof blockNumber !== 'string') return null;
  const hashTopic = topics[1];
  const agentTopic = topics[2];
  if (typeof hashTopic !== 'string' || typeof agentTopic !== 'string') return null;
  if (!/^0x[0-9a-fA-F]{64}$/.test(hashTopic) || !/^0x[0-9a-fA-F]{64}$/.test(agentTopic)) return null;
  // Five 32-byte words minimum (grantee, offset, decision, nonce, anchoredBlock).
  if (!/^0x[0-9a-fA-F]{320,}$/.test(data)) return null;
  const word = (i: number) => data.slice(2 + i * 64, 2 + (i + 1) * 64);
  const decision = parseInt(word(2), 16);
  const nonce = parseInt(word(3), 16);
  const block = parseInt(blockNumber, 16);
  if (!Number.isFinite(decision) || !Number.isFinite(nonce) || !Number.isFinite(block)) return null;
  return {
    hash: hashTopic.toLowerCase(),
    agent: `0x${agentTopic.slice(-40)}`.toLowerCase(),
    anchorTx: transactionHash,
    anchorBlock: block,
    nonce,
    decision,
  };
}

/** The live DecisionAnchored events in the most recent window, oldest
 *  first. [] on any failure — the caller falls back to the recorded
 *  list alone, never to a fabricated tail. */
async function fetchLiveAnchorEvents(signal: AbortSignal): Promise<LiveAnchorEvent[]> {
  const headRaw = await evmRpc('eth_blockNumber', [], signal);
  if (typeof headRaw !== 'string') return [];
  const head = parseInt(headRaw, 16);
  if (!Number.isFinite(head)) return [];
  const fromBlock = `0x${Math.max(0, head - LIVE_ANCHOR_LOG_WINDOW).toString(16)}`;
  const logsRaw = await evmRpc('eth_getLogs', [
    { address: DECISION_LOG_ADDRESS, topics: [DECISION_ANCHORED_TOPIC0], fromBlock, toBlock: 'latest' },
  ], signal);
  if (!Array.isArray(logsRaw)) return [];
  const events: LiveAnchorEvent[] = [];
  for (const log of logsRaw) {
    const ev = decodeDecisionAnchoredLog(log);
    if (ev) events.push(ev);
  }
  return events.sort((a, b) => a.anchorBlock - b.anchorBlock);
}

/**
 * Read DecisionLogV2 live: anchored(hash) + anchoredBy(hash) +
 * anchorStatus(hash) + challengeDeadline(hash) for the eleven known
 * hashes, plus reputation(agent) once, via eth_call to the Diana EVM
 * RPC — and the live tail: DecisionAnchored events from the most
 * recent 9,000 blocks (eth_getLogs) that are not in the recorded
 * list, newest-first capped at six, each live-read the same way.
 * The live total is agentNonce(agent): every v2 anchor is signed by
 * this agent, so the nonce IS the number of v2 anchors on chain.
 * Per-entry fallback: when any call fails (or returns a malformed
 * result), a recorded entry shows the recorded values from
 * contracts/deployment-v2.json with source 'recorded' — never a live
 * claim that never happened, never a blank; a live-discovered entry
 * with a failed read is dropped instead (there is nothing recorded
 * to fall back to). A live anchoredBy that matches the recorded
 * address (case-insensitive) keeps the recorded checksummed spelling.
 */
export async function fetchDecisionLogAnchors(signal?: AbortSignal): Promise<DecisionLogAnchorsLive> {
  const { signal: sig, clear } = withDefaultTimeout(signal);
  try {
    const reputationRaw = await evmCallAddress(REPUTATION_SELECTOR, DECISION_LOG_AGENT_EVM, sig);
    const reputationLive = decodeUint(reputationRaw) ?? DECISION_LOG_REPUTATION_RECORDED;
    const nonceRaw = await evmCallAddress(AGENT_NONCE_SELECTOR, DECISION_LOG_AGENT_EVM, sig);
    const liveTotal = decodeUint(nonceRaw);
    const knownHashes = new Set(DECISION_LOG_ANCHORS.map((a) => a.hash.toLowerCase()));
    const liveEvents = await fetchLiveAnchorEvents(sig);
    const discovered: (KnownDecisionLogAnchor & { liveDiscovered: true })[] = liveEvents
      .filter((e) => !knownHashes.has(e.hash))
      .slice(-MAX_LIVE_DISCOVERED_ANCHORS)
      .map((e) => ({
        // Heartbeats carry decision 0; anything else is a live
        // decision anchor. The label is derived, not curated —
        // the row's liveDiscovered flag says so on the page.
        label: e.decision === 0 ? `heartbeat-${e.nonce}` : `anchor-${e.nonce}`,
        hash: e.hash,
        anchorTx: e.anchorTx,
        anchorBlock: e.anchorBlock,
        anchoredBy: e.agent,
        anchorStatus: 1,
        challengeDeadline: e.anchorBlock + 1000,
        liveDiscovered: true as const,
      }));
    const all: (KnownDecisionLogAnchor & { liveDiscovered: boolean })[] = [
      ...DECISION_LOG_ANCHORS.map((a) => ({ ...a, liveDiscovered: false as const })),
      ...discovered,
    ];
    const rows = (
      await Promise.all(
        all.map(async (known): Promise<DecisionLogAnchorStatus | null> => {
          const fetchedAt = Date.now();
          const [anchoredRaw, anchoredByRaw, statusRaw, deadlineRaw] = await Promise.all([
            evmCall(ANCHORED_SELECTOR, known.hash, sig),
            evmCall(ANCHORED_BY_SELECTOR, known.hash, sig),
            evmCall(ANCHOR_STATUS_SELECTOR, known.hash, sig),
            evmCall(CHALLENGE_DEADLINE_SELECTOR, known.hash, sig),
          ]);
          if (anchoredRaw !== null && anchoredByRaw !== null && statusRaw !== null && deadlineRaw !== null) {
            const liveBy = `0x${anchoredByRaw.slice(-40)}`;
            const status = decodeUint(statusRaw) ?? known.anchorStatus;
            return {
              ...known,
              anchored: anchoredRaw.slice(-2) !== '00',
              anchoredByLive: liveBy.toLowerCase() === known.anchoredBy.toLowerCase() ? known.anchoredBy : liveBy,
              anchorStatusLive: status,
              statusLabel: anchorStatusLabel(status),
              challengeDeadlineLive: decodeUint(deadlineRaw) ?? known.challengeDeadline,
              reputationLive,
              source: 'live' as const,
              fetchedAt,
            };
          }
          if (known.liveDiscovered) return null;
          return {
            ...known,
            anchored: true,
            anchoredByLive: known.anchoredBy,
            anchorStatusLive: known.anchorStatus,
            statusLabel: anchorStatusLabel(known.anchorStatus),
            challengeDeadlineLive: known.challengeDeadline,
            reputationLive,
            source: 'recorded' as const,
            fetchedAt: null,
          };
        }),
      )
    ).filter((r): r is DecisionLogAnchorStatus => r !== null);
    return { rows, liveTotal, liveDiscovered: discovered.length };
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
