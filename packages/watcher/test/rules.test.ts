import { describe, expect, it } from "vitest";
import { evaluateGrant, type GrantView } from "../src/rules.js";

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

  it("holds a large feegrant allowance for human review — suspended until probe D, never auto-revoked", () => {
    const ev = evaluateGrant(
      grant({
        kind: "feegrant",
        msgTypeUrl: "/cosmos.feegrant.v1beta1.MsgGrantAllowance",
        authorizationType: "/cosmos.feegrant.v1beta1.BasicAllowance",
        spendLimit: [{ denom: "uqor", amount: "2000000" }],
      }),
      ctx,
    );
    expect(ev.decision).toBe("review");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-FEEGRANT-LARGE");
    expect(ev.rulesHit.map((h) => h.id)).toContain("R-FEEGRANT-SUSPENDED");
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
