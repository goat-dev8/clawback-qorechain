import { describe, expect, it } from 'vitest';
import { decideGrant, explainDecision, isAgentRevocable, DEFAULT_POLICY, type GrantInput } from './rules';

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

  it('holds a feegrant to an allow-listed grantee — suspended, not kept', () => {
    const g: GrantInput = { kind: 'feegrant', grantee: 'qore1legit' };
    const out = decideGrant(g, policy);
    expect(out.decision).toBe('hold');
    expect(out.hits.map((h) => h.rule)).toContain('feegrant-suspended');
  });

  it('holds a feegrant to an unknown grantee — suspended, never a revoke proposal', () => {
    const g: GrantInput = { kind: 'feegrant', grantee: 'qore1unknown' };
    const out = decideGrant(g, policy);
    expect(out.decision).toBe('hold');
    expect(explainDecision(g, out)).toContain('On hold');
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

describe('isAgentRevocable — agent authority', () => {
  it('only MsgRevoke is revocable by the agent', () => {
    expect(isAgentRevocable('/cosmos.authz.v1beta1.MsgRevoke')).toBe(true);
    expect(isAgentRevocable('/cosmos.bank.v1beta1.MsgSend')).toBe(false);
    expect(isAgentRevocable(undefined)).toBe(false);
  });

  it('default policy has an empty allow-list (deny by default)', () => {
    expect(DEFAULT_POLICY.allowList).toEqual([]);
  });
});
