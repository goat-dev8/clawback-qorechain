import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DECISION_LOG_ADDRESS, DECISION_LOG_ANCHORS, fetchDecisionLogAnchors, MSG_REVOKE_BYTES, MSG_REVOKE_TYPE_URL, SNAPSHOT, formatCaptured, formatClock, formatClockSeconds } from './data';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** eth_call stub: anchored() -> 0x...01, anchoredBy() -> the recorded address, keyed by selector. */
function mockEvmCall(overrides?: { anchored?: string; anchoredBy?: string }) {
  const anchored = overrides?.anchored ?? `0x${'00'.repeat(31)}01`;
  return vi.fn(async (_url: string, init: { body?: string }) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    const data = String(body?.params?.[0]?.data ?? '');
    const hash = data.slice(-64);
    // anchoredBy differs per hash, as on chain (P0.1/P0.2: deployer, live-unblock: owner EVM, rotation + heartbeat: the new agent itself).
    const by = hash.startsWith('dd2dcd79')
      ? '36326f7c7e66f03cadac25e873bde506fe0c8fd0'
      : hash.startsWith('1618c0ad') || hash.startsWith('c3c7f0e1') || hash.startsWith('7720bd17') || hash.startsWith('e6ec8a68')
        ? '7a69502382a0288041e1c1584faefb4ce2a1cc3d'
        : 'b9c49f02fbcfad4390a255f5647410e2e38d0d48';
    const result = data.startsWith('0xdd649146')
      ? anchored
      : data.startsWith('0x95b29602')
        ? (overrides?.anchoredBy ?? `0x000000000000000000000000${by}`)
        : `0x${'00'.repeat(32)}`;
    return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) } as Response;
  });
}

describe('fetchDecisionLogAnchors — live DecisionLog reads (T-2)', () => {
  it('lists the seven known anchors with their full hashes and anchor txs', () => {
    expect(DECISION_LOG_ANCHORS).toHaveLength(7);
    expect(DECISION_LOG_ANCHORS.map((a) => a.label)).toEqual(['P0.1', 'P0.2', 'live-unblock', 'rotation', 'rotation anchor-test', 'rotation revoke', 'heartbeat-1']);
    expect(DECISION_LOG_ANCHORS[0].hash).toBe('0xe181e81fa535cc7fda87b4e0493f595c9f9904c5e2e90e3a8d6bfd6449ceb061');
    expect(DECISION_LOG_ANCHORS[1].hash).toBe('0xbb8203a6f5e1b2d85b62cc355ebc8fafb7f88b627fd889e308024b12ad22d375');
    expect(DECISION_LOG_ANCHORS[2].hash).toBe('0xdd2dcd791d43abf412531d772127b7948ad6c139a79456ef7f4560a42ca7f1cc');
    expect(DECISION_LOG_ANCHORS[3].hash).toBe('0x1618c0ad25cdb32dc535f300fefa9e2b2d8f6f276fc04c5dc8180ea208d9a693');
    expect(DECISION_LOG_ANCHORS[4].hash).toBe('0xc3c7f0e1f8691a98344ef6570ef65a3afd055c77e3126df306b8c566c9bef581');
    expect(DECISION_LOG_ANCHORS[5].hash).toBe('0x7720bd174a8cf89d998ace0d09dfcfaf86d94679b55d00f1b41ba92c4d2305c8');
    expect(DECISION_LOG_ANCHORS[6].hash).toBe('0xe6ec8a687f806047a7d8e5477ded94851902e35848babe0921e1ded73768332e');
    expect(DECISION_LOG_ANCHORS[0].anchorTx).toBe('0x1ec35d6ab1ff079957faa47742dc5b9c478b735c2edd4a6905ed2b1ed0b922b8');
    expect(DECISION_LOG_ANCHORS[1].anchorTx).toBe('0x7e6cf5878f300bb614e4dae42139c2e9bb6f4bc95aac9cb36d7c1eca99149407');
    expect(DECISION_LOG_ANCHORS[2].anchorTx).toBe('0x4d5c66f00d87a92bd9ec67f4102088db65431380b845d41664861245dd5a92a0');
    expect(DECISION_LOG_ANCHORS[3].anchorTx).toBe('0x11ec9311d64dbecb5906a85a71878184ad83ab85068575742a5631fd7e482109');
    expect(DECISION_LOG_ANCHORS[4].anchorTx).toBe('0x2a11382adad844d2d4228f56f9d585471ab91733ae81c27c40074d60147591d1');
    expect(DECISION_LOG_ANCHORS[5].anchorTx).toBe('0xcfdfd0e8a7f25d75582e89aa48d95a4ce46850c667f0939cced9de6d6e3c5f25');
    expect(DECISION_LOG_ANCHORS[6].anchorTx).toBe('0xb313674fe652a14b20cdcd44b4ac38b60a436ef56bda360f8d9d6dfa632f0f40');
    expect(DECISION_LOG_ANCHORS[0].anchorBlock).toBe(10952800);
    expect(DECISION_LOG_ANCHORS[1].anchorBlock).toBe(10952802);
    expect(DECISION_LOG_ANCHORS[2].anchorBlock).toBe(10978331);
    expect(DECISION_LOG_ANCHORS[3].anchorBlock).toBe(11009742);
    expect(DECISION_LOG_ANCHORS[4].anchorBlock).toBe(11014653);
    expect(DECISION_LOG_ANCHORS[5].anchorBlock).toBe(11014798);
    expect(DECISION_LOG_ANCHORS[6].anchorBlock).toBe(11018779);
    // The three rotation anchors + the first heartbeat anchor are all anchored by the new agent itself.
    for (const row of DECISION_LOG_ANCHORS.slice(3)) {
      expect(row.anchoredBy).toBe('0x7a69502382a0288041e1c1584faefb4ce2a1cc3d');
    }
  });

  it('reads anchored()==true live via eth_call to the DecisionLog address', async () => {
    const fetchFn = mockEvmCall();
    vi.stubGlobal('fetch', fetchFn);
    const rows = await fetchDecisionLogAnchors();
    expect(rows).toHaveLength(7);
    for (const row of rows) {
      expect(row.source).toBe('live');
      expect(row.anchored).toBe(true);
      expect(row.fetchedAt).toBeGreaterThan(0);
    }
    expect(rows[0].anchoredByLive).toBe('0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48');
    expect(rows[2].anchoredByLive).toBe('0x36326F7c7E66f03caDAc25e873BdE506FE0c8fD0');
    // The rotation anchors + the heartbeat anchor read back the new agent as the anchorer.
    for (const row of rows.slice(3)) {
      expect(row.anchoredByLive).toBe('0x7a69502382a0288041e1c1584faefb4ce2a1cc3d');
    }
    // Both selectors went to the contract, with the hash as the argument.
    const calls = fetchFn.mock.calls.map((c) => JSON.parse(String((c[1] as { body?: string })?.body ?? '{}')));
    expect(calls.length).toBe(14);
    for (const call of calls) {
      expect(call.method).toBe('eth_call');
      expect(call.params[0].to).toBe(DECISION_LOG_ADDRESS);
      expect(call.params[0].data).toMatch(/^0x(dd649146|95b29602)[0-9a-f]{64}$/);
    }
  });

  it('reports anchored()==false live when the chain says the hash is not anchored', async () => {
    vi.stubGlobal('fetch', mockEvmCall({ anchored: `0x${'00'.repeat(32)}` }));
    const rows = await fetchDecisionLogAnchors();
    expect(rows.every((r) => r.source === 'live')).toBe(true);
    expect(rows.every((r) => r.anchored === false)).toBe(true);
  });

  it('falls back to the recorded values, tagged recorded, when the RPC fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    const rows = await fetchDecisionLogAnchors();
    expect(rows).toHaveLength(7);
    for (const [i, row] of rows.entries()) {
      expect(row.source).toBe('recorded');
      expect(row.anchored).toBe(true);
      expect(row.anchoredByLive).toBe(DECISION_LOG_ANCHORS[i].anchoredBy);
      expect(row.fetchedAt).toBeNull();
    }
  });

  it('falls back to recorded when the RPC answers non-OK or malformed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 502, json: async () => ({}) }) as Response),
    );
    const rows = await fetchDecisionLogAnchors();
    expect(rows.every((r) => r.source === 'recorded')).toBe(true);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ result: '0x' }) }) as Response),
    );
    const rows2 = await fetchDecisionLogAnchors();
    expect(rows2.every((r) => r.source === 'recorded')).toBe(true);
  });
});

describe('snapshot.json — recorded data honesty', () => {
  it('carries the recorded AI stats from 29 Nov 2026', () => {
    // Re-captured live 29 Nov 2026 20:21 EET; update these if the
    // snapshot is re-captured again — the numbers must match the file.
    expect(SNAPSHOT.stats.txs_routed).toBe(97876);
    expect(SNAPSHOT.stats.txs_flagged).toBe(874);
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

  it('decision-log sample hash reproduces from the file object itself', () => {
    // D7 (harsh QA 29 Nov 2026): the hash only reproduced from one
    // undocumented 6-field form, while the file object carried a
    // `note` field that is not part of the hash. Now the file object
    // IS the hashed entry (plus sha256): hashing it minus sha256,
    // with its keys in file order, gives the recorded hash.
    const { sha256, ...entry } = SNAPSHOT.decision_log_sample as { sha256: string; [k: string]: unknown };
    expect(Object.keys(entry)).toEqual([
      'decision',
      'granter',
      'grantee',
      'msg_type_url',
      'rule',
      'captured',
    ]);
    const hash = createHash('sha256').update(JSON.stringify(entry)).digest('hex');
    expect(hash).toBe(sha256);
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
