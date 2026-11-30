import { describe, expect, it, vi, beforeEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Store, buildDecisionEntry, hashEntry } from "../src/store.js";
import { revokeDedupeKey } from "../src/watch.js";

// Regression test for the round-3 live finding (30 Nov 2026): the
// watcher revoked the lab grant once (tx 75221FE8…), the lab re-created
// the identical grant (same granter/grantee/msg, new expiry), and every
// later pass skipped it with "already submitted earlier; skipping a
// duplicate" — the grant stayed live. Root cause: the revoke-dedupe
// keyed on (kind, grantee, msgTypeUrl) only, with no expiry, so a
// re-created grant was indistinguishable from the revoked one.

vi.mock("../src/indexer.js", () => ({ scanOnce: vi.fn() }));
vi.mock("../src/signer.js", () => ({
  agentRevokeGrant: vi.fn(),
  agentRevokeFeegrant: vi.fn(),
}));
vi.mock("../src/evmAnchor.js", () => ({ anchorDecision: vi.fn() }));

import { scanOnce } from "../src/indexer.js";
import { agentRevokeGrant } from "../src/signer.js";
import { anchorDecision } from "../src/evmAnchor.js";
import { runScanPass } from "../src/watch.js";
import type { WatcherConfig } from "../src/config.js";
import type { GrantView } from "../src/rules.js";

const OWNER = "qor1owner";
const AGENT = "qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9";
const STRANGER = "qor1lwde06upms3923ldzcurtt5ex2xujg6kcpl55l";
const MSG_SEND = "/cosmos.bank.v1beta1.MsgSend";
const MSG_REVOKE = "/cosmos.authz.v1beta1.MsgRevoke";

describe("revokeDedupeKey", () => {
  it("same grant instance (same expiry) dedupes to the same key", () => {
    expect(
      revokeDedupeKey(OWNER, "authz", STRANGER, MSG_SEND, "2026-12-07T02:31:52.457Z"),
    ).toBe(
      revokeDedupeKey(OWNER, "authz", STRANGER, MSG_SEND, "2026-12-07T02:31:52.457Z"),
    );
  });

  it("re-created grant (new expiry) is a different key", () => {
    expect(
      revokeDedupeKey(OWNER, "authz", STRANGER, MSG_SEND, "2026-12-07T02:31:52.457Z"),
    ).not.toBe(
      revokeDedupeKey(OWNER, "authz", STRANGER, MSG_SEND, "2026-12-07T02:47:18.031Z"),
    );
  });

  it("a grant with no expiry keys on the empty expiry", () => {
    expect(revokeDedupeKey(OWNER, "authz", STRANGER, MSG_SEND, null)).toBe(
      `${OWNER}|authz:${STRANGER}:${MSG_SEND}|`,
    );
    expect(revokeDedupeKey(OWNER, "authz", STRANGER, MSG_SEND, undefined)).toBe(
      revokeDedupeKey(OWNER, "authz", STRANGER, MSG_SEND, null),
    );
  });

  it("the same grant from a different owner is a different key (owner discovery)", () => {
    expect(
      revokeDedupeKey(OWNER, "authz", STRANGER, MSG_SEND, "2026-12-07T02:31:52.457Z"),
    ).not.toBe(
      revokeDedupeKey("qor1otherowner", "authz", STRANGER, MSG_SEND, "2026-12-07T02:31:52.457Z"),
    );
  });
});

describe("grantExpiration on decisions", () => {
  it("is recorded on the entry and changes the hash", () => {
    const base = {
      owner: OWNER,
      grantee: STRANGER,
      kind: "authz",
      msgTypeUrl: MSG_SEND,
      decision: "revoke" as const,
      rulesHit: ["R-UNKNOWN"],
      explanation: "Unknown grantee.",
      llmText: null,
      llmPrompt: null,
      aiFlagged: false,
      txHash: "ABCDEF",
      ts: "2026-11-30T02:40:00.000Z",
    };
    const a = buildDecisionEntry({ ...base, grantExpiration: "2026-12-07T02:31:52.457Z" });
    const b = buildDecisionEntry({ ...base, grantExpiration: "2026-12-07T02:47:18.031Z" });
    expect(a.grantExpiration).toBe("2026-12-07T02:31:52.457Z");
    expect(a.hash).not.toBe(b.hash);
    expect(Store.verifyDecisions([a, b]).ok).toBe(true);
  });

  it("entries written before the field existed still verify", () => {
    // An old-style entry: no grantExpiration anywhere, hash computed
    // over exactly the fields it carries.
    const oldFields = {
      owner: OWNER,
      grantee: STRANGER,
      kind: "authz",
      msgTypeUrl: MSG_SEND,
      decision: "revoke" as const,
      rulesHit: ["R-UNKNOWN"],
      explanation: "Unknown grantee.",
      llmText: null,
      llmPrompt: null,
      aiFlagged: false,
      txHash: "75221FE8",
      anchorTxHash: null,
      ts: "2026-11-30T02:41:00.000Z",
    };
    const oldEntry = {
      ...oldFields,
      id: `dec-${hashEntry(oldFields).slice(0, 12)}`,
      hash: hashEntry(oldFields),
    };
    expect(Store.verifyDecisions([oldEntry]).ok).toBe(true);
  });
});

describe("runScanPass re-created grants", () => {
  const cfg: WatcherConfig = {
    rest: "https://api-testnet.qore.host",
    owner: OWNER,
    allowlist: [],
    limitUqor: 1000000n,
    flagBudget: 10,
    pollSeconds: 15,
    llmEndpoint: undefined,
    llmApiKey: undefined,
    agentKeyPath: "data/keys/agent.json",
    dataDir: "",
    evmRpc: "https://evm-testnet.qore.host",
    decisionLog: "0xdd957eBb73FDE0697b1fAad938b777A3dab56b90",
    sealRecipient: undefined,
    labStrangerKeyPath: undefined,
    watcherMode: "local",
  };
  const agent = { agentAddress: AGENT } as never;

  function strangerGrant(expiration: string): GrantView {
    return {
      kind: "authz",
      granter: OWNER,
      grantee: STRANGER,
      msgTypeUrl: MSG_SEND,
      authorizationType: "/cosmos.bank.v1beta1.SendAuthorization",
      spendLimit: [{ denom: "uqor", amount: "50000" }],
      expiration,
    };
  }
  function agentGrant(): GrantView {
    return {
      kind: "authz",
      granter: OWNER,
      grantee: AGENT,
      msgTypeUrl: MSG_REVOKE,
      authorizationType: "/cosmos.authz.v1beta1.GenericAuthorization",
      expiration: "2026-12-07T02:40:32.290Z",
    };
  }

  beforeEach(() => {
    vi.mocked(agentRevokeGrant).mockReset();
    vi.mocked(anchorDecision).mockReset();
    vi.mocked(agentRevokeGrant).mockResolvedValue({
      transactionHash: "REVOKETX",
    } as never);
    vi.mocked(anchorDecision).mockResolvedValue({
      txHash: "0xanchor",
      blockNumber: 1,
      gasUsed: 1,
    } as never);
  });

  it("revokes a re-created grant, but not the same instance twice", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "clawback-watch-"));
    try {
      const store = new Store(dir);
      const runCfg = { ...cfg, dataDir: dir };
      let currentExpiry = "2026-12-07T02:31:52.457Z";
      vi.mocked(scanOnce).mockImplementation(async () => ({
        height: 11004037,
        grants: [strangerGrant(currentExpiry), agentGrant()],
        feegrants: [],
        touchingTxs: [],
        flagged: {},
        aiStats: null,
        evmNotes: [],
      }));

      // Pass 1: fresh dangerous grant -> revoke submitted.
      const r1 = await runScanPass(runCfg, store, agent);
      expect(r1.revokesSubmitted).toHaveLength(1);
      expect(vi.mocked(agentRevokeGrant).mock.calls).toHaveLength(1);

      // Pass 2: same grant instance still listed (one-poll lag) -> no duplicate.
      const r2 = await runScanPass(runCfg, store, agent);
      expect(r2.revokesSubmitted).toHaveLength(0);
      expect(vi.mocked(agentRevokeGrant).mock.calls).toHaveLength(1);

      // Pass 3: grant re-created after the revoke (new expiry) -> revoke again.
      currentExpiry = "2026-12-07T02:47:18.031Z";
      const r3 = await runScanPass(runCfg, store, agent);
      expect(r3.revokesSubmitted).toHaveLength(1);
      expect(vi.mocked(agentRevokeGrant).mock.calls).toHaveLength(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a pass for a discovered owner attributes entries to that owner", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "clawback-watch-"));
    try {
      const store = new Store(dir);
      const runCfg = { ...cfg, dataDir: dir };
      vi.mocked(scanOnce).mockImplementation(async () => ({
        height: 11004037,
        grants: [strangerGrant("2026-12-07T02:31:52.457Z")],
        feegrants: [],
        touchingTxs: [],
        flagged: {},
        aiStats: null,
        evmNotes: [],
      }));
      const r = await runScanPass(runCfg, store, agent, { owner: "qor1visitor" });
      expect(r.owner).toBe("qor1visitor");
      expect(r.decisions).toHaveLength(1);
      expect(r.decisions[0].owner).toBe("qor1visitor");
      expect(r.revokesSubmitted).toHaveLength(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
