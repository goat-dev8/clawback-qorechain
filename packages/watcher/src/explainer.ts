/**
 * Explainer: deterministic rules FIRST, then a plain-English summary.
 *
 * No LLM API key is available, so the explainer is rules + templates by
 * default. An optional LLM hook (CLAWBACK_LLM_ENDPOINT) may rewrite the
 * summary; the rules still decide, the LLM output is text only, and the
 * prompt + output are kept in the decision log. The LLM never signs anything.
 */

import type { WatcherConfig } from "./config.js";
import { formatQor } from "./config.js";
import {
  evaluateGrant,
  type GrantView,
  type RuleEvaluation,
} from "./rules.js";

export interface Explanation {
  evaluation: RuleEvaluation;
  /** Deterministic template text — always present, even without an LLM. */
  summary: string;
  /** Optional LLM rewrite of the summary (null when no LLM is configured). */
  llmText: string | null;
  /** Prompt sent to the LLM (null when no LLM call was made). */
  llmPrompt: string | null;
}

export function buildPrompt(grant: GrantView, ev: RuleEvaluation): string {
  const lines = [
    "You explain a blockchain permission grant to a non-technical wallet owner in plain English.",
    "Do not invent facts. Use only the grant details below. Keep it under 80 words.",
    `Grant: ${grant.kind} from ${grant.granter} to ${grant.grantee}.`,
    `Permission: ${grant.msgTypeUrl} (${grant.authorizationType}).`,
  ];
  if (grant.spendLimit?.length) {
    lines.push(
      `Spend limit: ${grant.spendLimit.map((l) => `${l.amount} ${l.denom}`).join(", ")}.`,
    );
  }
  if (grant.expiration) lines.push(`Expires: ${grant.expiration}.`);
  if (grant.aiFlagged) lines.push("The chain AI module flagged a transaction touching this grant.");
  lines.push(`Rules hit: ${ev.rulesHit.map((h) => h.id).join(", ") || "none"}.`);
  lines.push(`Decision: ${ev.decision}.`);
  lines.push("Explain what this grant lets the grantee do and why the decision was made.");
  return lines.join("\n");
}

export function templateSummary(grant: GrantView, ev: RuleEvaluation): string {
  const who = grant.grantee;
  const what =
    grant.kind === "feegrant"
      ? "pay transaction fees from your account"
      : grant.msgTypeUrl === "/cosmos.bank.v1beta1.MsgSend"
        ? "send tokens from your account"
        : grant.msgTypeUrl === "/cosmos.authz.v1beta1.MsgExec"
          ? "execute messages as you"
          : `use the permission ${grant.msgTypeUrl} as you`;
  const limit = grant.spendLimit?.length
    ? ` The limit on it is ${grant.spendLimit
        .map((l) => (l.denom === "uqor" ? formatQor(BigInt(l.amount)) : `${l.amount} ${l.denom}`))
        .join(", ")}.`
    : "";
  const expiry = grant.expiration ? ` It expires on ${grant.expiration}.` : "";

  if (ev.decision === "revoke") {
    return (
      `This grant lets ${who} ${what}.${limit}${expiry} ` +
      `You did not put ${who} on your allow-list, and ${ev.reasons.join(" ")} ` +
      `Clawback will revoke it, so ${who} can no longer use this permission. ` +
      `Revoking takes away a permission; it never moves your tokens.`
    );
  }
  if (ev.decision === "review") {
    if (ev.rulesHit.some((h) => h.id === "R-FEEGRANT-SUSPENDED")) {
      return (
        `This grant lets ${who} ${what}.${limit}${expiry} ` +
        `Feegrant revokes are not re-enabled yet — probe D passed 29 Nov 2026, but the code re-enablement is pending, so Clawback will not revoke this allowance on its own. ` +
        `It is shown read-only — please review it yourself.`
      );
    }
    if (ev.rulesHit.some((h) => h.id === "R-AGENT-GRANT")) {
      return (
        `This grant lets ${who} ${what}.${limit}${expiry} ` +
        `This is the agent's own install grant, pre-allow-listed so the agent can keep working, ` +
        `but the chain's AI module flagged a transaction touching it. Clawback will not revoke its own authorisation on its own — please review it yourself.`
      );
    }
    return (
      `This grant lets ${who} ${what}.${limit}${expiry} ` +
      `${who} is on your allow-list, so Clawback will not revoke it on its own, ` +
      `but the chain's AI module flagged a transaction touching it. Please review it yourself.`
    );
  }
  return (
    `This grant lets ${who} ${what}.${limit}${expiry} ` +
    `It looks fine — ${ev.reasons.join(" ") || "nothing about it trips the safety rules."} ` +
    `Clawback is leaving it alone.`
  );
}

export async function explainGrant(
  grant: GrantView,
  cfg: WatcherConfig,
  fetchFn: typeof fetch = fetch,
  /** Address of the agent account this watcher runs as (from its
   * connected key). Passed through to the rules engine so the agent's
   * own install grant is pre-allow-listed (R-AGENT-GRANT, C-1).
   * Undefined = the engine falls back to the production agent. */
  agentAddress?: string,
): Promise<Explanation> {
  const ev = evaluateGrant(grant, {
    allowlist: cfg.allowlist,
    limitUqor: cfg.limitUqor,
    agentAddress,
  });
  const summary = templateSummary(grant, ev);

  if (!cfg.llmEndpoint) {
    return { evaluation: ev, summary, llmText: null, llmPrompt: null };
  }

  const prompt = buildPrompt(grant, ev);
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (cfg.llmApiKey) headers.authorization = `Bearer ${cfg.llmApiKey}`;
    const res = await fetchFn(cfg.llmEndpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ prompt }),
    });
    if (!res.ok) {
      return { evaluation: ev, summary, llmText: null, llmPrompt: prompt };
    }
    const data = (await res.json()) as { text?: string; output?: string };
    const text = (data.text ?? data.output ?? "").toString().trim();
    return { evaluation: ev, summary, llmText: text || null, llmPrompt: prompt };
  } catch {
    // LLM failure never blocks a decision: the template summary stands.
    return { evaluation: ev, summary, llmText: null, llmPrompt: prompt };
  }
}

/** Read-only explanation for things the agent CANNOT act on (EVM windows,
 * EIP-7702 delegations, authenticators). The agent explains and points at the
 * owner; it never claims it can revoke these. */
export function explainUnrevocable(kind: string, detail: string): string {
  return (
    `${kind}: ${detail} ` +
    `Clawback cannot revoke this — the chain refuses these message types inside ` +
    `an agent's authorization, so only your own signature can change it. ` +
    `Open your wallet and remove it yourself; Clawback is flagging it here so you see it.`
  );
}
