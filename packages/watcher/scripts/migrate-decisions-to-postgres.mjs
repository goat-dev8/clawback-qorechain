#!/usr/bin/env node
/**
 * Migrate the Clawback disk decision log into Postgres — one-shot,
 * idempotent (safe to re-run).
 *
 *   DATABASE_URL=postgres://user:pass@host:5432/db \
 *     node scripts/migrate-decisions-to-postgres.mjs [--file <path>]
 *
 * --file defaults to $CLAWBACK_DATA_DIR/decisions.jsonl, else
 * ./data/decisions.jsonl. The file is only READ (never modified).
 *
 * Behaviour:
 * - Creates the decisions table if missing (same DDL as
 *   src/store.ts DECISIONS_TABLE_SQL — keep in sync).
 * - Replays the file line by line; rows already present (same
 *   entry_hash) are skipped via ON CONFLICT (entry_hash) DO NOTHING,
 *   so re-runs are safe.
 * - Torn lines are skipped with a warning (same per-line tolerance
 *   as Store.loadDecisions) instead of aborting the migration.
 * - If the file does not exist there is nothing to migrate.
 * - No secrets are involved: decisions carry hashes, explanations
 *   and sealed envelopes only — never the agent key.
 * - Requires DATABASE_URL; refuses to run without it.
 *
 * Exit 0 on success (including "nothing to migrate"). Prints
 * inserted / skipped / torn / total counts.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const { Pool } = pg;

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : undefined;
}

const databaseUrl = (process.env.DATABASE_URL ?? "").trim();
if (!databaseUrl) {
  console.error("migrate-decisions-to-postgres: DATABASE_URL is not set — refusing to run.");
  process.exit(2);
}
const file = arg("--file") ?? join(process.env.CLAWBACK_DATA_DIR ?? join(process.cwd(), "data"), "decisions.jsonl");
if (!existsSync(file)) {
  console.log(`migrate-decisions-to-postgres: no file at ${file} — nothing to migrate (DB starts empty).`);
  process.exit(0);
}

const needsSsl = /[?&]sslmode=require/i.test(databaseUrl);
const pool = new Pool({
  connectionString: databaseUrl,
  max: 5,
  ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
});

let inserted = 0;
let skipped = 0;
let torn = 0;
let total = 0;
try {
  await pool.query(`CREATE TABLE IF NOT EXISTS decisions (
    id TEXT PRIMARY KEY,
    ts TIMESTAMPTZ NOT NULL,
    owner TEXT NOT NULL,
    grantee TEXT NOT NULL,
    kind TEXT NOT NULL,
    msg_type_url TEXT NOT NULL,
    decision TEXT NOT NULL,
    rules_hit JSONB NOT NULL,
    explanation TEXT NOT NULL,
    tx_hash TEXT,
    anchor_tx_hash TEXT,
    grant_expiration TIMESTAMPTZ,
    sealed JSONB,
    entry_hash TEXT UNIQUE NOT NULL,
    raw JSONB NOT NULL
  )`);
  const lines = readFileSync(file, "utf8").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    total++;
    let entry;
    try {
      entry = JSON.parse(line);
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
        throw new Error("line is not a JSON object");
      }
      if (typeof entry.id !== "string" || typeof entry.hash !== "string") {
        throw new Error("line is missing id/hash");
      }
    } catch (e) {
      console.error(
        `migrate-decisions-to-postgres: skipping torn line ${i + 1} (${e instanceof Error ? e.message : String(e)})`,
      );
      torn++;
      continue;
    }
    try {
      const { rowCount } = await pool.query(
        `INSERT INTO decisions
           (id, ts, owner, grantee, kind, msg_type_url, decision, rules_hit, explanation,
            tx_hash, anchor_tx_hash, grant_expiration, sealed, entry_hash, raw)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13::jsonb, $14, $15::jsonb)
         ON CONFLICT (entry_hash) DO NOTHING`,
        [
          entry.id,
          entry.ts,
          entry.owner,
          entry.grantee,
          entry.kind,
          entry.msgTypeUrl,
          entry.decision,
          JSON.stringify(entry.rulesHit ?? []),
          entry.explanation,
          entry.txHash ?? null,
          entry.anchorTxHash ?? null,
          entry.grantExpiration ?? null,
          entry.sealed ? JSON.stringify(entry.sealed) : null,
          entry.hash,
          JSON.stringify(entry),
        ],
      );
      if (rowCount === 1) inserted++;
      else skipped++;
    } catch (e) {
      console.error(
        `migrate-decisions-to-postgres: skipping ${entry.id} (${e instanceof Error ? e.message : String(e)})`,
      );
      skipped++;
    }
  }
  console.log(
    `migrate-decisions-to-postgres: done — inserted ${inserted}, skipped ${skipped}, torn lines ${torn}, total lines ${total}.`,
  );
} finally {
  await pool.end();
}
