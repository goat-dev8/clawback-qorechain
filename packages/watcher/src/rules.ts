/**
 * Deterministic rules engine — the FIRST and deciding layer of the explainer.
 *
 * Rule table (same table the plan specifies: allow-list, limit threshold,
 * grant age, expiry). The rules decide; the LLM (if configured) only writes
 * the plain-English summary and never signs anything.
 *
 * Decisions:
 * - "keep"    — grant looks fine, leave it alone.
 * - "revoke"  — revoke candidate; the agent submits MsgExec{MsgRevoke}.
 * - "review"  — needs a human (allow-listed grantee with an AI flag). The agent
 *               logs it and does NOT auto-revoke an allow-listed grant.
 */

import { AGENT_ADDRESS, formatQor, MSG_EXEC, MSG_REVOKE, MSG_REVOKE_ALLOWANCE, MSG_SEND } from "./config.js";

export interface SpendLimit {
  denom: string;
  amount: string;
}

export interface GrantView {
  kind: "authz" | "feegrant";
  granter: string;
  grantee: string;
  /** e.g. /cosmos.bank.v1beta1.MsgSend or /cosmos.authz.v1beta1.MsgRevoke */
  msgTypeUrl: string;
  /** e.g. /cosmos.authz.v1beta1.GenericAuthorization, /cosmos.bank.v1beta1.SendAuthorization */
  authorizationType: string;
  spendLimit?: SpendLimit[];
  /** RFC3339 expiration, if the grant has one. */
  expiration?: string;
  /** RFC3339 time the grant was first seen by the watcher (grant age rule). */
  firstSeen?: string;
  /** Chain AI flag on a tx that touched this grant, if any. */
  aiFlagged?: boolean;
  raw?: unknown;
}

export type Decision = "keep" | "revoke" | "review";

export interface RuleHit {
  id: string;
  summary: string;
}

export interface RuleEvaluation {
  decision: Decision;
  rulesHit: RuleHit[];
  reasons: string[];
  /** 0-100, informational only; the decision comes from the rule hits, not the score. */
  riskScore: number;
}

export interface RuleContext {
  allowlist: string[];
  limitUqor: bigint;
  /** "now" for the age/expiry rules — injectable for tests. */
  now?: Date;
  /** Revoke grants first seen longer ago than this (ms). Undefined = rule off. */
  maxAgeMs?: number;
  /**
   * Address of the agent account this watcher runs as (from its
   * connected key). The agent's OWN install grant — GenericAuthorization
   * for MsgRevoke granted TO this address — is pre-allow-listed (see
   * isAgentOwnGrant). Undefined = fall back to the production agent
   * address (AGENT_ADDRESS): read-only verdicts still show the
   * installed agent's grant as kept.
   */
  agentAddress?: string;
}

/**
 * The agent's OWN install grant: GenericAuthorization for MsgRevoke
 * (or MsgRevokeAllowance) granted TO the agent so it can revoke for
 * the owner. Pre-allow-listed by the engine, not by the owner: if the
 * rules flagged it as unknown-grantee, the agent would revoke its own
 * authorisation and stop working (C-1, found in real-wallet test loop
 * 1, 29 Nov 2026 — the live dashboard showed "Verdict: Revoke —
 * unknown-grantee" on the agent's own grant). The exemption is narrow:
 * grantee must be the agent AND the message must be one of the
 * agent's own authority types (MsgRevoke / MsgRevokeAllowance). A
 * grant to the agent for anything else (e.g. MsgSend) is NOT exempt.
 * Expiry still beats the exemption: a dead agent grant revokes as
 * cleanup, and the owner can always remove it deliberately with Pause.
 * Note the agent holds TWO such grants live from the live-unblock
 * owner — MsgRevoke (exp 2026-12-06T16:05:28Z) and MsgRevokeAllowance (exp
 * 2026-12-06T16:05:32Z) — both are exempt. The second one matters:
 * the authz grants endpoint returns it as an authz row, so without
 * this the watcher would submit MsgExec{MsgRevoke} against its own
 * feegrant authority.
 *
 * The exemption matches the CONNECTED agent's address OR the
 * production agent address (AGENT_ADDRESS). 30 Nov 2026, 07:32 UTC:
 * a local scan ran with the DEFAULT key file — the RETIRED agent
 * (qor12gcm3…) — because CLAWBACK_AGENT_KEY was unset, so the
 * connected address was stale while the production agent had already
 * rotated to qor10f54…. The engine then saw the new agent's own
 * install grants as unknown grantees (R-UNKNOWN → "revoke") and
 * tried to revoke them; every attempt failed in simulation because
 * the retired agent holds no deployer grants, so nothing landed on
 * chain — but only by luck of that missing authority. Had the stale
 * identity held any MsgRevoke grant from the owner, the watcher
 * would have revoked the production agent's own authority live. The
 * production address is therefore exempt in its own right: which key
 * happens to be connected decides who SIGNS revokes, never whether
 * the production agent's install grants are protected.
 */
export function isAgentOwnGrant(grant: GrantView, agentAddress?: string): boolean {
  const grantee = grant.grantee.trim().toLowerCase();
  const connected = agentAddress?.trim().toLowerCase();
  const production = AGENT_ADDRESS.trim().toLowerCase();
  return (
    (grantee === connected || grantee === production) &&
    (grant.msgTypeUrl === MSG_REVOKE || grant.msgTypeUrl === MSG_REVOKE_ALLOWANCE)
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function isAllowlisted(grantee: string, allowlist: string[]): boolean {
  const norm = grantee.trim().toLowerCase();
  return allowlist.some((a) => a.trim().toLowerCase() === norm);
}

export function maxLimitUqor(limits?: SpendLimit[]): bigint | null {
  if (!limits) return null;
  let max: bigint | null = null;
  for (const l of limits) {
    if (l.denom !== "uqor") continue;
    try {
      const v = BigInt(l.amount);
      if (max === null || v > max) max = v;
    } catch {
      // Non-numeric amount: ignore for the threshold rule, note in reasons.
    }
  }
  return max;
}

export function evaluateGrant(grant: GrantView, ctx: RuleContext): RuleEvaluation {
  const now = ctx.now ?? new Date();
  const hits: RuleHit[] = [];
  const reasons: string[] = [];
  let risk = 0;

  const agentOwn = isAgentOwnGrant(grant, ctx.agentAddress);
  const allowlisted = isAllowlisted(grant.grantee, ctx.allowlist) || agentOwn;

  // R-AGENT-GRANT — the agent's own install grant. Pre-allow-listed
  // (C-1): the agent must never revoke its own authorisation. It is
  // treated as allow-listed from here on, so expiry still revokes it
  // as cleanup and an AI flag still escalates it to human review —
  // exactly like an owner-trusted grant.
  if (agentOwn) {
    hits.push({
      id: "R-AGENT-GRANT",
      summary: `Grantee ${grant.grantee} is the agent itself (install grant for ${grant.msgTypeUrl}); pre-allow-listed so the agent can keep revoking for the owner.`,
    });
    reasons.push(
      "This is the agent's own install grant, so it is pre-allow-listed: revoking it would stop the agent. Use Pause to remove it deliberately.",
    );
  } else if (allowlisted) {
    // R-ALLOWLIST — explicit owner trust. Wins over every rule except an AI flag,
    // which escalates an allow-listed grant to human review instead of auto-revoke.
    hits.push({
      id: "R-ALLOWLIST",
      summary: `Grantee ${grant.grantee} is on the owner's allow-list.`,
    });
    reasons.push("The grantee is on the owner's allow-list, so the grant is trusted.");
  }

  // R-UNKNOWN — grantee the owner never allow-listed.
  if (!allowlisted) {
    hits.push({
      id: "R-UNKNOWN",
      summary: `Grantee ${grant.grantee} is not on the owner's allow-list.`,
    });
    reasons.push("The grantee is not on the owner's allow-list.");
    risk += 40;
  }

  // R-LARGE-LIMIT — spend limit above the owner's threshold.
  const max = maxLimitUqor(grant.spendLimit);
  if (max !== null && max > ctx.limitUqor) {
    hits.push({
      id: "R-LARGE-LIMIT",
      summary: `Spend limit ${formatQor(max)} exceeds the ${formatQor(ctx.limitUqor)} threshold.`,
    });
    reasons.push(
      `The grant allows spending up to ${formatQor(max)}, above the owner's ${formatQor(ctx.limitUqor)} threshold.`,
    );
    risk += 30;
  }

  // R-GENERIC-SEND — a GenericAuthorization for MsgSend has no spend cap at all.
  if (
    grant.authorizationType.endsWith("GenericAuthorization") &&
    grant.msgTypeUrl === MSG_SEND
  ) {
    hits.push({
      id: "R-GENERIC-SEND",
      summary: "GenericAuthorization for MsgSend: the grantee may send without a spend cap.",
    });
    reasons.push("The authorization is a generic send permission with no spend cap.");
    risk += 30;
  }

  // R-GENERIC-EXEC — a GenericAuthorization for MsgExec lets the grantee act
  // as the owner through authz for any nested message the chain allows.
  if (
    grant.authorizationType.endsWith("GenericAuthorization") &&
    grant.msgTypeUrl === MSG_EXEC
  ) {
    hits.push({
      id: "R-GENERIC-EXEC",
      summary: "GenericAuthorization for MsgExec: the grantee may execute messages as the owner.",
    });
    reasons.push("The authorization lets the grantee execute messages as the owner.");
    risk += 30;
  }

  // R-FEEGRANT-LARGE — a feegrant allowance above the threshold. It is
  // recorded alongside R-UNKNOWN (any non-allow-listed grantee already
  // trips that rule), so it documents the size of the allowance rather
  // than driving the decision on its own.
  if (grant.kind === "feegrant" && max !== null && max > ctx.limitUqor) {
    hits.push({
      id: "R-FEEGRANT-LARGE",
      summary: `Feegrant allowance ${formatQor(max)} exceeds the ${formatQor(ctx.limitUqor)} threshold.`,
    });
    reasons.push(
      `The fee allowance covers up to ${formatQor(max)} in fees, above the owner's threshold.`,
    );
    risk += 20;
  }

  // R-FEEGRANT-LARGE is recorded above. The old R-FEEGRANT-SUSPENDED
  // rule (always "review", never revoke) was REMOVED 29 Nov 2026 (W-1):
  // probe D passed that morning and the raw agent-side revoke was proven
  // twice, so feegrants are now revoke candidates on the same conditions
  // as authz grants (see the decision block below). An allow-listed
  // grantee's allowance still goes to human review, never auto-revoke.

  // R-AI-FLAGGED — the chain's own AI module flagged a tx touching this grant.
  // The flag is aggregate chain output, not proof of wrongdoing; it escalates.
  if (grant.aiFlagged) {
    hits.push({
      id: "R-AI-FLAGGED",
      summary: "The chain AI module flagged a transaction touching this grant.",
    });
    reasons.push("The chain's AI module flagged a transaction touching this grant.");
    risk += 25;
  }

  // R-EXPIRED — expiry at or before now. A dead grant is revoked as cleanup;
  // expiry beats the allow-list (trust in a grantee does not resurrect a dead
  // grant). On chain the grant still sits in state until revoked, so the
  // revoke is a real state change, not a no-op.
  let expired = false;
  if (grant.expiration) {
    const exp = new Date(grant.expiration).getTime();
    if (!Number.isNaN(exp) && exp <= now.getTime()) {
      expired = true;
      hits.push({
        id: "R-EXPIRED",
        summary: `Grant expired at ${grant.expiration}; it can no longer be used.`,
      });
      reasons.push("The grant already expired, so it is revoked as cleanup.");
      risk += 20;
    }
  }

  // R-EXPIRING — expiry within 24h. Informational only: the grant dies on its own.
  if (grant.expiration && !expired) {
    const exp = new Date(grant.expiration).getTime();
    if (!Number.isNaN(exp) && exp - now.getTime() < DAY_MS && exp > now.getTime()) {
      hits.push({
        id: "R-EXPIRING",
        summary: "Grant expires within 24 hours; it will lapse on its own.",
      });
      reasons.push("The grant expires within 24 hours, so it will lapse on its own.");
    }
  }

  // R-STALE — first seen longer ago than ctx.maxAgeMs (rule off when unset).
  // Age alone never beats the allow-list: a trusted grantee's old grant is
  // kept. For an unknown grantee it is one more reason to revoke.
  let stale = false;
  if (grant.firstSeen && ctx.maxAgeMs !== undefined) {
    const seen = new Date(grant.firstSeen).getTime();
    if (!Number.isNaN(seen) && now.getTime() - seen > ctx.maxAgeMs) {
      stale = true;
      hits.push({
        id: "R-STALE",
        summary: `Grant first seen ${grant.firstSeen}, older than the ${Math.round(ctx.maxAgeMs / DAY_MS)}-day age limit.`,
      });
      reasons.push("The grant is older than the age limit, so it is re-checked as a revoke candidate.");
      risk += 15;
    }
  }

  // R-NEW-GRANT — first seen less than 10 minutes ago. Informational: new grants
  // to unknown grantees deserve a fast look, which R-UNKNOWN already triggers.
  if (grant.firstSeen) {
    const seen = new Date(grant.firstSeen).getTime();
    if (!Number.isNaN(seen) && now.getTime() - seen < 10 * 60 * 1000) {
      hits.push({
        id: "R-NEW-GRANT",
        summary: "Grant first seen less than 10 minutes ago.",
      });
      reasons.push("This grant appeared less than 10 minutes ago.");
      risk += 5;
    }
  }

  const candidate = hits.some((h) =>
    ["R-UNKNOWN", "R-LARGE-LIMIT", "R-GENERIC-SEND", "R-GENERIC-EXEC", "R-AI-FLAGGED", "R-EXPIRED", "R-STALE"].includes(h.id),
  );

  let decision: Decision;
  if (grant.kind === "feegrant") {
    // W-1 re-enablement (29 Nov 2026): a feegrant follows the same
    // revoke conditions as an authz grant — unknown grantee or large
    // limit (both in `candidate`) — EXCEPT an allow-listed grantee's
    // allowance still goes to human review instead of auto-revoke.
    // Expiry still beats the allow-list: a dead allowance is cleanup.
    if (allowlisted && expired) {
      decision = "revoke";
    } else if (allowlisted) {
      decision = "review";
    } else if (candidate) {
      decision = "revoke";
    } else {
      decision = "keep";
    }
  } else if (allowlisted && grant.aiFlagged) {
    // Never auto-revoke an allow-listed grant; a human decides.
    decision = "review";
  } else if (allowlisted && expired) {
    // Expiry beats the allow-list: a dead grant is cleanup, not a trust call.
    decision = "revoke";
  } else if (allowlisted) {
    decision = "keep";
  } else if (candidate) {
    decision = "revoke";
  } else {
    decision = "keep";
  }

  return { decision, rulesHit: hits, reasons, riskScore: Math.min(100, risk) };
}

/** The message type the agent revokes with for a given grant.
 * Feegrants revoke with MsgRevokeAllowance (re-enabled 29 Nov 2026,
 * W-1 — the watcher submits it via agentRevokeFeegrant). */
export function revokeMsgTypeUrl(grant: GrantView): string {
  return grant.kind === "feegrant" ? MSG_REVOKE_ALLOWANCE : "/cosmos.authz.v1beta1.MsgRevoke";
}
