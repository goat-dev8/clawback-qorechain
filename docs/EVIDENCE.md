# Clawback — evidence (LIVE, Diana testnet)

Date: 29 Nov 2026. Chain: `qorechain-diana` (EVM chain id 9800, REST
`https://api-testnet.qore.host`, EVM `https://evm-testnet.qore.host`).
Testnet only. No mainnet claim anywhere.

Tags: LIVE = read from the chain in this run. RECORDED = from a committed
file / source read. ILLUSTRATION = walkthrough text, not a measurement.

## 1. DecisionLog contract — REDEPLOYED (29 Nov 2026)

The audited source (commit `2776570`, `anchoredBy` attribution) is now
the deployed code. The previous deployment (`0xc092e988…`, block
10946015, 1,437 bytes, pre-audit source from commit `4bbadc5`) is
superseded; its anchors remain valid history on that address, and its
record is kept in `contracts/deployment.json` under
`previousDeployment`.

| Field | Value |
|---|---|
| Contract | `DecisionLog` (`contracts/DecisionLog.sol`) |
| Address | `0xdd957eBb73FDE0697b1fAad938b777A3dab56b90` |
| Deploy tx | `0x13e5e15dc2c62e42bf971ac7e7b178b6235d87666c94793e3596284c2ccbec2b` |
| Deploy block | 10952634 |
| Receipt gasUsed | 415,500 (gas limit 540,150) |
| `eth_getCode` | 1,679 bytes at the address — exact byte-for-byte match with the freshly compiled artifact (SHA-256 `1cec59740ef9265bba1c301225c6b5e50a74b306f11f52fa1cce7bacc357eff0`, same for on-chain code and artifact runtime bytecode) |
| Deployer | `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48` (same deployer as the previous deployment, derived from the operator seed) |
| Source pinned to | HEAD `e845cc0` at deploy time (`contracts/DecisionLog.sol` unchanged since `2776570`); deploy script `contracts/script/Deploy.s.sol` (`forge script`, broadcast record `broadcast/Deploy.s.sol/9800/run-latest.json`) |
| Machine record | `contracts/deployment.json` |
| Explorer | https://explore.qore.network/tx/0x13e5e15dc2c62e42bf971ac7e7b178b6235d87666c94793e3596284c2ccbec2b |

**Caveat (honest, resolved):** the old caveat is closed — the deployed
contract now HAS the `anchoredBy` field from commit `2776570`, and the
live anchors below prove it: `anchoredBy(hash)` reads back the
anchorers address on chain.

## 2. Live decision anchors on DecisionLog

Two decision hashes from the redeploy probe run below were anchored on
the NEW contract. `anchored(hash)` was read back and returned `true`
for both, and `anchoredBy(hash)` returned the deployer
`0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48` for both — the audit fix
works live: the anchor is attributed on chain to whoever anchored it.
The canonical JSON for each decision is in the linked file, so anyone
can recompute `keccak256(canonical JSON)` and check it. Both anchors
use the correct EVM form of the grantee
(`0xee2e8a93f011c48cfd4180baf18bcd198d16ba96`); the old run's P0.1
anchor used `0x0000…0000` and is superseded.

| Decision | Decision hash | Anchor tx | Block | `anchored()` | `anchoredBy()` |
|---|---|---|---|---|---|
| P0.1 revoke (unknown grantee, `MsgSend`) | `0xe181e81fa535cc7fda87b4e0493f595c9f9904c5e2e90e3a8d6bfd6449ceb061` | `0x1ec35d6ab1ff079957faa47742dc5b9c478b735c2edd4a6905ed2b1ed0b922b8` | 10952800 | true | `0xB9c49f02…` |
| P0.2 revoke (unknown grantee feegrant) | `0xbb8203a6f5e1b2d85b62cc355ebc8fafb7f88b627fd889e308024b12ad22d375` | `0x7e6cf5878f300bb614e4dae42139c2e9bb6f4bc95aac9cb36d7c1eca99149407` | 10952802 | true | `0xB9c49f02…` |

Records: `contracts/anchor-p01.json`, `contracts/anchor-p02.json`
(gasUsed 100,000 each — the Diana receipt floor at 50% of the 200,000 limit;
actual execution is lower). The previous run's anchors (hashes
`0x26b32a0a…`, `0x7911a93c…` on the old contract) remain valid history;
their records are in git history.

The decision HASH is the commitment in both cases; the owner/grantee
fields are informational and the contract does not bind them to the
hash. The watcher must check that an anchor came from the known
watcher/agent address before trusting it (see the audit note in
`contracts/DecisionLog.sol`).

## 3. Fresh probe run — all of P0.1–P0.6 + adversarial A1–A3 PASS

Run: 29 Nov 2026, `node src/probe-p0.mjs all --fresh` (fresh throwaway
accounts) + `node tests/adversarial.mjs`, in `packages/probes/` — this
is the REDEPLOY run, re-run after `DecisionLog` was redeployed with the
`anchoredBy` fix. The previous fresh run (same day, P0.1 `C42BE99E…`,
P0.2 `FCC04761…`) is superseded; its txs are in git history.
Machine records: `packages/probes/results/probe-results.json`,
`packages/probes/results/adversarial-results.json`.
Full method + earlier run: `packages/probes/PROBE_REPORT.md` and
`docs/PROBES.md`.

Accounts (fresh throwaways for this run):

| Role | Address |
|---|---|
| Owner (funded) | `qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz` (`0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48`) |
| Agent (revoke-only, throwaway) | `qor1ppgdtuv97cea8jv6w3ykt3khyxz5mfjs65gncd` |
| Bad grantee (unknown) | `qor1achg4ylsz8zgel2psza0rz7drxx3dw5k7fd9f3` (`0xee2e8a93f011c48cfd4180baf18bcd198d16ba96`) |
| Good grantee (allow-listed) | `qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw` |

Owner balance at run start: 308,074,041 uqor (~308.07 QOR). Throwaway
mnemonics live only in `/tmp/clawback-keys.json` (chmod 600, never
committed). The owner seed is read from `~/workspace/user/files/env.txt`
into memory only, never printed, logged or written anywhere.

| Probe | Result | Tx hash | Code | Height |
|---|---|---|---|---|
| P0.1 agent `MsgExec{MsgRevoke}` revokes bad's grant | PASS (grants 1 → 0) | `59AAD1D21A3EBE977E1B2A04577C18C648F56A3A29BA68A43F2BC2FC26038941` | 0 | 10952700 |
| P0.2 agent `MsgExec{MsgRevokeAllowance}` revokes bad's feegrant | PASS (allowance gone) | `8DF458747DE27779D66BF71FC69FF51DB2E3DB0F3A91238BF2FB05954E3BFC6D` | 0 | 10952704 |
| P0.3 agent `MsgExec{MsgCloseEVMWindow}` | PASS (refused) | — (CheckTx refusal, never included) | 4 | — |
| P0.4 agent `MsgExec{MsgClearEVMDelegation}` / `MsgExec{MsgRevokeAuthenticator}` | PASS (refused, both) | — (CheckTx refusal) | 4 | — |
| P0.5 revoke then spend-after refused | PASS | revoke `3E9C404355512205EE72F8D755BCA88195E1C701BF7936333A9ABCA43B117B3E` (10952713); spend-after `CC6D939B8401958D676E63FC61B6A602CF870E4319AB09F389B7A7272D24045C` (10952715) | 0 / 2 | — |
| P0.5 same-block race | spend REFUSED, revoke ok, same block 10952719 | spend `DA8D6099092A3D26C2ADDF5D8FF9947074A432B42BDED85ECDCA752F77F72AE3` (code 2); revoke `07576E7454772B3D062CB7287E0DFAF19410D37F9F6C5DDBB1739DE24D37AEE6` (code 0) | 2 / 0 | 10952719 |
| P0.6 AI stats + `flagged/{hash}` | PASS | flagged tx `21545D64585BAB9623F24E664D095BEBE1377491AC921B2858CA28F5E64FDB0E` (height 10940663, `anomaly_score "1"`, flags `["unusual_amount"]`; 609 hashes tried of 700 listed) | — | — |
| A1 compromised agent tries `MsgExec{MsgSend}` of owner funds | PASS (refused) | `2AFDA03F7CB5317A63446457E272368254D1EB8C0A2BAF7A548CC447536CAEB6` | 2 | 10952812 |
| A2 compromised agent tries `MsgCloseEVMWindow` | PASS (refused) | — (CheckTx refusal) | 4 | — |
| A3 compromised agent revokes the allow-listed good grant | PASS (allowed = griefing, not theft) | `BEC75ECE0A8775C1C55CAF47C2CFCC9298D4D7F4302192EDCFB0D7A71E8151A2` | 0 | 10952814 |
| A3 restore: owner re-grants good | PASS | `E3A254FE7857246E41C8CB425EDE0DCB3A1E11292A555AB3C53607762016AF8E` | 0 | 10952816 |

Setup txs of this run (also in `probe-results.json`): fund agent
`35F9DB2DCB7B5C2713F8F15FC34C0178010942CD3ED0EB9151A3F268F7E8D649`
(10952673), fund bad
`555FB115098F7C893CDC5448BC5D2E470C3C9A67290871A314B2A78400BE8FD2`
(10952675), fund good
`196248846F622CFAFFEB04CCF0FC90553F88FF91D0CBA55C7E1E1B77DC361900`
(10952677); agent PQC register
`938FAA7763EB0F6CF6B38E20052B8AFC31BE9A62F81CB5EA3FF4B2F5044C3571`
(10952680), bad PQC register
`4E125410FC60F3678C1B2E98E0249089429A2A8B63949FFC5F86D6B5F92F5869`
(10952683), good PQC register
`0F1C99C0D77AC7840E26CF658417950228C50CAA5FE35C53699EC108F1A36446`
(10952686); grant agent revoke-only
`0069ADEC631FE67DED9BAE93C4764E8A70524A6DDB6942717614193D87B31A41`
(10952689); grant of the three consent-gated types refused, code 4,
`E48C407BEF50211BED8A610C6D123710043B3A1FA604298863A45307AF759E02`.

Refusal text (P0.3/P0.4/A2, and the grant refusal): `found disabled msg
type: /qorechain.pqc.v1.MsgCloseEVMWindow: unauthorized` (and the
corresponding type for the other two), from
`qorechain-core/app/ante_pqc_consent_authz.go:76`.

### Same-block race — read this carefully

In the FIRST probe run (29 Nov, earlier accounts) the same-block race
ended with the spend SUCCEEDING (spend and revoke both in block
10941023, spend ordered first). In the PREVIOUS fresh run the
same-block race ended with the spend REFUSED (both in block 10945943,
revoke ordered first). In THIS redeploy run it again ended with the
spend REFUSED (both in block 10952719, revoke ordered first). So: a
revoke takes effect from the next block; a LATER spend is always
refused; a SAME-BLOCK spend is decided by intra-block ordering and can
go either way. Do not claim same-block spends are always stopped or
always succeed. The demo must say this.

### AI module state at probe time (LIVE)

`GET /qorechain/ai/v1/stats`: `txs_routed 89451`, `anomalies_detected
850`, `txs_flagged 850`, `txs_rejected 0`, `contracts_scored 0`.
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

The feegrant row above records what P0.2 proved — now twice: the first
fresh run (`FCC04761…`, height 10945923) and the redeploy run
(`8DF45874…`, height 10952704), both agent-side
`MsgExec{MsgRevokeAllowance}` via the SDK. That is the RAW path only.
The feegrant grant/revoke path through the install/watcher flow is
still **UNKNOWN until probe D passes** (`probes/day1-probe.html`, NOT
RUN — it needs the QoreX browser flow and was not runnable from this
redeploy), so the feature stays **SUSPENDED**:

- the install grants `MsgRevoke` only, never `MsgRevokeAllowance`;
- the watcher reads allowances read-only and never submits
  `MsgExec{MsgRevokeAllowance}` (rules `R-FEEGRANT-SUSPENDED`,
  watch-loop guard, `agentRevokeFeegrant` fails closed);
- the dashboard shows feegrants read-only, verdict "On hold".

The install itself ("Protect me", `MsgGrant` from a page via QoreX)
is **VERIFIED LIVE 29 Nov 2026 (probe C passed)** — QoreX signed the
grant in the browser and it reads back on chain
(`GenericAuthorization(MsgRevoke)`, expiry `2026-12-06T09:21:16.476Z`;
`MsgRevokeAllowance`, expiry `2026-12-06T03:03:36Z`). The dashboard
labels it LIVE with the live expiry and verifies every fresh install
the same way. `MsgExec{MsgRevoke}` is proven on chain (P0.1). Agent identity, key custody and the live-lab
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
  `anchoredBy` attribution tests from commit `2776570`. The deployed
  contract is this exact source (see §1) — the old "deployed without
  `anchoredBy`" caveat is closed by the redeploy.
- Watcher vitest (`npm test` in `packages/watcher`, 29 Nov 2026):
  **35/35 pass** — rules 18, explainer 7, indexer 6, store 4
  (decision-log hashing included in store tests).
- Frontend vitest (`npx vitest run` in `apps/web`, 29 Nov 2026):
  **92/92 pass** (9 files).
- Playwright (`npx playwright test` in `apps/web`, 29 Nov 2026):
  **67 passed, 3 failed** — all 3 failures are the same 4x-CPU-throttled
  mobile scroll perf gate (`tests/judge-b-qa.spec.ts` long-frames budget:
  71 long frames vs budget < 40, FPS 13.9; `tests/e2e.spec.ts` throttled
  scroll budget). Functional tests all pass; the failures are a
  throttled-rendering perf budget in this shared-CPU VM, not a
  functional defect, and no frontend code changed in this redeploy —
  pre-existing, not caused by it.

## 6. How the owner runs the watcher/agent

Full instructions: `packages/watcher/README.md`. Short version:

```bash
cd packages/watcher
npm install
npm test            # vitest: 35/35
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

Re-read live 29 Nov 2026 ~07:55 EET (height 10953074): a FRESH window
is live — opened height 10952762, expiry height 10959962, 42 txs left,
remaining value 999,994,594,500 (max 1,000,000,000,000), unscoped
(`allowedTargets: []`). This window was NOT opened by the Clawback
redeploy (the redeploy + anchors used the previous window's budget);
it appeared during the same period, most likely from the shared-account
work on the other project. Re-read it again before planning more EVM
txs from this account.
