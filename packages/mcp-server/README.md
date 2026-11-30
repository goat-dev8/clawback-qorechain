# @clawback/mcp-server — the Clawback watcher as an MCP server

The live Clawback watcher agent, exposed as real
[Model Context Protocol](https://modelcontextprotocol.io/) tools. Not a
mock, not a recorded demo: every read tool hits the live QoreChain Diana
testnet (Cosmos REST + EVM RPC) and the watcher's live decision log, and
`clawback_revoke` submits a real `MsgExec{MsgRevoke}` through the agent's
own hybrid-signed key.

- **Owner watched:** `qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz`
- **Agent:** `qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l`
  (EVM `0x7a69502382a0288041e1c1584faefb4ce2a1cc3d`)
- **DecisionLog:** `0xdd957eBb73FDE0697b1fAad938b777A3dab56b90` (Diana, chain 9800)

## Run it

```sh
# stdio (default) — for Claude Desktop, Cursor, any MCP client
npx @clawback/mcp-server

# Streamable HTTP — for clients that speak HTTP
npx @clawback/mcp-server --http --port 3001
# → POST http://127.0.0.1:3001/mcp
```

One command, no flags: the defaults are the production deployment
(owner, REST, EVM RPC, DecisionLog, the watcher's `data/` dir and its
`agent-unified.json` key). Every default is overridable:

| Env | Default |
|---|---|
| `CLAWBACK_OWNER` | production deployer (above) |
| `CLAWBACK_REST` | `https://api-testnet.qore.host` |
| `CLAWBACK_EVM_RPC` | `https://evm-testnet.qore.host` |
| `CLAWBACK_DECISION_LOG` | `0xdd95…b90` (above) |
| `CLAWBACK_DATA_DIR` | `../watcher/data` (the watcher's live log) |
| `CLAWBACK_AGENT_KEY` | `<dataDir>/keys/agent-unified.json` if it exists, else `agent.json` |
| `CLAWBACK_ALLOWLIST` | none |
| `CLAWBACK_LIMIT_UQOR` | `1000000` |
| `MCP_HTTP_PORT` | `3001` |

Claude Desktop config (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "clawback": {
      "command": "npx",
      "args": ["@clawback/mcp-server"],
      "env": {
        "CLAWBACK_AGENT_KEY": "/path/to/clawback/packages/watcher/data/keys/agent-unified.json"
      }
    }
  }
}
```

Without an agent key the server still starts and serves all seven read
tools; only `clawback_revoke` becomes dry-run-only. No key material is
ever logged or returned by any tool.

## Tools

| Tool | What it does (live) |
|---|---|
| `clawback_status` | Owner, agent, chain head, resume height, decision-log integrity, live grant counts, last decision, discovered owners, agent key configured |
| `clawback_list_grants` | Live authz grants + feegrant allowances, each with the rules-engine verdict (`keep`/`revoke`/`review`), rules hit and reasons |
| `clawback_list_decisions` | Decision-log entries (newest first) with hash verification; filter by `decision` / `grantee` |
| `clawback_verify_decision` | Recompute one decision's SHA-256 hash; verify its revoke tx (code, memo) and anchor tx (`anchored()` / `anchoredBy()`) on chain |
| `clawback_verify_anchor` | A tx hash → the decision it proves: Cosmos memo `clawback:<hash16>`, or an EVM `anchor()` call decoded + read back from DecisionLog |
| `clawback_heartbeat` | Chain head vs resume height (lag), last pass, last decision, last revoke/anchor tx, agent balances |
| `clawback_summary` | One-paragraph plain-English state summary + the full status object |
| `clawback_revoke` | **Real revoke.** See below |

### `clawback_revoke` — safety, in order

Same order as the watcher loop (`packages/watcher/src/watch.ts`):

1. The grant must exist **live** right now.
2. The rules engine must say **`revoke`** — `keep`/`review` verdicts are
   returned, never executed.
3. The agent's **own install grant is never revoked** (`R-AGENT-GRANT`).
4. A grant instance already revoked (tx hash in the log) is never
   revoked twice.
5. Without an agent key the tool only dry-runs.
6. A live revoke is logged as a decision entry (re-hashed with its tx
   hash, exactly like the watcher) and the anchor is best-effort — a
   failed anchor never undoes the revoke.

With `dryRun: true` it returns the exact `MsgExec` that would be
submitted (protobuf-encoded inner `MsgRevoke`, base64) without signing
or broadcasting. The agent key can only ever submit
`MsgExec{MsgRevoke}` / `MsgExec{MsgRevokeAllowance}` — it can never
spend. The deployer seed is never used anywhere in this package.

## Real examples (from the client test transcript)

`test/mcp-client-transcript.md` is the full exchange of a real MCP
client (the official SDK `Client`, stdio + Streamable HTTP) against
this server on the live chain, 30 Nov 2026. Highlights:

**`clawback_status`** (chain head 11,017,522):

```json
{
  "ok": true,
  "owner": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
  "agent": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
  "chainHead": 11017522,
  "decisionsLogged": 230,
  "decisionLogIntegrity": { "ok": true, "bad": [] },
  "revokesSubmitted": 12,
  "anchorsSubmitted": 4,
  "liveGrants": { "authz": 2, "feegrant": 0 },
  "discoveredOwners": [
    "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
    "qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6"
  ]
}
```

**Live revoke through the tool** (first client-test run, 30 Nov 2026
~09:51 EET): a 50,000 uqor `SendAuthorization` to a stranger,
`qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw`, which the watcher's rules
had already decided `revoke` on twice (read-only passes, no tx):

- Decision `dec-e116c983149f`, revoke tx
  `EA180C8B18A1A942010199D76E06E13E8367C54D3005DD7C69C35E95E104B931`
  (code 0), anchor tx
  `0x044d134e591d6a15e7fa61a1fc0eadcb6025c6e13164ec50569b3b674ed55161`
- `clawback_verify_decision` on it: `hashRecomputes: true`,
  `memoMatchesDecisionHash: true` (via the pre-tx hash — see below),
  `anchor.anchored: true`, `anchor.anchoredByIsAgent: true`.
- The grant is gone from the live list afterwards
  (`grantStillListed: false`).

**Refusal (by design):** a dry-run revoke of the agent's own install
grant returns `verdict_not_revoke` / `keep` — the tool will not revoke
its own authority.

### The pre-tx hash (read this before verifying memos)

The watcher logs the entry, submits the revoke with memo
`clawback:<first 16 hex of the entry hash>`, then **re-hashes the
entry with the tx hash included**. So for any decision with a `txHash`,
the memo prefix is the **pre-tx hash**, not the stored hash. Both
`clawback_verify_decision` and `clawback_verify_anchor` try the pre-tx
hash (`matchedVia: "preTxHash"`) as well as the stored hash. Live
proof: decision `dec-e116c983149f` stores hash `e116c983…`, its memo is
`clawback:1b8ad15ded08bd14`, and the pre-tx hash recomputes to
`1b8ad15ded08bd14…`.

## Tests

```sh
npm test            # vitest, 14 tests, mocked chain + mocked signer
npm run test:client # real SDK client, live chain (stdio + HTTP), writes
                    # test/mcp-client-transcript.md
```

The client test is read-only except for the revoke step, which only
executes when its target grant is live and the rules say `revoke`;
when the grant is already gone it verifies the earlier executed revoke
instead. It never touches the deployer seed and never signs with
anything but the agent key file.

## Honest limits

- **Agent funds (30 Nov 2026 ~10:05 EET): 8,219 uqor / 0.0082 QOR.**
  A revoke costs ~40,000 uqor in fees and an anchor ~0.014 QOR, so the
  live revoke path is currently **blocked on funds** until the agent is
  topped up (operator action — this server never funds anything).
- **No always-on hosting here.** This package is the MCP *interface* to
  the watcher; the watcher loop itself still runs operator-side or on
  the hosted deployment. The MCP server never runs the loop.
- **Cold start is slow (~40s on this VM):** importing the watcher SDK
  graph takes that long the first time; warm starts are fast. The
  client test waits up to 150s for the HTTP server for this reason.
- **Stateless HTTP is single-use per transport by SDK design:** the
  server creates a fresh transport + fresh `McpServer` per HTTP
  request (SDK 1.32.2 throws if a stateless transport is reused). A
  stateful session mode is not implemented.
- **Read tools show the configured owner only.** Other discovered
  owners are listed in `clawback_status`, but grants/decisions tools do
  not multi-owner scan (the watcher loop does that on its own passes).
- **The decision log is local.** `clawback_list_decisions` reads the
  `CLAWBACK_DATA_DIR` file on this machine; a hosted watcher keeps its
  own log, so the two can differ. Hash verification only covers the
  log this server sees.
