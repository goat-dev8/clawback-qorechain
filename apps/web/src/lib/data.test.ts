import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MSG_REVOKE_BYTES, MSG_REVOKE_TYPE_URL, SNAPSHOT, formatCaptured, formatClock, formatClockSeconds } from './data';

describe('snapshot.json — recorded data honesty', () => {
  it('carries the recorded AI stats from 29 Nov 2026', () => {
    // Re-captured live 29 Nov 2026 08:00 EET; update these if the
    // snapshot is re-captured again — the numbers must match the file.
    expect(SNAPSHOT.stats.txs_routed).toBe(89644);
    expect(SNAPSHOT.stats.txs_flagged).toBe(850);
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

describe('formatCaptured — a timestamp must never read as a future time', () => {
  it('shows a past capture as a human date + time, not raw ISO', () => {
    const out = formatCaptured('2026-11-29T05:41:39+02:00');
    expect(out).toMatch(/Nov 2026/);
    expect(out).not.toContain('T');
    expect(out).not.toContain('+02:00');
  });

  it('shows "just now" for a capture timestamp ahead of the visitor clock', () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    expect(formatCaptured(future)).toBe('just now');
  });

  it('shows a clock time in HH:MM form', () => {
    expect(formatClock('2026-11-29T05:41:39+02:00')).toMatch(/^\d{2}:\d{2}$/);
  });
});

describe('formatClockSeconds — live "as of" labels carry seconds (nightly QA C-1)', () => {
  it('shows HH:MM:SS, so two live reads in one minute get different labels', () => {
    expect(formatClockSeconds('2026-11-29T08:52:05+02:00')).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(formatClockSeconds('2026-11-29T08:52:05+02:00')).not.toBe(
      formatClockSeconds('2026-11-29T08:52:50+02:00'),
    );
  });

  it('returns empty for an unparseable time', () => {
    expect(formatClockSeconds('not-a-time')).toBe('');
  });
});

describe('MsgRevoke type URL bytes — the one true object', () => {
  it('is the 31-byte authz MsgRevoke type URL', () => {
    expect(MSG_REVOKE_TYPE_URL).toBe('/cosmos.authz.v1beta1.MsgRevoke');
    expect(MSG_REVOKE_BYTES).toHaveLength(31);
    expect(Buffer.from(MSG_REVOKE_BYTES).toString('utf8')).toBe(MSG_REVOKE_TYPE_URL);
  });
});
