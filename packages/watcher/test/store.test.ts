import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendFile, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildDecisionEntry, hashEntry, Store, type WatcherState } from "../src/store.js";

describe("decision log hashing", () => {
  // Disk/JSONL tests must see DATABASE_URL unset even when the suite
  // runs with it set (the PG describe below needs it set).
  const savedDatabaseUrl = process.env.DATABASE_URL;
  beforeEach(() => {
    delete process.env.DATABASE_URL;
  });
  afterEach(() => {
    if (savedDatabaseUrl !== undefined) process.env.DATABASE_URL = savedDatabaseUrl;
  });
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

  it("a corrupt state.json is quarantined and loadState refuses a silent reset", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "clawback-state-corrupt-"));
    try {
      const store = new Store(dir);
      await store.saveState({ lastHeight: 10939717, lastHeartbeatHeight: 0, seenGrants: {}, updatedAt: "" });
      await writeFile(store.statePath, "{ torn json,,,");
      await expect(new Store(dir).loadState()).rejects.toThrow(/corrupt watcher state/);
      const files = await readdir(dir);
      expect(files).not.toContain("state.json");
      expect(files.filter((f) => f.startsWith("state.json.corrupt-"))).toHaveLength(1);
      const quarantined = files.find((f) => f.startsWith("state.json.corrupt-"))!;
      expect(await readFile(path.join(dir, quarantined), "utf8")).toBe("{ torn json,,,");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("saveState is atomic: no temp files left, live file is valid JSON", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "clawback-state-atomic-"));
    try {
      const store = new Store(dir);
      await store.saveState({ lastHeight: 42, lastHeartbeatHeight: 0, seenGrants: {}, updatedAt: "" });
      const raw = await readFile(store.statePath, "utf8");
      expect((JSON.parse(raw) as WatcherState).lastHeight).toBe(42);
      const files = await readdir(dir);
      expect(files.filter((f) => f.includes(".tmp-"))).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("loadDecisions skips a torn line instead of throwing the whole load", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "clawback-decisions-torn-"));
    try {
      const store = new Store(dir);
      const good = buildDecisionEntry({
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
        txHash: null,
        ts: "2026-11-29T02:00:00.000Z",
      });
      await store.appendDecision(good);
      // Simulate a crash mid-append: a torn partial line at the end.
      await appendFile(store.decisionsPath, `{"id":"dec-torn","hash":"abc`);
      const loaded = await store.loadDecisions();
      expect(loaded).toHaveLength(1);
      expect(loaded[0].id).toBe(good.id);
      expect(Store.verifyDecisions(loaded).ok).toBe(true);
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

describe.skipIf(!process.env.DATABASE_URL)("decision store (postgres)", () => {
  it("round-trips append/load across two Store instances; re-append is a no-op", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "clawback-store-pg-"));
    const dir2 = await mkdtemp(path.join(tmpdir(), "clawback-store-pg2-"));
    try {
      const s1 = new Store(dir);
      expect(s1.backend).toBe("postgres");
      const entry = buildDecisionEntry({
        owner: "qor1owner",
        grantee: `qor1pgtest${Math.floor(Math.random() * 0xffffffff).toString(16)}`,
        kind: "authz",
        msgTypeUrl: "/cosmos.bank.v1beta1.MsgSend",
        decision: "revoke",
        rulesHit: ["R-UNKNOWN"],
        explanation: "Postgres round-trip test.",
        llmText: null,
        llmPrompt: null,
        aiFlagged: false,
        txHash: "ABCDEF",
        ts: "2026-12-01T23:00:00.000Z",
      });
      await s1.appendDecision(entry);
      const before = (await s1.loadDecisions()).length;
      expect(before).toBeGreaterThanOrEqual(1);
      await s1.close();

      // A new instance with a DIFFERENT empty data dir = a restart: the
      // decision must still be there, and only from Postgres.
      const s2 = new Store(dir2);
      expect(s2.backend).toBe("postgres");
      const loaded = await s2.loadDecisions();
      const found = loaded.find((e) => e.id === entry.id);
      expect(found).toBeDefined();
      expect(found?.hash).toBe(entry.hash);
      expect(found?.explanation).toBe(entry.explanation);
      expect(found?.txHash).toBe("ABCDEF");
      expect(Store.verifyDecisions(loaded).ok).toBe(true);
      // Re-appending the identical entry is a no-op (ON CONFLICT hash).
      await s2.appendDecision(entry);
      expect((await s2.loadDecisions()).length).toBe(loaded.length);
      await s2.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
      await rm(dir2, { recursive: true, force: true });
    }
  });
});
