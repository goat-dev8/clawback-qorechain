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
      await store.saveState({ lastHeight: 10939717, seenGrants: { "authz:qor1x:/cosmos.bank.v1beta1.MsgSend": "2026-11-29T02:00:00Z" }, updatedAt: "" });
      const s1 = await new Store(dir).loadState();
      expect(s1.lastHeight).toBe(10939717);
      expect(s1.seenGrants["authz:qor1x:/cosmos.bank.v1beta1.MsgSend"]).toBe("2026-11-29T02:00:00Z");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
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
