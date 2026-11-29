/**
 * Proposal B (compliance audit § Clawback gap proposals, 30 Nov 2026):
 * owner-side smart-account spending rules.
 *
 * The agent CANNOT set spending rules itself: MsgUpdateSpendingRules is
 * in REFUSED_VIA_AUTHZ (config.ts) — the chain refuses it inside an
 * authz MsgExec, so the agent cannot set rules on the owner's behalf.
 * The honest shape is an OWNER-side step: the owner signs
 * MsgUpdateSpendingRules for their own abstract account, and the agent
 * then operates under rules the owner set. This module builds that
 * message (SDK composer, which runs validateSpendingRules first) and
 * the CLI prints it or submits it with an owner key file.
 *
 * CODE + DOCS ONLY: this module is never executed live by the ops
 * agent — submitting it changes the deployer's account limits, so it
 * is ready-but-unexecuted until the owner decides (docs/SPENDING_RULES.md).
 *
 * PREREQUISITE (verified live 30 Nov 2026): the owner needs an
 * abstract account first. `GET /qorechain/abstractaccount/v1/accounts/`
 * returns "not found" for the deployer qor1h8zf7… AND for the agent
 * qor12gcm3… — neither has one. The owner must first submit
 * MsgCreateAbstractAccount (SDK `msg.abstractaccount.createAbstractAccount`),
 * then this step. Until then the chain would refuse this message.
 *
 * Proposed defaults ("clawback-default", one rule):
 *   per-tx 1 QOR, daily 5 QOR, denoms [uqor] only, enabled, and the
 *   only allowed EVM call is DecisionLog anchor() — so a rule-bound
 *   key can anchor decisions and move at most 1 QOR per execution.
 *   The owner edits these before submitting; the values are defaults,
 *   not the agent's choice. MsgUpdateSpendingRules REPLACES the
 *   account's rules wholesale, so the printed message always carries
 *   the FULL intended rule set.
 */

import { msg, validateSpendingRules, type SpendingRuleInput } from "@qorechain/sdk";
import type { EncodeObject } from "@cosmjs/proto-signing";

export const SPENDING_RULES_TYPE_URL = "/qorechain.abstractaccount.v1.MsgUpdateSpendingRules";

/** Proposed default rule set for the owner's abstract account. */
export function clawbackDefaultRules(decisionLog: string): SpendingRuleInput[] {
  return [
    {
      id: "clawback-default",
      dailyLimit: "5000000", // 5 QOR per UTC day, per denom
      perTxLimit: "1000000", // 1 QOR per authorised execution
      allowedDenoms: ["uqor"],
      enabled: true,
      allowedEvmCalls: [decisionLog], // DecisionLog anchor() only
      denomLimits: [],
    },
  ];
}

/**
 * Build the owner-signed MsgUpdateSpendingRules message. Runs the
 * SDK's own validation first (an enabled rule that bounds nothing is
 * refused here, before anything is signed).
 */
export function buildUpdateSpendingRules(
  owner: string,
  accountAddress: string,
  rules: SpendingRuleInput[],
): EncodeObject {
  validateSpendingRules(rules);
  // The composer takes string limits only; normalise (defaults are strings).
  const normalised = rules.map((r) => ({
    ...r,
    dailyLimit: r.dailyLimit === undefined ? undefined : String(r.dailyLimit),
    perTxLimit: r.perTxLimit === undefined ? undefined : String(r.perTxLimit),
  }));
  return msg.abstractaccount.updateSpendingRules({ owner, accountAddress, rules: normalised });
}

/** One-line human summary of a rule set, for the CLI and docs. */
export function describeSpendingRules(rules: SpendingRuleInput[]): string {
  return rules
    .map(
      (r) =>
        `${r.id ?? "(no id)"}: per-tx ${r.perTxLimit ?? "—"} / daily ${r.dailyLimit ?? "—"} ` +
        `denoms [${(r.allowedDenoms ?? []).join(", ") || "any"}] ` +
        `evm-calls [${(r.allowedEvmCalls ?? []).join(", ") || "none"}] ` +
        `${r.enabled ? "enabled" : "DISABLED"}`,
    )
    .join("\n");
}
