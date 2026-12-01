#!/usr/bin/env node
/**
 * Restart-proof test for the Clawback watcher decision store on Postgres.
 *
 *   DATABASE_URL=postgres://user:pass@host:5432/db \
 *     npx tsx scripts/restart-proof-test.mjs
 *
 * (Run with tsx: the store is TypeScript.)
 *
 * What it proves, across two SEPARATE processes (a real restart, not
 * a second Store in the same process):
 *  1. Child process A appends a decision to the Store with
 *     DATABASE_URL set and a fresh empty data dir, then exits.
 *  2. Child process B starts with a DIFFERENT fresh empty data dir
 *     (so the JSONL file cannot be the source) and loads the log:
 *     the decision must be there, hash-verified.
 *
 * The parent only spawns the children and compares their printed
 * id/hash; the children do the Store work. Exit 0 + "RESTART-PROOF
 * PASS" on success, exit 1 otherwise. Requires DATABASE_URL.
 * No secrets are involved; the decision is synthetic test data.
 *
 * Child modes (not for direct use):
 *   --child append <runId>          append + print "APPENDED <id> <hash>"
 *   --child load <runId> <id> <hash> load + verify, print "LOADED <id> <hash> VERIFIED"
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDecisionEntry, Store } from "../src/store.js";

const scriptPath = fileURLToPath(import.meta.url);
const databaseUrl = (process.env.DATABASE_URL ?? "").trim();
if (!databaseUrl) {
  console.error("restart-proof-test: DATABASE_URL is not set — refusing to run (a disk-only run proves nothing).");
  process.exit(2);
}

function runChild(mode, args, dataDir) {
  return new Promise((resolve) => {
    const proc = spawn("npx", ["tsx", scriptPath, "--child", mode, ...args], {
      env: { ...process.env, DATABASE_URL: databaseUrl, CLAWBACK_DATA_DIR: dataDir },
      stdio: "pipe",
    });
    let out = "";
    let err = "";
    proc.stdout?.on("data", (d) => {
      out += d;
      process.stdout.write(`[child:${mode}] ${d}`);
    });
    proc.stderr?.on("data", (d) => {
      err += d;
      process.stderr.write(`[child:${mode}] ${d}`);
    });
    proc.once("exit", (code) => resolve({ code: code ?? -1, out, err }));
  });
}

async function childAppend(runId) {
  const dir = process.env.CLAWBACK_DATA_DIR ?? join(process.cwd(), "data");
  const store = new Store(dir);
  try {
    const entry = buildDecisionEntry({
      owner: "qor1restartproof",
      grantee: `qor1restart${runId}`,
      kind: "authz",
      msgTypeUrl: "/cosmos.bank.v1beta1.MsgSend",
      decision: "revoke",
      rulesHit: ["R-RESTART-PROOF"],
      explanation: "Restart-proof test decision (synthetic, never a real grant).",
      llmText: null,
      llmPrompt: null,
      aiFlagged: false,
      txHash: null,
      ts: "2026-12-01T23:30:00.000Z",
    });
    await store.appendDecision(entry);
    const loaded = await store.loadDecisions();
    const found = loaded.find((e) => e.id === entry.id);
    if (!found || found.hash !== entry.hash) {
      console.error(`child append: entry ${entry.id} not readable back in the same process`);
      process.exitCode = 1;
      return;
    }
    console.log(`APPENDED ${entry.id} ${entry.hash}`);
  } finally {
    await store.close();
  }
}

async function childLoad(runId, id, hash) {
  const dir = process.env.CLAWBACK_DATA_DIR ?? join(process.cwd(), "data");
  const store = new Store(dir);
  try {
    const loaded = await store.loadDecisions();
    const found = loaded.find((e) => e.id === id);
    if (!found) {
      console.error(`child load: entry ${id} NOT FOUND after restart (loaded ${loaded.length} decisions)`);
      process.exitCode = 1;
      return;
    }
    if (found.hash !== hash) {
      console.error(`child load: hash mismatch for ${id}: got ${found.hash}, want ${hash}`);
      process.exitCode = 1;
      return;
    }
    if (found.grantee !== `qor1restart${runId}`) {
      console.error(`child load: grantee mismatch for ${id}: got ${found.grantee}`);
      process.exitCode = 1;
      return;
    }
    const check = Store.verifyDecisions(loaded);
    if (!check.ok) {
      console.error(`child load: hash verification failed: BAD ${check.bad.join(", ")}`);
      process.exitCode = 1;
      return;
    }
    console.log(`LOADED ${found.id} ${found.hash} VERIFIED`);
  } finally {
    await store.close();
  }
}

if (process.argv[2] === "--child") {
  const mode = process.argv[3];
  if (mode === "append") await childAppend(process.argv[4]);
  else if (mode === "load") await childLoad(process.argv[4], process.argv[5], process.argv[6]);
  else {
    console.error(`restart-proof-test: unknown child mode ${JSON.stringify(mode)}`);
    process.exitCode = 2;
  }
  process.exit(process.exitCode ?? 0);
}

// --- parent: two separate processes, two empty data dirs ---------------
const runId = randomBytes(4).toString("hex");
const dirA = mkdtempSync(join(tmpdir(), "clawback-restart-a-"));
const dirB = mkdtempSync(join(tmpdir(), "clawback-restart-b-"));
let failures = 0;
try {
  const a = await runChild("append", [runId], dirA);
  const m = /APPENDED (\S+) ([0-9a-f]{64})/.exec(a.out);
  if (a.code !== 0 || !m) {
    console.error(`RESTART-PROOF FAIL: child append exited ${a.code} without APPENDED id+hash`);
    failures++;
  } else {
    const [, id, hash] = m;
    console.log(`child A appended ${id}; restarting in a fresh process + fresh empty data dir …`);
    const b = await runChild("load", [runId, id, hash], dirB);
    const ok = b.code === 0 && b.out.includes(`LOADED ${id} ${hash} VERIFIED`);
    if (!ok) {
      console.error(`RESTART-PROOF FAIL: child load exited ${b.code} without VERIFIED ${id}`);
      failures++;
    } else {
      console.log("ok   decision survived a process restart from Postgres alone (fresh empty data dir)");
    }
  }
} catch (e) {
  console.error(`RESTART-PROOF FAIL: ${e instanceof Error ? e.message : String(e)}`);
  failures++;
} finally {
  rmSync(dirA, { recursive: true, force: true });
  rmSync(dirB, { recursive: true, force: true });
}

if (failures === 0) {
  console.log("RESTART-PROOF PASS: decision survived a process restart from Postgres alone.");
  process.exit(0);
}
console.error(`RESTART-PROOF FAIL: ${failures} check(s) failed.`);
process.exit(1);
