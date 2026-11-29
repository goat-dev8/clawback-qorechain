# Clawback — evidence (LIVE, Diana testnet)

Date: 29 Nov 2026. Chain: `qorechain-diana` (EVM chain id 9800, REST
`https://api-testnet.qore.host`, EVM `https://evm-testnet.qore.host`).
Testnet only. No mainnet claim anywhere.

Tags: LIVE = read from the chain in this run. RECORDED = from a committed
file / source read. ILLUSTRATION = walkthrough text, not a measurement.

## 1. DecisionLog contract — DEPLOYED (29 Nov 2026)

| Field | Value |
|---|---|
| Contract | `DecisionLog` (`contracts/DecisionLog.sol`) |
| Address | `0xc092e988f05e5edafc7b8daac95034b61805179f` |
| Deploy tx | `0xf5b851775fae3efae8b510ca145fa54be8c7b3004dfa801ca3c2324bc19df1e0` |
| Deploy block | 10946015 |
| Receipt gasUsed | 363,234 (gas limit 435,880) |
| `eth_getCode` | 1,437 bytes at the address (verified by direct RPC read after deploy) |
| Deployer | `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48` |
| Source pinned to | commit `4bbadc5` — the HEAD at deploy time. The deployed runtime bytecode was compared byte-for-byte (length + prefix, 1,437 bytes) against a fresh build of that commit's `contracts/DecisionLog.sol` and matches |
| Machine record | `contracts/deployment.json` |
| Explorer | https://explore.qore.network/tx/0xf5b851775fae3efae8b510ca145fa54be8c7b3004dfa801ca3c2324bc19df1e0 |

**Caveat (honest):** commit `2776570` ("Security audit: DecisionLog anchor
attribution (anchoredBy), 17 tests"), landed AFTER this deploy, adds an
`anchoredBy` field to `DecisionLog.sol`. The deployed contract is the
`4bbadc5` version, WITHOUT that field. If the current source is adopted,
`DecisionLog` must be redeployed and this file updated — do not present
the new source as the deployed code.

## 2. Live decision anchors on DecisionLog

Two decision hashes from the fresh probe run below were anchored on chain.
`anchored(hash)` was read back from the contract and returned `true` for
both. The canonical JSON for each decision is in the linked file, so anyone
can recompute `keccak256(canonical JSON)` and check it.

| Decision | Decision hash | Anchor tx | Block | `anchored()` |
|---|---|---|---|---|
| P0.1 revoke (unknown grantee, `MsgSend`) | `0x26b32a0a1f44d484a0a268261e54a9fc8a099cac74ac0073576b14464988ac24` | `0xb579068acb17db424d4c50770b400781f828a68d122fe1de4a0a0b816b7c6a6e` | 10946058 | true |
| P0.2 revoke (unknown grantee feegrant) | `0x7911a93c06e6489c7a91123dcaf810b427d9763d02c9b36de1b3db1b4dc4fe71` | `0x31d4229c9d135ade1e97a600fc24d7f468299298466dd6c0627be93357dc3b78` | 10946086 | true |

Records: `contracts/anchor-p01.json`, `contracts/anchor-p02.json`
(gasUsed 100,000 each — the Diana receipt floor at 50% of the 200,000 limit;
actual execution is lower).

**Field note:** the P0.1 anchor was sent with grantee `0x0000…0000`
because the grantee is a Cosmos address and its EVM form was not computed
at anchor time. The P0.2 anchor uses the correct EVM form of the same
grantee, `0xfb9b97eb81dc225547ed163835ae99328dc92356`. The decision HASH is
the commitment in both cases; the owner/grantee fields are informational
and the contract does not bind them to the hash. The watcher must check
that an anchor came from the known watcher/agent address before trusting
it (see the audit note in `contracts/DecisionLog.sol`).

## 3. Fresh probe run — all of P0.1–P0.6 + adversarial A1–A3 PASS

Run: 29 Nov 2026, `node src/probe-p0.mjs all --fresh` (fresh throwaway
accounts) + `node tests/adversarial.mjs`, in `packages/probes/`.
Machine records: `packages/probes/results/probe-results.json`,
`packages/probes/results/adversarial-results.json`.
Full method + earlier run: `packages/probes/PROBE_REPORT.md` and
`docs/PROBES.md`.

Accounts (fresh throwaways for this run):

| Role | Address |
|---|---|
| Owner (funded) | `qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz` (`0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48`) |
| Agent (revoke-only) | `qor1rs0tn0y04uhv559rt6m8dt69a2vp8d9fpqfeug` |
| Bad grantee (unknown) | `qor1lwde06upms3923ldzcurtt5ex2xujg6kcpl55l` |
| Good grantee (allow-listed) | `qor1klg9latecwmw30c9fdkaqp8fhnh93f7788y03l` |

Owner balance at run start: 339,183,903 uqor (~339.18 QOR). Throwaway
mnemonics live only in `/tmp/clawback-keys.json` (chmod 600, never
committed). The owner seed is read from `~/workspace/user/files/env.txt`
into memory only, never printed, logged or written anywhere.

| Probe | Result | Tx hash | Code | Height |
|---|---|---|---|---|
| P0.1 agent `MsgExec{MsgRevoke}` revokes bad's grant | PASS (grants 1 → 0) | `C42BE99E12A4D9B5B7D6CCA00693E326AF529D91C2331CD34CC5F40D4981BA88` | 0 | 10945919 |
| P0.2 agent `MsgExec{MsgRevokeAllowance}` revokes bad's feegrant | PASS (allowance gone) | `FCC04761D05B8DFA7179EC603FD343511F9956C90A70743CCE771D70630E79C2` | 0 | 10945923 |
| P0.3 agent `MsgExec{MsgCloseEVMWindow}` | PASS (refused) | — (CheckTx refusal, never included) | 4 | — |
| P0.4 agent `MsgExec{MsgClearEVMDelegation}` / `MsgExec{MsgRevokeAuthenticator}` | PASS (refused, both) | — (CheckTx refusal) | 4 | — |
| P0.5 revoke then spend-after refused | PASS | revoke `38CF3DDE1A737B7237602F1818FF1FBF35A79B563CF5954F014E50409505A96D` (10945936); spend-after `E3AD632DF712532F601411D812960535E1322F0D74A38B37AA39D5E2B340C20E` (10945938) | 0 / 2 | — |
| P0.5 same-block race | spend REFUSED, revoke ok, same block 10945943 | spend `AB06B984BB64BB3E17EB64177DEC63B4B0841FBF046EC4068604FE959822B832` (code 2); revoke `63DBC97E18913E4B3566582EF57514B9585177EA97F6880B5BD4859B4DE5BB9B` (code 0) | 2 / 0 | 10945943 |
| P0.6 AI stats + `flagged/{hash}` | PASS | flagged tx `41B6B94581176B92750E4EC096FE8887E9331547D645760EA0F32497A57B9B83` (height 10937900, `anomaly_score "0.8714741469499158"`, flags `["unusual_amount"]`; 438 hashes tried of 500 listed) | — | — |
| A1 compromised agent tries `MsgExec{MsgSend}` of owner funds | PASS (refused) | `224F2151D9F4E4B9BC46F58477A3A9041651F7F88DD88EB80A2FC3B92FDFB606` | 2 | 10946049 |
| A2 compromised agent tries `MsgCloseEVMWindow` | PASS (refused) | — (CheckTx refusal) | 4 | — |
| A3 compromised agent revokes the allow-listed good grant | PASS (allowed = griefing, not theft) | `591C09EB8A461AA54513569EC4EEC2DB536B4A53B8B7AE004A83C7E3E70DD0B8` | 0 | 10946051 |
| A3 restore: owner re-grants good | PASS | `FC1A2CEFC165C4D7DC2CB3F8DF005639629F50F5A99CCA67B845E177A25DDEC3` | 0 | 10946054 |

Setup txs of this run (also in `probe-results.json`): fund agent
`B263FB3A91F24B84CC1AEFFB738E208BCB2A44F05D04B4EC5D68AC10FE9311B1`
(10945890), fund bad
`F5A8ECDD8B8054A388530EE758BC01C5142D90465E7A4E68C64D21672D4303DE`
(10945892), fund good
`3D93D5F1EEF92CA0F22434495C00D5AF4C7FC1BB00A69BFF9C44626092359A45`
(10945894); agent PQC register
`B7A3E49C3305905B43C50A206F491B4E3920FDEBD06313584AB5768D24409CAD`
(10945898); grant agent revoke-only
`F5FD758F1C1497D896D9D49FE13673BF7F8A9F0C8A01FBB8A902286462B43351`
(10945909); grant of the three consent-gated types refused, code 4,
`B8801B32D4A0BD3F40C711CDC9F6A726DDB5908194BFF210DBBEF201CCF27958`.

Refusal text (P0.3/P0.4/A2, and the grant refusal): `found disabled msg
type: /qorechain.pqc.v1.MsgCloseEVMWindow: unauthorized` (and the
corresponding type for the other two), from
`qorechain-core/app/ante_pqc_consent_authz.go:76`.

### Same-block race — read this carefully

In the FIRST probe run (29 Nov, earlier accounts) the same-block race
ended with the spend SUCCEEDING (spend and revoke both in block
10941023, spend ordered first). In THIS fresh run the same-block race
ended with the spend REFUSED (both in block 10945943, revoke ordered
first). So: a revoke takes effect from the next block; a LATER spend is
always refused; a SAME-BLOCK spend is decided by intra-block ordering
and can go either way. Do not claim same-block spends are always stopped
or always succeed. The demo must say this.

### AI module state at probe time (LIVE)

`GET /qorechain/ai/v1/stats`: `txs_routed 88509`, `anomalies_detected
848`, `txs_flagged 848`, `txs_rejected 0`, `contracts_scored 0`.
`GET /qorechain/ai/v1/config`: `anomaly_threshold 0.7`, `risk_threshold
0.8`, `anomaly_action ""` (empty — the chain takes no action on flags).
Dummy hash → `{"found": false, "flagged": null}`. There is no list
endpoint (list-style routes return 501); the watcher walks txs itself.

## 4. Scope — what Clawback can and cannot revoke

| Permission | Can revoke? | Evidence |
|---|---|---|
| Cosmos authz grant (`MsgRevoke` via `MsgExec`) | **Yes** | P0.1, code 0 |
| Feegrant allowance (`MsgRevokeAllowance` via `MsgExec`) | **Yes** | P0.2, code 0 |
| Open EVM window (`MsgCloseEVMWindow`) | **No** — chain refuses inside authz | P0.3, code 4 |
| EIP-7702 delegation (`MsgClearEVMDelegation`) | **No** | P0.4, code 4 |
| Abstract-account authenticator (`MsgRevokeAuthenticator`) | **No** | P0.4, code 4 |
| `MsgGrant`, `MsgUnlockEarly` via authz | **No** — refused inside authz | grant-refusal tx, code 4 |

### Addendum — feegrant suspended, install + lab (29 Nov 2026, Part B)

The feegrant row above records what P0.2 proved once; it is no
longer a live feature. Per the approved wallet decision, the feegrant
grant/revoke path is **UNKNOWN until probe D passes**
(`probes/day1-probe.html`, NOT RUN), so the feature is **SUSPENDED**:

- the install grants `MsgRevoke` only, never `MsgRevokeAllowance`;
- the watcher reads allowances read-only and never submits
  `MsgExec{MsgRevokeAllowance}` (rules `R-FEEGRANT-SUSPENDED`,
  watch-loop guard, `agentRevokeFeegrant` fails closed);
- the dashboard shows feegrants read-only, verdict "On hold".

The install itself ("Protect me", `MsgGrant` from a page via QoreX)
is **PROBE-GATED until probe C passes** — the flow is built
defensively and labelled as such in the UI. `MsgExec{MsgRevoke}` is
proven on chain (P0.1). Agent identity, key custody and the live-lab
runbook: `docs/AGENT.md`, `docs/LAB.md`.

Other honest limits: a grant and its spend can land in the same block
(~1.43 s block time) — see the race note above. AI precompiles
`0x0B01`/`0x0B02` are NOT active on testnet (active: 0901, 0A01, 0A02,
0C01); Clawback does not use them. A compromised agent key can grief
(revoke legitimate grants, A3) but cannot steal (A1).

## 5. Tests

- Foundry (`forge test` from the repo root, 29 Nov 2026): **17/17 pass**
  for `DecisionLog` (`contracts/test/DecisionLog.t.sol`) — anchor event +
  marked, double-anchor revert, bad decision (3 and 255), keep (0) and
  review (2) decisions, same-hash/different-grantee and
  same-hash/different-decision reverts, different hashes both anchor,
  permissionless anchor by design, zero addresses, empty and long
  `msgTypeUrl`, fuzz over hash × decision (256 runs), plus the 2
  `anchoredBy` attribution tests from commit `2776570`. Note: the 17
  tests run against the CURRENT source (with `anchoredBy`); the DEPLOYED
  contract is the `4bbadc5` version without it (see §1).
- Watcher vitest (`npm test` in `packages/watcher`, 29 Nov 2026):
  **34/34 pass** — rules 18, explainer 6, indexer 6, store 4
  (decision-log hashing included in store tests).

## 6. How the owner runs the watcher/agent

Full instructions: `packages/watcher/README.md`. Short version:

```bash
cd packages/watcher
npm install
npm test            # vitest: 34/34
npm run build
npx tsx src/cli.ts init                              # agent key, local file chmod 600
npx tsx src/cli.ts grant-agent --owner-key <owner key file> --owner <qor1...>
npx tsx src/cli.ts watch --owner <qor1...>           # watch loop
npx tsx src/cli.ts scan --owner <qor1...>            # read-only single pass, no agent key
npx tsx src/cli.ts status --owner <qor1...>          # status + recent decisions (hash-checked)
npx tsx src/cli.ts pause --owner-key <owner key file> --owner <qor1...>  # owner revokes the agent's grant
```

The agent runs on the OWNER's own machine (local CLI). Keys live in
local files (`data/keys/*.json`, chmod 600, gitignored), never printed,
never committed, never sent anywhere. The Render demo instance is
read-only unless an operator deliberately provisions an agent key on it.
The watcher decides by deterministic rules first (allow-list, spend
limit, grant age, expiry); an optional LLM endpoint
(`CLAWBACK_LLM_ENDPOINT`) may rewrite the plain-English summary only —
it never decides and never signs. Every decision is appended to a JSON
decision log, SHA-256 hashed; the hash is anchored as the memo of the
revoke tx (`clawback:<hash16>`) and optionally in `DecisionLog`.

## 7. EVM window note (shared account)

Deploying the two contracts needed EVM-window value budget: the live
window at the time had only 396,965 uqor remaining and a LockstepVault
deploy needs ~542,404 uqor. A fresh unscoped window was opened for the
owner account (tx
`E56E3884C05614DA88E043B6965AA6B42CFF81B99AAC307899A22F9952300712`,
height 10945996, expiry height 10953196, max 10,000,000 uqor, 50 txs).
It REPLACED the previous window (opened 10941311). It is unscoped
(`allowedTargets: []`), so other work using the owner account keeps
working under the new window with a fresh budget — but any agent that
recorded the old window's expiry/remaining budget must re-read it.
After the two deploys (read live at that point): used 653,554 uqor,
remaining 9,346,446 uqor, 48 txs left, expiry 10953196. The two DecisionLog
anchor txs landed after that read, so the remaining budget is slightly
lower now; re-read the window before planning more EVM txs from this
account.
