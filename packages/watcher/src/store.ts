/** Local store: resume height, known grants, and the decision log.
 * Plain JSON/JSONL files under the data dir. No secrets are ever stored here. */

import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

export interface WatcherState {
  lastHeight: number;
  /** grant key -> first-seen ISO time. Key: `${kind}:${grantee}:${msgTypeUrl}` */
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

export function hashEntry(entry: Omit<DecisionEntry, "hash" | "id">): string {
  return createHash("sha256").update(canonicalJson(entry), "utf8").digest("hex");
}

export function buildDecisionEntry(
  input: Omit<DecisionEntry, "id" | "ts" | "hash"> & { ts?: string },
): DecisionEntry {
  const ts = input.ts ?? new Date().toISOString();
  const withoutHash = { ...input, ts };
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
      return { lastHeight: 0, seenGrants: {}, updatedAt: new Date().toISOString() };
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
