import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DECISION_LOG_ADDRESS, DECISION_LOG_ANCHORS, DECISION_LOG_V1_ANCHORS, fetchDecisionLogAnchors, MSG_REVOKE_BYTES, MSG_REVOKE_TYPE_URL, SNAPSHOT, formatCaptured, formatClock, formatClockSeconds } from './data';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** eth_call stub: anchored() -> 0x...01, anchoredBy() -> the agent,
 * anchorStatus() -> the recorded status for the hash,
 * challengeDeadline() -> anchor block + 1000, reputation() -> 81,
 * agentNonce() -> 11. eth_blockNumber -> the head; eth_getLogs ->
 * the configured logs (default none). */
function mockEvmCall(overrides?: {
  anchored?: string;
  anchoredBy?: string;
  logs?: unknown[];
  logsError?: boolean;
  agentNonce?: number | null;
  blockNumber?: number;
  extraDeadlines?: Record<string, number>;
}) {
  const anchored = overrides?.anchored ?? `0x${'00'.repeat(31)}01`;
  const statusByHash: Record<string, number> = {
    '758bb2b0': 2,
    '0360ad29': 3,
    '7ccfbd00': 2,
    '78364db8': 1,
    '0d1ee938': 1,
    '8a97fbb8': 1,
  };
  const deadlineByHash: Record<string, number> = {
    '758bb2b0': 11018761,
    '0360ad29': 11019155,
    '7ccfbd00': 11019174,
    '78364db8': 11020584,
    '0d1ee938': 11021654,
    '8a97fbb8': 11021998,
    '6e23603a': 11023209,
    '29bebc3a': 11023379,
    '2c3b2428': 11023580,
    '4b13ab6a': 11024797,
    'd1d73018': 11026010,
    ...(overrides?.extraDeadlines ?? {}),
  };
  const u256 = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
  return vi.fn(async (_url: string, init: { body?: string }) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (body.method === 'eth_blockNumber') {
      return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result: `0x${(overrides?.blockNumber ?? 11027510).toString(16)}` }) } as Response;
    }
    if (body.method === 'eth_getLogs') {
      if (overrides?.logsError) return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'maximum [from, to] blocks distance: 10000' } }) } as Response;
      return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result: overrides?.logs ?? [] }) } as Response;
    }
    const data = String(body?.params?.[0]?.data ?? '');
    const hash = data.slice(-64);
    const by = '7a69502382a0288041e1c1584faefb4ce2a1cc3d';
    let result: string;
    if (data.startsWith('0xdd649146')) result = anchored;
    else if (data.startsWith('0x95b29602')) result = overrides?.anchoredBy ?? `0x000000000000000000000000${by}`;
    else if (data.startsWith('0xd36ad825')) result = u256(statusByHash[hash.slice(0, 8)] ?? 1);
    else if (data.startsWith('0xc6a2397a')) result = u256(deadlineByHash[hash.slice(0, 8)] ?? 0);
    else if (data.startsWith('0xb9f79451')) result = u256(81);
    else if (data.startsWith('0xc439fb3d')) result = overrides?.agentNonce === null ? '0x' : u256(overrides?.agentNonce ?? 11);
    else result = `0x${'00'.repeat(32)}`;
    return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) } as Response;
  });
}

/** One DecisionAnchored eth_getLogs row, ABI-shaped: topics[1] is the
 *  decision hash, topics[2] the agent; data words are grantee,
 *  msgTypeUrl offset, decision, nonce, anchoredBlock. */
function anchorLog(hash: string, tx: string, block: number, nonce: number, decision = 0) {
  const word = (n: number) => n.toString(16).padStart(64, '0');
  return {
    address: DECISION_LOG_ADDRESS,
    topics: [
      '0x0b593a30339db64c2e3004cc3effcbc7b53074ebefd9aa96ebf990623a2e293f',
      hash,
      '0x0000000000000000000000007a69502382a0288041e1c1584faefb4ce2a1cc3d',
    ],
    data: `0x${word(0)}${word(0xa0)}${word(decision)}${word(nonce)}${word(block)}`,
    blockNumber: `0x${block.toString(16)}`,
    transactionHash: tx,
    transactionIndex: '0x0',
    blockHash: `0x${'00'.repeat(32)}`,
    logIndex: '0x0',
    removed: false,
  };
}

describe('fetchDecisionLogAnchors — live DecisionLogV2 reads', () => {
  it('lists the eleven known v2 anchors with their full hashes and anchor txs', () => {
    expect(DECISION_LOG_ANCHORS).toHaveLength(11);
    expect(DECISION_LOG_ANCHORS.map((a) => a.label)).toEqual(['anchor-1', 'anchor-2', 'anchor-3', 'watcher-v2', 'heartbeat-4', 'heartbeat-5', 'heartbeat-6', 'heartbeat-7', 'heartbeat-8', 'heartbeat-9', 'heartbeat-10']);
    expect(DECISION_LOG_ANCHORS[0].hash).toBe('0x758bb2b00125f8f6919cc704ebd0320ed53135c2e3585e8b0258b11c55d72f24');
    expect(DECISION_LOG_ANCHORS[1].hash).toBe('0x0360ad299d36b5e191cccc3ddd2d492fc2b78b5f10cd41c38fbcbfd48efa4452');
    expect(DECISION_LOG_ANCHORS[2].hash).toBe('0x7ccfbd002d0764dc2e017cee7306c689db100f9e885ffcb12885bd2852c076b8');
    expect(DECISION_LOG_ANCHORS[3].hash).toBe('0x78364db8456cff90c2a6c148ace055866209c1d96c05d1b5ce785dd880bff342');
    expect(DECISION_LOG_ANCHORS[4].hash).toBe('0x0d1ee938d7b7d9c9658bf8ef021a849c0fbd02f7068a0537eade1a9ba819cfdc');
    expect(DECISION_LOG_ANCHORS[5].hash).toBe('0x8a97fbb88a805875ff466670690fec04c7894be0330fb0f418e2b7a1e09c3f75');
    expect(DECISION_LOG_ANCHORS[6].hash).toBe('0x6e23603a8f11a591f287181d2867ff1edaaa734201ec2c95bb9dd1290db77891');
    expect(DECISION_LOG_ANCHORS[7].hash).toBe('0x29bebc3a365387cc877065e10caea7abaae142add3cc88f42ab00aa30fdc6acc');
    expect(DECISION_LOG_ANCHORS[8].hash).toBe('0x2c3b2428167e1d0e75c68e8cba7ec5d1a7738e4be435f6745fe44e8dcbbe77fc');
    expect(DECISION_LOG_ANCHORS[9].hash).toBe('0x4b13ab6ac522a987f1dbef1535bf040a6f2bca213e200ad22353ebd8483bb68f');
    expect(DECISION_LOG_ANCHORS[10].hash).toBe('0xd1d7301879a1f62102c23f09d42ee61951a40123bdc6a00fd5f4babbc24b7834');
    expect(DECISION_LOG_ANCHORS[0].anchorTx).toBe('0xcceed30cc9914907bfdfc970bd0cb79437d956a1a999efceb6a4e16f9d7cf22f');
    expect(DECISION_LOG_ANCHORS[1].anchorTx).toBe('0xde929c891d3db15575cb7ba54fe7564ddcbd9b91f1e3e9dc5e8267131d0aac23');
    expect(DECISION_LOG_ANCHORS[2].anchorTx).toBe('0x50a67f0b5fe07cf7c5afdcb4ffe22023ec75ceee1295cf9a75fada1f89022568');
    expect(DECISION_LOG_ANCHORS[3].anchorTx).toBe('0xabc56f848bcca0508d84b927d108068edd3bc558f00e9b558b873cf003ae9cd9');
    expect(DECISION_LOG_ANCHORS[4].anchorTx).toBe('0xea658a722f58aa3d150f88070ce5974aaaa5950a3db392789293b246997f3f00');
    expect(DECISION_LOG_ANCHORS[5].anchorTx).toBe('0xc7009eb0a809dec40cf21a944ee4a1f62573625ca491bfee7a1f28669b975843');
    expect(DECISION_LOG_ANCHORS[6].anchorTx).toBe('0x4a50c4ca7d04ae0c5e4f717238fb46759508db3bf793c7728355506f4a653a17');
    expect(DECISION_LOG_ANCHORS[7].anchorTx).toBe('0xdf088bd475aaab599e837db312a95989623218a1530f93ac5d508729cd77863e');
    expect(DECISION_LOG_ANCHORS[8].anchorTx).toBe('0x18170486d9c13f0e7255d08c57ff714e3c0b67e3816a6cb21a68dd0ed7d254eb');
    expect(DECISION_LOG_ANCHORS[9].anchorTx).toBe('0x5acba103d334d64363693633e0d0848dcf34880e7766a119ea3018b232f0a90b');
    expect(DECISION_LOG_ANCHORS[10].anchorTx).toBe('0x84fb854798155c2fc8f7ce555a3859b7649d82a849f8dbd1eb9f3ada1ef9a781');
    expect(DECISION_LOG_ANCHORS[0].anchorBlock).toBe(11017761);
    expect(DECISION_LOG_ANCHORS[1].anchorBlock).toBe(11018155);
    expect(DECISION_LOG_ANCHORS[2].anchorBlock).toBe(11018174);
    expect(DECISION_LOG_ANCHORS[3].anchorBlock).toBe(11019584);
    expect(DECISION_LOG_ANCHORS[4].anchorBlock).toBe(11020654);
    expect(DECISION_LOG_ANCHORS[5].anchorBlock).toBe(11020998);
    expect(DECISION_LOG_ANCHORS[6].anchorBlock).toBe(11022209);
    expect(DECISION_LOG_ANCHORS[7].anchorBlock).toBe(11022379);
    expect(DECISION_LOG_ANCHORS[8].anchorBlock).toBe(11022580);
    expect(DECISION_LOG_ANCHORS[9].anchorBlock).toBe(11023797);
    expect(DECISION_LOG_ANCHORS[10].anchorBlock).toBe(11025010);
    // All eleven v2 anchors are anchored by the agent itself (PQ signature).
    for (const row of DECISION_LOG_ANCHORS) {
      expect(row.anchoredBy).toBe('0x7a69502382a0288041e1c1584faefb4ce2a1cc3d');
    }
    // Recorded lifecycle: challenged / settled / challenged / live × 8.
    expect(DECISION_LOG_ANCHORS.map((a) => a.anchorStatus)).toEqual([2, 3, 2, 1, 1, 1, 1, 1, 1, 1, 1]);
    expect(DECISION_LOG_ANCHORS.map((a) => a.challengeDeadline)).toEqual([11018761, 11019155, 11019174, 11020584, 11021654, 11021998, 11023209, 11023379, 11023580, 11024797, 11026010]);
  });

  it('reads anchored()==true + status + reputation + agentNonce live via eth_call to the DecisionLogV2 address', async () => {
    const fetchFn = mockEvmCall();
    vi.stubGlobal('fetch', fetchFn);
    const res = await fetchDecisionLogAnchors();
    const rows = res.rows;
    expect(rows).toHaveLength(11);
    expect(res.liveTotal).toBe(11);
    expect(res.liveDiscovered).toBe(0);
    for (const row of rows) {
      expect(row.source).toBe('live');
      expect(row.anchored).toBe(true);
      expect(row.fetchedAt).toBeGreaterThan(0);
      expect(row.anchoredByLive).toBe('0x7a69502382a0288041e1c1584faefb4ce2a1cc3d');
      expect(row.reputationLive).toBe(81);
      expect(row.liveDiscovered).toBe(false);
    }
    expect(rows.map((r) => r.anchorStatusLive)).toEqual([2, 3, 2, 1, 1, 1, 1, 1, 1, 1, 1]);
    expect(rows.map((r) => r.statusLabel)).toEqual(['CHALLENGED', 'SETTLED', 'CHALLENGED', 'LIVE', 'LIVE', 'LIVE', 'LIVE', 'LIVE', 'LIVE', 'LIVE', 'LIVE']);
    expect(rows.map((r) => r.challengeDeadlineLive)).toEqual([11018761, 11019155, 11019174, 11020584, 11021654, 11021998, 11023209, 11023379, 11023580, 11024797, 11026010]);
    // Four selectors per anchor + reputation() + agentNonce() +
    // eth_blockNumber + eth_getLogs, all to the v2 contract.
    const calls = fetchFn.mock.calls.map((c) => JSON.parse(String((c[1] as { body?: string })?.body ?? '{}')));
    expect(calls.length).toBe(48);
    const ethCalls = calls.filter((call) => call.method === 'eth_call');
    expect(ethCalls.length).toBe(46);
    for (const call of ethCalls) {
      expect(call.params[0].to).toBe(DECISION_LOG_ADDRESS);
      expect(call.params[0].data).toMatch(/^0x(dd649146|95b29602|d36ad825|c6a2397a|b9f79451|c439fb3d)[0-9a-f]{64}$/);
    }
    const logCalls = calls.filter((call) => call.method === 'eth_getLogs');
    expect(logCalls).toHaveLength(1);
    expect(logCalls[0].params[0].address).toBe(DECISION_LOG_ADDRESS);
    expect(logCalls[0].params[0].topics[0]).toBe('0x0b593a30339db64c2e3004cc3effcbc7b53074ebefd9aa96ebf990623a2e293f');
    // The window is bounded: 9,000 blocks back from the head.
    expect(logCalls[0].params[0].toBlock).toBe('latest');
    expect(parseInt(logCalls[0].params[0].fromBlock, 16)).toBe(11027510 - 9000);
  });

  it('reports anchored()==false live when the chain says the hash is not anchored', async () => {
    vi.stubGlobal('fetch', mockEvmCall({ anchored: `0x${'00'.repeat(32)}` }));
    const res = await fetchDecisionLogAnchors();
    expect(res.rows.every((r) => r.source === 'live')).toBe(true);
    expect(res.rows.every((r) => r.anchored === false)).toBe(true);
    expect(res.liveTotal).toBe(11);
  });

  it('falls back to the recorded values, tagged recorded, when the RPC fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    const res = await fetchDecisionLogAnchors();
    const rows = res.rows;
    expect(rows).toHaveLength(11);
    expect(res.liveTotal).toBeNull();
    expect(res.liveDiscovered).toBe(0);
    for (const [i, row] of rows.entries()) {
      expect(row.source).toBe('recorded');
      expect(row.anchored).toBe(true);
      expect(row.anchoredByLive).toBe(DECISION_LOG_ANCHORS[i].anchoredBy);
      expect(row.anchorStatusLive).toBe(DECISION_LOG_ANCHORS[i].anchorStatus);
      expect(row.challengeDeadlineLive).toBe(DECISION_LOG_ANCHORS[i].challengeDeadline);
      expect(row.reputationLive).toBe(81);
      expect(row.fetchedAt).toBeNull();
      expect(row.liveDiscovered).toBe(false);
    }
    expect(rows.map((r) => r.statusLabel)).toEqual(['CHALLENGED', 'SETTLED', 'CHALLENGED', 'LIVE', 'LIVE', 'LIVE', 'LIVE', 'LIVE', 'LIVE', 'LIVE', 'LIVE']);
  });

  it('falls back to recorded when the RPC answers non-OK or malformed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 502, json: async () => ({}) }) as Response),
    );
    const res = await fetchDecisionLogAnchors();
    expect(res.rows.every((r) => r.source === 'recorded')).toBe(true);
    expect(res.liveTotal).toBeNull();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ result: '0x' }) }) as Response),
    );
    const res2 = await fetchDecisionLogAnchors();
    expect(res2.rows.every((r) => r.source === 'recorded')).toBe(true);
    expect(res2.liveTotal).toBeNull();
  });

  it('discovers anchors newer than the recorded list from live DecisionAnchored events', async () => {
    const hb11 = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const hb12 = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const logs = [
      // Already recorded (heartbeat-10) — must not duplicate.
      anchorLog('0xd1d7301879a1f62102c23f09d42ee61951a40123bdc6a00fd5f4babbc24b7834', '0x84fb854798155c2fc8f7ce555a3859b7649d82a849f8dbd1eb9f3ada1ef9a781', 11025010, 10),
      anchorLog(hb11, '0x1111111111111111111111111111111111111111111111111111111111111111', 11026020, 11),
      anchorLog(hb12, '0x2222222222222222222222222222222222222222222222222222222222222222', 11027230, 12),
    ];
    vi.stubGlobal('fetch', mockEvmCall({
      logs,
      agentNonce: 13,
      extraDeadlines: { aaaaaaaa: 11027020, bbbbbbbb: 11028230 },
    }));
    const res = await fetchDecisionLogAnchors();
    expect(res.rows).toHaveLength(13);
    expect(res.liveTotal).toBe(13);
    expect(res.liveDiscovered).toBe(2);
    const extras = res.rows.slice(11);
    expect(extras.map((r) => r.label)).toEqual(['heartbeat-11', 'heartbeat-12']);
    expect(extras.map((r) => r.hash)).toEqual([hb11, hb12]);
    expect(extras.map((r) => r.anchorTx)).toEqual([
      '0x1111111111111111111111111111111111111111111111111111111111111111',
      '0x2222222222222222222222222222222222222222222222222222222222222222',
    ]);
    expect(extras.map((r) => r.anchorBlock)).toEqual([11026020, 11027230]);
    expect(extras.map((r) => r.challengeDeadlineLive)).toEqual([11027020, 11028230]);
    for (const row of extras) {
      expect(row.source).toBe('live');
      expect(row.anchored).toBe(true);
      expect(row.liveDiscovered).toBe(true);
      expect(row.statusLabel).toBe('LIVE');
    }
    // The recorded heartbeat-10 appears exactly once.
    expect(res.rows.filter((r) => r.label === 'heartbeat-10')).toHaveLength(1);
  });

  it('labels a live-discovered non-heartbeat decision anchor-<nonce>', async () => {
    const hash = '0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';
    vi.stubGlobal('fetch', mockEvmCall({
      logs: [anchorLog(hash, '0x3333333333333333333333333333333333333333333333333333333333333333', 11026030, 11, 1)],
      agentNonce: 12,
      extraDeadlines: { cccccccc: 11027030 },
    }));
    const res = await fetchDecisionLogAnchors();
    expect(res.rows).toHaveLength(12);
    expect(res.rows[11].label).toBe('anchor-11');
    expect(res.rows[11].liveDiscovered).toBe(true);
  });

  it('drops the live tail but keeps the recorded rows and live total when eth_getLogs fails', async () => {
    vi.stubGlobal('fetch', mockEvmCall({ logsError: true }));
    const res = await fetchDecisionLogAnchors();
    expect(res.rows).toHaveLength(11);
    expect(res.rows.every((r) => r.liveDiscovered === false)).toBe(true);
    expect(res.liveTotal).toBe(11);
    expect(res.liveDiscovered).toBe(0);
  });

  it('reports liveTotal null when the agentNonce read fails, rows still live', async () => {
    vi.stubGlobal('fetch', mockEvmCall({ agentNonce: null }));
    const res = await fetchDecisionLogAnchors();
    expect(res.rows).toHaveLength(11);
    expect(res.rows.every((r) => r.source === 'live')).toBe(true);
    expect(res.liveTotal).toBeNull();
  });

  it('ignores malformed log rows', async () => {
    const good = anchorLog(
      '0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
      '0x4444444444444444444444444444444444444444444444444444444444444444',
      11026040, 11,
    );
    vi.stubGlobal('fetch', mockEvmCall({
      logs: [
        { topics: [], data: '0x', transactionHash: '0x00', blockNumber: '0x1' },
        { topics: ['0x0b593a30339db64c2e3004cc3effcbc7b53074ebefd9aa96ebf990623a2e293f'], data: '0x1234', transactionHash: '0x00', blockNumber: '0x1' },
        good,
      ],
      agentNonce: 12,
      extraDeadlines: { dddddddd: 11027040 },
    }));
    const res = await fetchDecisionLogAnchors();
    expect(res.rows).toHaveLength(12);
    expect(res.liveDiscovered).toBe(1);
    expect(res.rows[11].label).toBe('heartbeat-11');
  });
});

describe('DECISION_LOG_V1_ANCHORS — v1 history (pre-switch)', () => {
  it('lists the seven v1 anchors, heartbeat-1 included, and no v2 fields', () => {
    expect(DECISION_LOG_V1_ANCHORS).toHaveLength(7);
    expect(DECISION_LOG_V1_ANCHORS.map((a) => a.label)).toEqual([
      'P0.1',
      'P0.2',
      'live-unblock',
      'rotation',
      'rotation anchor-test',
      'rotation revoke',
      'heartbeat-1',
    ]);
    const hb = DECISION_LOG_V1_ANCHORS[6];
    expect(hb.hash).toBe('0xe6ec8a687f806047a7d8e5477ded94851902e35848babe0921e1ded73768332e');
    expect(hb.anchorTx).toBe('0xb313674fe652a14b20cdcd44b4ac38b60a436ef56bda360f8d9d6dfa632f0f40');
    expect(hb.anchorBlock).toBe(11018779);
    // V1 has no challenge mechanism: no anchorStatus / challengeDeadline keys.
    for (const row of DECISION_LOG_V1_ANCHORS) {
      expect(row).not.toHaveProperty('anchorStatus');
      expect(row).not.toHaveProperty('challengeDeadline');
    }
    // And the v2 list stays v2-only (heartbeat-1 is not in it).
    expect(DECISION_LOG_ANCHORS.map((a) => a.label)).not.toContain('heartbeat-1');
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
