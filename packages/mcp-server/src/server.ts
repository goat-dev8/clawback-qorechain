#!/usr/bin/env node
/**
 * clawback-mcp — the Clawback watcher as a real MCP server.
 *
 * Transports:
 *   stdio (default)  — `clawback-mcp` / `npx @clawback/mcp-server`
 *   Streamable HTTP  — `clawback-mcp --http [--port 3001]`
 *                      (the current MCP HTTP transport; it speaks SSE
 *                      streaming when the client asks for it)
 *
 * Tools (all read tools hit the live chain / live decision log):
 *   clawback_status           watcher + chain status
 *   clawback_list_grants      live authz + feegrant grants with verdicts
 *   clawback_list_decisions   decision log (hash-verified)
 *   clawback_verify_decision  recompute a decision hash + verify on chain
 *   clawback_verify_anchor    tx hash -> the decision it proves
 *   clawback_heartbeat        last pass, lag, last revoke/anchor, balances
 *   clawback_summary          one-paragraph state summary
 *   clawback_revoke           REAL revoke via the agent key (dry-run first)
 *
 * Env: CLAWBACK_OWNER, CLAWBACK_REST, CLAWBACK_EVM_RPC,
 * CLAWBACK_DECISION_LOG, CLAWBACK_DATA_DIR, CLAWBACK_AGENT_KEY,
 * CLAWBACK_ALLOWLIST, CLAWBACK_LIMIT_UQOR, MCP_HTTP_PORT.
 * See README.md. No key material is ever logged or returned.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { loadMcpConfig } from "./config.js";
import { AgentConnector } from "./agent.js";
import { makeContext, toolHeartbeat, toolListDecisions, toolListGrants, toolRevoke, toolStatus, toolSummary, toolVerifyAnchor, toolVerifyDecision } from "./tools.js";

const VERSION = "0.1.0";

const cfg = loadMcpConfig();
const agent = new AgentConnector(cfg);
const ctx = makeContext(cfg, agent);

/**
 * Build one McpServer with all tools. A fresh instance is created per
 * HTTP request in stateless mode: the SDK's StreamableHTTPServerTransport
 * with sessionIdGenerator undefined is SINGLE-USE ("Stateless transport
 * cannot be reused across requests"), and a Protocol instance can only
 * connect to one transport — so a new server + new transport per request
 * is the only correct shape. Tool handlers are stateless (every call
 * reads the live chain / live log), so this costs nothing but an object
 * allocation. stdio mode uses one long-lived instance.
 */
function createMcpServer(): McpServer {
  const server = new McpServer(
    { name: "clawback-mcp", version: VERSION },
    {
      capabilities: { tools: {} },
      instructions:
        "Clawback: a revoke-only watcher agent for QoreChain testnet. " +
        "It watches the owner's authz grants and feegrant allowances, " +
        "decides keep/revoke/review with a deterministic rules engine, " +
        "revokes dangerous grants with MsgExec{MsgRevoke} through its own " +
        "hybrid-signed agent key, and anchors decision hashes on the " +
        "DecisionLog contract. The agent can only revoke — it can never spend. " +
        "Use clawback_status first, then list_grants / list_decisions. " +
        "clawback_revoke executes a REAL on-chain revoke when the rules say " +
        "revoke; use dryRun:true first to preview the exact message.",
    },
  );

  server.tool(
    "clawback_status",
    "Watcher + chain status: owner, agent, chain head, resume height, decision-log integrity, live grant counts, last decision, agent key configured.",
    {},
    async () => toolStatus(ctx),
  );

  server.tool(
    "clawback_list_grants",
    "Live authz grants + feegrant allowances for the watched owner, each with the rules-engine verdict (keep/revoke/review), rules hit and reasons.",
    {},
    async () => toolListGrants(ctx),
  );

  server.tool(
    "clawback_list_decisions",
    "Decision-log entries (newest first) with hash verification. Filter by decision (keep/revoke/review) and/or grantee substring.",
    {
      limit: z.number().int().min(1).max(100).optional().describe("max entries (default 20)"),
      decision: z.enum(["keep", "revoke", "review"]).optional(),
      grantee: z.string().optional().describe("grantee address substring"),
    },
    async (args) => toolListDecisions(ctx, args),
  );

  server.tool(
    "clawback_verify_decision",
    "Verify one decision: recompute its SHA-256 hash from the log entry, and when it has a revoke tx / anchor tx, verify those on chain (tx code, memo, anchored()/anchoredBy()).",
    {
      decisionId: z.string().optional().describe("decision id, e.g. dec-8d949365c91c"),
      hash: z.string().optional().describe("decision hash, full or >=8 hex chars"),
    },
    async (args) => toolVerifyDecision(ctx, args),
  );

  server.tool(
    "clawback_verify_anchor",
    "Verify a tx hash: a Cosmos tx (memo clawback:<hash16> -> the decision it proves) or an EVM DecisionLog anchor() tx (decodes the calldata, reads anchored()/anchoredBy() back).",
    {
      txHash: z.string().describe("Cosmos 64-hex tx hash or EVM 0x… tx hash"),
    },
    async (args) => toolVerifyAnchor(ctx, args),
  );

  server.tool(
    "clawback_heartbeat",
    "Watcher heartbeat: chain head vs resume height (lag), last pass, last decision, last revoke/anchor tx, agent balances.",
    {},
    async () => toolHeartbeat(ctx),
  );

  server.tool(
    "clawback_summary",
    "One-paragraph plain-English summary of the watcher's state, plus the full status object.",
    {},
    async () => toolSummary(ctx),
  );

  server.tool(
    "clawback_revoke",
    "Revoke one live grant through the agent key — a REAL on-chain MsgExec{MsgRevoke} (or MsgExec{MsgRevokeAllowance} for feegrants), logged as a decision and best-effort anchored. Executes ONLY when the rules engine says 'revoke'; keep/review grants, the agent's own install grant, and already-revoked instances are refused. With dryRun:true it returns the exact message that would be submitted without signing or broadcasting.",
    {
      grantee: z.string().describe("grantee qor1… address"),
      kind: z.enum(["authz", "feegrant"]).optional().describe("default authz"),
      msgTypeUrl: z
        .string()
        .optional()
        .describe("authz grants: the granted msg type, e.g. /cosmos.bank.v1beta1.MsgSend"),
      dryRun: z.boolean().optional().describe("true = preview only, no signature, no broadcast"),
    },
    async (args) => toolRevoke(ctx, args),
  );

  return server;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--http")) {
    const portIdx = args.indexOf("--port");
    const port =
      portIdx >= 0 && args[portIdx + 1] ? Number(args[portIdx + 1]) : cfg.httpPort;
    // Stateless mode: NO session tracking, and the SDK's stateless
    // transport is single-use — so every HTTP request gets a FRESH
    // transport + a FRESH McpServer (see createMcpServer). The tools
    // are stateless reads (plus revoke, idempotent via the dedupe key),
    // so a per-request server costs nothing but an allocation.
    const httpServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      if (req.url !== "/mcp") {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "not found: POST /mcp" }));
        return;
      }
      const server = createMcpServer();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      try {
        await server.connect(transport);
        if (req.method === "POST") {
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
          await transport.handleRequest(req, res, body);
        } else {
          // GET opens the SSE stream; DELETE closes a session (no-op stateless).
          await transport.handleRequest(req, res);
        }
      } catch (err) {
        if (!res.headersSent) {
          res.writeHead(500, { "content-type": "application/json" });
        }
        res.end(
          JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
        );
      } finally {
        await server.close().catch(() => undefined);
      }
    });
    httpServer.listen(port, () => {
      console.error(`[clawback-mcp] Streamable HTTP listening on http://127.0.0.1:${port}/mcp`);
      console.error(`[clawback-mcp] owner=${cfg.owner} agent key configured=${agent.keyConfigured}`);
    });
    return;
  }

  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[clawback-mcp] stdio ready (owner=${cfg.owner}, agent key configured=${agent.keyConfigured})`);
}

main().catch((err) => {
  console.error(`[clawback-mcp] fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
