import { describe, expect, it } from "vitest";
import { explainGrant, templateSummary } from "../src/explainer.js";
import { loadConfig } from "../src/config.js";
import type { GrantView } from "../src/rules.js";

const cfg = loadConfig({
  ...process.env,
  CLAWBACK_OWNER: "qor1owner",
  CLAWBACK_ALLOWLIST: "qor1friend",
  CLAWBACK_LIMIT_UQOR: "1000000",
});

function grant(over: Partial<GrantView> = {}): GrantView {
  return {
    kind: "authz",
    granter: "qor1owner",
    grantee: "qor1stranger",
    msgTypeUrl: "/cosmos.bank.v1beta1.MsgSend",
    authorizationType: "/cosmos.bank.v1beta1.SendAuthorization",
    spendLimit: [{ denom: "uqor", amount: "10000000" }],
    ...over,
  };
}

describe("explainer", () => {
  it("writes a plain-English revoke summary without an LLM", async () => {
    const ex = await explainGrant(grant(), cfg);
    expect(ex.evaluation.decision).toBe("revoke");
    expect(ex.llmText).toBeNull();
    expect(ex.llmPrompt).toBeNull();
    expect(ex.summary).toContain("qor1stranger");
    expect(ex.summary).toContain("revoke");
    expect(ex.summary.toLowerCase()).not.toContain("uqor");
  });

  it("writes a keep summary for an allow-listed grant", async () => {
    const ex = await explainGrant(grant({ grantee: "qor1friend", spendLimit: [{ denom: "uqor", amount: "100000" }] }), cfg);
    expect(ex.evaluation.decision).toBe("keep");
    expect(ex.summary).toContain("leaving it alone");
  });

  it("writes a review summary for an allow-listed grant with an AI flag", async () => {
    const ex = await explainGrant(
      grant({ grantee: "qor1friend", spendLimit: [{ denom: "uqor", amount: "100000" }], aiFlagged: true }),
      cfg,
    );
    expect(ex.evaluation.decision).toBe("review");
    expect(ex.summary).toContain("will not revoke it on its own");
  });

  it("writes a revoke summary for an unknown grantee's feegrant — re-enabled (W-1)", async () => {
    const ex = await explainGrant(
      grant({
        kind: "feegrant",
        msgTypeUrl: "/cosmos.feegrant.v1beta1.MsgGrantAllowance",
        authorizationType: "/cosmos.feegrant.v1beta1.BasicAllowance",
        spendLimit: [{ denom: "uqor", amount: "2000000" }],
      }),
      cfg,
    );
    expect(ex.evaluation.decision).toBe("revoke");
    expect(ex.summary).toContain("will revoke");
    expect(ex.summary).toContain("pay transaction fees");
  });

  it("writes a review summary for an allow-listed grantee's feegrant", async () => {
    const ex = await explainGrant(
      grant({
        kind: "feegrant",
        grantee: "qor1friend",
        msgTypeUrl: "/cosmos.feegrant.v1beta1.MsgGrantAllowance",
        authorizationType: "/cosmos.feegrant.v1beta1.BasicAllowance",
        spendLimit: [{ denom: "uqor", amount: "2000000" }],
      }),
      cfg,
    );
    expect(ex.evaluation.decision).toBe("review");
    expect(ex.summary).toContain("will not revoke this fee allowance on its own");
  });

  it("falls back to templates when the LLM endpoint fails", async () => {
    const badCfg = { ...cfg, llmEndpoint: "http://127.0.0.1:1/nope" };
    const ex = await explainGrant(grant(), badCfg);
    expect(ex.evaluation.decision).toBe("revoke");
    expect(ex.summary).toContain("revoke");
    expect(ex.llmText).toBeNull();
  });

  it("uses the LLM rewrite when the endpoint answers, and keeps the prompt", async () => {
    const fakeFetch = (async () => {
      return {
        ok: true,
        json: async () => ({ text: "LLM says: this looks dodgy, revoke it." }),
      };
    }) as unknown as typeof fetch;
    const llmCfg = { ...cfg, llmEndpoint: "https://llm.example.local/explain" };
    const ex = await explainGrant(grant(), llmCfg, fakeFetch);
    expect(ex.llmText).toBe("LLM says: this looks dodgy, revoke it.");
    expect(ex.llmPrompt).toContain("Rules hit");
    // The template summary is still present as the deterministic base.
    expect(ex.summary).toContain("revoke");
  });

  it("templateSummary never claims the agent can revoke EVM windows or 7702", () => {
    const s = templateSummary(grant(), {
      decision: "revoke",
      rulesHit: [{ id: "R-UNKNOWN", summary: "x" }],
      reasons: ["unknown grantee"],
      riskScore: 40,
    });
    expect(s).not.toMatch(/EVM window|7702|delegation/i);
  });
});
