/** Local store: resume height, known grants, and the decision log.
 * Plain JSON/JSONL files under the data dir — OR Postgres when
 * DATABASE_URL is set (paid Render DB, 1 Dec 2026).
 *
 * Postgres holds ONLY the decision log (decisions.jsonl is the only
 * full local copy of the audit trail; the on-chain DecisionLog anchors
 * preserve hashes only). state.json stays on disk: it is a resume
 * cursor fully re-derivable by re-scanning grants from height 0.
 *
 * DATABASE_URL set → decisions go to Postgres; unset → the existing
 * JSONL file, behaviour unchanged. A set-but-unreachable DATABASE_URL
 * throws loudly instead of silently falling back to disk: a silent
 * fallback would split the log (disk writes Postgres never sees) and
 * the revoke-dedupe guard in watch.ts would read a stale log.
 *
 * No secrets are ever stored here — never the agent key, never a seed.
 * Those stay Render secret env vars (CLAWBACK_AGENT_KEY_JSON).
 *
 * Disk durability (audit §4 flaw, fixed 1 Dec 2026): state.json is
 * written via temp file + fsync + rename, so a crash mid-write can
 * never tear it. A corrupt state.json is quarantined aside
 * (state.json.corrupt-<timestamp>) and loadState REFUSES to return a
 * fresh zero state: silently resetting lastHeight to 0 used to trigger
 * a full re-scan and duplicate revokes. decisions.jsonl loads with
 * per-line fault tolerance: one torn line is skipped + logged instead
 * of throwing the whole load (a crash mid-append used to abort the
 * scan pass's dedupe guard). */

import { createHash, randomBytes } from "node:crypto";
import { appendFile, mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import type { SealedDecision } from "./seal.js";

const { Pool } = pg;

export interface WatcherState {
  lastHeight: number;
  /** Height of the last ANCHORED heartbeat (0 = none yet). The next
   * heartbeat is due HEARTBEAT_INTERVAL_BLOCKS later (heartbeat.ts). */
  lastHeartbeatHeight: number;
  /** grant instance key -> first-seen ISO time. Key: `${kind}:${grantee}:${msgTypeUrl}|${expiration}`
   * (see revokeDedupeKey in watch.ts) — a re-created grant is a new instance. */
  seenGrants: Record<string, string>;
  updatedAt: string;
}

export interface DecisionEntry {
  id: string;
  ts: string;
  owner: string;
  grantee: string;
  kind: string;
  msgTypeUrl: string;
  decision: "keep" | "revoke" | "review";
  rulesHit: string[];
  explanation: string;
  llmText: string | null;
  llmPrompt: string | null;
  aiFlagged: boolean;
  txHash: string | null;
  /** Expiration of the grant INSTANCE this decision was about
   * (RFC3339, null when the grant has none). Part of the hashed entry.
   * The revoke-dedupe in watch.ts keys on it, so a grant re-created
   * after a revoke (new expiry) is a new instance and gets revoked
   * again. Entries written before this field existed verify unchanged
   * (the field is simply absent from their stored JSON). */
  grantExpiration?: string | null;
  /** EVM tx that anchored this decision's hash on DecisionLog, if any.
   * Provenance metadata, NOT part of the hashed entry: the anchor
   * commits to the hash computed BEFORE the anchor tx exists, so the
   * stored hash must recompute without this field (see hashEntry). */
  anchorTxHash: string | null;
  /** QoreSeal ML-KEM-1024 envelope sealing this decision's content to
   * the recipient's chain-registered KEM key (seal.ts). Unlike
   * anchorTxHash it IS part of the hashed entry: the envelope is
   * produced BEFORE the entry is hashed, so the stored hash commits
   * to it. Null when sealing was disabled (no registered recipient
   * key) or the seal failed — an unsealed entry still verifies. */
  sealed?: SealedDecision | null;
  /** SHA-256 of the canonical JSON of this entry without `hash` itself. */
  hash: string;
}

/** Keep in sync with scripts/migrate-decisions-to-postgres.mjs. */
export const DECISIONS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS decisions (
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
)`;

export function grantKey(kind: string, grantee: string, msgTypeUrl: string): string {
  return `${kind}:${grantee}:${msgTypeUrl}`;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

/** Hash of a decision entry. `anchorTxHash` is provenance metadata and
 * is EXCLUDED: the on-chain anchor commits to the hash computed before
 * the anchor transaction exists, so the stored hash must recompute
 * without it. Old entries (no anchorTxHash field) hash identically. */
export function hashEntry(entry: Omit<DecisionEntry, "hash" | "id">): string {
  const { anchorTxHash: _anchor, ...hashed } = entry;
  void _anchor;
  return createHash("sha256").update(canonicalJson(hashed), "utf8").digest("hex");
}

export function buildDecisionEntry(
  input: Omit<DecisionEntry, "id" | "ts" | "hash" | "anchorTxHash"> & {
    ts?: string;
    anchorTxHash?: string | null;
  },
): DecisionEntry {
  // Defence in depth (30 Nov 2026, dec-e95d848c7242): a caller that
  // spreads an already-built entry (`{ ...entry, ... }`) smuggles its
  // stale `id` and `hash` into the payload. The type above forbids
  // them, but object spreads bypass excess-property checks, so the
  // stale values used to be hashed INTO the new hash — and
  // verifyDecisions (which strips id/hash before re-hashing) could
  // never reproduce it. Strip them at runtime, unconditionally.
  const { id: _staleId, hash: _staleHash, ...clean } = input as typeof input & {
    id?: unknown;
    hash?: unknown;
  };
  void _staleId;
  void _staleHash;
  const ts = clean.ts ?? new Date().toISOString();
  const withoutHash = {
    ...clean,
    grantExpiration: clean.grantExpiration ?? null,
    anchorTxHash: clean.anchorTxHash ?? null,
    sealed: clean.sealed ?? null,
    ts,
  };
  const hash = hashEntry(withoutHash);
  const id = `dec-${hash.slice(0, 12)}`;
  return { ...withoutHash, id, hash };
}

function corruptSuffix(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

/** Write `content` to `file` atomically: temp file + fsync + rename. */
async function atomicWriteFile(file: string, content: string, mode: number): Promise<void> {
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(6).toString("hex")}`;
  try {
    await writeFile(tmp, content, { mode });
    const handle = await open(tmp, "r+");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, file);
  } catch (e) {
    try {
      await rm(tmp, { force: true });
    } catch {
      // best effort cleanup only
    }
    throw e;
  }
}

export class Store {
  private pool: pg.Pool | null = null;
  private dbReady: Promise<void> | null = null;
  private readonly usePg: boolean;

  constructor(private dataDir: string) {
    this.usePg = Boolean((process.env.DATABASE_URL ?? "").trim());
  }

  /** "postgres" when DATABASE_URL is set, "disk" otherwise. */
  get backend(): "postgres" | "disk" {
    return this.usePg ? "postgres" : "disk";
  }

  get statePath(): string {
    return path.join(this.dataDir, "state.json");
  }

  get decisionsPath(): string {
    return path.join(this.dataDir, "decisions.jsonl");
  }

  /** Lazily create the pool + the decisions table (idempotent). The
   * first decisions call pays for it; state.json never touches the DB. */
  private ensureDb(): Promise<void> {
    if (!this.usePg) return Promise.resolve();
    if (!this.dbReady) {
      const databaseUrl = (process.env.DATABASE_URL ?? "").trim();
      // Render Postgres requires SSL for external connections; its
      // DATABASE_URL carries ?sslmode=require. Local/test URLs do not.
      const needsSsl = /[?&]sslmode=require/i.test(databaseUrl);
      const pool = new Pool({
        connectionString: databaseUrl,
        max: 5,
        ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
      });
      pool.on("error", (err) => {
        console.error(
          `[clawback-store] Postgres pool error: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
      this.pool = pool;
      this.dbReady = (async () => {
        try {
          await pool.query(DECISIONS_TABLE_SQL);
          console.log("[clawback-store] backend: postgres (DATABASE_URL)");
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          console.error(
            `[clawback-store] FATAL: DATABASE_URL is set but Postgres is unreachable or the decisions table could not be created: ${message}. ` +
              `Refusing to fall back to the JSONL file (that would split the decision log and break the revoke-dedupe guard). ` +
              `Fix DATABASE_URL / the database and restart.`,
          );
          await pool.end().catch(() => undefined);
          this.pool = null;
          throw e;
        }
      })();
    }
    return this.dbReady;
  }

  /** Release resources (ends the Postgres pool; no-op on disk). */
  async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
      this.dbReady = null;
    }
  }

  async loadState(): Promise<WatcherState> {
    try {
      const raw = await readFile(this.statePath, "utf8");
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (e) {
        return this.quarantineCorruptState(e);
      }
      if (
        parsed === null ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        typeof (parsed as WatcherState).lastHeight !== "number" ||
        typeof (parsed as WatcherState).seenGrants !== "object" ||
        (parsed as WatcherState).seenGrants === null
      ) {
        return this.quarantineCorruptState(new Error("state.json has the wrong shape"));
      }
      return parsed as WatcherState;
    } catch (e) {
      // Missing file = first boot: fresh state. Anything else (e.g. a
      // quarantine refusal) propagates loudly — never a silent reset.
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { lastHeight: 0, lastHeartbeatHeight: 0, seenGrants: {}, updatedAt: new Date().toISOString() };
      }
      throw e;
    }
  }

  private async quarantineCorruptState(cause: unknown): Promise<never> {
    const quarantine = `${this.statePath}.corrupt-${corruptSuffix()}`;
    try {
      await rename(this.statePath, quarantine);
    } catch {
      // If even the quarantine rename fails, still refuse to start empty.
    }
    const message = cause instanceof Error ? cause.message : String(cause);
    console.error(
      `[clawback-store] FATAL: ${this.statePath} is corrupt (${message}). ` +
        `Quarantined as ${quarantine}. Refusing to return a fresh zero state — ` +
        `a silent reset would re-scan from height 0 and re-revoke grants. ` +
        `Restore the file (or delete the quarantine to re-scan deliberately) and restart.`,
    );
    throw new Error(`corrupt watcher state ${this.statePath} quarantined as ${quarantine}: ${message}`);
  }

  async saveState(state: WatcherState): Promise<void> {
    await mkdir(this.dataDir, { recursive: true });
    await atomicWriteFile(
      this.statePath,
      JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2),
      0o600,
    );
  }

  async appendDecision(entry: DecisionEntry): Promise<void> {
    if (this.usePg) {
      await this.ensureDb();
      await this.pool!.query(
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
          JSON.stringify(entry.rulesHit),
          entry.explanation,
          entry.txHash,
          entry.anchorTxHash,
          entry.grantExpiration ?? null,
          entry.sealed ? JSON.stringify(entry.sealed) : null,
          entry.hash,
          JSON.stringify(entry),
        ],
      );
      return;
    }
    await mkdir(this.dataDir, { recursive: true });
    await appendFile(this.decisionsPath, JSON.stringify(entry) + "\n", { mode: 0o600 });
  }

  /** Append one JSON record to a sibling JSONL file in the data dir
   * (e.g. lab-spend.jsonl for Attack Lab probe results). */
  async appendJsonl(filename: string, record: unknown): Promise<void> {
    await mkdir(this.dataDir, { recursive: true });
    await appendFile(path.join(this.dataDir, filename), JSON.stringify(record) + "\n", {
      mode: 0o600,
    });
  }

  async loadDecisions(): Promise<DecisionEntry[]> {
    if (this.usePg) {
      await this.ensureDb();
      const { rows } = await this.pool!.query(
        "SELECT raw FROM decisions ORDER BY ts ASC, id ASC",
      );
      return rows.map((r) => r.raw as DecisionEntry);
    }
    if (!existsSync(this.decisionsPath)) return [];
    const raw = await readFile(this.decisionsPath, "utf8");
    const entries: DecisionEntry[] = [];
    const lines = raw.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      try {
        const parsed: unknown = JSON.parse(line);
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("line is not a JSON object");
        }
        const e = parsed as DecisionEntry;
        if (typeof e.id !== "string" || typeof e.hash !== "string") {
          throw new Error("line is missing id/hash");
        }
        entries.push(e);
      } catch (err) {
        // One torn line (crash mid-append) must not throw the whole
        // load and abort the scan pass's dedupe guard: skip + log.
        console.error(
          `[clawback-store] skipping torn decisions.jsonl line ${i + 1}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    return entries;
  }

  /** Verify the hash chain of the decision log (each entry's hash recomputes). */
  static verifyDecisions(entries: DecisionEntry[]): { ok: boolean; bad: string[] } {
    const bad: string[] = [];
    for (const e of entries) {
      const { hash, id, ...rest } = e;
      void id;
      if (hashEntry(rest) !== hash) bad.push(e.id);
    }
    return { ok: bad.length === 0, bad };
  }
}
