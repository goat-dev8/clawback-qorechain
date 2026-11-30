import { describe, expect, it } from "vitest";
import { AGENT_ADDRESS } from "../src/config.js";
import { evaluateGrant, isAgentOwnGrant, type GrantView } from "../src/rules.js";

const OWNER = "qor1owner";
const STRANGER = "qor1stranger";
const FRIEND = "qor1friend";

function grant(over: Partial<GrantView> = {}): GrantView {
  return {
    kind: "authz",
    granter: OWNER,
    grantee: STRANGER,
    msgTypeUrl: "/cosmos.bank.v1beta1.MsgSend",
    authorizationType: "/cosmos.bank.v1beta1.SendAuthorization",
    spendLimit: [{ denom: "uqor", amount: "100000" }],
    ...over,
  };
}

const ctx = { allowlist: [FRIEND], limitUqor: 1_000_000n, now: new Date("2026-11-29T02:00:00Z") };

describe("rules engine table", () => {
  it("keeps an allow-listed grant with a small limit", () => {
    const ev = evaluateGrant(grant({ grantee: FRIEND }), ctx);
    expect(ev.decision).toBe("keep");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-ALLOWLIST");
  });

  it("revokes an unknown grantee", () => {
    const ev = evaluateGrant(grant(), ctx);
    expect(ev.decision).toBe("revoke");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-UNKNOWN");
  });

  it("revokes a large limit even for a capped SendAuthorization", () => {
    const ev = evaluateGrant(grant({ spendLimit: [{ denom: "uqor", amount: "5000000" }] }), ctx);
    expect(ev.decision).toBe("revoke");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-LARGE-LIMIT");
  });

  it("revokes a GenericAuthorization for MsgSend (no spend cap)", () => {
    const ev = evaluateGrant(
      grant({
        authorizationType: "/cosmos.authz.v1beta1.GenericAuthorization",
        msgTypeUrl: "/cosmos.bank.v1beta1.MsgSend",
        spendLimit: undefined,
      }),
      ctx,
    );
    expect(ev.decision).toBe("revoke");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-GENERIC-SEND");
  });

  it("revokes a GenericAuthorization for MsgExec", () => {
    const ev = evaluateGrant(
      grant({
        authorizationType: "/cosmos.authz.v1beta1.GenericAuthorization",
        msgTypeUrl: "/cosmos.authz.v1beta1.MsgExec",
        spendLimit: undefined,
      }),
      ctx,
    );
    expect(ev.decision).toBe("revoke");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-GENERIC-EXEC");
  });

  it("revokes a large feegrant allowance to an unknown grantee — re-enabled (W-1, 29 Nov 2026), same conditions as authz grants", () => {
    const ev = evaluateGrant(
      grant({
        kind: "feegrant",
        msgTypeUrl: "/cosmos.feegrant.v1beta1.MsgGrantAllowance",
        authorizationType: "/cosmos.feegrant.v1beta1.BasicAllowance",
        spendLimit: [{ denom: "uqor", amount: "2000000" }],
      }),
      ctx,
    );
    expect(ev.decision).toBe("revoke");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-FEEGRANT-LARGE");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-UNKNOWN");
    expect(ev.rulesHit.map((h) => h.id)).not.toContain("R-FEEGRANT-SUSPENDED");
  });

  it("sends an allow-listed grantee's feegrant to human review, never auto-revoke", () => {
    const ev = evaluateGrant(
      grant({
        kind: "feegrant",
        grantee: FRIEND,
        msgTypeUrl: "/cosmos.feegrant.v1beta1.MsgGrantAllowance",
        authorizationType: "/cosmos.feegrant.v1beta1.BasicAllowance",
        spendLimit: [{ denom: "uqor", amount: "2000000" }],
      }),
      ctx,
    );
    expect(ev.decision).toBe("review");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-ALLOWLIST");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-FEEGRANT-LARGE");
  });

  it("sends an allow-listed grant with an AI flag to human review, never auto-revoke", () => {
    const ev = evaluateGrant(grant({ grantee: FRIEND, aiFlagged: true }), ctx);
    expect(ev.decision).toBe("review");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-AI-FLAGGED");
  });

  it("revokes an unknown grantee with an AI flag", () => {
    const ev = evaluateGrant(grant({ aiFlagged: true }), ctx);
    expect(ev.decision).toBe("revoke");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-AI-FLAGGED");
  });

  it("notes an expiring grant but does not revoke on expiry alone", () => {
    const ev = evaluateGrant(
      grant({
        grantee: FRIEND,
        expiration: "2026-11-29T10:00:00Z",
      }),
      ctx,
    );
    expect(ev.decision).toBe("keep");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-EXPIRING");
  });

  it("notes a grant first seen minutes ago", () => {
    const ev = evaluateGrant(grant({ firstSeen: "2026-11-29T01:55:00Z" }), ctx);
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-NEW-GRANT");
  });

  it("is case-insensitive on the allow-list", () => {
    const ev = evaluateGrant(grant({ grantee: "QOR1FRIEND" }), ctx);
    expect(ev.decision).toBe("keep");
  });

  it("revokes an expired grant (unknown grantee)", () => {
    const ev = evaluateGrant(grant({ expiration: "2026-11-28T02:00:00Z" }), ctx);
    expect(ev.decision).toBe("revoke");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-EXPIRED");
  });

  it("revokes an expired grant even when allow-listed (expiry beats trust)", () => {
    const ev = evaluateGrant(grant({ grantee: FRIEND, expiration: "2026-11-28T02:00:00Z" }), ctx);
    expect(ev.decision).toBe("revoke");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-EXPIRED");
  });

  it("does not flag a grant expiring exactly at now as expiring-soon", () => {
    const ev = evaluateGrant(grant({ grantee: FRIEND, expiration: "2026-11-29T02:00:00Z" }), ctx);
    expect(ev.decision).toBe("revoke");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-EXPIRED");
    expect(ev.rulesHit.map((h) => h.id)).not.toContain("R-EXPIRING");
  });

  it("revokes a stale unknown grant past the age limit", () => {
    const ev = evaluateGrant(
      grant({ firstSeen: "2026-10-01T02:00:00Z" }),
      { ...ctx, maxAgeMs: 7 * 24 * 60 * 60 * 1000 },
    );
    expect(ev.decision).toBe("revoke");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-STALE");
  });

  it("keeps a stale allow-listed grant (age never beats trust)", () => {
    const ev = evaluateGrant(
      grant({ grantee: FRIEND, firstSeen: "2026-10-01T02:00:00Z" }),
      { ...ctx, maxAgeMs: 7 * 24 * 60 * 60 * 1000 },
    );
    expect(ev.decision).toBe("keep");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-STALE");
  });

  it("does not flag a fresh grant as stale", () => {
    const ev = evaluateGrant(
      grant({ firstSeen: "2026-11-29T01:00:00Z" }),
      { ...ctx, maxAgeMs: 7 * 24 * 60 * 60 * 1000 },
    );
    expect(ev.rulesHit.map((h) => h.id)).not.toContain("R-STALE");
  });

  it("is deterministic: same input gives the same decision and reasons", () => {
    const g = grant({ aiFlagged: true, spendLimit: [{ denom: "uqor", amount: "5000000" }] });
    const a = evaluateGrant(g, ctx);
    const b = evaluateGrant(g, ctx);
    expect(b).toEqual(a);
  });
});

describe("C-1 — the agent never revokes its own install grant", () => {
  // The exact live grant from real-wallet test loop 1 (29 Nov 2026):
  // the real owner qor1h8zf7… granted the SUPERSEDED agent
  // qor1rs0tn0… GenericAuthorization(MsgRevoke),
  // expiring 2026-12-06T09:21:16Z. The dashboard showed it as
  // "Verdict: Revoke — unknown-grantee" because no allow-list was set.
  const agentGrant = (): GrantView => ({
    kind: "authz",
    granter: OWNER,
    grantee: AGENT_ADDRESS,
    msgTypeUrl: "/cosmos.authz.v1beta1.MsgRevoke",
    authorizationType: "/cosmos.authz.v1beta1.GenericAuthorization",
    expiration: "2026-12-06T09:21:16.476Z",
  });

  it("keeps the agent's own live install grant — never a revoke candidate", () => {
    const ev = evaluateGrant(agentGrant(), ctx);
    expect(ev.decision).toBe("keep");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-AGENT-GRANT");
    expect(ev.rulesHit.map((h) => h.id)).not.toContain("R-UNKNOWN");
    expect(isAgentOwnGrant(agentGrant())).toBe(true);
  });

  it("exempts the connected agent's own address, not just the production one", () => {
    // The watcher runs as whichever key it was given (e.g. the e2e
    // throwaway agent): that key's own grant must be exempt too.
    const otherAgent = "qor1runningagent";
    const g = agentGrant();
    g.grantee = otherAgent;
    expect(isAgentOwnGrant(g, otherAgent)).toBe(true);
    const ev = evaluateGrant(g, { ...ctx, agentAddress: otherAgent });
    expect(ev.decision).toBe("keep");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-AGENT-GRANT");
    // …but the same grant is NOT exempt under a different agent address.
    expect(evaluateGrant(g, { ...ctx, agentAddress: "qor1different" }).decision).toBe("revoke");
  });

  it("keeps the PRODUCTION agent's grant even when connected with a stale (retired) key — 30 Nov 2026 07:32 UTC", () => {
    // Regression (EVIDENCE.md §16): a local scan ran with the DEFAULT key
    // file — the retired agent qor12gcm3… — because CLAWBACK_AGENT_KEY
    // was unset, after the production agent had rotated to qor10f54….
    // The engine then decided "revoke" (R-UNKNOWN) on the new agent's
    // own install grants, the exact flip that must never happen again:
    // the production address is exempt in its own right, so whichever
    // key happens to be connected can never cause it.
    const retiredAgent = "qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9";
    const g = agentGrant(); // grantee AGENT_ADDRESS (production, qor10f54…)
    expect(isAgentOwnGrant(g, retiredAgent)).toBe(true);
    const ev = evaluateGrant(g, { ...ctx, agentAddress: retiredAgent });
    expect(ev.decision).toBe("keep");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-AGENT-GRANT");
    expect(ev.rulesHit.map((h) => h.id)).not.toContain("R-UNKNOWN");
    // …and the same for the MsgRevokeAllowance half (dec-1c47fb41dd70).
    const g2 = agentGrant();
    g2.msgTypeUrl = "/cosmos.feegrant.v1beta1.MsgRevokeAllowance";
    expect(isAgentOwnGrant(g2, retiredAgent)).toBe(true);
    expect(evaluateGrant(g2, { ...ctx, agentAddress: retiredAgent }).decision).toBe("keep");
    // The exemption stays narrow: a stranger's grant is still a revoke
    // candidate under the same stale connected address.
    expect(evaluateGrant(grant(), { ...ctx, agentAddress: retiredAgent }).decision).toBe("revoke");
  });

  it("also keeps the agent's MsgRevokeAllowance grant — its second live install grant", () => {
    // The authz grants endpoint returns this as an authz row, so the
    // watcher would otherwise submit MsgExec{MsgRevoke} against its
    // own feegrant authority. Live: grantee the agent, msg
    // MsgRevokeAllowance, exp 2026-12-06T03:03:36Z.
    const g = agentGrant();
    g.msgTypeUrl = "/cosmos.feegrant.v1beta1.MsgRevokeAllowance";
    g.expiration = "2026-12-06T03:03:36Z";
    expect(isAgentOwnGrant(g)).toBe(true);
    const ev = evaluateGrant(g, ctx);
    expect(ev.decision).toBe("keep");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-AGENT-GRANT");
    expect(ev.rulesHit.map((h) => h.id)).not.toContain("R-UNKNOWN");
  });

  it("does NOT exempt a MsgSend grant to the agent address", () => {
    const g = agentGrant();
    g.msgTypeUrl = "/cosmos.bank.v1beta1.MsgSend";
    g.authorizationType = "/cosmos.bank.v1beta1.SendAuthorization";
    g.spendLimit = [{ denom: "uqor", amount: "100000" }];
    expect(isAgentOwnGrant(g)).toBe(false);
    const ev = evaluateGrant(g, ctx);
    expect(ev.decision).toBe("revoke");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-UNKNOWN");
  });

  it("an expired agent grant still revokes as cleanup (expiry beats the exemption)", () => {
    const g = agentGrant();
    g.expiration = "2026-11-28T02:00:00Z";
    const ev = evaluateGrant(g, ctx);
    expect(ev.decision).toBe("revoke");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-EXPIRED");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-AGENT-GRANT");
  });

  it("an AI-flagged agent grant goes to human review, never auto-revoke", () => {
    const g = agentGrant();
    g.aiFlagged = true;
    const ev = evaluateGrant(g, ctx);
    expect(ev.decision).toBe("review");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-AGENT-GRANT");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-AI-FLAGGED");
  });
});
