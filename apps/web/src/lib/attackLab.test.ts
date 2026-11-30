import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ATTACK_LAB_STRANGER,
  classifyLabSpendTx,
  decodeRevert,
  findLabSpendTxs,
} from './attackLab';
import type { ChainTx } from './data';

afterEach(() => {
  vi.unstubAllGlobals();
});

const GRANTER = 'qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz';

function spendTx(over: Partial<ChainTx> & { innerSpend?: ChainTx['innerSpend'] }): ChainTx {
  return {
    hash: 'ABC',
    code: 0,
    height: 11017000,
    rawLog: '',
    memo: '',
    messages: [],
    innerSpend: {
      msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
      fromAddress: GRANTER,
      toAddress: ATTACK_LAB_STRANGER,
      amountUqor: 1000,
    },
    ...over,
  };
}

describe('decodeRevert', () => {
  it('pulls the granter/grantee/msgType triple out of the raw log', () => {
    const raw =
      'failed to execute message; message index: 0: authorization not found for granter: qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz, grantee: qor16vsrv28l7ysj9py6q3mumacavz0lqecp339qhg & msgType: /cosmos.bank.v1beta1.MsgSend: authorization not found';
    const out = decodeRevert(raw);
    expect(out.short).toContain('authorization not found');
    expect(out.triple).toEqual({
      granter: GRANTER,
      grantee: ATTACK_LAB_STRANGER,
      msgType: '/cosmos.bank.v1beta1.MsgSend',
    });
    expect(out.verbatim).toBe(raw);
  });

  it('names the refusal even when the log carries no triple', () => {
    const out = decodeRevert('authorization not found');
    expect(out.short).toContain('authorization not found');
    expect(out.triple).toBeUndefined();
  });

  it('falls back to the first raw-log line for other failures', () => {
    const out = decodeRevert('out of gas in location: ...; gasWanted: 400000');
    expect(out.short).toContain('out of gas');
    expect(out.verbatim).toContain('out of gas');
  });
});

describe('classifyLabSpendTx', () => {
  const opts = { granter: GRANTER, plantHeight: 11017000, revokeHeight: 11017100 };

  it('a succeeded spend before the revoke is spend-before', () => {
    const out = classifyLabSpendTx(spendTx({ hash: 'BEFORE', code: 0, height: 11017050 }), opts);
    expect(out?.kind).toBe('spend-before');
    expect(out?.hash).toBe('BEFORE');
    expect(out?.amountUqor).toBe(1000);
  });

  it('a succeeded spend in the SAME block as the revoke is spend-before (it must have executed first)', () => {
    // Live case 30 Nov 2026: recorded run, spend-before and revoke both
    // in block 11020415. Code 0 proves the grant was live at execution,
    // so the spend ran before the revoke in block order.
    const out = classifyLabSpendTx(spendTx({ hash: 'BEFORE-SAME-BLOCK', code: 0, height: 11017100 }), opts);
    expect(out?.kind).toBe('spend-before');
    expect(out?.hash).toBe('BEFORE-SAME-BLOCK');
  });

  it('a refused spend after the revoke is spend-after', () => {
    const out = classifyLabSpendTx(
      spendTx({
        hash: 'AFTER',
        code: 2,
        height: 11017150,
        rawLog: 'authorization not found for granter: x, grantee: y & msgType: /cosmos.bank.v1beta1.MsgSend',
      }),
      opts,
    );
    expect(out?.kind).toBe('spend-after');
    expect(out?.code).toBe(2);
  });

  it('a succeeded spend AFTER the revoke is not a lab spend (it would mean the grant is still live)', () => {
    expect(classifyLabSpendTx(spendTx({ code: 0, height: 11017150 }), opts)).toBeNull();
  });

  it('a refused spend BEFORE the revoke is not a lab spend', () => {
    expect(
      classifyLabSpendTx(spendTx({ code: 2, height: 11017050, rawLog: 'authorization not found' }), opts),
    ).toBeNull();
  });

  it('a spend from another granter is not a lab spend', () => {
    expect(
      classifyLabSpendTx(
        spendTx({ innerSpend: { msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend', fromAddress: 'qor1someoneelse', toAddress: ATTACK_LAB_STRANGER, amountUqor: 1000 } }),
        opts,
      ),
    ).toBeNull();
  });

  it('a non-spend tx is not a lab spend', () => {
    expect(classifyLabSpendTx(spendTx({ innerSpend: undefined }), opts)).toBeNull();
  });
});

describe('findLabSpendTxs', () => {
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

  const BEFORE = {
    tx: {
      body: {
        memo: 'clawback-lab:spend-before',
        messages: [
          {
            '@type': '/cosmos.authz.v1beta1.MsgExec',
            grantee: ATTACK_LAB_STRANGER,
            msgs: [
              {
                '@type': '/cosmos.bank.v1beta1.MsgSend',
                from_address: GRANTER,
                to_address: ATTACK_LAB_STRANGER,
                amount: [{ denom: 'uqor', amount: '1000' }],
              },
            ],
          },
        ],
      },
    },
    tx_response: { txhash: 'BEFOREHASH', code: 0, height: '11017050', raw_log: '[]' },
  };
  const AFTER = {
    tx: {
      body: {
        memo: 'clawback-lab:spend-after',
        messages: [
          {
            '@type': '/cosmos.authz.v1beta1.MsgExec',
            grantee: ATTACK_LAB_STRANGER,
            msgs: [
              {
                '@type': '/cosmos.bank.v1beta1.MsgSend',
                from_address: GRANTER,
                to_address: ATTACK_LAB_STRANGER,
                amount: [{ denom: 'uqor', amount: '1000' }],
              },
            ],
          },
        ],
      },
    },
    tx_response: {
      txhash: 'AFTERHASH',
      code: 2,
      height: '11017150',
      raw_log: `authorization not found for granter: ${GRANTER}, grantee: ${ATTACK_LAB_STRANGER} & msgType: /cosmos.bank.v1beta1.MsgSend`,
    },
  };

  it('finds both attempts from tx_search + per-tx reads', async () => {
    mockFetch({
      '/api/qore-rpc/tx_search': {
        result: {
          txs: [
            { hash: 'AFTERHASH', height: '11017150' },
            { hash: 'BEFOREHASH', height: '11017050' },
          ],
        },
      },
      AFTERHASH: AFTER,
      BEFOREHASH: BEFORE,
    });
    const out = await findLabSpendTxs({
      stranger: ATTACK_LAB_STRANGER,
      granter: GRANTER,
      plantHeight: 11017000,
      revokeHeight: 11017100,
    });
    expect(out.before?.hash).toBe('BEFOREHASH');
    expect(out.after?.hash).toBe('AFTERHASH');
    expect(out.after?.code).toBe(2);
    expect(out.scanned).toBe(2);
  });

  it('returns nulls (not errors) when an attempt is missing', async () => {
    mockFetch({
      '/api/qore-rpc/tx_search': { result: { txs: [{ hash: 'BEFOREHASH', height: '11017050' }] } },
      BEFOREHASH: BEFORE,
    });
    const out = await findLabSpendTxs({
      stranger: ATTACK_LAB_STRANGER,
      granter: GRANTER,
      plantHeight: 11017000,
      revokeHeight: 11017100,
    });
    expect(out.before?.hash).toBe('BEFOREHASH');
    expect(out.after).toBeNull();
  });
});
