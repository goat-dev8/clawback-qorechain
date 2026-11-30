/**
 * Lazy agent connection. The MCP server starts and serves every read
 * tool WITHOUT a key. The agent key file is only loaded when
 * clawback_revoke actually executes a live revoke (or a dry-run that
 * needs the agent address — it does not; dry-run works keyless).
 *
 * The key file is the watcher's own agent key (data/keys/*.json,
 * chmod 600, gitignored). It is the same key the watcher CLI signs
 * revokes with; the MCP server adds no new authority. The mnemonic /
 * private key is never logged, never returned by any tool, and never
 * leaves this process. The deployer seed is never used here — there
 * is no code path that reads it.
 */

import { existsSync } from "node:fs";
import {
  connectKey,
  type AgentConnection,
} from "@clawback/watcher/dist/signer.js";
import { loadKeyFile } from "@clawback/watcher/dist/keys.js";
import type { McpConfig } from "./config.js";

export class AgentNotConfigured extends Error {}

export class AgentConnector {
  private connection: AgentConnection | null = null;
  private connecting: Promise<AgentConnection> | null = null;

  constructor(private cfg: McpConfig) {}

  /** True when a key file exists at the configured path. */
  get keyConfigured(): boolean {
    return existsSync(this.cfg.agentKeyPathResolved);
  }

  get keyPath(): string {
    return this.cfg.agentKeyPathResolved;
  }

  /** The connected agent address, or null when no key is configured. */
  get agentAddress(): string | null {
    return this.connection?.agentAddress ?? null;
  }

  /**
   * Connect the agent key (hybrid-signed TxClient, PQC registration
   * checked first — a no-op read when already registered). Cached:
   * the first revoke connects, later revokes reuse the connection.
   * Throws AgentNotConfigured when no key file exists.
   */
  async connect(): Promise<AgentConnection> {
    if (this.connection) return this.connection;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      if (!this.keyConfigured) {
        throw new AgentNotConfigured(
          `No agent key file at ${this.cfg.agentKeyPathResolved}. ` +
            `Set CLAWBACK_AGENT_KEY to the watcher's agent key file ` +
            `(packages/watcher/data/keys/agent-unified.json) to enable live revokes. ` +
            `Read tools work without a key; clawback_revoke dry-run works without a key.`,
        );
      }
      const key = await loadKeyFile(this.cfg.agentKeyPathResolved);
      const conn = await connectKey(this.cfg, key);
      this.connection = conn;
      return conn;
    })();
    try {
      return await this.connecting;
    } finally {
      this.connecting = null;
    }
  }
}
