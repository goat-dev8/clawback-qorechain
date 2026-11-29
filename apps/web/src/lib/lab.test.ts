import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchLatestHeight,
  fetchTxByHash,
  findAgentRevokeTx,
  searchAgentTxs,
  verifySpendRefusal,
} from './data';

const OWNER = 'qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz';
const AGENT = 'qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9';
const STRANGER = 'qor1lwde06upms3923ldzcurtt5ex2xujg6kcpl55l';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Route mocked fetch by URL substring, like grants.test.ts. */
function mockFetch(routes: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      for (const [prefix, body] of Object.entries(routes)) {
        if (url.includes(prefix)) {
          return { ok: true, status: 200, json: async () => body } as Response;
        }
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    }),
  );
}

const REVOKE_TX = {
  tx: {
    body: {
      memo: 'clawback:0123456789abcdef',
      messages: [
        {
          '@type': '/cosmos.authz.v1beta1.MsgExec',
          grantee: AGENT,
          msgs: [
            {
              '@type': '/cosmos.authz.v1beta1.MsgRevoke',
              granter: OWNER,
              grantee: STRANGER,
              msg_type_url: '/cosmos.bank.v1beta1.MsgSend',
            },
          ],
        },
      ],
    },
  },
  tx_response: { txhash: 'REVOKEHASH', code: 0, height: '10950010', raw_log: '' },
};

const REFUSED_TX = {
  tx: {
    body: {
      memo: '',
      messages: [
        {
          '@type': '/cosmos.authz.v1beta1.MsgExec',
          grantee: STRANGER,
          msgs: [
            {
              '@type': '/cosmos.bank.v1beta1.MsgSend',
              from_address: OWNER,
              to_address: 'qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw',
              amount: [{ denom: 'uqor', amount: '10000' }],
            },
          ],
        },
      ],
    },
  },
  tx_response: {
    txhash: 'SPENDHASH',
    code: 2,
    height: '10950012',
    raw_log: `failed to execute message; message index: 0: failed to get grant with given granter: ${OWNER}, grantee: ${STRANGER} & msgType: /cosmos.bank.v1beta1.MsgSend : authorization not found`,
  },
};

/** The lab expectation: the refusal must be bound to THIS grant. */
const LAB_EXPECTED = {
  granter: OWNER,
  grantee: STRANGER,
  msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
  maxAmountUqor: 50_000,
};

describe('fetchTxByHash', () => {
  it('parses the inner MsgRevoke out of a MsgExec tx', async () => {
    mockFetch({ '/cosmos/tx/v1beta1/txs/REVOKEHASH': REVOKE_TX });
    const tx = await fetchTxByHash('REVOKEHASH');
    expect(tx.code).toBe(0);
    expect(tx.height).toBe(10950010);
    expect(tx.memo).toBe('clawback:0123456789abcdef');
    expect(tx.innerRevoke).toEqual({ granter: OWNER, grantee: STRANGER, msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend' });
  });

  it('throws a plain error on a missing tx', async () => {
    mockFetch({});
    await expect(fetchTxByHash('NOPE')).rejects.toThrow('Chain returned HTTP 404');
  });
});

describe('fetchLatestHeight', () => {
  it('reads the latest block height', async () => {
    mockFetch({ '/cosmos/base/tendermint/v1beta1/blocks/latest': { block: { header: { height: '10951614' } } } });
    await expect(fetchLatestHeight()).resolves.toBe(10951614);
  });
});

describe('searchAgentTxs + findAgentRevokeTx', () => {
  it('finds the agent revoke at or after the grant height', async () => {
    mockFetch({
      '/api/qore-rpc/tx_search': {
        result: {
          txs: [
            { hash: 'REVOKEHASH', height: '10950010' },
            { hash: 'OTHERHASH', height: '10950002' },
          ],
        },
      },
      '/cosmos/tx/v1beta1/txs/REVOKEHASH': REVOKE_TX,
      '/cosmos/tx/v1beta1/txs/OTHERHASH': { tx: { body: { memo: '', messages: [] } }, tx_response: { txhash: 'OTHERHASH', code: 0, height: '10950002', raw_log: '' } },
    });
    const found = await findAgentRevokeTx({ owner: OWNER, agent: AGENT, grantee: STRANGER, minHeight: 10950005 });
    expect(found).toEqual({ txHash: 'REVOKEHASH', height: 10950010, memo: 'clawback:0123456789abcdef' });
  });

  it('returns null when no agent tx revokes that grant', async () => {
    mockFetch({
      '/api/qore-rpc/tx_search': { result: { txs: [{ hash: 'OTHERHASH', height: '10950002' }] } },
      '/cosmos/tx/v1beta1/txs/OTHERHASH': { tx: { body: { memo: '', messages: [] } }, tx_response: { txhash: 'OTHERHASH', code: 0, height: '10950002', raw_log: '' } },
    });
    await expect(
      findAgentRevokeTx({ owner: OWNER, agent: AGENT, grantee: STRANGER, minHeight: 10950000 }),
    ).resolves.toBeNull();
  });

  it('finds the agent revoke on a later page, not just the first 10', async () => {
    // Page 1: 50 filler txs, all at/after the grant height, none a
    // revoke of this grant. Page 2: the revoke. The old first-10-only
    // search would have missed it and reported "not-revoked".
    const filler = Array.from({ length: 50 }, (_, i) => ({ hash: `FILL${i}`, height: '10950020' }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/api/qore-rpc/tx_search')) {
          const page = url.includes('page=2') ? 2 : 1;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              result: { txs: page === 1 ? filler : [{ hash: 'REVOKEHASH', height: '10950010' }] },
            }),
          } as Response;
        }
        if (url.includes('/cosmos/tx/v1beta1/txs/REVOKEHASH')) {
          return { ok: true, status: 200, json: async () => REVOKE_TX } as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ tx: { body: { memo: '', messages: [] } }, tx_response: { txhash: 'X', code: 0, height: '10950020', raw_log: '' } }),
        } as Response;
      }),
    );
    const found = await findAgentRevokeTx({ owner: OWNER, agent: AGENT, grantee: STRANGER, minHeight: 10950005 });
    expect(found).toEqual({ txHash: 'REVOKEHASH', height: 10950010, memo: 'clawback:0123456789abcdef' });
  });

  it('stops paging once a page is older than the grant height', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('/api/qore-rpc/tx_search')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ result: { txs: [{ hash: 'OLDHASH', height: '10949999' }] } }),
        } as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    });
    vi.stubGlobal('fetch', fetchFn);
    await expect(
      findAgentRevokeTx({ owner: OWNER, agent: AGENT, grantee: STRANGER, minHeight: 10950000 }),
    ).resolves.toBeNull();
    expect(fetchFn.mock.calls.filter(([u]: [string]) => u.includes('tx_search'))).toHaveLength(1);
  });

  it('searchAgentTxs returns newest-first hashes and heights', async () => {
    mockFetch({
      '/api/qore-rpc/tx_search': { result: { txs: [{ hash: 'H1', height: '10950010' }, { hash: 'H2', height: '10950009' }] } },
    });
    await expect(searchAgentTxs(AGENT)).resolves.toEqual([
      { hash: 'H1', height: 10950010 },
      { hash: 'H2', height: 10950009 },
    ]);
  });
});

describe('verifySpendRefusal', () => {
  it('accepts a failed spend bound to this lab grant', async () => {
    mockFetch({ '/cosmos/tx/v1beta1/txs/SPENDHASH': REFUSED_TX });
    const out = await verifySpendRefusal('SPENDHASH', LAB_EXPECTED);
    expect(out.refused).toBe(true);
    expect(out.code).toBe(2);
    expect(out.height).toBe(10950012);
  });

  it('rejects a historical refusal from another owner (L2)', async () => {
    // The real CC6D939B… shape: code 2, "authorization not found" —
    // but for a different granter/grantee. The old check accepted it.
    const otherOwner = 'qor1otherowner000000000000000000000000000000';
    const otherStranger = 'qor1otherstranger00000000000000000000000000';
    mockFetch({
      '/cosmos/tx/v1beta1/txs/OLDHASH': {
        tx: {
          body: {
            memo: '',
            messages: [
              {
                '@type': '/cosmos.authz.v1beta1.MsgExec',
                grantee: otherStranger,
                msgs: [
                  {
                    '@type': '/cosmos.bank.v1beta1.MsgSend',
                    from_address: otherOwner,
                    to_address: 'qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw',
                    amount: [{ denom: 'uqor', amount: '10000' }],
                  },
                ],
              },
            ],
          },
        },
        tx_response: {
          txhash: 'OLDHASH',
          code: 2,
          height: '10950012',
          raw_log: `failed to execute message; message index: 0: failed to get grant with given granter: ${otherOwner}, grantee: ${otherStranger} & msgType: /cosmos.bank.v1beta1.MsgSend : authorization not found`,
        },
      },
    });
    const out = await verifySpendRefusal('OLDHASH', LAB_EXPECTED);
    expect(out.refused).toBe(false);
    expect(out.mismatch).toMatch(/different grant|not the lab stranger/);
  });

  it('rejects a refusal for a spend above the lab grant limit', async () => {
    const big = JSON.parse(JSON.stringify(REFUSED_TX)) as typeof REFUSED_TX;
    (big.tx.body.messages[0] as Record<string, unknown>).msgs = [
      {
        '@type': '/cosmos.bank.v1beta1.MsgSend',
        from_address: OWNER,
        to_address: 'qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw',
        amount: [{ denom: 'uqor', amount: '100000' }],
      },
    ];
    mockFetch({ '/cosmos/tx/v1beta1/txs/BIGHASH': big });
    const out = await verifySpendRefusal('BIGHASH', LAB_EXPECTED);
    expect(out.refused).toBe(false);
    expect(out.mismatch).toMatch(/above the lab grant/);
  });

  it('rejects a spend that succeeded', async () => {
    mockFetch({
      '/cosmos/tx/v1beta1/txs/OKHASH': {
        tx: { body: { memo: '', messages: [] } },
        tx_response: { txhash: 'OKHASH', code: 0, height: '10950012', raw_log: '' },
      },
    });
    const out = await verifySpendRefusal('OKHASH', LAB_EXPECTED);
    expect(out.refused).toBe(false);
  });
});
