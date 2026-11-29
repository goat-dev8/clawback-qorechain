/**
 * Clawback rules engine (deterministic, no LLM).
 * Decides keep / revoke for a newly seen authz grant or feegrant.
 * The LLM only ever writes the plain-English summary; it never signs
 * and never changes this decision.
 */

import { AGENT_ADDRESS } from './agent';

export type GrantKind = 'authz' | 'feegrant';

export interface GrantInput {
  kind: GrantKind;
  grantee: string;
  /** msg type URL for authz grants, e.g. /cosmos.bank.v1beta1.MsgSend */
  msgTypeUrl?: string;
  /** spend limit in uqor (smallest unit), if the grant carries one */
  limitUqor?: number | null;
  /** grant expiry, ISO date string */
  expiration?: string | null;
  /** grant age in seconds */
  ageSeconds?: number;
}

export interface OwnerPolicy {
  /** addresses the owner explicitly trusts */
  allowList: string[];
  /** revoke any single grant whose limit exceeds this (uqor) */
  largeLimitUqor: number;
}

export type Decision = 'keep' | 'revoke' | 'hold';

/**
 * 'hold' is the human-review state for a feegrant to an allow-listed
 * grantee: the watcher never auto-revokes a trusted party's fee
 * allowance. Since the W-1 re-enablement (29 Nov 2026) every other
 * feegrant follows the same rules as an authz grant — unknown grantee
 * or a limit above the cap is a revoke candidate, and the watcher
 * submits MsgExec{MsgRevokeAllowance} itself. Before W-1 every
 * feegrant was held read-only (probe D had passed, code re-enablement
 * pending); that suspension is lifted.
 */

export interface RuleHit {
  rule: string;
  reason: string;
}

export interface RuleOutcome {
  decision: Decision;
  hits: RuleHit[];
}

export const DEFAULT_POLICY: OwnerPolicy = {
  allowList: [],
  largeLimitUqor: 100_000_000, // 100 QOR in uqor
};

const REVOKE_MSG = '/cosmos.authz.v1beta1.MsgRevoke';
const REVOKE_ALLOWANCE_MSG = '/cosmos.feegrant.v1beta1.MsgRevokeAllowance';

/**
 * The message types that make up the agent's own authority: revoke an
 * authz grant (MsgRevoke) and revoke a feegrant allowance
 * (MsgRevokeAllowance). The owner grants the agent the first at
 * install; the second is the team's earlier install, still live on
 * chain. Both are the agent's OWN authority — never a revoke target.
 */
const AGENT_OWN_MSGS: readonly string[] = [REVOKE_MSG, REVOKE_ALLOWANCE_MSG];

/** The message types the agent itself is authorised for: revoke an
 * authz grant (MsgRevoke) and revoke a feegrant allowance
 * (MsgRevokeAllowance — re-enabled 29 Nov 2026, W-1). */
export function isAgentRevocable(msgTypeUrl: string | undefined): boolean {
  return msgTypeUrl === REVOKE_MSG || msgTypeUrl === REVOKE_ALLOWANCE_MSG;
}

/**
 * The agent's OWN install grant: a GenericAuthorization for MsgRevoke
 * (or MsgRevokeAllowance) granted TO the agent (lib/agent.ts) so it
 * can revoke for the owner. It is pre-allow-listed by the engine, not
 * by the owner: if the rules flagged it as unknown-grantee, an agent
 * following its own verdicts would revoke its own authorisation and
 * stop working (C-1, found in real-wallet test loop 1, 29 Nov 2026 —
 * the live dashboard showed "Verdict: Revoke — unknown-grantee" on
 * the agent's own grant). The exemption is narrow on purpose: grantee
 * must be the agent AND the message must be one of the agent's own
 * authority types (MsgRevoke / MsgRevokeAllowance). A grant to the
 * agent for anything else (e.g. MsgSend) is NOT exempt. Expiry still
 * beats the exemption (see decideGrant): a dead agent grant revokes
 * as cleanup, and the owner can always remove it deliberately with
 * Pause. Note the agent holds TWO such grants live from the
 * live-unblock owner — MsgRevoke (exp 2026-12-06T16:05:28Z) and
 * MsgRevokeAllowance (exp 2026-12-06T16:05:32Z) — both are exempt.
 * (The superseded agent's grants, exp 2026-12-06T09:21:16Z /
 * 2026-12-06T03:03:36Z, were the ones in the original C-1 finding.)
 */
export function isAgentOwnGrant(grant: GrantInput): boolean {
  return (
    grant.grantee.trim().toLowerCase() === AGENT_ADDRESS.toLowerCase() &&
    grant.msgTypeUrl !== undefined &&
    AGENT_OWN_MSGS.includes(grant.msgTypeUrl)
  );
}

export function decideGrant(grant: GrantInput, policy: OwnerPolicy, now = new Date()): RuleOutcome {
  if (grant.expiration && new Date(grant.expiration).getTime() <= now.getTime()) {
    return {
      decision: 'revoke',
      hits: [{ rule: 'expired-grant', reason: 'Grant has expired; it can be revoked to keep the list clean.' }],
    };
  }

  // C-1: the agent's own install grant is pre-allow-listed — it is
  // never a revoke candidate while it is live (see isAgentOwnGrant).
  // This check sits AFTER the expiry return above, so an expired
  // agent grant still revokes as cleanup.
  if (isAgentOwnGrant(grant)) {
    return {
      decision: 'keep',
      hits: [
        {
          rule: 'agent-own-grant',
          reason: `This is one of the agent's own install grants — the revoke-only authority you gave the agent (${AGENT_ADDRESS}) so it can revoke for you. It is pre-allow-listed: revoking it would stop the agent. Use Pause to remove it deliberately.`,
        },
      ],
    };
  }

  // W-1 (29 Nov 2026): feegrants are revoke candidates on the same
  // conditions as authz grants (unknown grantee / large limit, below)
  // — except an allow-listed grantee's allowance still goes to human
  // review ('hold'), never auto-revoke.
  if (grant.kind === 'feegrant' && policy.allowList.includes(grant.grantee)) {
    return {
      decision: 'hold',
      hits: [
        {
          rule: 'feegrant-allowlisted',
          reason: `Grantee ${grant.grantee} is on the owner's allow-list, so this fee allowance goes to human review instead of auto-revoke.`,
        },
      ],
    };
  }

  const hits: RuleHit[] = [];

  if (!policy.allowList.includes(grant.grantee)) {
    hits.push({
      rule: 'unknown-grantee',
      reason: `Grantee ${grant.grantee} is not on the owner's allow-list.`,
    });
  }

  if (grant.limitUqor != null && grant.limitUqor > policy.largeLimitUqor) {
    hits.push({
      rule: 'large-limit',
      reason: `Limit ${grant.limitUqor} uqor exceeds the owner's cap of ${policy.largeLimitUqor} uqor.`,
    });
  }

  if (grant.kind === 'authz' && grant.msgTypeUrl === '/cosmos.bank.v1beta1.MsgSend' && !policy.allowList.includes(grant.grantee)) {
    hits.push({
      rule: 'send-to-unknown',
      reason: 'A send authorisation to an unknown address is a revoke candidate.',
    });
  }

  return { decision: hits.length > 0 ? 'revoke' : 'keep', hits };
}

/** Plain-English summary of a decision (deterministic; the LLM rewords this, never replaces it). */
export function explainDecision(grant: GrantInput, outcome: RuleOutcome): string {
  if (outcome.decision === 'hold') {
    return `On hold: ${grant.kind} grant to ${grant.grantee} is allow-listed, so it goes to human review instead of auto-revoke.`;
  }
  if (outcome.decision === 'keep') {
    if (outcome.hits.some((h) => h.rule === 'agent-own-grant')) {
      return `Kept: this is the agent's own install grant — pre-allow-listed so the agent can keep revoking for you. Revoking it would stop the agent; use Pause to remove it deliberately.`;
    }
    return `Kept: ${grant.kind} grant to ${grant.grantee} matches the owner's policy.`;
  }
  const rules = outcome.hits.map((h) => h.rule).join(', ');
  return `Revoked: ${grant.kind} grant to ${grant.grantee} hit rule(s): ${rules}.`;
}
