import { describe, expect, it } from "vitest";
import {
  findTouchingTxs,
  getAiStats,
  getFlagged,
  getLatestHeight,
  listAuthzGrants,
  scanOnce,
} from "../src/indexer.js";
import type { WatcherConfig } from "../src/config.js";

const cfg: WatcherConfig = {
  rest: "https://api-testnet.qore.host",
  owner: "qor1owner",
  allowlist: [],
  limitUqor: 1_000_000n,
  flagBudget: 10,
  pollSeconds: 15,
  llmEndpoint: undefined,
  llmApiKey: undefined,
  agentKeyPath: "data/keys/agent.json",
  dataDir: "data",
  evmRpc: "https://evm-testnet.qore.host",
  decisionLog: "0xdd957eBb73FDE0697b1fAad938b777A3dab56b90",
  sealRecipient: undefined,
  labStrangerKeyPath: undefined,
  watcherMode: "local",
};

function mockFetch(routes: Record<string, unknown>): typeof fetch {
  return (async (input: unknown) => {
    const url = String(input);
    for (const [prefix, body] of Object.entries(routes)) {
      if (url.startsWith(prefix)) {
        return { ok: true, json: async () => body } as unknown as Response;
      }
    }
    return { ok: false, status: 404, json: async () => ({}) } as unknown as Response;
  }) as unknown as typeof fetch;
}

describe("indexer parsing (mocked REST)", () => {
  it("reads the latest height", async () => {
    const fetchFn = mockFetch({
      "https://api-testnet.qore.host/cosmos/base/tendermint/v1beta1/blocks/latest": {
        block: { header: { height: "10939717" } },
      },
    });
    expect(await getLatestHeight(cfg, fetchFn)).toBe(10939717);
  });

  it("reads AI stats counters", async () => {
    const fetchFn = mockFetch({
      "https://api-testnet.qore.host/qorechain/ai/v1/stats": {
        stats: { txs_routed: "87384", txs_flagged: "846", txs_rejected: "0", contracts_scored: "0" },
      },
    });
    const stats = await getAiStats(cfg, fetchFn);
    expect(stats?.txsFlagged).toBe("846");
    expect(stats?.txsRejected).toBe("0");
  });

  it("returns found:false for an unflagged tx hash", async () => {
    const fetchFn = mockFetch({
      "https://api-testnet.qore.host/qorechain/ai/v1/flagged/": { found: false, flagged: null },
    });
    const r = await getFlagged(cfg, "AA".repeat(32), fetchFn);
    expect(r).toEqual({ found: false, flagged: null });
  });

  it("parses a SendAuthorization grant and a GenericAuthorization grant", async () => {
    const fetchFn = mockFetch({
      "https://api-testnet.qore.host/cosmos/authz/v1beta1/grants/granter/": {
        grants: [
          {
            granter: "qor1owner",
            grantee: "qor1stranger",
            authorization: {
              "@type": "/cosmos.bank.v1beta1.SendAuthorization",
              spend_limit: [{ denom: "uqor", amount: "10000000" }],
            },
            expiration: "2026-12-06T00:00:00Z",
          },
          {
            granter: "qor1owner",
            grantee: "qor1agent",
            authorization: {
              "@type": "/cosmos.authz.v1beta1.GenericAuthorization",
              msg: "/cosmos.authz.v1beta1.MsgRevoke",
            },
            expiration: "2026-12-06T00:00:00Z",
          },
        ],
        pagination: { next_key: null, total: "2" },
      },
    });
    const grants = await listAuthzGrants(cfg, "qor1owner", fetchFn);
    expect(grants).toHaveLength(2);
    expect(grants[0].authorization?.["@type"]).toBe("/cosmos.bank.v1beta1.SendAuthorization");
    expect(grants[1].authorization?.msg).toBe("/cosmos.authz.v1beta1.MsgRevoke");
  });

  it("finds txs touching the owner in a height range", async () => {
    const fetchFn = mockFetch({
      "https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?": {
        txs: [
          {
            txhash: "HASH1",
            height: "100",
            tx: {
              body: {
                messages: [
                  { "@type": "/cosmos.authz.v1beta1.MsgGrant", granter: "qor1owner", grantee: "qor1stranger" },
                ],
              },
            },
          },
          {
            txhash: "HASH2",
            height: "101",
            tx: { body: { messages: [{ "@type": "/cosmos.bank.v1beta1.MsgSend", sender: "qor1unrelated" }] } },
          },
        ],
        pagination: { next_key: null },
      },
    });
    const touching = await findTouchingTxs(cfg, 100, 101, ["qor1stranger"], fetchFn);
    expect(touching.map((t) => t.hash)).toEqual(["HASH1"]);
    expect(touching[0].grantees).toEqual(["qor1stranger"]);
  });

  it("scanOnce attributes an AI flag to the grant whose grantee the tx names", async () => {
    const fetchFn = mockFetch({
      "https://api-testnet.qore.host/cosmos/base/tendermint/v1beta1/blocks/latest": {
        block: { header: { height: "200" } },
      },
      "https://api-testnet.qore.host/cosmos/authz/v1beta1/grants/granter/": {
        grants: [
          {
            granter: "qor1owner",
            grantee: "qor1stranger",
            authorization: {
              "@type": "/cosmos.bank.v1beta1.SendAuthorization",
              spend_limit: [{ denom: "uqor", amount: "100000" }],
            },
          },
        ],
        pagination: { next_key: null, total: "1" },
      },
      "https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?": {
        txs: [
          {
            txhash: "FLAGGEDHASH",
            height: "199",
            tx: {
              body: {
                messages: [
                  { "@type": "/cosmos.authz.v1beta1.MsgExec", granter: "qor1owner", grantee: "qor1stranger" },
                ],
              },
            },
          },
        ],
        pagination: { next_key: null },
      },
      "https://api-testnet.qore.host/qorechain/ai/v1/flagged/FLAGGEDHASH": {
        found: true,
        flagged: { tx_hash: "FLAGGEDHASH", score: 0.9 },
      },
      "https://api-testnet.qore.host/qorechain/ai/v1/stats": {
        stats: { txs_routed: "1", txs_flagged: "1", txs_rejected: "0", contracts_scored: "0" },
      },
    });
    const scan = await scanOnce(cfg, 199, {}, fetchFn);
    expect(scan.height).toBe(200);
    expect(scan.grants).toHaveLength(1);
    expect(scan.grants[0].aiFlagged).toBe(true);
    expect(scan.flagged.FLAGGEDHASH?.found).toBe(true);
  });
});
