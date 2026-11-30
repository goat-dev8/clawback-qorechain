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
import { encodeFunctionData } from "viem";
import { AGENT_ADDRESS } from "@clawback/watcher/dist/config.js";
import { DECISION_LOG_ABI } from "@clawback/watcher/dist/evmAnchor.js";
import { buildDecisionEntry, Store } from "@clawback/watcher/dist/store.js";
import { preTxHash } from "../src/tools.js";
import type { McpConfig } from "../src/config.js";
import {
  anchorContractFor,
  DECISION_LOG_V1_ABI,
  DECISION_LOG_V1_ADDRESS,
  DECISION_LOG_V2_ADDRESS,
  makeContext,
  toolListDecisions,
  toolListGrants,
  toolRevoke,
  toolStatus,
  toolVerifyAnchor,
  toolVerifyDecision,
} from "../src/tools.js";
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
    decisionLog: DECISION_LOG_V2_ADDRESS,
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

  it("anchorContractFor maps v1, v2, custom and unknown addresses", async () => {
    const cfg = testCfg(dir);
    expect(anchorContractFor(DECISION_LOG_V1_ADDRESS, cfg)?.version).toBe(
      "DecisionLog (v1, legacy)",
    );
    expect(anchorContractFor(DECISION_LOG_V2_ADDRESS, cfg)?.version).toBe(
      "DecisionLogV2",
    );
    expect(anchorContractFor("0x0000000000000000000000000000000000000001", cfg)).toBeNull();
    // A config that still points at v1 reads with the v1 ABI, not v2's.
    const legacyCfg = { ...cfg, decisionLog: DECISION_LOG_V1_ADDRESS };
    expect(anchorContractFor(DECISION_LOG_V1_ADDRESS, legacyCfg)?.version).toBe(
      "DecisionLog (v1, legacy)",
    );
    expect(anchorContractFor(DECISION_LOG_V2_ADDRESS, legacyCfg)?.version).toBe(
      "DecisionLogV2",
    );
  });

  it("verify_anchor decodes a v1 anchor tx (legacy contract)", async () => {
    const entry = (await store.loadDecisions())[0];
    const txHash = `0x${"aa".repeat(32)}`;
    const input = encodeFunctionData({
      abi: DECISION_LOG_V1_ABI,
      functionName: "anchor",
      args: [
        `0x${entry.hash}`,
        OWNER_EVM,
        AGENT_EVM,
        "/cosmos.bank.v1beta1.MsgSend",
        1,
      ],
    });
    globalThis.fetch = mockEvmFetch({
      receiptTo: DECISION_LOG_V1_ADDRESS,
      txHash,
      txInput: input,
      stateByAddress: {
        [DECISION_LOG_V1_ADDRESS.toLowerCase()]: {
          anchored: true,
          anchoredBy: AGENT_EVM,
        },
      },
    }) as unknown as typeof fetch;
    const ctx = makeContext(testCfg(dir), noKeyAgent());
    const out = await toolJson(await toolVerifyAnchor(ctx, { txHash }));
    expect(out.ok).toBe(true);
    expect(out.isDecisionLog).toBe(true);
    expect(out.anchorContract).toBe("DecisionLog (v1, legacy)");
    expect(out.anchor.decisionHash).toBe(`0x${entry.hash}`);
    expect(out.anchor.decision).toBe("revoke");
    expect(out.anchor.anchored).toBe(true);
    expect(out.anchor.anchoredByIsAgent).toBe(true);
    expect(out.anchor.decisionInLocalLog.id).toBe(entry.id);
  });

  it("verify_anchor decodes a v2 anchor tx (nonce + challenge status)", async () => {
    const entry = (await store.loadDecisions())[0];
    const txHash = `0x${"bb".repeat(32)}`;
    const input = encodeFunctionData({
      abi: DECISION_LOG_ABI,
      functionName: "anchor",
      args: [
        AGENT_EVM,
        `0x${entry.hash}`,
        OWNER_EVM,
        AGENT_EVM,
        "/cosmos.bank.v1beta1.MsgSend",
        1,
        3n,
        "0x1234",
      ],
    });
    globalThis.fetch = mockEvmFetch({
      receiptTo: DECISION_LOG_V2_ADDRESS,
      txHash,
      txInput: input,
      stateByAddress: {
        [DECISION_LOG_V2_ADDRESS.toLowerCase()]: {
          anchored: true,
          anchoredBy: AGENT_EVM,
          status: 2,
        },
      },
    }) as unknown as typeof fetch;
    const ctx = makeContext(testCfg(dir), noKeyAgent());
    const out = await toolJson(await toolVerifyAnchor(ctx, { txHash }));
    expect(out.ok).toBe(true);
    expect(out.isDecisionLog).toBe(true);
    expect(out.anchorContract).toBe("DecisionLogV2");
    expect(out.anchor.agent.toLowerCase()).toBe(AGENT_EVM.toLowerCase());
    expect(out.anchor.nonce).toBe("3");
    expect(out.anchor.status).toBe("CHALLENGED");
    expect(out.anchor.anchored).toBe(true);
    expect(out.anchor.anchoredByIsAgent).toBe(true);
  });

  it("verify_decision falls back to v1 when the v2 read says unanchored", async () => {
    // The anchor tx receipt points at an unknown contract (a stale
    // receipt), so the tool tries v2 first, then v1 — and the v1 read
    // is the one that says anchored.
    const entry = (await store.loadDecisions())[0];
    const txHash = `0x${"cc".repeat(32)}`;
    const anchoredEntry = { ...entry, anchorTxHash: txHash };
    const { writeFile } = await import("node:fs/promises");
    await writeFile(
      path.join(dir, "decisions.jsonl"),
      JSON.stringify(anchoredEntry) + "\n",
    );
    globalThis.fetch = mockEvmFetch({
      receiptTo: "0x0000000000000000000000000000000000000001",
      txHash,
      txInput: "0x",
      stateByAddress: {
        [DECISION_LOG_V2_ADDRESS.toLowerCase()]: {
          anchored: false,
          anchoredBy: "0x0000000000000000000000000000000000000000",
        },
        [DECISION_LOG_V1_ADDRESS.toLowerCase()]: {
          anchored: true,
          anchoredBy: AGENT_EVM,
        },
      },
    }) as unknown as typeof fetch;
    const ctx = makeContext(testCfg(dir), noKeyAgent());
    const out = await toolJson(await toolVerifyDecision(ctx, { decisionId: entry.id }));
    expect(out.ok).toBe(true);
    expect(out.anchor.contract).toBe("DecisionLog (v1, legacy)");
    expect(out.anchor.anchored).toBe(true);
    expect(out.anchor.anchoredByIsAgent).toBe(true);
  });
});

/** EVM addresses used in the anchor-calldata fixtures below. */
const AGENT_EVM = "0x7a69502382a0288041e1c1584faefb4ce2a1cc3d";
const OWNER_EVM = "0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48";

/**
 * Mock fetch for the Diana EVM RPC surface viem uses (eth_chainId,
 * eth_getTransactionReceipt, eth_getTransactionByHash, eth_call).
 * Non-EVM URLs 404, like the REST surface these tests do not mock.
 */
function mockEvmFetch(opts: {
  receiptTo: string;
  txHash: string;
  txInput: string;
  stateByAddress: Record<
    string,
    { anchored: boolean; anchoredBy: string; status?: number }
  >;
}) {
  const sel = (abi: readonly unknown[], fn: string) =>
    encodeFunctionData({
      abi: abi as never,
      functionName: fn as never,
      args: [`0x${"00".repeat(32)}`] as never,
    }).slice(0, 10);
  const anchoredSel = sel(DECISION_LOG_ABI, "anchored");
  const anchoredBySel = sel(DECISION_LOG_ABI, "anchoredBy");
  const statusSel = sel(DECISION_LOG_ABI, "anchorStatus");
  const boolRes = (b: boolean) => `0x${"0".repeat(63)}${b ? "1" : "0"}`;
  const addrRes = (a: string) => `0x${"0".repeat(24)}${a.slice(2).toLowerCase()}`;
  const uintRes = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
  return vi.fn(async (url: string, init?: { body?: unknown }) => {
    const u = String(url);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (!u.includes("evm-testnet.qore.host")) {
      return new Response("not found", { status: 404 });
    }
    const req = JSON.parse(String(init?.body ?? "{}"));
    const respond = (method: string, params: unknown[]) => {
      if (method === "eth_chainId") return "0x2648";
      if (method === "eth_blockNumber") return "0xa8558b";
      if (method === "eth_getTransactionReceipt") {
        return {
          blockHash: `0x${"11".repeat(32)}`,
          blockNumber: "0xa81fc7",
          contractAddress: null,
          cumulativeGasUsed: "0x1000",
          effectiveGasPrice: "0x1",
          from: AGENT_EVM,
          gasUsed: "0x1000",
          logs: [],
          logsBloom: `0x${"00".repeat(256)}`,
          status: "0x1",
          to: opts.receiptTo,
          transactionHash: opts.txHash,
          transactionIndex: "0x0",
          type: "0x2",
        };
      }
      if (method === "eth_getTransactionByHash") {
        return {
          blockHash: `0x${"11".repeat(32)}`,
          blockNumber: "0xa81fc7",
          chainId: "0x2648",
          from: AGENT_EVM,
          gas: "0x1000",
          gasPrice: "0x1",
          hash: opts.txHash,
          input: opts.txInput,
          maxFeePerGas: "0x1",
          maxPriorityFeePerGas: "0x1",
          nonce: "0x0",
          to: opts.receiptTo,
          transactionIndex: "0x0",
          type: "0x2",
          value: "0x0",
          accessList: [],
        };
      }
      if (method === "eth_call") {
        const call = params[0] as { to: string; data: string };
        const st = opts.stateByAddress[call.to.toLowerCase()] ?? {
          anchored: false,
          anchoredBy: "0x0000000000000000000000000000000000000000",
        };
        if (call.data.startsWith(anchoredSel)) return boolRes(st.anchored);
        if (call.data.startsWith(anchoredBySel)) return addrRes(st.anchoredBy);
        if (call.data.startsWith(statusSel)) return uintRes(st.status ?? 1);
        throw new Error(`unexpected eth_call ${call.data.slice(0, 10)}`);
      }
      throw new Error(`unexpected rpc method ${method}`);
    };
    const one = (r: { id?: unknown; method: string; params?: unknown[] }) => ({
      jsonrpc: "2.0",
      id: r.id ?? 1,
      result: respond(r.method, r.params ?? []),
    });
    return json(Array.isArray(req) ? req.map(one) : one(req));
  });
}
