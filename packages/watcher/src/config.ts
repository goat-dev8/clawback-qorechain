import { existsSync } from "node:fs";
import path from "node:path";

/** Shared configuration. Everything here is public except key material,
 * which is never read through this module. Env vars only; no secrets. */

export interface WatcherConfig {
  /** Cosmos REST (LCD) base URL, e.g. https://api-testnet.qore.host */
  rest: string;
  /** Owner address watched (qor1...). */
  owner: string;
  /** Grantee addresses the owner explicitly trusts. */
  allowlist: string[];
  /** Spend-limit threshold in uqor above which a grant is a revoke candidate. */
  limitUqor: bigint;
  /** Max GET /qorechain/ai/v1/flagged/{hash} calls per poll. */
  flagBudget: number;
  /** Poll interval in seconds for `watch`. */
  pollSeconds: number;
  /** Optional LLM explainer endpoint (POST {prompt} -> {text}). Unset = templates only. */
  llmEndpoint: string | undefined;
  /** Optional LLM bearer token. Read from env only, never logged, never committed. */
  llmApiKey: string | undefined;
  /** Path to the agent key file (chmod 600, gitignored). */
  agentKeyPath: string;
  /** Data directory for state + decision log. */
  dataDir: string;
  /** EVM JSON-RPC endpoint (Diana, chain 9800) for the agent's EVM calls. */
  evmRpc: string;
  /** DecisionLog contract the agent anchors decision hashes on. */
  decisionLog: string;
  /** Seal recipient (qor1...): whose chain-registered KEM key decision
   * details are sealed to. Unset = the agent itself (seal.ts). */
  sealRecipient: string | undefined;
  /** Path to the Attack Lab stranger key file (chmod 600, gitignored).
   * Unset = data/keys/attack-lab-stranger.json when it exists; the
   * lab spend probe is disabled without it. */
  labStrangerKeyPath: string | undefined;
  /** "local" (operator machine) or "hosted" (Render). Recorded on
   * heartbeat entries so the two are never confused. */
  watcherMode: string;
}

export const CHAIN_ID = "qorechain-diana";
export const EVM_CHAIN_ID = 9800;export const EVM_RPC_DEFAULT = "https://evm-testnet.qore.host";
/** DecisionLogV2 (Diana EVM, chain 9800) — anchors decision hashes.
 * Deployed 30 Nov 2026 (tx 0x55b8acdcebf0255ba46b4100b92b842dd0ea1f941c0e07ebe8fc70a07fb775c8,
 * block 11017665, 16,492 bytes, byte-identical); PQ-gated anchors +
 * challenges + reputation, see docs/DECISION_LOG_V2.md. Production
 * switch 30 Nov 2026 (docs/MIGRATION_V2.md): was v1 0xdd957eBb73FDE0697b1fAad938b777A3dab56b90,
 * which stays live as history. The agent's EVM window admits ONLY
 * this target (evmAnchor.ts). */
export const DECISION_LOG_DEFAULT = "0x53EBdEe08096D256ce37C62442fc35C976F68691";
export const REST_DEFAULT = "https://api-testnet.qore.host";
export const MSG_REVOKE = "/cosmos.authz.v1beta1.MsgRevoke";
export const MSG_GRANT = "/cosmos.authz.v1beta1.MsgGrant";
export const MSG_EXEC = "/cosmos.authz.v1beta1.MsgExec";
export const MSG_SEND = "/cosmos.bank.v1beta1.MsgSend";
export const MSG_REVOKE_ALLOWANCE = "/cosmos.feegrant.v1beta1.MsgRevokeAllowance";
export const MSG_GRANT_ALLOWANCE = "/cosmos.feegrant.v1beta1.MsgGrantAllowance";
// LIVE since W-1 (29 Nov 2026): probe D PASSED 29 Nov 2026 (feegrant grant tx
// 084B728B…, revoke tx A65CFF0A…, both code 0), so the feegrant
// grant/revoke path works from QoreX — and the watcher now submits
// feegrant revokes itself (re-enabled 29 Nov 2026, W-1): see rules.ts
// (feegrants are revoke candidates on the same conditions as authz
// grants, allow-listed stays human review), watch.ts and signer.ts
// (agentRevokeFeegrant).
export const MSG_CLOSE_EVM_WINDOW = "/qorechain.pqc.v1.MsgCloseEVMWindow";
export const MSG_CLEAR_EVM_DELEGATION = "/qorechain.pqc.v1.MsgClearEVMDelegation";
export const MSG_REVOKE_AUTHENTICATOR =
  "/qorechain.abstractaccount.v1.MsgRevokeAuthenticator";

/** The production agent account (public address — never a key).
 * The install flow grants THIS address GenericAuthorization(MsgRevoke);
 * see apps/web/src/lib/agent.ts for the live proof (live-unblock run,
 * 29 Nov 2026: the watcher itself revoked a dangerous grant with this
 * account). The rules engine pre-allow-lists it (R-AGENT-GRANT in
 * rules.ts, C-1): an agent following its own verdicts must never revoke
 * its own authorisation.
 * Supersedes qor1rs0tn0y04uhv559rt6m8dt69a2vp8d9fpqfeug (29 Nov 2026):
 * that agent's key file was never on disk or on Render, so a fresh
 * identity was created instead of waiting for the lost key.
 * Rotated 30 Nov 2026 to the unified (coin-60) agent below: the
 * legacy key cannot sign EVM txs for its own account, so it could
 * never anchor through its own scoped window (EVIDENCE.md §13). */
export const AGENT_ADDRESS = "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l";

/** Message types the chain refuses inside an authz MsgExec (see README scope table).
 * The agent never attempts these; they are listed so the explainer can name them. */
export const REFUSED_VIA_AUTHZ: readonly string[] = [
  MSG_CLOSE_EVM_WINDOW,
  MSG_CLEAR_EVM_DELEGATION,
  MSG_REVOKE_AUTHENTICATOR,
  "/qorechain.pqc.v1.MsgOpenEVMWindow",
  "/qorechain.pqc.v1.MsgAuthorizeEVMDelegation",
  "/qorechain.abstractaccount.v1.MsgCreateAbstractAccount",
  "/qorechain.abstractaccount.v1.MsgRegisterAuthenticator",
  "/qorechain.abstractaccount.v1.MsgUpdateSpendingRules",
  "/qorechain.stakingtier.v1.MsgUnlockEarly",
  MSG_GRANT,
];

/** Default agent key file: the unified (coin-60) production key when it
 * exists, else the legacy native key. Same resolution as the MCP server
 * (packages/mcp-server/src/config.ts). 30 Nov 2026: the old hard-coded
 * default "data/keys/agent.json" pointed at the RETIRED agent after the
 * rotation to qor10f54…, so any CLI run without CLAWBACK_AGENT_KEY
 * silently ran as the retired agent — the 07:32 UTC mis-keyed scan
 * (EVIDENCE.md §16) that mis-decided the new agent's own grants. An
 * explicit CLAWBACK_AGENT_KEY always wins.
 */
export function defaultAgentKeyPath(dataDir: string): string {
  const unified = path.join(dataDir, "keys", "agent-unified.json");
  if (existsSync(unified)) return unified;
  return path.join(dataDir, "keys", "agent.json");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): WatcherConfig {
  const allowlist = (env.CLAWBACK_ALLOWLIST ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const dataDir = env.CLAWBACK_DATA_DIR ?? "data";
  return {
    rest: (env.CLAWBACK_REST ?? REST_DEFAULT).replace(/\/$/, ""),
    owner: (env.CLAWBACK_OWNER ?? "").trim(),
    allowlist,
    limitUqor: BigInt(env.CLAWBACK_LIMIT_UQOR ?? "1000000"),
    flagBudget: Number(env.CLAWBACK_FLAG_BUDGET ?? "10"),
    pollSeconds: Number(env.CLAWBACK_POLL_SECONDS ?? "15"),
    llmEndpoint: env.CLAWBACK_LLM_ENDPOINT?.trim() || undefined,
    llmApiKey: env.CLAWBACK_LLM_API_KEY?.trim() || undefined,
    agentKeyPath: env.CLAWBACK_AGENT_KEY ?? defaultAgentKeyPath(dataDir),
    dataDir,
    evmRpc: (env.CLAWBACK_EVM_RPC ?? EVM_RPC_DEFAULT).replace(/\/$/, ""),
    decisionLog: (env.CLAWBACK_DECISION_LOG ?? DECISION_LOG_DEFAULT).trim(),
    sealRecipient: env.CLAWBACK_SEAL_RECIPIENT?.trim() || undefined,
    labStrangerKeyPath: env.CLAWBACK_LAB_STRANGER_KEY?.trim() || undefined,
    watcherMode: (env.CLAWBACK_WATCHER_MODE ?? "local").trim() || "local",
  };
}

export function formatQor(uqor: bigint): string {
  const whole = uqor / 1_000_000n;
  const frac = uqor % 1_000_000n;
  if (frac === 0n) return `${whole} QOR`;
  return `${whole}.${frac.toString().padStart(6, "0").replace(/0+$/, "")} QOR`;
}
