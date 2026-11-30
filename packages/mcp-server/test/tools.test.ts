/**
 * Unit tests for the MCP tools. Chain access is mocked (global fetch);
 * the decision log uses a temp dir; the agent connection is a fake
 * TxClient that returns a canned broadcast result — so no test here
 * touches the real chain or the real agent key. Live behaviour is
 * covered by test/mcp-client-test.mjs against the real server.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { MsgRevoke } from "cosmjs-types/cosmos/authz/v1beta1/tx";
import { AGENT_ADDRESS } from "@clawback/watcher/dist/config.js";
import { buildDecisionEntry, Store } from "@clawback/watcher/dist/store.js";
import { preTxHash } from "../src/tools.js";
import type { McpConfig } from "../src/config.js";
import { makeContext, toolListDecisions, toolListGrants, toolRevoke, toolStatus, toolVerifyAnchor, toolVerifyDecision } from "../src/tools.js";
import type { AgentConnector } from "../src/agent.js";

const OWNER = "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz";
const REST = "https://api-testnet.qore.host";
const STRANGER = "qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw";
/** A different stranger, used only for the seeded log entry, so the seed
 * never collides with the mocked live grant under test (the revoke
 * dedupe keys on grantee+msg+expiration). */
const SEED_GRANTEE = "qor1klg9latecwmw30c9fdkaqp8fhnh93f7788y03l";
const SEND = "/cosmos.bank.v1beta1.MsgSend";

function testCfg(dataDir: string): McpConfig {
  return {
    rest: REST,
    owner: OWNER,
    allowlist: [],
    limitUqor: 1000000n,
    flagBudget: 10,
    pollSeconds: 15,
    llmEndpoint: undefined,
    llmApiKey: undefined,
    agentKeyPath: path.join(dataDir, "keys", "agent-unified.json"),
    dataDir,
    evmRpc: "https://evm-testnet.qore.host",
    decisionLog: "0xdd957eBb73FDE0697b1fAad938b777A3dab56b90",
    sealRecipient: undefined,
    labStrangerKeyPath: undefined,
    watcherMode: "local",
    agentKeyPathResolved: path.join(dataDir, "keys", "agent-unified.json"),
    httpPort: 3001,
  };
}

function fakeAgent(): AgentConnector {
  return {
    keyConfigured: true,
    keyPath: "/nonexistent/agent-unified.json",
    agentAddress: AGENT_ADDRESS,
    connect: async () => ({
      client: {},
      tx: {
        senderAddress: AGENT_ADDRESS,
        signAndBroadcast: async () => ({
          transactionHash: "ABCD1234",
          code: 0,
          height: 11016001,
          gasUsed: 1n,
          gasWanted: 1n,
        }),
      },
      agentAddress: AGENT_ADDRESS,
      evmAddress: "0x7a6950230000000000000000000000000000000000",
      // A VALID secp256k1 key that is NOT the agent's key: canSignForAccount
      // fails, so anchorDecision throws the "cannot sign" guard — the
      // revoke still stands and the error is reported, not hidden.
      evmPrivateKey: new Uint8Array(32).fill(1),
    }),
  } as unknown as AgentConnector;
}

function noKeyAgent(): AgentConnector {
  return {
    keyConfigured: false,
    keyPath: "/nonexistent/agent-unified.json",
    agentAddress: null,
    connect: async () => {
      throw new Error("No agent key file");
    },
  } as unknown as AgentConnector;
}

/** Mock fetch for the Cosmos REST surface scanOnce/status use. */
function mockRest(grants: unknown[]) {
  return vi.fn(async (url: string) => {
    const u = String(url);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (u.includes("/cosmos/base/tendermint/v1beta1/blocks/latest")) {
      return json({ block: { header: { height: "11016000" } } });
    }
    if (u.includes("/cosmos/authz/v1beta1/grants/granter/")) {
      return json({ grants });
    }
    if (u.includes("/cosmos/authz/v1beta1/grants/grantee/")) {
      // Owner discovery: the deployer granted the agent MsgRevoke.
      return json({
        grants: [
          { granter: OWNER, authorization: { msg: "/cosmos.authz.v1beta1.MsgRevoke" } },
        ],
      });
    }
    if (u.includes("/cosmos/feegrant/v1beta1/allowance/")) {
      return json({ allowance: null });
    }
    if (u.includes("/qorechain/ai/v1/stats")) {
      return json({ stats: { txs_routed: "1", txs_flagged: "0", txs_rejected: "0", contracts_scored: "0" } });
    }
    return new Response("not found", { status: 404 });
  });
}

function strangerSendGrant(expiration = "2026-12-06T05:51:44Z") {
  return {
    granter: OWNER,
    grantee: STRANGER,
    authorization: {
      "@type": "/cosmos.bank.v1beta1.SendAuthorization",
      spend_limit: [{ denom: "uqor", amount: "50000" }],
    },
    expiration,
  };
}

async function toolJson(res: { content: { type: string; text: string }[] }) {
  return JSON.parse(res.content[0].text) as Record<string, any>;
}

describe("mcp tools (mocked chain)", () => {
  let dir: string;
  let store: Store;
  const origFetch = globalThis.fetch;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "clawback-mcp-test-"));
    store = new Store(dir);
    const e1 = buildDecisionEntry({
      owner: OWNER,
      grantee: SEED_GRANTEE,
      kind: "authz",
      msgTypeUrl: SEND,
      decision: "revoke",
      rulesHit: ["R-UNKNOWN"],
      explanation: "test entry",
      llmText: null,
      llmPrompt: null,
      aiFlagged: false,
      txHash: "61DD9C240BD89C92507C4D0BF0A35928765A2500DEF59E3F9BFE2CD1A5996907",
      grantExpiration: "2026-12-06T03:07:08Z",
    });
    await store.appendDecision(e1);
  });

  afterEach(async () => {
    globalThis.fetch = origFetch;
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it("list_decisions returns entries with a clean integrity check", async () => {
    const ctx = makeContext(testCfg(dir), noKeyAgent());
    const out = await toolJson(await toolListDecisions(ctx, { limit: 10 }));
    expect(out.ok).toBe(true);
    expect(out.total).toBe(1);
    expect(out.integrity.ok).toBe(true);
    expect(out.decisions[0].grantee).toBe(SEED_GRANTEE);
  });

  it("list_decisions flags a tampered entry as BAD", async () => {
    const raw = await readFile(path.join(dir, "decisions.jsonl"), "utf8");
    const tampered = raw.replace('"decision":"revoke"', '"decision":"keep"');
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path.join(dir, "decisions.jsonl"), tampered);
    const ctx = makeContext(testCfg(dir), noKeyAgent());
    const out = await toolJson(await toolListDecisions(ctx, { limit: 10 }));
    expect(out.integrity.ok).toBe(false);
    expect(out.integrity.bad.length).toBe(1);
  });

  it("status reports head, counts and key state", async () => {
    globalThis.fetch = mockRest([strangerSendGrant()]) as unknown as typeof fetch;
    const ctx = makeContext(testCfg(dir), noKeyAgent());
    const out = await toolJson(await toolStatus(ctx));
    expect(out.ok).toBe(true);
    expect(out.chainHead).toBe(11016000);
    expect(out.decisionsLogged).toBe(1);
    expect(out.decisionLogIntegrity.ok).toBe(true);
    expect(out.liveGrants).toEqual({ authz: 1, feegrant: 0 });
    expect(out.discoveredOwners).toEqual([OWNER]);
    expect(out.agentKeyConfigured).toBe(false);
  });

  it("list_grants evaluates the stranger grant as revoke (R-UNKNOWN)", async () => {
    globalThis.fetch = mockRest([strangerSendGrant()]) as unknown as typeof fetch;
    const ctx = makeContext(testCfg(dir), noKeyAgent());
    const out = await toolJson(await toolListGrants(ctx));
    expect(out.ok).toBe(true);
    expect(out.grants).toHaveLength(1);
    expect(out.grants[0].verdict).toBe("revoke");
    expect(out.grants[0].rulesHit).toContain("R-UNKNOWN");
    expect(out.counts.revokeVerdicts).toBe(1);
  });

  it("revoke dry-run returns the exact MsgExec without signing", async () => {
    globalThis.fetch = mockRest([strangerSendGrant()]) as unknown as typeof fetch;
    const ctx = makeContext(testCfg(dir), noKeyAgent());
    const out = await toolJson(
      await toolRevoke(ctx, { grantee: STRANGER, kind: "authz", msgTypeUrl: SEND, dryRun: true }),
    );
    expect(out.ok).toBe(true);
    expect(out.dryRun).toBe(true);
    expect(out.verdict).toBe("revoke");
    expect(out.message.typeUrl).toBe("/cosmos.authz.v1beta1.MsgExec");
    expect(out.message.grantee).toBe(AGENT_ADDRESS);
    expect(out.message.msgs[0].typeUrl).toBe("/cosmos.authz.v1beta1.MsgRevoke");
    const inner = MsgRevoke.decode(Buffer.from(out.message.msgs[0].valueBase64, "base64"));
    expect(inner.granter).toBe(OWNER);
    expect(inner.grantee).toBe(STRANGER);
    expect(inner.msgTypeUrl).toBe(SEND);
    expect(out.memo).toMatch(/^clawback:[0-9a-f]{16}$/);
    // Nothing appended: a dry run writes no decision.
    expect((await store.loadDecisions()).length).toBe(1);
  });

  it("revoke live (mocked signer) submits, logs and dedupes", async () => {
    globalThis.fetch = mockRest([strangerSendGrant()]) as unknown as typeof fetch;
    const ctx = makeContext(testCfg(dir), fakeAgent());
    const out = await toolJson(
      await toolRevoke(ctx, { grantee: STRANGER, kind: "authz", msgTypeUrl: SEND }),
    );
    expect(out.ok).toBe(true);
    expect(out.txHash).toBe("ABCD1234");
    expect(out.decisionHash).toMatch(/^[0-9a-f]{64}$/);
    // Anchor fails with the fake key (cannot sign for the agent account)
    // — the revoke still stands and the error is reported, not hidden.
    expect(out.anchorTxHash).toBeNull();
    expect(out.anchorError).toMatch(/cannot sign/i);
    const logged = await store.loadDecisions();
    expect(logged.length).toBe(2);
    expect(logged[1].txHash).toBe("ABCD1234");
    expect(Store.verifyDecisions(logged).ok).toBe(true);
    // Second call for the same instance refuses as already revoked.
    const again = await toolJson(
      await toolRevoke(ctx, { grantee: STRANGER, kind: "authz", msgTypeUrl: SEND }),
    );
    expect(again.ok).toBe(false);
    expect(again.error).toBe("already_revoked");
    expect(again.existingTxHash).toBe("ABCD1234");
  });

  it("revoke refuses the agent's own install grant", async () => {
    const own = {
      granter: OWNER,
      grantee: AGENT_ADDRESS,
      authorization: { "@type": "/cosmos.authz.v1beta1.GenericAuthorization", msg: "/cosmos.authz.v1beta1.MsgRevoke" },
      expiration: "2026-12-07T06:49:08Z",
    };
    globalThis.fetch = mockRest([own]) as unknown as typeof fetch;
    const ctx = makeContext(testCfg(dir), fakeAgent());
    const out = await toolJson(
      await toolRevoke(ctx, { grantee: AGENT_ADDRESS, kind: "authz", msgTypeUrl: "/cosmos.authz.v1beta1.MsgRevoke" }),
    );
    expect(out.ok).toBe(false);
    expect(out.error).toBe("verdict_not_revoke");
    expect(out.verdict).toBe("keep");
  });

  it("revoke refuses a keep verdict (allow-listed grantee)", async () => {
    globalThis.fetch = mockRest([strangerSendGrant()]) as unknown as typeof fetch;
    const cfg = testCfg(dir);
    cfg.allowlist = [STRANGER];
    const ctx = makeContext(cfg, fakeAgent());
    const out = await toolJson(
      await toolRevoke(ctx, { grantee: STRANGER, kind: "authz", msgTypeUrl: SEND }),
    );
    expect(out.ok).toBe(false);
    expect(out.error).toBe("verdict_not_revoke");
    expect(out.verdict).toBe("keep");
  });

  it("revoke without a key fails cleanly and suggests dry-run", async () => {
    globalThis.fetch = mockRest([strangerSendGrant()]) as unknown as typeof fetch;
    const ctx = makeContext(testCfg(dir), noKeyAgent());
    const out = await toolJson(
      await toolRevoke(ctx, { grantee: STRANGER, kind: "authz", msgTypeUrl: SEND }),
    );
    expect(out.ok).toBe(false);
    expect(out.error).toBe("agent_key_unavailable");
    expect(out.dryRunHint).toMatch(/dryRun/);
  });

  it("revoke refuses a grant that is not live", async () => {
    globalThis.fetch = mockRest([]) as unknown as typeof fetch;
    const ctx = makeContext(testCfg(dir), fakeAgent());
    const out = await toolJson(
      await toolRevoke(ctx, { grantee: STRANGER, kind: "authz", msgTypeUrl: SEND }),
    );
    expect(out.ok).toBe(false);
    expect(out.error).toBe("grant_not_found");
  });

  it("verify_anchor resolves a Cosmos memo to the logged decision", async () => {
    const entry = (await store.loadDecisions())[0];
    globalThis.fetch = (async (url: string) => {
      if (String(url).includes("/cosmos/tx/v1beta1/txs/")) {
        return new Response(
          JSON.stringify({
            tx_response: { code: 0, height: "11014795" },
            tx: {
              body: {
                memo: `clawback:${entry.hash.slice(0, 16)}`,
                messages: [{ "@type": "/cosmos.authz.v1beta1.MsgExec" }],
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;
    const ctx = makeContext(testCfg(dir), noKeyAgent());
    const out = await toolJson(
      await toolVerifyAnchor(ctx, { txHash: "61DD9C240BD89C92507C4D0BF0A35928765A2500DEF59E3F9BFE2CD1A5996907" }),
    );
    expect(out.ok).toBe(true);
    expect(out.chain).toBe("cosmos");
    expect(out.code).toBe(0);
    expect(out.decisionHashPrefix).toBe(entry.hash.slice(0, 16));
    expect(out.decisionInLocalLog.id).toBe(entry.id);
  });

  it("verify_anchor resolves a memo carrying the PRE-tx hash prefix", async () => {
    // The watcher re-hashes the entry with its tx hash, so the memo
    // holds the pre-tx hash prefix, not the stored hash prefix.
    const entry = (await store.loadDecisions())[0];
    const prefix = preTxHash(entry).slice(0, 16);
    expect(prefix).not.toBe(entry.hash.slice(0, 16));
    globalThis.fetch = (async (url: string) => {
      if (String(url).includes("/cosmos/tx/v1beta1/txs/")) {
        return new Response(
          JSON.stringify({
            tx_response: { code: 0, height: "11014795" },
            tx: {
              body: {
                memo: `clawback:${prefix}`,
                messages: [{ "@type": "/cosmos.authz.v1beta1.MsgExec" }],
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;
    const ctx = makeContext(testCfg(dir), noKeyAgent());
    const out = await toolJson(
      await toolVerifyAnchor(ctx, { txHash: "61DD9C240BD89C92507C4D0BF0A35928765A2500DEF59E3F9BFE2CD1A5996907" }),
    );
    expect(out.ok).toBe(true);
    expect(out.decisionInLocalLog.id).toBe(entry.id);
    expect(out.matchedVia).toBe("preTxHash");
  });

  it("verify_decision matches the memo against the pre-tx hash", async () => {
    const entry = (await store.loadDecisions())[0];
    const prefix = preTxHash(entry).slice(0, 16);
    globalThis.fetch = (async (url: string) => {
      if (String(url).includes("/cosmos/tx/v1beta1/txs/")) {
        return new Response(
          JSON.stringify({
            tx_response: { code: 0, height: "11014795" },
            tx: { body: { memo: `clawback:${prefix}`, messages: [] } },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;
    const ctx = makeContext(testCfg(dir), noKeyAgent());
    const out = await toolJson(await toolVerifyDecision(ctx, { decisionId: entry.id }));
    expect(out.ok).toBe(true);
    expect(out.hashRecomputes).toBe(true);
    expect(out.revokeTx.memoMatchesDecisionHash).toBe(true);
    expect(out.revokeTx.memoMatchesVia).toBe("preTxHash");
  });

  it("verify_decision recomputes the stored hash", async () => {
    const entry = (await store.loadDecisions())[0];
    globalThis.fetch = (async () => new Response("not found", { status: 404 })) as unknown as typeof fetch;
    const ctx = makeContext(testCfg(dir), noKeyAgent());
    const out = await toolJson(await toolVerifyDecision(ctx, { decisionId: entry.id }));
    expect(out.ok).toBe(true);
    expect(out.hashRecomputes).toBe(true);
    // The mocked tx lookup fails; the tool reports the failure instead
    // of crashing — the hash verdict above is the local part.
    expect(out.revokeTx.error).toBeDefined();
  });
});
