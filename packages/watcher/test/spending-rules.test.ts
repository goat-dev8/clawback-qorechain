/**
 * Proposal B unit tests: owner-side MsgUpdateSpendingRules message.
 * Pure composer checks only — nothing is signed or broadcast here.
 */
import { describe, expect, it } from "vitest";
import {
  SPENDING_RULES_TYPE_URL,
  buildUpdateSpendingRules,
  clawbackDefaultRules,
  describeSpendingRules,
} from "../src/spending-rules.js";
import { DECISION_LOG_DEFAULT } from "../src/config.js";

const OWNER = "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz";

describe("default spending rules", () => {
  it("propose one enabled rule that actually bounds something", () => {
    const rules = clawbackDefaultRules(DECISION_LOG_DEFAULT);
    expect(rules).toHaveLength(1);
    const [r] = rules;
    expect(r.id).toBe("clawback-default");
    expect(r.enabled).toBe(true);
    expect(r.perTxLimit).toBe("1000000"); // 1 QOR
    expect(r.dailyLimit).toBe("5000000"); // 5 QOR
    expect(r.allowedDenoms).toEqual(["uqor"]);
    expect(r.allowedEvmCalls).toEqual([DECISION_LOG_DEFAULT]);
  });

  it("describe the rule in plain words", () => {
    const text = describeSpendingRules(clawbackDefaultRules(DECISION_LOG_DEFAULT));
    expect(text).toContain("clawback-default");
    expect(text).toContain("1000000");
    expect(text).toContain("5000000");
    expect(text).toContain("uqor");
    expect(text).toContain("enabled");
  });
});

describe("updateSpendingRules message", () => {
  it("builds the right typeUrl with owner + account + rules", () => {
    const rules = clawbackDefaultRules(DECISION_LOG_DEFAULT);
    const message = buildUpdateSpendingRules(OWNER, OWNER, rules);
    expect(message.typeUrl).toBe(SPENDING_RULES_TYPE_URL);
    const value = message.value as { owner: string; accountAddress: string; rules: unknown[] };
    expect(value.owner).toBe(OWNER);
    expect(value.accountAddress).toBe(OWNER);
    expect(value.rules).toHaveLength(1);
  });

  it("refuses an enabled rule that bounds nothing (SDK validation)", () => {
    expect(() =>
      buildUpdateSpendingRules(OWNER, OWNER, [
        { id: "empty", enabled: true, allowedDenoms: [], allowedEvmCalls: [], denomLimits: [] },
      ]),
    ).toThrow();
  });
});
