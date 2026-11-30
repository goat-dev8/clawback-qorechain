import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildDecisionEntry, hashEntry, Store } from "../src/store.js";

describe("decision log hashing", () => {
  it("hashes deterministically and changes when any field changes", () => {
    const base = {
      owner: "qor1owner",
      grantee: "qor1stranger",
      kind: "authz",
      msgTypeUrl: "/cosmos.bank.v1beta1.MsgSend",
      decision: "revoke" as const,
      rulesHit: ["R-UNKNOWN"],
      explanation: "Unknown grantee.",
      llmText: null,
      llmPrompt: null,
      aiFlagged: false,
      txHash: null,
      ts: "2026-11-29T02:00:00.000Z",
    };
    const a = buildDecisionEntry(base);
    const b = buildDecisionEntry(base);
    expect(a.hash).toBe(b.hash);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.id).toBe(`dec-${a.hash.slice(0, 12)}`);
    const c = buildDecisionEntry({ ...base, grantee: "qor1other" });
    expect(c.hash).not.toBe(a.hash);
  });

  it("appends JSONL and verifies the log; tampering is detected", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "clawback-store-"));
    try {
      const store = new Store(dir);
      const e1 = buildDecisionEntry({
        owner: "qor1owner",
        grantee: "qor1stranger",
        kind: "authz",
        msgTypeUrl: "/cosmos.bank.v1beta1.MsgSend",
        decision: "revoke",
        rulesHit: ["R-UNKNOWN"],
        explanation: "Unknown grantee.",
        llmText: null,
        llmPrompt: null,
        aiFlagged: false,
        txHash: "ABCDEF",
        ts: "2026-11-29T02:00:00.000Z",
      });
      await store.appendDecision(e1);
      const loaded = await store.loadDecisions();
      expect(loaded).toHaveLength(1);
      expect(Store.verifyDecisions(loaded).ok).toBe(true);

      // Tamper with the stored line and confirm verification fails.
      const raw = await readFile(store.decisionsPath, "utf8");
      const tampered = raw.replace("qor1stranger", "qor1victim9");
      const { writeFile } = await import("node:fs/promises");
      await writeFile(store.decisionsPath, tampered);
      const loaded2 = await store.loadDecisions();
      const check = Store.verifyDecisions(loaded2);
      expect(check.ok).toBe(false);
      expect(check.bad).toContain(e1.id);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("persists and resumes the last height", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "clawback-state-"));
    try {
      const store = new Store(dir);
      const s0 = await store.loadState();
      expect(s0.lastHeight).toBe(0);
      await store.saveState({ lastHeight: 10939717, lastHeartbeatHeight: 0, seenGrants: { "authz:qor1x:/cosmos.bank.v1beta1.MsgSend": "2026-11-29T02:00:00Z" }, updatedAt: "" });
      const s1 = await new Store(dir).loadState();
      expect(s1.lastHeight).toBe(10939717);
      expect(s1.seenGrants["authz:qor1x:/cosmos.bank.v1beta1.MsgSend"]).toBe("2026-11-29T02:00:00Z");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a failed-revoke rebuild (spread of a built entry) still verifies", () => {
    // Regression test for dec-e95d848c7242 (29 Nov 2026): watch.ts logged
    // a failed revoke as buildDecisionEntry({ ...entry, explanation: ... }).
    // The spread smuggled the entry's stale id/hash into the hashed
    // payload, so verifyDecisions — which strips id/hash before
    // re-hashing — could never reproduce the stored hash, and `clawback
    // status` reported BAD for the log's only such entry. The rebuild
    // must verify, and its id must be derived from its own hash.
    const base = {
      owner: "qor1owner",
      grantee: "qor1stranger",
      kind: "authz",
      msgTypeUrl: "/cosmos.bank.v1beta1.MsgSend",
      decision: "revoke" as const,
      rulesHit: ["R-UNKNOWN"],
      explanation: "Unknown grantee.",
      llmText: null,
      llmPrompt: null,
      aiFlagged: false,
      txHash: null,
      ts: "2026-11-29T16:06:13.409Z",
    };
    const entry = buildDecisionEntry(base);
    const failed = buildDecisionEntry({
      ...entry,
      explanation:
        entry.explanation +
        " Revoke attempt FAILED on chain: Query failed with (6): rpc error. " +
        "The grant is still live; Clawback will retry on the next pass.",
      txHash: null,
    } as never);
    expect(failed.id).not.toBe(entry.id);
    expect(failed.hash).not.toBe(entry.hash);
    expect(failed.id).toBe(`dec-${failed.hash.slice(0, 12)}`);
    expect(Store.verifyDecisions([entry, failed]).ok).toBe(true);
    // The rebuild must hash exactly the fields it logs — identical to
    // building the same content fresh, with no trace of the old id/hash.
    const fresh = buildDecisionEntry({ ...base, explanation: failed.explanation });
    expect(failed.hash).toBe(fresh.hash);
    expect(failed.id).toBe(fresh.id);
  });

  it("hashEntry is key-order independent (canonical JSON)", () => {
    const x = hashEntry({
      owner: "a",
      grantee: "b",
      kind: "authz",
      msgTypeUrl: "m",
      decision: "keep",
      rulesHit: [],
      explanation: "e",
      llmText: null,
      llmPrompt: null,
      aiFlagged: false,
      txHash: null,
      ts: "t",
    });
    const y = hashEntry({
      ts: "t",
      txHash: null,
      aiFlagged: false,
      llmPrompt: null,
      llmText: null,
      explanation: "e",
      rulesHit: [],
      decision: "keep",
      msgTypeUrl: "m",
      kind: "authz",
      grantee: "b",
      owner: "a",
    });
    expect(x).toBe(y);
  });
});
