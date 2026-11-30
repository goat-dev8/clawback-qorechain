import { describe, expect, it, vi, beforeEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { discoverOwners } from "../src/indexer.js";
import { ATTACK_LAB_STRANGER, isLabGrant } from "../src/labSpend.js";

// Owner discovery: the grants-to-agent endpoint is the registration —
// anyone who installs the agent is discovered from the next pass.
describe("discoverOwners", () => {
  function mockFetch(grants: unknown[]): typeof fetch {
    return (async () => ({
      ok: true,
      json: async () => ({ grants, pagination: { next_key: null } }),
    })) as unknown as typeof fetch;
  }

  const cfg = { rest: "https://api-testnet.qore.host" } as never;
  const agent = "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l";

  it("returns distinct granters holding a live MsgRevoke grant to the agent", async () => {
    const owners = await discoverOwners(
      cfg,
      agent,
      mockFetch([
        {
          granter: "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
          grantee: agent,
          authorization: {
            "@type": "/cosmos.authz.v1beta1.GenericAuthorization",
            msg: "/cosmos.authz.v1beta1.MsgRevoke",
          },
        },
        {
          granter: "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
          grantee: agent,
          authorization: {
            "@type": "/cosmos.authz.v1beta1.GenericAuthorization",
            msg: "/cosmos.feegrant.v1beta1.MsgRevokeAllowance",
          },
        },
        {
          granter: "qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6",
          grantee: agent,
          authorization: {
            "@type": "/cosmos.authz.v1beta1.GenericAuthorization",
            msg: "/cosmos.authz.v1beta1.MsgRevoke",
          },
        },
      ]),
    );
    expect(owners.sort()).toEqual(
      [
        "qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6",
        "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
      ].sort(),
    );
  });

  it("a granter holding ONLY MsgRevokeAllowance is NOT discovered", async () => {
    const owners = await discoverOwners(
      cfg,
      agent,
      mockFetch([
        {
          granter: "qor1allowanceonly",
          grantee: agent,
          authorization: {
            "@type": "/cosmos.authz.v1beta1.GenericAuthorization",
            msg: "/cosmos.feegrant.v1beta1.MsgRevokeAllowance",
          },
        },
      ]),
    );
    expect(owners).toEqual([]);
  });

  it("no grants -> no owners", async () => {
    expect(await discoverOwners(cfg, agent, mockFetch([]))).toEqual([]);
  });
});

describe("isLabGrant", () => {
  it("matches only the Attack Lab stranger's authz MsgSend grant", () => {
    expect(isLabGrant("authz", ATTACK_LAB_STRANGER, "/cosmos.bank.v1beta1.MsgSend")).toBe(true);
    expect(isLabGrant("authz", "qor1lwde06upms3923ldzcurtt5ex2xujg6kcpl55l", "/cosmos.bank.v1beta1.MsgSend")).toBe(false);
    expect(isLabGrant("feegrant", ATTACK_LAB_STRANGER, "/cosmos.bank.v1beta1.MsgSend")).toBe(false);
    expect(isLabGrant("authz", ATTACK_LAB_STRANGER, "/cosmos.authz.v1beta1.MsgRevoke")).toBe(false);
  });
});

describe("attemptLabSpend (mocked broadcaster)", () => {
  it("broadcasts MsgExec{MsgSend} from the granter, 1,000 uqor, with the lab memo", async () => {
    const { attemptLabSpend } = await import("../src/labSpend.js");
    const seen: { messages: unknown[]; memo?: string }[] = [];
    const strangerTx = {
      signAndBroadcast: vi.fn(async (messages: unknown[], _fee: unknown, memo?: string) => {
        seen.push({ messages, memo });
        return { transactionHash: "SPENDTX", code: 0, height: 11016001 };
      }),
    } as never;
    const res = await attemptLabSpend(
      strangerTx,
      ATTACK_LAB_STRANGER,
      "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
      "spend-before",
    );
    expect(res.txHash).toBe("SPENDTX");
    expect(res.code).toBe(0);
    expect(seen).toHaveLength(1);
    expect(seen[0].memo).toBe("clawback-lab:spend-before");
    const exec = (seen[0].messages as { typeUrl: string }[])[0];
    expect(exec.typeUrl).toBe("/cosmos.authz.v1beta1.MsgExec");
  });
});
