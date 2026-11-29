import { describe, expect, it } from 'vitest';
import { decideGrant, explainDecision, isAgentOwnGrant, isAgentRevocable, DEFAULT_POLICY, type GrantInput } from './rules';
import { AGENT_ADDRESS } from './agent';

const policy = { allowList: ['qore1legit'], largeLimitUqor: 100_000_000 };

describe('decideGrant — rules engine', () => {
  it('keeps an allow-listed grant inside the limit', () => {
    const g: GrantInput = { kind: 'authz', grantee: 'qore1legit', msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend', limitUqor: 100_000 };
    const out = decideGrant(g, policy);
    expect(out.decision).toBe('keep');
    expect(out.hits).toHaveLength(0);
  });

  it('revokes a grant to an unknown grantee', () => {
    const g: GrantInput = { kind: 'authz', grantee: 'qore1unknown', msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend', limitUqor: 100_000 };
    const out = decideGrant(g, policy);
    expect(out.decision).toBe('revoke');
    expect(out.hits.map((h) => h.rule)).toContain('unknown-grantee');
  });

  it('revokes an allow-listed grant whose limit is too large', () => {
    const g: GrantInput = { kind: 'authz', grantee: 'qore1legit', msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend', limitUqor: 500_000_000 };
    const out = decideGrant(g, policy);
    expect(out.decision).toBe('revoke');
    expect(out.hits.map((h) => h.rule)).toContain('large-limit');
  });

  it('revokes an expired grant even for an allow-listed grantee', () => {
    const g: GrantInput = { kind: 'authz', grantee: 'qore1legit', msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend', expiration: '2020-01-01T00:00:00Z' };
    const out = decideGrant(g, policy, new Date('2026-11-29T00:00:00Z'));
    expect(out.decision).toBe('revoke');
    expect(out.hits[0].rule).toBe('expired-grant');
  });

  it('holds a feegrant to an allow-listed grantee — human review, never auto-revoke (W-1)', () => {
    const g: GrantInput = { kind: 'feegrant', grantee: 'qore1legit' };
    const out = decideGrant(g, policy);
    expect(out.decision).toBe('hold');
    expect(out.hits.map((h) => h.rule)).toContain('feegrant-allowlisted');
  });

  it('revokes a feegrant to an unknown grantee — re-enabled (W-1), same conditions as authz grants', () => {
    const g: GrantInput = { kind: 'feegrant', grantee: 'qore1unknown', limitUqor: 500_000_000 };
    const out = decideGrant(g, policy);
    expect(out.decision).toBe('revoke');
    expect(out.hits.map((h) => h.rule)).toContain('unknown-grantee');
    expect(out.hits.map((h) => h.rule)).toContain('large-limit');
    expect(explainDecision(g, out)).toContain('Revoked');
  });

  it('keeps a grant with no limit stated when the grantee is allow-listed', () => {
    const g: GrantInput = { kind: 'authz', grantee: 'qore1legit', msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend', limitUqor: null };
    expect(decideGrant(g, policy).decision).toBe('keep');
  });

  it('walkthrough: the probe-run good grant is kept and the unknown one revoked (one rule, one policy)', () => {
    // Regression test for the /app contradiction: the walkthrough and the
    // decisions must agree, because both read the same grants under the
    // same policy. The good grantee is allow-listed; the unknown one is
    // not. These are the real probe-run grants (29 Nov 2026).
    const walkthroughPolicy = { ...DEFAULT_POLICY, allowList: ['qor1h3y6anqt9ptsft95xeuvluqvdy7909f4lk9prn'] };
    const good: GrantInput = { kind: 'authz', grantee: 'qor1h3y6anqt9ptsft95xeuvluqvdy7909f4lk9prn', msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend', limitUqor: 50_000 };
    const bad: GrantInput = { kind: 'authz', grantee: 'qor1xstz3mw6nrk9ttwu5z2gj7qnj5agckgw8kzh2s', msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend', limitUqor: 100_000 };
    expect(decideGrant(good, walkthroughPolicy).decision).toBe('keep');
    expect(decideGrant(good, walkthroughPolicy).hits).toHaveLength(0);
    const out = decideGrant(bad, walkthroughPolicy);
    expect(out.decision).toBe('revoke');
    expect(out.hits.map((h) => h.rule)).toEqual(['unknown-grantee', 'send-to-unknown']);
  });

  it('explains decisions in plain English with the rule names', () => {
    const g: GrantInput = { kind: 'authz', grantee: 'qore1unknown', msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend' };
    const out = decideGrant(g, policy);
    expect(explainDecision(g, out)).toContain('unknown-grantee');
    expect(explainDecision(g, out)).toContain('Revoked');
  });
});

describe('C-1 — the agent never revokes its own install grant', () => {
  // The exact live grant from real-wallet test loop 1 (29 Nov 2026):
  // the real owner qor1h8zf7… granted the SUPERSEDED agent
  // qor1rs0tn0… GenericAuthorization(MsgRevoke),
  // expiring 2026-12-06T09:21:16Z. The dashboard showed it as
  // "Verdict: Revoke — unknown-grantee" because no allow-list was set.
  const agentGrant: GrantInput = {
    kind: 'authz',
    grantee: AGENT_ADDRESS,
    msgTypeUrl: '/cosmos.authz.v1beta1.MsgRevoke',
    expiration: '2026-12-06T09:21:16.476Z',
  };

  it('keeps the agent’s own live install grant — never a revoke candidate', () => {
    const out = decideGrant(agentGrant, DEFAULT_POLICY, new Date('2026-11-29T12:00:00Z'));
    expect(out.decision).toBe('keep');
    expect(out.hits.map((h) => h.rule)).toEqual(['agent-own-grant']);
    expect(out.hits.map((h) => h.rule)).not.toContain('unknown-grantee');
    expect(isAgentOwnGrant(agentGrant)).toBe(true);
    expect(explainDecision(agentGrant, out)).toContain('pre-allow-listed');
  });

  it('matches the agent address case-insensitively', () => {
    const g: GrantInput = { ...agentGrant, grantee: AGENT_ADDRESS.toUpperCase() };
    expect(decideGrant(g, DEFAULT_POLICY, new Date('2026-11-29T12:00:00Z')).decision).toBe('keep');
  });

  it('also keeps the agent’s MsgRevokeAllowance grant — its second live install grant', () => {
    // The authz grants endpoint returns this as an authz row, so the
    // dashboard would otherwise show it as "Revoke — unknown-grantee"
    // too. Live: grantee the agent, msg MsgRevokeAllowance, exp
    // 2026-12-06T03:03:36Z.
    const g: GrantInput = { ...agentGrant, msgTypeUrl: '/cosmos.feegrant.v1beta1.MsgRevokeAllowance', expiration: '2026-12-06T03:03:36Z' };
    expect(isAgentOwnGrant(g)).toBe(true);
    const out = decideGrant(g, DEFAULT_POLICY, new Date('2026-11-29T12:00:00Z'));
    expect(out.decision).toBe('keep');
    expect(out.hits.map((h) => h.rule)).toEqual(['agent-own-grant']);
  });

  it('does NOT exempt a MsgSend grant to the agent address', () => {
    // The exemption is the install grant only: agent + MsgRevoke.
    // If the agent somehow held a send authorisation, it is judged
    // like any other grant.
    const g: GrantInput = { ...agentGrant, msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend', limitUqor: 100_000 };
    expect(isAgentOwnGrant(g)).toBe(false);
    const out = decideGrant(g, DEFAULT_POLICY, new Date('2026-11-29T12:00:00Z'));
    expect(out.decision).toBe('revoke');
    expect(out.hits.map((h) => h.rule)).toContain('unknown-grantee');
  });

  it('does NOT exempt another grantee’s MsgRevoke grant', () => {
    const g: GrantInput = { ...agentGrant, grantee: 'qore1someoneelse' };
    expect(isAgentOwnGrant(g)).toBe(false);
    expect(decideGrant(g, DEFAULT_POLICY, new Date('2026-11-29T12:00:00Z')).decision).toBe('revoke');
  });

  it('an expired agent grant still revokes as cleanup (expiry beats the exemption)', () => {
    const g: GrantInput = { ...agentGrant, expiration: '2026-11-28T00:00:00Z' };
    const out = decideGrant(g, DEFAULT_POLICY, new Date('2026-11-29T12:00:00Z'));
    expect(out.decision).toBe('revoke');
    expect(out.hits.map((h) => h.rule)).toEqual(['expired-grant']);
  });
});

describe('isAgentRevocable — agent authority', () => {
  it('MsgRevoke and MsgRevokeAllowance are revocable by the agent (W-1)', () => {
    expect(isAgentRevocable('/cosmos.authz.v1beta1.MsgRevoke')).toBe(true);
    expect(isAgentRevocable('/cosmos.feegrant.v1beta1.MsgRevokeAllowance')).toBe(true);
    expect(isAgentRevocable('/cosmos.bank.v1beta1.MsgSend')).toBe(false);
    expect(isAgentRevocable(undefined)).toBe(false);
  });

  it('default policy has an empty allow-list (deny by default)', () => {
    expect(DEFAULT_POLICY.allowList).toEqual([]);
  });
});
