import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MSG_REVOKE_BYTES, MSG_REVOKE_TYPE_URL, SNAPSHOT } from './data';

describe('snapshot.json — recorded data honesty', () => {
  it('carries the recorded AI stats from 29 Nov 2026', () => {
    expect(SNAPSHOT.stats.txs_routed).toBe(87379);
    expect(SNAPSHOT.stats.txs_flagged).toBe(846);
    expect(SNAPSHOT.stats.txs_rejected).toBe(0);
    expect(SNAPSHOT.captured).toContain('2026-11-29');
  });

  it('records that the chain takes no action on flags', () => {
    expect(SNAPSHOT.config.anomaly_action).toBe('');
    expect(SNAPSHOT.captured_note).toMatch(/takes no action/i);
  });

  it('lists 8 real recent tx hashes, all code 0, with heights', () => {
    expect(SNAPSHOT.recent_txs).toHaveLength(8);
    for (const t of SNAPSHOT.recent_txs) {
      expect(t.hash).toMatch(/^[0-9A-F]{64}$/);
      expect(t.code).toBe(0);
      expect(t.height).toBeGreaterThan(10_000_000);
    }
  });

  it('states plainly that the recent txs are not Clawback revocations', () => {
    expect(SNAPSHOT.recent_txs_note).toMatch(/not Clawback revocations/i);
  });

  it('decision-log sample hash matches SHA-256 of the sample entry', () => {
    const entry = {
      decision: 'revoke',
      granter: 'qore1owner',
      grantee: 'qore1unknown',
      msg_type_url: '/cosmos.authz.v1beta1.MsgRevoke',
      rule: 'unknown-grantee',
      captured: '2026-11-29',
    };
    const hash = createHash('sha256').update(JSON.stringify(entry)).digest('hex');
    expect(hash).toBe(SNAPSHOT.decision_log_sample.sha256 as string);
  });
});

describe('MsgRevoke type URL bytes — the one true object', () => {
  it('is the 31-byte authz MsgRevoke type URL', () => {
    expect(MSG_REVOKE_TYPE_URL).toBe('/cosmos.authz.v1beta1.MsgRevoke');
    expect(MSG_REVOKE_BYTES).toHaveLength(31);
    expect(Buffer.from(MSG_REVOKE_BYTES).toString('utf8')).toBe(MSG_REVOKE_TYPE_URL);
  });
});
