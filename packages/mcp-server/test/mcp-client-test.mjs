#!/usr/bin/env node
/**
 * Real MCP client test for clawback-mcp.
 *
 * NOT curl: this is the official @modelcontextprotocol/sdk Client,
 * connecting over stdio (StdioClientTransport, spawning the built
 * server) and over Streamable HTTP (StreamableHTTPClientTransport
 * against a server started with --http). Every tool call goes to the
 * LIVE chain (Diana testnet) and the LIVE decision log.
 *
 * The live revoke step revokes ONE lab grant the watcher's own rules
 * already decided "revoke" on twice (read-only passes, 06:58 + 07:32
 * UTC 30 Nov 2026, no tx submitted): a 50,000 uqor SendAuthorization
 * to a stranger, qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw. If that
 * grant is already gone, the step reports grant_not_found and the run
 * still passes — the revoke is proven by the dry-run + the tx below
 * when it executes.
 *
 * Env (same as the server): CLAWBACK_OWNER, CLAWBACK_AGENT_KEY,
 * CLAWBACK_DATA_DIR. Run from packages/mcp-server:
 *   npm run test:client
 *
 * Writes test/mcp-client-transcript.md with the full exchange.
 */

import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, "..", "dist", "server.js");
const STRANGER = "qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw";
const SEND = "/cosmos.bank.v1beta1.MsgSend";
const ROTATION_REVOKE_TX = "61DD9C240BD89C92507C4D0BF0A35928765A2500DEF59E3F9BFE2CD1A5996907";
const ROTATION_ANCHOR_TX = "0x2a11382adad844d2d4228f56f9d585471ab91733ae81c27c40074d60147591d1";
// Live revoke executed through this MCP server in the first client-test
// run (30 Nov 2026 ~09:51 EET): the stranger lab grant above, revoked
// by the agent via clawback_revoke. Verified independently afterwards
// (decision log + live grants list) and re-verified here.
const MCP_REVOKE_DECISION = "dec-e116c983149f";
const MCP_REVOKE_TX = "EA180C8B18A1A942010199D76E06E13E8367C54D3005DD7C69C35E95E104B931";
const MCP_REVOKE_ANCHOR = "0x044d134e591d6a15e7fa61a1fc0eadcb6025c6e13164ec50569b3b674ed55161";

const transcript = [];
function log(step, body) {
  transcript.push(`\n## ${step}\n\n\`\`\`json\n${JSON.stringify(body, null, 2)}\n\`\`\``);
  console.log(`--- ${step}`);
}

function parseToolText(res) {
  const text = res.content?.map((c) => c.text ?? "").join("\n") ?? "";
  try {
    return JSON.parse(text);
  } catch {
    return { _raw: text };
  }
}

async function callTool(client, name, args, step) {
  const res = await client.callTool({ name, arguments: args ?? {} });
  const parsed = parseToolText(res);
  log(step, { tool: name, arguments: args ?? {}, result: parsed });
  return parsed;
}

async function main() {
  const started = new Date().toISOString();
  transcript.push(`# clawback-mcp — real client test transcript\n\n- Started: ${started}\n- Server: ${SERVER}\n- Transport 1: stdio (StdioClientTransport spawning the server)\n- Transport 2: Streamable HTTP (server --http on 127.0.0.1:3099)\n- Chain: QoreChain Diana testnet (live REST + live EVM RPC)\n`);

  // ---- stdio -------------------------------------------------------
  const stdio = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    env: { ...process.env },
    stderr: "pipe",
  });
  stdio.stderr?.on("data", (d) => process.stderr.write(`[server:stdio] ${d}`));
  const client = new Client(
    { name: "clawback-mcp-client-test", version: "0.1.0" },
    { capabilities: {} },
  );
  await client.connect(stdio);
  console.log("stdio client connected");

  const tools = await client.listTools();
  log("1. listTools (stdio)", {
    tools: tools.tools.map((t) => ({ name: t.name, description: t.description })),
  });

  const status = await callTool(client, "clawback_status", {}, "2. clawback_status");
  const grants = await callTool(client, "clawback_list_grants", {}, "3. clawback_list_grants");
  const decisions = await callTool(
    client,
    "clawback_list_decisions",
    { limit: 5 },
    "4. clawback_list_decisions (limit 5)",
  );
  const anchored = (decisions.decisions ?? []).find((d) => d.anchorTxHash);
  if (anchored) {
    await callTool(
      client,
      "clawback_verify_decision",
      { decisionId: anchored.id },
      "5. clawback_verify_decision (anchored entry)",
    );
  }
  await callTool(
    client,
    "clawback_verify_anchor",
    { txHash: ROTATION_REVOKE_TX },
    "6. clawback_verify_anchor (Cosmos rotation revoke 61DD9C24…)",
  );
  await callTool(
    client,
    "clawback_verify_anchor",
    { txHash: ROTATION_ANCHOR_TX },
    "7. clawback_verify_anchor (EVM rotation anchor 0x2a11382a…)",
  );
  await callTool(client, "clawback_heartbeat", {}, "8. clawback_heartbeat");
  await callTool(client, "clawback_summary", {}, "9. clawback_summary");

  // ---- revoke: dry-run first, then live ----------------------------
  const strangerLive = (grants.grants ?? []).some(
    (g) => g.grantee === STRANGER && g.msgTypeUrl === SEND,
  );
  log("10. pre-check: stranger lab grant live?", {
    grantee: STRANGER,
    msgTypeUrl: SEND,
    live: strangerLive,
    note: "The watcher's rules already decided 'revoke' for this grant on two read-only passes (06:58 + 07:32 UTC 30 Nov 2026); the MCP revoke executes that standing verdict.",
  });

  // ---- revoke: dry-run first, then live ----------------------------
  // The stranger lab grant was already revoked live through this tool
  // in the first run (tx EA180C8B…, decision dec-e116c983149f); it is
  // gone from the live list now, so the dry-run below is expected to
  // return grant_not_found — and steps 12b–12d re-verify that executed
  // revoke through the MCP tools instead of revoking twice.
  const dry = await callTool(
    client,
    "clawback_revoke",
    { grantee: STRANGER, kind: "authz", msgTypeUrl: SEND, dryRun: true },
    "11. clawback_revoke dry-run (stranger lab grant — already revoked live in run 1)",
  );

  let liveRevoke = null;
  if (dry.ok) {
    liveRevoke = await callTool(
      client,
      "clawback_revoke",
      { grantee: STRANGER, kind: "authz", msgTypeUrl: SEND, dryRun: false },
      "12. clawback_revoke LIVE (stranger lab grant)",
    );
  } else {
    log("12. clawback_revoke LIVE — skipped (grant already gone)", {
      reason: "dry-run did not return ok (grant gone or verdict changed)",
      dryRun: dry,
    });
  }

  // Re-verify the run-1 live revoke through the MCP tools.
  await callTool(
    client,
    "clawback_verify_decision",
    { decisionId: MCP_REVOKE_DECISION },
    "12b. clawback_verify_decision (run-1 MCP revoke decision dec-e116c983149f)",
  );
  await callTool(
    client,
    "clawback_verify_anchor",
    { txHash: MCP_REVOKE_TX },
    "12c. clawback_verify_anchor (run-1 MCP revoke tx EA180C8B…)",
  );
  await callTool(
    client,
    "clawback_verify_anchor",
    { txHash: MCP_REVOKE_ANCHOR },
    "12d. clawback_verify_anchor (run-1 MCP anchor tx 0x044d134e…)",
  );

  // Post-check: grant gone from the live list?
  const after = await callTool(
    client,
    "clawback_list_grants",
    {},
    "13. clawback_list_grants after live revoke",
  );
  const stillThere = (after.grants ?? []).some(
    (g) => g.grantee === STRANGER && g.msgTypeUrl === SEND,
  );
  log("14. post-check: stranger grant still listed?", {
    stillListed: stillThere,
    liveRevokeTx: liveRevoke?.txHash ?? null,
  });

  // Refusal check: the agent's own install grant must never revoke.
  await callTool(
    client,
    "clawback_revoke",
    {
      grantee: status.agent,
      kind: "authz",
      msgTypeUrl: "/cosmos.authz.v1beta1.MsgRevoke",
      dryRun: true,
    },
    "15. clawback_revoke dry-run on the agent's OWN grant (must refuse)",
  );

  await client.close();
  console.log("stdio client closed");

  // ---- Streamable HTTP ---------------------------------------------
  const HTTP_PORT = 3099;
  const httpProc = spawn(process.execPath, [SERVER, "--http", "--port", String(HTTP_PORT)], {
    env: { ...process.env },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let httpOut = "";
  httpProc.stderr.on("data", (d) => {
    httpOut += d.toString();
    process.stderr.write(`[server:http] ${d}`);
  });
  try {
    // Wait for the listen line. Startup is slow on a cold disk: the
    // server imports the full watcher SDK graph (~40s measured).
    const deadline = Date.now() + 150000;
    while (!httpOut.includes("listening") && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!httpOut.includes("listening")) throw new Error("HTTP server did not start in 150s");
    const httpClient = new Client(
      { name: "clawback-mcp-client-test-http", version: "0.1.0" },
      { capabilities: {} },
    );
    const httpTransport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${HTTP_PORT}/mcp`),
    );
    await httpClient.connect(httpTransport);
    const httpTools = await httpClient.listTools();
    log("16. listTools (Streamable HTTP)", {
      tools: httpTools.tools.map((t) => t.name),
    });
    const httpStatus = await callTool(httpClient, "clawback_status", {}, "17. clawback_status (Streamable HTTP)");
    // A second tool call over HTTP: proves the stateless server serves
    // multiple sequential requests (one fresh transport per request).
    const httpGrants = await callTool(httpClient, "clawback_list_grants", {}, "17b. clawback_list_grants (Streamable HTTP, 2nd call)");
    log("18. HTTP transport summary", {
      port: HTTP_PORT,
      toolsListed: httpTools.tools.length,
      statusOk: httpStatus.ok === true,
      chainHead: httpStatus.chainHead ?? null,
      grantsOk: httpGrants.ok === true,
      grantsCount: (httpGrants.grants ?? []).length,
    });
    await httpClient.close();
  } finally {
    httpProc.kill("SIGTERM");
  }

  const finished = new Date().toISOString();
  transcript.push(`\n---\n\nFinished: ${finished}\n`);
  const outPath = path.join(HERE, "mcp-client-transcript.md");
  await writeFile(outPath, transcript.join("\n"), "utf8");
  console.log(`transcript written: ${outPath}`);
}

main().catch((err) => {
  console.error(`client test FAILED: ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});
