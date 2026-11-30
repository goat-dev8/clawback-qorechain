/** Local store: resume height, known grants, and the decision log.
 * Plain JSON/JSONL files under the data dir. No secrets are ever stored here. */

import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import type { SealedDecision } from "./seal.js";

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

export class Store {
  constructor(private dataDir: string) {}

  get statePath(): string {
    return path.join(this.dataDir, "state.json");
  }

  get decisionsPath(): string {
    return path.join(this.dataDir, "decisions.jsonl");
  }

  async loadState(): Promise<WatcherState> {
    try {
      const raw = await readFile(this.statePath, "utf8");
      return JSON.parse(raw) as WatcherState;
    } catch {
      return { lastHeight: 0, lastHeartbeatHeight: 0, seenGrants: {}, updatedAt: new Date().toISOString() };
    }
  }

  async saveState(state: WatcherState): Promise<void> {
    await mkdir(this.dataDir, { recursive: true });
    await writeFile(
      this.statePath,
      JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2),
      { mode: 0o600 },
    );
  }

  async appendDecision(entry: DecisionEntry): Promise<void> {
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
    if (!existsSync(this.decisionsPath)) return [];
    const raw = await readFile(this.decisionsPath, "utf8");
    return raw
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as DecisionEntry);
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
