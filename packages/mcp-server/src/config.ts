/**
 * MCP server configuration. Same env vars as the watcher
 * (packages/watcher/src/config.ts), plus MCP_HTTP_PORT.
 *
 * Defaults are the production Clawback deployment, so one command runs
 * the server with no flags; every default is overridable by env:
 *
 *   CLAWBACK_OWNER       owner watched (default: the production deployer)
 *   CLAWBACK_REST        Cosmos REST (default https://api-testnet.qore.host)
 *   CLAWBACK_EVM_RPC     Diana EVM RPC (default https://evm-testnet.qore.host)
 *   CLAWBACK_DECISION_LOG  DecisionLog contract (default 0xdd95…b90)
 *   CLAWBACK_DATA_DIR    decision log + state (default: ../watcher/data)
 *   CLAWBACK_AGENT_KEY   agent key file — ONLY used by clawback_revoke
 *                        (default: <dataDir>/keys/agent-unified.json if it
 *                        exists, else <dataDir>/keys/agent.json)
 *   CLAWBACK_ALLOWLIST   comma-separated trusted grantees (default: none)
 *   CLAWBACK_LIMIT_UQOR  spend-limit threshold (default 1000000)
 *   MCP_HTTP_PORT        HTTP mode listen port (default 3001)
 *
 * No secrets are ever read except the agent key file, and only when a
 * revoke is actually executed. Read tools never touch key material.
 */

import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AGENT_ADDRESS,
  DECISION_LOG_DEFAULT,
  EVM_RPC_DEFAULT,
  REST_DEFAULT,
  loadConfig,
  type WatcherConfig,
} from "@clawback/watcher/dist/config.js";

/** Production owner (deployer) — public address, never a key. */
export const OWNER_DEFAULT = "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz";

export interface McpConfig extends WatcherConfig {
  /** Resolved agent key path (may not exist — revoke then refuses). */
  agentKeyPathResolved: string;
  httpPort: number;
}

/** The watcher's data dir inside this repo (packages/watcher/data). */
export function defaultDataDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // src/ -> packages/mcp-server; dist/ -> packages/mcp-server/dist.
  const pkgDir = path.basename(here) === "dist" ? path.dirname(here) : here;
  const candidate = path.resolve(pkgDir, "..", "watcher", "data");
  return existsSync(candidate) ? candidate : path.resolve(pkgDir, "data");
}

export function defaultAgentKeyPath(dataDir: string): string {
  const unified = path.join(dataDir, "keys", "agent-unified.json");
  if (existsSync(unified)) return unified;
  return path.join(dataDir, "keys", "agent.json");
}

export function loadMcpConfig(env: NodeJS.ProcessEnv = process.env): McpConfig {
  const dataDir = env.CLAWBACK_DATA_DIR ?? defaultDataDir();
  const base = loadConfig({
    ...env,
    CLAWBACK_OWNER: env.CLAWBACK_OWNER ?? OWNER_DEFAULT,
    CLAWBACK_DATA_DIR: dataDir,
    CLAWBACK_AGENT_KEY:
      env.CLAWBACK_AGENT_KEY ?? defaultAgentKeyPath(dataDir),
  });
  return {
    ...base,
    agentKeyPathResolved:
      env.CLAWBACK_AGENT_KEY ?? defaultAgentKeyPath(dataDir),
    httpPort: Number(env.MCP_HTTP_PORT ?? "3001"),
  };
}

export { AGENT_ADDRESS, DECISION_LOG_DEFAULT, EVM_RPC_DEFAULT, REST_DEFAULT };
