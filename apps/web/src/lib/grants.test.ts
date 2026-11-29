import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchConnectedGrants,
  fetchFeegrants,
  fetchGrants,
  formatUqor,
  grantRowToInput,
  sumUqorLimit,
} from './data';
import { decideGrant, DEFAULT_POLICY } from './rules';

const GRANTER = 'qor1f5yzt3au8nkgmswey6cszhfyre573duqy60x2m';
const GRANTEE = 'qor1h3y6anqt9ptsft95xeuvluqvdy7909f4lk9prn';

afterEach(() => {
  vi.unstubAllGlobals();
});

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

describe('sumUqorLimit / formatUqor', () => {
  it('sums only the uqor coins', () => {
    expect(sumUqorLimit([{ denom: 'uqor', amount: '50000' }, { denom: 'uatom', amount: '7' }])).toBe(50_000);
    expect(sumUqorLimit([{ denom: 'uatom', amount: '7' }])).toBeNull();
    expect(sumUqorLimit(undefined)).toBeNull();
  });

  it('formats uqor as QOR', () => {
    expect(formatUqor(50_000)).toBe('0.05 QOR');
    expect(formatUqor(1_000_000)).toBe('1 QOR');
    expect(formatUqor(100_000)).toBe('0.1 QOR');
  });
});

describe('fetchGrants (mocked REST)', () => {
  it('parses spend limits and the SendAuthorization msg type', async () => {
    mockFetch({
      '/cosmos/authz/v1beta1/grants/granter/': {
        grants: [
          {
            granter: GRANTER,
            grantee: GRANTEE,
            authorization: {
              '@type': '/cosmos.bank.v1beta1.SendAuthorization',
              spend_limit: [{ denom: 'uqor', amount: '50000' }],
            },
            expiration: '2026-12-06T00:00:00Z',
          },
        ],
      },
    });
    const grants = await fetchGrants(GRANTER);
    expect(grants).toHaveLength(1);
    expect(grants[0].msgTypeUrl).toBe('/cosmos.bank.v1beta1.MsgSend');
    expect(grants[0].spendLimitUqor).toBe(50_000);
    expect(grants[0].spendLimitText).toBe('0.05 QOR');
    expect(grants[0].expiration).toBe('2026-12-06T00:00:00Z');
  });

  it('throws a plain error on a non-OK chain response', async () => {
    mockFetch({});
    await expect(fetchGrants(GRANTER)).rejects.toThrow('Chain returned HTTP 404');
  });
});

describe('fetchFeegrants (mocked REST)', () => {
  it('parses the allowances list endpoint', async () => {
    mockFetch({
      '/cosmos/feegrant/v1beta1/allowances/': {
        allowances: [
          {
            granter: GRANTER,
            grantee: GRANTEE,
            allowance: {
              '@type': '/cosmos.feegrant.v1beta1.BasicAllowance',
              spend_limit: [{ denom: 'uqor', amount: '1000000' }],
              expiration: '2026-12-06T00:00:00Z',
            },
          },
        ],
        pagination: { next_key: null, total: '1' },
      },
    });
    const rows = await fetchFeegrants(GRANTER);
    expect(rows).toHaveLength(1);
    expect(rows[0].grantee).toBe(GRANTEE);
    expect(rows[0].spendLimitUqor).toBe(1_000_000);
    expect(rows[0].spendLimitText).toBe('1 QOR');
  });

  it('returns an empty list when the granter has no allowances', async () => {
    mockFetch({ '/cosmos/feegrant/v1beta1/allowances/': { allowances: [], pagination: { next_key: null, total: '0' } } });
    await expect(fetchFeegrants(GRANTER)).resolves.toEqual([]);
  });
});

describe('fetchConnectedGrants + rules verdict (mocked REST)', () => {
  it('reads authz + feegrants together and each maps to a rules verdict', async () => {
    mockFetch({
      '/cosmos/authz/v1beta1/grants/granter/': {
        grants: [
          {
            granter: GRANTER,
            grantee: GRANTEE,
            authorization: { '@type': '/cosmos.bank.v1beta1.SendAuthorization', spend_limit: [{ denom: 'uqor', amount: '50000' }] },
          },
        ],
      },
      '/cosmos/feegrant/v1beta1/allowances/': {
        allowances: [
          {
            granter: GRANTER,
            grantee: GRANTEE,
            allowance: { '@type': '/cosmos.feegrant.v1beta1.BasicAllowance', spend_limit: [{ denom: 'uqor', amount: '1000000' }] },
          },
        ],
      },
    });
    const { authz, feegrants } = await fetchConnectedGrants(GRANTER);
    expect(authz).toHaveLength(1);
    expect(feegrants).toHaveLength(1);

    // No allow-list is set on this page, so the rules engine flags the
    // unknown grantee as a revoke candidate — the same rule as Decisions.
    const verdict = decideGrant(grantRowToInput(authz[0], 'authz'), DEFAULT_POLICY);
    expect(verdict.decision).toBe('revoke');
    expect(verdict.hits.map((h) => h.rule)).toContain('unknown-grantee');

    // Feegrants are revoke candidates on the same conditions as authz
    // grants since the W-1 re-enablement (29 Nov 2026): this unknown
    // grantee's allowance is a revoke proposal, not read-only.
    const feeVerdict = decideGrant(grantRowToInput(feegrants[0], 'feegrant'), DEFAULT_POLICY);
    expect(feeVerdict.decision).toBe('revoke');
    expect(feeVerdict.hits.map((h) => h.rule)).toContain('unknown-grantee');
  });
});
