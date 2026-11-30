# JUDGES.md — 5-minute keyless walkthrough

**No keys. No wallet. No account. Nothing is signed or spent.**
Every check below reads public chain state (Diana testnet, EVM chain
9800) or files in this repo. You need only `git`, `curl`, `python3`,
and `node` (for the one scripted check). Total: about 5 minutes.

If any check fails, the claim it covers is wrong — say so. The
canonical evidence file is [`contracts/deployment-v2.json`](contracts/deployment-v2.json)
(every anchor, challenge, and settle tx with blocks and receipts);
the full narrative evidence is [`docs/EVIDENCE.md`](docs/EVIDENCE.md).

## 0. Clone (30 seconds)

```sh
git clone https://github.com/goat-dev8/clawback-qorechain.git
cd clawback-qorechain
```

## 1. The contract is live, and the anchor challenge works (60 seconds)

DecisionLogV2 lives at `0x53EBdEe08096D256ce37C62442fc35C976F68691`.
These are raw `eth_call`s — the calldata is precomputed, paste as-is.
(Each returns a 32-byte hex word; the `python3 -c` decodes it.)

```sh
RPC=https://evm-testnet.qore.host
V2=0x53EBdEe08096D256ce37C62442fc35C976F68691
AG=0x7a69502382a0288041e1c1584faefb4ce2a1cc3d   # the agent's EVM address
H1=0x758bb2b00125f8f6919cc704ebd0320ed53135c2e3585e8b0258b11c55d72f24  # anchor 1

ec() { curl -s -X POST $RPC -H 'Content-Type: application/json' \
  -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_call\",\"params\":[{\"to\":\"$V2\",\"data\":\"$1\"},\"latest\"]}" \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['result'])"; }

# Code exists at the address (expect a long 0x6080… string, 16,492 bytes):
curl -s -X POST $RPC -H 'Content-Type: application/json' \
  -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_getCode\",\"params\":[\"$V2\",\"latest\"]}" \
  | python3 -c "import json,sys; print((len(json.load(sys.stdin)['result'])-2)//2, 'bytes')"

# Agent nonce — expect 11 or MORE (heartbeats keep anchoring; 11 is a floor, not exact):
ec 0xc439fb3d0000000000000000000000007a69502382a0288041e1c1584faefb4ce2a1cc3d \
  | python3 -c "import sys; print(int(sys.stdin.read().strip(),16))"
# Agent reputation — expect 81 (100 start, −10 per challenge, +1 per settle):
ec 0xb9f794510000000000000000000000007a69502382a0288041e1c1584faefb4ce2a1cc3d \
  | python3 -c "import sys; print(int(sys.stdin.read().strip(),16))"
# Anchor 1 is anchored — expect ...0001 (true):
ec 0xdd649146758bb2b00125f8f6919cc704ebd0320ed53135c2e3585e8b0258b11c55d72f24
# Anchor 1 status — expect 2 (0 NONE, 1 LIVE, 2 CHALLENGED, 3 SETTLED):
ec 0xd36ad825758bb2b00125f8f6919cc704ebd0320ed53135c2e3585e8b0258b11c55d72f24 \
  | python3 -c "import sys; print(int(sys.stdin.read().strip(),16))"
# Anchor 1 challenge deadline — expect 11018761 (anchor block 11017761 + 1000):
ec 0xc6a2397a758bb2b00125f8f6919cc704ebd0320ed53135c2e3585e8b0258b11c55d72f24 \
  | python3 -c "import sys; print(int(sys.stdin.read().strip(),16))"
```

Why this matters: anchor 1 was challenged by its owner and stayed
`CHALLENGED` — the challenge window is not decoration. The two
challenge transactions, with receipts you can check yourself:

```sh
# Owner veto of anchor 1 — expect status 0x1, block 11018146:
curl -s -X POST $RPC -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_getTransactionReceipt","params":["0x1507844312830f1c8b9567c5a39cb27aabc3febe0f8bfbea7f0643c583d09745"]}' \
  | python3 -c "import json,sys; d=json.load(sys.stdin)['result']; print(d['status'], int(d['blockNumber'],16))"
# Self-contradiction challenge of anchor 3 — expect status 0x1, block 11018183:
curl -s -X POST $RPC -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_getTransactionReceipt","params":["0xeb272275ff58c78a1f1dbc3d06025b0efb9365a51c59908260074aac2b7e34e8"]}' \
  | python3 -c "import json,sys; d=json.load(sys.stdin)['result']; print(d['status'], int(d['blockNumber'],16))"
```

## 2. The agent is a real post-quantum account, and its KEM key is registered (60 seconds)

```sh
REST=https://api-testnet.qore.host
AGENT=qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l

# ML-DSA-87 identity — expect found:true, algorithm_id 1, possessionProven:true, 2,592-byte pubkey:
curl -s "$REST/qorechain/pqc/v1/account/$AGENT" \
  | python3 -c "import json,sys,base64; a=json.load(sys.stdin)['account']; print(a['algorithm_name'], a['possession_proven'], len(base64.b64decode(a['public_key'])) )"

# ML-KEM-1024 seal key — expect found:true, mlkem1024, registered height 11018742:
curl -s "$REST/qorechain/pqc/v1/kem/$AGENT" \
  | python3 -c "import json,sys; k=json.load(sys.stdin)['key']; print(k['algorithm_name'], k['registered_height'])"

# The owner granted the agent EXACTLY two permissions, nothing else:
curl -s "$REST/cosmos/authz/v1beta1/grants/granter/qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz" \
  | python3 -c "import json,sys; print([(g['grantee'], g['authorization']['msg']) for g in json.load(sys.stdin)['grants']])"
# Expect: the agent, /cosmos.authz.v1beta1.MsgRevoke and
# /cosmos.feegrant.v1beta1.MsgRevokeAllowance — and nothing else.
# (Both expire 2026-12-07T06:49:08Z; re-grant is due before judging week ends.)
```

## 3. A KEM-sealed decision is anchored on chain (60 seconds)

The sealed heartbeat decision `dec-e6ec8a687f80` (QoreSeal ML-KEM-1024
envelope, 2,996 chars, recipient = the agent) was anchored on the
legacy DecisionLog v1 contract — tx
`0xb313674fe652a14b20cdcd44b4ac38b60a436ef56bda360f8d9d6dfa632f0f40`,
block 11018779, from the agent itself:

```sh
RPC=https://evm-testnet.qore.host
V1=0xdd957eBb73FDE0697b1fAad938b777A3dab56b90
# Receipt — expect status 0x1, block 11018779:
curl -s -X POST $RPC -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_getTransactionReceipt","params":["0xb313674fe652a14b20cdcd44b4ac38b60a436ef56bda360f8d9d6dfa632f0f40"]}' \
  | python3 -c "import json,sys; d=json.load(sys.stdin)['result']; print(d['status'], int(d['blockNumber'],16), d['from'])"
# anchored() on v1 (note: V1 here, not V2 — this anchor predates the v2 switch):
# expect ...0001 (true):
curl -s -X POST $RPC -H 'Content-Type: application/json' \
  -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_call\",\"params\":[{\"to\":\"$V1\",\"data\":\"0xdd649146e6ec8a687f806047a7d8e5477ded94851902e35848babe0921e1ded73768332e\"},\"latest\"]}" \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['result'])"
```

Note the honest limit: the sealed envelope itself lives in the
watcher's decision log (`packages/watcher/data/decisions.jsonl`),
which is gitignored — a clean checkout does not contain it, so you
cannot re-open the envelope from this clone. What you CAN verify
keylessly is everything around it: the registry key it was sealed
to (§2), the anchor tx above, and the fact that the 4 sealed entries
re-open field-for-field (`clawback seal-verify`, 4/4 — run by the
operator, recorded in `docs/KEM_HEARTBEAT_ATTACK_LAB.md` §4).
Sealing to the granter is impossible today: the granter has no
registered KEM key (`found:false` — check it yourself with the §2
KEM URL and the deployer address), and registering one has no
authorized path from a website. That is documented, not hidden.

## 4. Re-check every README claim at once (60 seconds)

```sh
node scripts/verify-readme.mjs
# Expect: "202 passed, 0 failed. README verified against the live chain."
```

This re-reads the live chain and every link in the README: contract
code length + SHA-256, all eleven v2 anchors, both challenges, the
settle, the bad-signature refusal, both live revokes (code, height,
memo, payload), the grants lists, the agent PQC account, and every
`https://` link. It takes about a minute (mostly link checks).

## 5. The cryptography inventory (30 seconds)

```sh
node scripts/cbom.mjs --check
# Expect: "cbom.json is current."
```

[`cbom.json`](cbom.json) (CycloneDX 1.6, 21 components) lists every
algorithm, key, and implementing library with exact versions and
hashes — see [`docs/CBOM.md`](docs/CBOM.md) for the table and the
re-verification commands for the two live public-key hashes.

## Deeper: the test suites (beyond the 5 minutes)

These need installs; all were run from a clean clone on 30 Nov 2026
and passed. Install order matters — install and build the watcher
FIRST, because the forge V2 suite's `--ffi` helper imports
`@qorechain/pqc` from `packages/watcher/node_modules` (run `forge
test` before the watcher install and 26 forge tests fail), and build
the watcher before the MCP server, because the MCP server imports
the watcher's `dist/`:

```sh
export PATH="$HOME/.foundry/bin:$PATH"   # or install foundry: https://getfoundry.sh

cd packages/watcher
npm ci && npm run build                  # watcher first — forge needs its node_modules
cd ../..

forge test                                # expect: 61 passed, 0 failed

cd packages/watcher
npm test                                 # expect: 98 passed (12 files)

cd ../mcp-server
npm ci && npm run build && npm test      # expect: 18 passed
# Live MCP check (no agent key needed — read tools only):
#   npm run test:client
# Expect all 18 steps to complete; verify_anchor decodes v1 AND v2
# anchors (steps 7/12d), and the agent's own grant is refused (step 15).
# Note: step 5 is skipped and step 12b reports decision_not_found in a
# clean checkout — the decision log is gitignored (see §3).

cd ../../apps/web
npm ci && npm test                       # expect: 142 passed (12 files)
```

## What this walkthrough does NOT prove

- **The hosted watcher is still running.** The heartbeat anchors on
  chain (§1 nonce) show it was alive; a silent watcher shows up as a
  stalled nonce. Check `agentNonce` again at judging time.
- **The live site.** Read it at <https://clawback-qorechain.vercel.app>
  — no wallet needed to read; no key or mnemonic ever enters the
  browser by design.
- **The QCAI score in the README (85/100).** That number comes from
  QoreChain's dashboard, not from this repo; `verify-readme` checks
  the report link is reachable, not the score. See README § Audit.
- **A live revoke right now.** The two recorded revokes are linked in
  the README; re-running one needs the agent key and a live dangerous
  grant, which is the operator's job, not a judge's.
