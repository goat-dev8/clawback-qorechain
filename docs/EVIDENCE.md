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
| Feegrant allowance (`MsgRevokeAllowance` via `MsgExec`) | **Yes** | P0.2, code 0; watcher itself revokes live since W-1 (`C184A33E…`, height 10986637, code 0) |
| Open EVM window (`MsgCloseEVMWindow`) | **No** — chain refuses inside authz | P0.3, code 4 |
| EIP-7702 delegation (`MsgClearEVMDelegation`) | **No** | P0.4, code 4 |
| Abstract-account authenticator (`MsgRevokeAuthenticator`) | **No** | P0.4, code 4 |
| `MsgGrant`, `MsgUnlockEarly` via authz | **No** — refused inside authz | grant-refusal tx, code 4 |

### Addendum — feegrant LIVE in the watcher (W-1, 29 Nov 2026, Part B)

The feegrant row above records what P0.2 proved — now twice: the first
fresh run (`FCC04761…`, height 10945923) and the redeploy run
(`8DF45874…`, height 10952704), both agent-side
`MsgExec{MsgRevokeAllowance}` via the SDK. The feegrant grant/revoke
path through the install/watcher flow was PROVEN by probe D, which
PASSED 29 Nov 2026 morning (`probes/day1-probe.html` — grant
`084B728B…`, height 10957482, code 0; revoke `A65CFF0A…`, height
10957486, code 0). **The suspension is now lifted: the watcher itself
revokes feegrant allowances live (W-1, 29 Nov 2026 evening).**

Live W-1 run — owner `qor178777…` (team test account, 0.552440 QOR),
agent `qor12gcm3…` (0.883947 QOR), stranger `qor1q5j6a…` (team
throwaway, 2.0 QOR). The owner granted the agent
`GenericAuthorization(MsgRevokeAllowance)` (`C599DCA9…`, height
10986567, code 0), planted a 10-QOR `SendAuthorization` for the
stranger (`24520BB3…`, height 10986570, code 0 — the watcher only
checks feegrants for grantees that also hold an authz grant), and
granted the stranger a 10-QOR `BasicAllowance` (`162C2594…`, height
10986575, code 0). The allowance was proven live first: the stranger
sent 0.01 QOR with the fee paid by the owner through the allowance
(`8F9011E8…`, height 10986611, code 0; a first attempt failed
out-of-gas on a 20-gas simulation shortfall and was retried with a 30%
gas pad — the allowance itself was never the problem). The watcher
(`watch --owner qor178777…`, height 10986631) then decided `revoke`
on the allowance (rules `R-UNKNOWN`, `R-LARGE-LIMIT`,
`R-FEEGRANT-LARGE`, `R-NEW-GRANT`) and submitted
`MsgExec{MsgRevokeAllowance}` itself:

- **feegrant revoke `C184A33EA70867B828DCD3856261FF56D6EF2D74AF25E8F92599F06DF24130CB`,
  height 10986637, code 0** — `revoke_feegrant` event, hybrid-signed
  (`pqc_hybrid_verify`). The stranger's `SendAuthorization` was revoked
  in the same pass (`C48A12DF…`, height 10986635, code 0).
- After the revoke the allowance query returns "fee-grant not found",
  and the same fee-grant-funded send is refused on chain (code 38,
  `fee-grant not found: not found`).
- The agent's own grants from this owner were kept in the same pass
  (`R-AGENT-GRANT`): `MsgRevoke` (exp 2026-12-06T17:52:04Z) and the
  new `MsgRevokeAllowance` authority (exp 2026-12-06T19:36:10Z).
- Rules since W-1: a feegrant is a revoke candidate on the same
  conditions as an authz grant (unknown grantee / large limit); an
  allow-listed grantee's allowance still goes to human review, never
  auto-revoke. Full step log: `packages/watcher/data/feegrant-proof.json`
  (local run record, not committed); code: commit `35bb0a0` and the
  `feegrant-proof.ts` script.

The install itself ("Protect me", `MsgGrant` from a page via QoreX)
is **VERIFIED LIVE 29 Nov 2026 (probe C passed)** — QoreX signed the
grant in the browser and it reads back on chain. The CURRENT agent
`qor12gcm3…` holds `GenericAuthorization(MsgRevoke)`, expiry
`2026-12-06T16:05:28Z`, and `MsgRevokeAllowance`, expiry
`2026-12-06T16:05:32Z`, both from the live-unblock owner `qor1xcex7…`
(read live 29 Nov 2026 ~18:10 UTC; install grant tx
`6695219B970EAED0D407CBCA11C4D66597DF07D6E0D205FB36D5E84440DAE9F4`,
height 10977941). The old `2026-12-06T09:21:16.476Z` /
`2026-12-06T03:03:36Z` expiries belonged to the superseded agent
`qor1rs0tn0…`. The dashboard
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
  **45/45 pass** — rules 25, explainer 8, indexer 6, store 4, signer 2
  (decision-log hashing included in store tests). The signer test is
  the regression test for the live-unblock encoding bug (§8): it
  captures the broadcast and decodes the nested `MsgRevoke` back. The
  second signer test covers the W-1 `MsgRevokeAllowance` nesting the
  same way. (Was 42/42 before W-1.)
- Frontend vitest (`npx vitest run` in `apps/web`, 29 Nov 2026): **114/114 pass** (9 files; was 103/103 before the W-1 rules updates and the dashboard FactRow rewrites).
- Playwright (`npx playwright test` in `apps/web`, 29 Nov 2026, re-verified
  in the round-2 run): **57 passed, 0 failed** (desktop + mobile, two
  consecutive exit-0 runs). The earlier 3 failures (67 passed, 3 failed)
  were the same 4x-CPU-throttled mobile scroll perf gate
  (`tests/judge-b-qa.spec.ts` long-frames budget; `tests/e2e.spec.ts`
  throttled scroll budget) — they did NOT reproduce in the round-2 runs;
  the throttled-scroll tests passed both times. Functional tests all pass.

## 8. Live unblock — the watcher itself revokes, with a fresh agent identity (29 Nov 2026)

The production agent's key was lost (its key file was never on disk or
on Render), so the live revoke was BLOCKED. A fresh agent identity was
created instead of waiting for the lost key, funded from the test
owner (Lockstep member2, faucet-origin test funds — the dashboard
faucet is sign-in only, so no faucet was used), and the watcher ran
live against the chain with it. **The watcher itself detected the
dangerous grant and revoked it — no manual revoke, no throwaway probe
agent.**

| Role | Address |
|---|---|
| Owner (test owner, Lockstep member2) | `qor1xcex7lr7vmcretdvyh588009qmlqer7shdydfp` (`0x36326F7c7E66f03caDAc25e873BdE506FE0c8fD0`) |
| Agent (NEW, native-only) | `qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9` |
| Stranger (unknown grantee, TEAM throwaway) | `qor1j8qgkj0zjnrshgy7qt927vqwelseg69rzrqj29` (`0xBF1545Fe5d3Fbd49278374343106b81dc8F06EbB` EVM form, informational) |

| Step | Tx hash | Code | Height |
|---|---|---|---|
| Fund agent 2 QOR + stranger 0.3 QOR (one owner tx) | `98D48158C8278031FBFD43DEE81FB270FC1D28725C2C77333D400F5478CC5C52` | 0 | 10977930 |
| Agent PQC register (`MsgRegisterPQCKeyV2`) | `711B6BABF18F52D9C2E06E61715FEB481BF619CDEE11B7944D83CF16E896C317` | 0 | 10977934 |
| Stranger PQC register | `A9CFDF3E98B8A60BAD62E8280681D3D6269A6FF535B7A27D0B881694BB7C5B23` | 0 | 10977938 |
| Owner grants agent `GenericAuthorization(MsgRevoke)`, exp 2026-12-06T16:05:28Z | `6695219B970EAED0D407CBCA11C4D66597DF07D6E0D205FB36D5E84440DAE9F4` | 0 | 10977941 |
| Owner grants agent `GenericAuthorization(MsgRevokeAllowance)`, exp 2026-12-06T16:05:32Z | `8EF9CD407416D04D5B9668D2B09F4C52C1D6E3E6967C2DAB575E340281507F7D` | 0 | 10977943 |
| Owner plants dangerous grant: stranger `SendAuthorization` 10 QOR, exp 2026-12-06T16:05:35Z | `12FF7C7445C8A74632FDB118EA0F4C776A8D79D4C2C0249ED41D577C007822F5` | 0 | 10977945 |
| Stranger spends 0.01 QOR under the grant (proves it live) | `35400B84DC187B922B1F48D06BE61A73242948424460F252AE577ECF15701C3D` | 0 | 10977949 |
| **Watcher scan: agent `MsgExec{MsgRevoke}` revokes the stranger grant** | **`8EB60B6545EDD62BB38A5CC99F4EB878F5679247420205F9401DDD1AF83CCE2B`** | **0** | **10978102** |
| Owner opens fresh unscoped EVM window (50 txs, exp height 10985457) | `7E9B8F4D06650420D031B308EBFFFED877FD0FE020C59607B4F821207CABA605` | 0 | 10978257 |
| Decision anchored on DecisionLog (`0xdd957eBb…`, hash `0xdd2dcd79…`) | `0x4d5c66f00d87a92bd9ec67f4102088db65431380b845d41664861245dd5a92a0` | success | 10978331 |

Agent PQC status at run time (LIVE): `registered: true`,
`algorithmId: 1`, `possessionProven: true`, public key 2592 bytes
(`GET /qorechain/pqc/v1/account/<agent>`).

Watcher verdicts on the live pass (height 10977967): both agent-owned
grants `keep` (`R-AGENT-GRANT`, the C-1 exemption working — the agent
did not revoke its own authority); stranger grant `revoke`
(`R-UNKNOWN`, `R-LARGE-LIMIT` — 9.99 QOR over the 1 QOR threshold,
`R-NEW-GRANT`). Decision-log entry `dec-d2fe4e41da11`, hash
`d2fe4e41da111a2fb8ebc5b4b409750439356f46f7d60d2aa42fb30f26604e33`;
the revoke tx memo anchors the decision hash as submitted
(`clawback:03fc6f728e1f59fa`).

Verification after the revoke (LIVE): grants list for the owner shows
2 grants, both the agent's — the stranger grant is gone. A spend under
it afterwards is refused on chain: `failed to get grant with given
granter: qor1xcex7lr7vmcretdvyh588009qmlqer7shdydfp, grantee:
qor1j8qgkj0zjnrshgy7qt927vqwelseg69rzrqj29 & msgType:
/cosmos.bank.v1beta1.MsgSend : authorization not found`. (The
per-grant REST route
`/cosmos/authz/v1beta1/grants/<granter>/<grantee>/<msg>` answers
`code 12 "Not Implemented"` on this LCD, so the granter grants list +
the refused spend are the verification, not that route.) Balances
after the run: agent 1,926,792 uqor, stranger 214,055 uqor, owner
344,805 uqor. DecisionLog anchor record:
`contracts/anchor-live-unblock.json` (`anchored()` true,
`anchoredBy()` the owner EVM `0x36326F7c…`).

### The first live attempt FAILED — and why (fixed, with a regression test)

The watcher's first live pass decided `revoke` correctly but the
revoke failed on chain: `failed to execute message; message index: 0:
empty address string is not allowed`. Root cause: the SDK's `msg.*`
composers return `{ typeUrl, value: <plain object> }`, and
`agentRevokeGrant` nested that plain object inside `MsgExec` — which
encodes as EMPTY bytes on chain, so the chain saw a `MsgRevoke` with
empty granter/grantee. The failure happened before inclusion (no tx
hash, no height — the reported gas was simulated only), so nothing
was revoked and the watcher logged the failure and would retry. Fix
(`packages/watcher/src/signer.ts`): protobuf-encode the inner message
with `MsgRevoke.encode(...).finish()` (cosmjs-types, already a
dependency) before nesting it — the same fix was applied to the two
nested `MsgSend`s in `src/e2e.ts`, which had the identical latent bug
and had never run live. Regression test
`packages/watcher/test/signer.test.ts` captures the broadcast and
decodes the nested message back (granter/grantee/msgTypeUrl), so this
can never silently return. The second live pass then revoked cleanly
(tx `8EB60B65…` above). The earlier P0.1/P0.2 probe proofs were never
affected — the probe harness encodes nested messages with the
registry (`any()`), which is why the mechanism proved fine there while
the watcher path was broken.

## 8b. Independent re-verification — second live cycle, same agent (29 Nov 2026)

A second, fully independent run re-proved the live revoke from scratch
with the SAME production agent (`qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9`,
key file `packages/watcher/data/keys/agent.json`, chmod 600, gitignored).
First the §8 run itself was re-checked first-hand from the chain: the
key file derives exactly the claimed address; the agent account
(number 21552, seq 2) holds exactly 1,926,792 uqor; `pqcKeyStatus`
found=true, algorithmId 1, possessionProven=true, public key 2592 bytes;
the revoke tx `8EB60B65…` decodes on chain to `MsgExec{MsgRevoke}`
granter `qor1xcex7…`, grantee `qor1j8qgkj…`, `/cosmos.bank.v1beta1.MsgSend`
at height 10978102, code 0, memo `clawback:03fc6f728e1f59fa`; the owner
grants list is exactly the agent's two grants (stranger grant gone);
`DecisionLog.anchored(0xdd2dcd79…)` is true and `anchoredBy` is the
owner EVM `0x36326F7c…`; the anchor receipt is block 10978331, status 1.

Then a fresh cycle was run against a NEW throwaway owner
(`qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6`) and stranger
(`qor1u5drj2kmcgy8cauh0ypv2prekysrsukjvpx22s`), funded by the agent
itself (1 QOR to the owner — the team test accounts were nearly drained:
member2 60,742 uqor, member0 4,178, member1 360):

| Step | Tx hash | Code | Height |
|---|---|---|---|
| Agent funds fresh owner 1 QOR | `7C8C051F2EBCD1D6117B92C7ECC3DC9C60EE82FCE869F4285371F00DECFE5C87` | 0 | 10981968 |
| Owner funds stranger 0.3 QOR | `3B11C5520ED71F38169A82409A4B48709A7182EECC08D64F06E47B4B53756AE2` | 0 | 10981977 |
| Owner plants dangerous grant: stranger `SendAuthorization` 10 QOR | `21647918183E791B8BFF6179F49B5C56FF20D14928E1925092D913F67AB32640` | 0 | 10981983 |
| Stranger spends 0.01 QOR under the grant (proves it live) | `EE873005ADA6E349F7793A5C06361C3021251E5368D379EFB349A6D1269B19AE` | 0 | 10981986 |
| Owner grants agent `GenericAuthorization(MsgRevoke)` via the CLI install flow (`grant-agent`) | `6CBA211FE4EED7DD7ED02F7EE6D1FDDA5804228E56D88C20D4ECAF23B205294B` | 0 | 10982299 |
| **Watcher scan: agent `MsgExec{MsgRevoke}` revokes the stranger grant** | **`A153118C9F291B86348E8C2283EE3A99D0DCD076781A2EA9A69FD1F3D66630F5`** | **0** | **10982398** |

Watcher scan output (height 10982391): `Agent connected
(hybrid-signed)`; agent's own grant `keep` (`R-AGENT-GRANT`, expiry
2026-12-06T17:52:04.671Z); stranger grant `revoke`
(`R-UNKNOWN`, `R-LARGE-LIMIT`, `R-NEW-GRANT`, 9.99 QOR over the 1 QOR
threshold). Verification after the revoke (LIVE at the time): the owner grants list
held exactly 1 grant (the agent's own `MsgRevoke`, expiry 2026-12-06T17:52:04Z); a spend under the revoked
grant is refused on chain (`authorization not found`, keeper.go:146).
Since then (W-1, same evening) the owner also granted the agent `MsgRevokeAllowance`
(expiry 2026-12-06T19:36:10Z) so the watcher can revoke feegrant allowances live
(`C184A33E…`, height 10986637, code 0); the list now holds exactly those 2 agent grants,
and the stranger grant is still gone.
Decision-log entry `dec-1f7eaea30026`, hash
`1f7eaea300261efbaf83167277aa152ea34eec5c7a1b7356a96ac7fc632cadc0`.

Memo-note (checked in code and recomputed): the revoke memo anchors
the PRE-tx decision hash — `clawback:80442613807af547` is the first 16
hex chars of the decision hash as computed before the tx hash was
known; the stored entry is then re-hashed with `txHash` included, so
its final hash (`1f7eaea30026…`) differs from the memo by design. An
auditor recomputing the hash from the entry minus `txHash` gets the
memo prefix back exactly (verified). Same pattern as the §8 run
(memo `03fc6f728e1f59fa` vs stored hash `d2fe4e41da11…`).

Two honest limits of this round: (1) the member2 test owner was NOT
reused — its mnemonic derives via the legacy coin-118 path while the
watcher's `connectKey` uses the SDK canonical derivation, so the
address check fails for it; a fresh owner was used instead. The §8
member2 run stands on its own on-chain evidence above. (2) The new
decision was NOT anchored on DecisionLog this round (the fresh owner
has no EVM twin in use; the memo + JSONL log carry the proof).

## 9. How the owner runs the watcher/agent

Full instructions: `packages/watcher/README.md`. Short version:

```bash
cd packages/watcher
npm install
npm test            # vitest: 60/60 (30 Nov 2026: +13 for the agent EVM window + spending rules)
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

## 10. EVM window note (shared account)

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

Live-unblock update (29 Nov 2026, ~18:10 EET): that window expired at
height 10959982. The live-unblock run opened a FRESH unscoped window
for the test owner `qor1xcex7lr7vmcretdvyh588009qmlqer7shdydfp` (tx
`7E9B8F4D06650420D031B308EBFFFED877FD0FE020C59607B4F821207CABA605`,
height 10978257, expiry height 10985457, 50 txs, max value
1,000,000,000,000 uqor) and used 1 tx of it for the DecisionLog anchor
above. Re-read the window before planning more EVM txs from this
account.

## 11. Agent's own scoped EVM window + DecisionLog anchor (proposal A, 30 Nov 2026)

Compliance audit § Clawback gap proposals, item A: route the
`DecisionLog` `anchor()` call through the agent's OWN scoped EVM
window, so the agent genuinely holds one (audit #8 was PARTIAL — the
agent made no EVM calls at all). Implemented in
`packages/watcher/src/evmAnchor.ts`, wired into `watch.ts` (best
effort after a successful revoke — a failed anchor never blocks the
revoke), with `clawback anchor-test` as the live probe. Tests:
`packages/watcher/test/evmAnchor.test.ts` (10 tests).

**Window: OPENED LIVE and correctly scoped.** Tx
`573D13F066D23063FFC9C857F6779C458D2DE5A01418AE7FEC59E11B5272DA45`,
block 10996608, code 0, gas 170,047/175,132, fee 26,270 uqor
(0.02627 QOR, agent balance 844,895 → 818,625 uqor). Read-back:
`found=true live=true`, opened 10996608, expiry 10997808 (1,200
blocks), max 5 txs / 1,000,000 uqor, `allowed_targets:
["0xdd957ebb73fde0697b1faad938b777a3dab56b90"]` (DecisionLog only),
`used_txs=0`. The agent now HOLDS a scoped EVM window with
transaction/value/duration/target limits — that half of proposal A
is done and proven on chain.

**Anchor: BLOCKED — the agent key cannot sign for its own EVM
account.** The agent key was created with the legacy coin-118
derivation (`deriveNativeAccount`), so the key's own address
(`0xA3683F249ec8E8a123E51a7408bD5D9f7B7A9Cc0`, balance 0) differs
from the agent's EVM account id (`0x5231b8b8ed93f0239ac1cb4aea82f246fbf18383`,
`qorToEvm` of `qor12gcm3…` — proven live: its EVM nonce is 7, equal
to the agent's Cosmos sequence; the coin-60 candidate reads 0). The
chain recovers the EVM sender from the signature, so the anchor tx
was refused on broadcast with: `failed to check sender balance:
sender balance < tx cost (0 < 22341060000000000): insufficient funds`.
The tx was otherwise well-formed (from 0x5231…, to DecisionLog,
nonce 7, gas 87,612, correct `anchor()` calldata for a real logged
test decision). No funds were lost beyond the window-open fee above.

**What this means:** proposal A is implemented but cannot land an
anchor from THIS agent key. The unblocker is rotating the agent to a
UNIFIED (coin-60) account, whose key address and account id coincide
— new key, owner re-grant of the revoke-only authority, funding. That
is a user/owner decision and was NOT done here. Until then
`anchorDecision()` fails fast with that exact message BEFORE opening
a window (`canSignForAccount`), so the watcher never burns
window-open fees on an impossible anchor, and revokes proceed
unaffected. The live window above expires unused at height 10997808.

**Proposal B (owner-side spending rules): code + docs ONLY.**
`packages/watcher/src/spending-rules.ts` builds
`MsgUpdateSpendingRules` via the SDK composer (validation first) and
`clawback spending-rules --print` prints it with the install steps —
verified 30 Nov 2026, nothing signed or broadcast. Full install
guide: `docs/SPENDING_RULES.md`. Prerequisite verified live: neither
the deployer nor the agent has an abstract account yet, so the chain
would refuse the message until the owner creates one. The live
submission is ready-but-unexecuted, pending the owner's decision.

## 12. Third live round — fresh owner, fresh wallet (30 Nov 2026)

Fresh QoreX wallet created in `cft-profile-fresh-clawback2` (rig :9232,
Muse's own VM Chrome — never the user's). Owner
`qor1ugmn65s053tvesffxtjlwml6s7w2l04vh5sdu4` (EVM
`0x646f48309321621A70A561aA1B4427dC04b7f305`). Same production agent
`qor12gcm3…`. Funding FREE per the user's order of 30 Nov 2026.

| Step | Tx hash | Code | Height |
|---|---|---|---|
| Fund fresh wallet 1.0 QOR from team throwaway `pass2-granter` (`qor1vmu9c42a0a5fsdfjpxqgvtjfml6cf5cvwhmzjm`) | `88EEA6FF563D8BFB59F2E08C7C1A03BCD8E35254D24C7541DC1098429079DAE4` | 0 | 11003330 |
| Lab grant WITHOUT watcher: `SendAuthorization` 0.05 QOR → TEAM stranger `qor1lwde06…`; page outcome "not-revoked" after 2 min | `5CCE2FD997A5A2BB8EF28FC8AEC8C63D9DF529FFA879D8FDE385936DD33795E7` | 0 | 11003661 |
| Protect me (install): owner grants agent `GenericAuthorization(MsgRevoke)`, exp 2026-12-07T02:40:32.290Z — 11 s in the browser | `C2B4DC66FEFD7328753853D52489BD0752DB843727B031726AD61CFE67070391` | 0 | 11004018 |
| Watcher first scan revokes the phase-A lab grant (memo `clawback:63ce9a59f5eff694`, decision `dec-888c7c104884`) | `75221FE8E1388741FE9C9C280108BD1D5578D84607F11C393AE41FD5497DB47F` | 0 | 11004037 |
| Lab re-run grant (B2r) | `912B850B23A5524DEFEFCB72214885465E5D318BBF2526AF1833A4797B0ABEB1` | 0 | 11004296 |
| Watcher revokes the re-created grant (fixed code; memo `clawback:8b87117ed9db6cfe`, decision `dec-bc8bbd988ffc`) | `7ABC613D57AC1889A8C7D18DC9824F09BA58CD89B967CEF34F6E106A8B616195` | 0 | 11004553 |
| Final lab grant (in-page run) | `2EB9AA3EDA4A0B173F0BC750CBB449EEA0A409F3FC20576461AA00B37F854126` | 0 | 11005706 |
| Final lab revoke — the page shows "Revoked." with tx + memo `clawback:936c0d1038de7175` (decision `dec-966176725c38`) | `364A99CEF6EBF38C30B15C24D73A9CFB092553166A5772EA0B7E25571CAE60E2` | 0 | 11005718 |

Notes on the run (honest parts):

- The no-watcher run preceded the install: the round-3 script's connect
  detection tripped on the persisted connection (the install tab shows
  `disconnect-wallet` instead of `connect-wallet` once connected), so
  Protect me ran in the next pass instead. The outcome is the honest
  fresh-user one either way: the grant stayed live, nothing revoked.
- **Dedupe bug found live (round 3's real find).** The B2r lab grant
  (`912B850B…`) was NOT revoked: every 15 s pass decided `revoke`
  (`R-UNKNOWN`, `R-NEW-GRANT`) and then logged "A revoke for this grant
  was already submitted earlier; skipping a duplicate" while the grant
  stayed live. Root cause: `alreadyRevoked` in `src/watch.ts` keyed on
  `(kind, grantee, msgTypeUrl)` only, with no expiry — a grant
  re-created after a revoke was indistinguishable from the revoked one.
  Fix (commit `e56850f`): the dedupe keys on the grant INSTANCE
  (`kind, grantee, msgTypeUrl, expiration`), decisions record
  `grantExpiration`, and `firstSeen` tracking uses the same instance
  key; entries written before the field existed verify unchanged.
  Regression test `test/watch.test.ts`: `runScanPass` revokes a
  re-created grant but not the same instance twice. Watcher vitest
  67/67 after the fix. After restarting with the fix, the watcher
  revoked the re-created grant (`7ABC613D…`), and the final in-page
  lab run showed "Revoked." (`364A99CE…`).
- **DecisionLog anchors — operator, NOT the agent.** The agent key
  still cannot sign EVM txs for its own account (§11), so the agent's
  own anchor attempts fail fast as designed. `DecisionLog.anchor()` is
  permissionless, so the OPERATOR (deployer, unified account
  `qor1h8zf7…` / `0xB9c49f02…`) anchored both round-3 decisions, and
  the records say so — `anchoredBy` is the deployer, not the agent:
  `dec-bc8bbd988ffc` → anchor tx
  `0x33861f8deddc735dd3ea30c33c6776e0e259dcca9910fefc4298589fb6fafe56`,
  block 11004748, gas 73,010; `dec-966176725c38` → anchor tx
  `0x44e8103eae2bffcd9aa72aba0c2b423ba3389e7361af80e64ce5083833179d67`,
  block 11005748, gas 73,010. `anchored()` reads `true` for both
  (verified live). Records: `contracts/anchor-round3.json`,
  `contracts/anchor-round3-final.json`. Script:
  `packages/watcher/anchor-operator.ts`. This also fixed
  `windowAdmitsAnchor` (commit `af8c4ce`): an empty `allowedTargets`
  list is an UNSCOPED window and admits any target — the §8 anchor
  landed through one — the old code read it as "admits nothing" and
  blocked the operator anchor even though the deployer held a live
  unscoped window.
- **Lab step 3 (stranger spends after the revoke): BLOCKED-as-designed.**
  The LAB stranger key (`qor1lwde06…`) is lost from disk, so the lab's
  own step 3 cannot run. Substitute cycle with `pass2-stranger` (key on
  disk) under the §8b owner `qor178777…` (key on disk; the agent holds
  `MsgRevoke` from them): plant `76D25627…` (height 11004924, code 0),
  spend OK `039BD7EA…` (height 11004926, code 0), watcher revoke
  `13E526B6…` (height 11004931, code 0, memo
  `clawback:03ad5e5c22821130`), spend refused `C0FD82B6…` (height
  11004933, code 2, "authorization not found"). Script:
  `packages/watcher/substitute-cycle.ts`. (Two SDK notes: with fee
  `"auto"` the simulation itself throws "authorization not found"
  before any broadcast, so the refusal tx needs an explicit fee; and
  the SDK throws a `QoreTxError` on the code-2 result, so the script
  reads the tx hash off the error.) Pasting the substitute refusal
  hash into the lab page's step 3 returned the error "that spend was
  executed by `qor1q5j6a…`, not the lab stranger `qor1lwde06…`" — the
  refusal-binding check (L2 fix) works live on the site.
- Balances after the round: fresh owner 670,000 uqor; agent 699,628
  uqor; `pass2-granter` ~36,500 uqor left (nearly drained — it funded
  the 1.0 QOR). The watcher was stopped after the round; the owner's
  grants list holds only the agent's own `MsgRevoke`.

### W-2 re-check (C2/C4–C10, checked against the LIVE site 30 Nov 2026)

- **C2 wrong-agent proof — FIXED, verified live.** The install card
  cites exp 2026-12-06T16:05:28Z from `qor1xcex7…`; the chain confirms
  that grant belongs to the CURRENT agent `qor12gcm3…` (`MsgRevoke` exp
  16:05:28Z + `MsgRevokeAllowance` exp 16:05:32Z).
- **C4 stale funding text — FIXED, verified live.** "Still blocked on
  funding" is gone; the live end-to-end is described as run live 29
  Nov with tx `8EB60B65…`. The remaining line about the unrun
  3×100-QOR setup is accurate (that exact setup was never funded/run).
- **C5 "one minute" overpromise — FIXED in code** (commit `37b3882`):
  "About a minute to connect and install", with the lab's 2-minute
  wait and the separate watcher step stated. **Not yet verified live**
  — Vercel was still serving the old bundle (`index-DyrVnRZU.js`) at
  the last check (~03:30 UTC); re-check once the deploy lands.
- **C6 misleading hero framing — FIXED in code** (`37b3882`): the
  preview is retitled "a recorded run" and the grant slip itself now
  carries a RECORDED tag. **Not yet verified live** (same deploy
  pending).
- **C7 P0.2 qualifier — RESOLVED BY EVENTS, no fix needed.** Feegrant
  revoke is a live feature since W-1 (the watcher revokes feegrants,
  `C184A33E…`); no "not a live feature" qualifier applies any more.
- **C8 duplicate CTAs — FIXED, verified live.** "Watch my grants" is
  gone from source and the live fetch (one hero CTA, "Open the app");
  the footer scope table now states probe D passed.
- **C9 shatter chip splits — FIXED in code** (`37b3882`): splits on
  ` · ` into 4 meaningful chips. Was confirmed still broken in a live
  screenshot before the fix (lone "·" chips). **Not yet verified
  live** (same deploy pending).
- **C10 lab step numbering — FIXED, verified live.** Screenshot shows
  "1. Create the risky test grant", "2. The agent revokes it",
  "3. The stranger tries…" with single numbering; the earlier
  duplication was a crawler artifact.

## 13. Agent rotation to a unified (coin-60) account — anchor LANDED from the agent itself (30 Nov 2026)

Compliance audit v4 (30 Nov 2026) left proposal A PARTIAL: the
scoped window opened live (tx `573D13F0…`, §11) but the anchor never
landed — the legacy coin-118 agent key cannot sign EVM txs for its
own account. This section closes that half: the agent was rotated to
a fresh unified account and anchored a decision hash through its OWN
scoped window, with `anchoredBy` equal to the agent's own EVM
address. **The deployer seed was never used or read** — the new
identity is a fresh random mnemonic; funding came from the OLD
agent's own balance.

**New agent identity (unified, coin-60).** Created with
`clawback init --unified --key data/keys/agent-unified.json`
(`packages/watcher/src/keys.ts`, `derivation: "unified"`; key file
chmod 600, gitignored under `data/keys/`):
`qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l`, EVM
`0x7a69502382a0288041e1c1584faefb4ce2a1cc3d`. Verified before any
funding: `qorToEvm(cos) == evm`, key-recovery address == evm
(`canSignForAccount` true), and the unified PQC key equals the
canonical PQC key (`derivePqcCanonical`), so the hybrid path is
shared. New unit tests: `test/evmAnchor.test.ts` (+2, suite now
69/69).

**Watcher support for unified keys** (`packages/watcher/src/signer.ts`):
`connectKey` branches on `key.derivation`. The naive branch
(`directSignerFromPrivateKey`) FAILED live first: it derives the
legacy ripemd160 address (`qor14cdd…`, does not exist on chain) —
"Account ... does not exist on chain". The working path is the SDK's
`EthNativeSigner` (eth_secp256k1 pubkey type, chain attributes the tx
to the unified qor1 address), with a REST sync-broadcast + poll
transport and a fixed fee table mirroring the proven Tillmark
scripts (registration 600k gas / 60k uqor, window-open 400k / 80k,
default 400k / 40k). Sign mode is classical while the account has no
PQ key (bootstrap registration, like Tillmark step5), hybrid
afterwards — decided per call from `fetchPqcStatus`.

**Live tx chain (all code 0), 30 Nov 2026 ~07:00 UTC:**
- Fund: old agent `qor12gcm3…` → new agent, 400,000 uqor. Tx
  `A660ED6247470A9C4268BD16D9D714882AF36118F72CBEF374BBECA3EF0A9715`,
  height 11009607. Old balance 699,628 → 271,628 uqor (fee 28,000);
  new balance 0 → 400,000.
- PQ registration: `MsgRegisterPQCKeyV2` (classical bootstrap). Tx
  `F3EB019FE8AEBB345D7301709AB91FEB3CBFDDA5FC10FF3AD3BF79B3A7B8FF2C`,
  height 11009738. Read-back: PQC status `found=true`; on-chain
  pubkey type `/cosmos.evm.crypto.v1.ethsecp256k1.PubKey`.
- Scoped window: `MsgOpenEVMWindow`, DecisionLog only, 1,200 blocks,
  5 txs, 1,000,000 uqor. Tx
  `8E481968396FEED0E6487CB52BF4D48466EA99200C849ABF65CF6633AA4C376C`,
  height 11009740, fee 80,000 uqor. Read-back: `found=true live=true`,
  opened 11009740, expiry 11010940, `used_txs=1`,
  `allowed_targets: ["0xdd957ebb73fde0697b1faad938b777a3dab56b90"]`.
- Anchor: `clawback anchor-test` (test decision
  `dec-1618c0ad25cd`, hash
  `1618c0ad25cdb32dc535f300fefa9e2b2d8f6f276fc04c5dc8180ea208d9a693`).
  EVM tx `0x11ec9311d64dbecb5906a85a71878184ad83ab85068575742a5631fd7e482109`,
  block 11009742, gas 72,998, status 0x1, from the agent's own EVM
  address; Cosmos-side `MsgEthereumTx`
  `FC6C6F1005DA1EDA4790DFBCFDC6C664F5C25C71E4782F1089682DA09FF8A54C`,
  height 11009742, code 0. Independent EVM read-back:
  `anchored(hash) = true`,
  `anchoredBy(hash) = 0x7a69502382a0288041e1c1584faefb4ce2a1cc3d` — the
  agent itself, NOT the operator. New agent balance after all steps:
  251,787 uqor (400,000 − 60,000 − 80,000 − 8,213 EVM gas); new
  account sequence 3 (registration + window-open + EVM anchor share
  one nonce counter on the unified account).

**Spend for this rotation:** 0.428 QOR from the old agent (0.4 funded
+ 0.028 fee) and 0.148213 QOR from the new agent's own balance
(0.06 + 0.08 + 0.008213). No deployer funds used.

**What is still open — owner re-grant (needs QoreX, not done here).**
The new agent holds NO revoke authority yet: the owner's
`GenericAuthorization(MsgRevoke)` (+ `MsgRevokeAllowance`) still
names the OLD agent `qor12gcm3…`. Until the owner re-grants to
`qor10f54…` (QoreX signAndBroadcast of `MsgGrant`, 7-day expiry —
same shape as the install flow in `apps/web/src/lib/agent.ts`), the
production watcher must keep running on the OLD agent key, and the
new key must NOT be made the production `AGENT_ADDRESS` / Render
key. The anchor half of proposal A is now MET; the rotation
completes when the re-grant lands and production switches over.

**UPDATE — owner re-grant LANDED (30 Nov 2026 ~06:52 UTC).** QoreX
`signAndBroadcast` of `MsgGrant` from the re-grant page
(`p0-closeout-qorex/clawback-regrant.html`, encoders byte-verified
against the SDK, 179B / 191B), deployer
`qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz` signing in VM Chrome
`:9226`. Both txs code 0, `shield=shielded`, memo
`clawback: grant rotated agent revoke-only`, fee 60,000 uqor each:

| Grant | Tx hash | Code | Height | Expiry |
|---|---|---|---|---|
| `GenericAuthorization(MsgRevoke)` → `qor10f54…` | `BD109362A4A58C393C85EF7A7F7482DC845618BA1FA3C42A492BFF374E212A5E` | 0 | 11014366 | 2026-12-07T06:49:08.782Z |
| `GenericAuthorization(MsgRevokeAllowance)` → `qor10f54…` | `8CB63E40C424D29F1AC0CFFE7DB998D55359BB203389B560E7D2AD9541C511CC` | 0 | 11014373 | 2026-12-07T06:49:08.782Z |

Verified independently on chain (REST, not just the page): the
deployer grants list now holds 14 grants (was 12), including exactly
these two to `qor10f54…`; both txs read back code 0,
`/cosmos.authz.v1beta1.MsgGrant`. Spend: **0.12 QOR total from the
deployer** (0.06 + 0.06 fee). Operational note: QoreX approve is
TWO-TAP — "Approve" becomes "Tap again to approve"; a single-click
auto-approver leaves the request pending (first attempt stalled
~2 min, second grant refused while the first was pending — no funds
lost, no tx submitted).

**UPDATE — 45-day re-grant LANDED (1 Dec 2026 ~22:05 EET, funding audit).**
Same QoreX page, now with `expiryInDays(45)` (worker-F commit f8479ba).
Both txs code 0, `shield=shielded`, fee 60,000 uqor each (0.12 QOR total;
deployer 4,208,841,742 → 4,208,721,742 uqor). Cosmos authz keys grants by
(granter, grantee, msg), so these two REPLACED the 30 Nov grants — the
deployer grants list now holds exactly these two to `qor10f54…`, both
expiring **2027-01-15T20:04:53.442Z** (verified live via REST, not just the
page). No second re-grant needed; coverage runs through judging week
(6–15 Dec) and beyond. Execution notes: run 1 aborted — QoreX's active
account was "Ethereum account 2" (qor14jsk…), not the deployer; run 2
failed — QoreX was on mainnet (qorechain-vladi), switched to Diana via
Developer mode → "Switch to testnet (diana)"; run 3 landed both grants.

| Grant | Tx hash | Code | Height | Expiry |
|---|---|---|---|---|
| `GenericAuthorization(MsgRevoke)` → `qor10f54…` | `FAED6C623B0B4AC138F11CA66874056F77ABE74636F59ACF8DCE3FEA52528C89` | 0 | 11106072 | 2027-01-15T20:04:53.442Z |
| `GenericAuthorization(MsgRevokeAllowance)` → `qor10f54…` | `AF774E263928C3BDD8A8AF681B0886EC647FC238EA2B088B3FD67CDE6424C822` | 0 | 11106078 | 2027-01-15T20:04:53.442Z | The old agent `qor12gcm3…` still holds NO
grants from the deployer (0 in the list — see below); its authority
now lives only with the test owners from §8/§8b/§12.

**UPDATE — production switch DONE (30 Nov 2026 ~07:02 UTC).**
`AGENT_ADDRESS` → `qor10f54…` in `packages/watcher/src/config.ts`
and `apps/web/src/lib/agent.ts` (comments updated, incl. the stale
"CURRENT agent qor12gcm3…" line in `apps/web/src/lib/install.ts`);
watcher vitest 69/69, web vitest 124/124 after the switch. (Note:
`clawback grant-agent` defaults `--key` to `data/keys/agent.json`
— the OLD agent's file — so a bare re-grant re-grants the retired
agent; the new agent needs `--key data/keys/agent-unified.json` or
`CLAWBACK_AGENT_KEY`. One such mistaken re-grant happened during
this proof, tx `54A8F9B2…` height 11014704, harmless duplicate.)
**UPDATE (§16, 30 Nov 2026):** both traps in this note are now fixed
in code — `grant-agent` grants BOTH halves by default and `--key`
defaults to the unified key file when it exists, so a bare re-grant
can no longer half-grant or re-grant the retired agent.
There is NO Render watcher holding an agent key to swap: `render.yaml`
is a read-only demo (`CLAWBACK_OWNER=""`, no key by design), no
Render credentials exist on this machine, and no `onrender.com`
URL appears anywhere in the repo — production is the operator-run
CLI with `CLAWBACK_AGENT_KEY=data/keys/agent-unified.json`.
Live proof on the production config (deployer owner):
- Read-only scan: both new-agent grants `[keep] R-AGENT-GRANT`
  (the switched config pre-allow-lists the new agent); the other 12
  deployer grants read `[revoke]` (stale probe leftovers — NOT
  revoked here; out of scope).
- `clawback anchor-test --owner qor1h8zf7…` with the new key:
  window-open tx `8EA7A8D1…` height 11014650 code 0 (fee 80,000
  uqor), anchor tx
  `0x2a11382adad844d2d4228f56f9d585471ab91733ae81c27c40074d60147591d1`
  block 11014653 gas 73,010, decision `dec-c3c7f0e1f869`,
  `anchoredBy` = the agent `0x7a695023…`. Fresh scoped window live
  (opened 11014650, expiry 11015850, DecisionLog only).
- **Live revoke by the NEW agent** (script
  `packages/watcher/rotate-revoke-proof.ts`, record
  `rotate-revoke-proof.json`), under the §8b test owner
  `qor178777…` (new agent granted there first: tx `8DB574C8…`
  height 11014747, expiry 2026-12-07T07:01:16Z; old agent's grants
  allow-listed so they were untouched): plant `SendAuthorization`
  10 QOR tx `12FD6827…` height 11014786 code 0 → stranger spends
  0.01 QOR tx `A343E659…` height 11014790 code 0 (grant proven live)
  → watcher scan revokes it, tx
  `61DD9C24…` height 11014795 code 0, `MsgExec{MsgRevoke}`, memo
  `clawback:dcacf789768fda9c`, decision `dec-7720bd174a8c` (rules
  R-UNKNOWN, R-LARGE-LIMIT, R-NEW-GRANT), decision anchored on
  DecisionLog tx
  `0xcfdfd0e8a7f25d75582e89aa48d95a4ce46850c667f0939cced9de6d6e3c5f25`
  block 11014798, `anchoredBy` = the agent `0x7a695023…` (read back
  live) → stranger spends again, tx `8758C7D2…` height 11014800
  **code 2, "authorization not found"**. The planted grant is gone
  from the owner's list. Rotation complete: the new agent holds
  revoke authority, connects hybrid-signed, anchors from its own
  window, and revokes live.
- Spend for the switch + proofs: deployer 0.12 QOR (grants); new
  agent 0.136426 QOR (anchor-test 0.088213 + revoke cycle 0.048213;
  balance 251,787 → 125,361 uqor, incl. +10,000 from the proof
  spend); §8b test owner 0.077863 QOR (new-agent grant 25,705 +
  plant 25,538 + mistaken old-agent re-grant 26,620 uqor);
  stranger 0.067394 QOR (proof spends). Session total ≈ 0.40 QOR.
- Old-agent cleanup: nothing to clean for the deployer (0 grants).
  The old agent's test-owner grants (§8/§8b/§12) were deliberately
  left in place — they expire 6–7 Dec and the old agent still
  protects those test owners; the new agent is now additionally
  granted by the §8b owner.

**ACTION — re-grant before expiry (D6, scheduled, NOT done yet).**
The new agent's deployer grants expire **2026-12-07T06:49:08Z** and the
§8b-owner grant expires 2026-12-07T07:01:16Z; judging runs 6–15 Dec, so
the live authority lapses during judging week unless re-granted. **Do
before 7 Dec 2026** (ideally ~5–6 Dec so the fresh 7-day grant covers
judging through 15 Dec): re-run the QoreX re-grant flow for the NEW
agent `qor10f54…` (same `MsgGrant` pair, same re-grant page), then
re-verify with `node scripts/verify-readme.mjs` (it now asserts the
deployer grants list). This is an operational calendar action, not a
code change — recorded here 30 Nov 2026, deliberately NOT executed
yet because a grant made now would expire ~7 Dec, mid-judging.

## 14. Decision-log hash check: one BAD entry, root-caused and repaired (30 Nov 2026)

`clawback status` reported `Decisions logged: 196 (hash check: BAD:
dec-e95d848c7242)` — one entry in the local decision log
(`packages/watcher/data/decisions.jsonl`, gitignored, line 5 of 215)
failed `Store.verifyDecisions`. Diagnosis, by recomputing the hash
two independent ways (the TS verifier and a from-scratch Python
re-implementation of the canonical JSON + SHA-256):

- **The entry's content was never corrupted.** The entry is a
  `revoke` decision from 29 Nov 2026 16:06:13Z (owner
  `qor1xcex7…`, grantee `qor1j8qgkj0zjnrshgy7qt927vqwelseg69rzrqj29`,
  `/cosmos.bank.v1beta1.MsgSend`, 9.99 QOR, rules R-UNKNOWN /
  R-LARGE-LIMIT / R-NEW-GRANT). Its explanation ends with a genuine
  failure note: the revoke attempt failed on chain (`Query failed
  with (6): … empty address string is not allowed … gas used:
  '148897'`), so the grant stayed live. It is the ONLY entry in the
  log whose explanation contains "Revoke attempt FAILED" — and the
  only BAD one.
- **Root cause: a code bug in the failed-revoke path, not tampering.**
  In `packages/watcher/src/watch.ts` the `catch` block rebuilt the
  entry as `buildDecisionEntry({ ...entry, explanation: … })`,
  spreading the already-built entry — including its stale `id` and
  `hash` — into the builder. `buildDecisionEntry` hashed the payload
  WITH those stale fields in it, while `verifyDecisions` strips
  `id`/`hash` before re-hashing, so the stored hash could never
  reproduce. Proof, byte-exact: the stored hash
  `e95d848c7242…` equals SHA-256 of the canonical JSON of the entry
  INCLUDING the pre-failure id `dec-d924eb0e81dc` and hash
  `d924eb0e81dc…`, and equals nothing else tried (plain recompute
  gives `f9b0614f9f96…`). The success path, three lines above in the
  same function, already destructured `{ hash, id, ...rest }` before
  re-hashing — the failure path was the one place that did not.
  TypeScript did not catch it: the builder's input type forbids
  `id`/`hash`, but object spreads bypass excess-property checks.
- **Nothing on chain was affected.** Read back live from DecisionLog
  `0xdd957eBb73FDE0697b1fAad938b777A3dab56b90` (chain 9800):
  `anchored()` is `false` and `anchoredBy` is the zero address for
  the stored hash, for the pre-failure hash, and for the corrected
  hash. The entry was never anchored (the anchor step runs only
  after a successful revoke) and its `txHash` is null. No chain
  history was rewritten, and none needed to be.
- **Fix (code).** `packages/watcher/src/store.ts`: `buildDecisionEntry`
  now strips any smuggled `id`/`hash` at runtime before hashing, so
  no future caller can pollute a hash this way. `src/watch.ts`: the
  failed-revoke path now strips the old `id`/`hash` explicitly, like
  the success path. Regression test in `test/store.test.ts` replays
  the exact failed-revoke rebuild and asserts it verifies and hashes
  identically to a fresh build of the same content — it FAILS on the
  old `store.ts` and passes on the fixed one. Watcher vitest 70/70
  (was 69/69); README test counts updated to 70/70.
- **Fix (data, local file only).** Line 5 of `data/decisions.jsonl`
  was repaired in place: only the `id` and `hash` values changed,
  every other field byte-identical (verified by diffing the parsed
  entry before/after). Old `dec-e95d848c7242` /
  `e95d848c7242fc25…` → new `dec-f9b0614f9f96` /
  `f9b0614f9f96c925e71482b53b45f3b086e351eb91eb953059c8839511cbe764`
  (the hash the verifier computes over the stored content). The old
  id/hash appear nowhere else in the repo. The file is gitignored,
  so this repair lives on this machine's log only; the committed
  record of it is this section.
- **Verification.** After the repair + `npm run build`:
  `clawback status --owner qor1xcex7…` prints `Decisions logged:
  215 (hash check: OK)` (215, not 196 — 19 entries were appended
  between the flag and this repair). No spend: read-only chain
  checks + local file edit + tests, 0 QOR.

## 15. Hosted always-on watcher (D5) + retired-agent sweep (30 Nov 2026)

**Service — LIVE.** Render background worker `clawback-watcher`
(`srv-dc6ijh95efls73907dog`,
https://dashboard.render.com/worker/srv-dc6ijh95efls73907dog),
Docker build from `packages/watcher/Dockerfile`, plan starter, region
Frankfurt, auto-deploy on push to `main`. Watches the deployer owner
`qor1h8zf7…`, poll 30s. The production agent key is injected as the
Render secret env var `CLAWBACK_AGENT_KEY_JSON` (the JSON of
`data/keys/agent-unified.json`) — never baked into the image, never
committed; `packages/watcher/render-start.sh` writes it to
`/app/data/keys/agent-unified.json` (0600) at boot. `render.yaml`
declares the same service.

**Deploy history (honest).** The first deploy failed in 23s
(`build_failed`): the Render API silently ignored top-level
`dockerfilePath`/`dockerContext` in `serviceDetails` and built
`./Dockerfile` at the repo root, which does not exist. Fixed with a
PATCH putting them under `serviceDetails.envSpecificDetails`; the
re-triggered deploy was then superseded by the auto-deploy of
`d6c0000` (parallel Beat-Attenua work: KEM sealing + heartbeat +
owner discovery), which is the live code. The committed watcher
compiles clean (`tsc` exit 0 on `d96536c` and on HEAD).

**Sweep — the retired agent funded the production agent.** The new
agent held only ~125k uqor (~3 revoke fees) while the deployer had 12
stale probe grants awaiting revoke (12 × ~40,000 uqor). Script
`packages/watcher/src/sweep-old-agent.ts` (signed with the OLD
agent's own key file — deployer/env seed never used or read): MsgSend
231,628 uqor old → new, tx
`97AEB10C4ADD83B70BC241CD042422EEBE4058233B36C47B62BFAA79DEEBC0D4`,
height 11016435, code 0. New agent 125,361 → 356,989 uqor; old agent
271,628 → 14,056 uqor (fee charged ~25,944, under the 40,000 cap).
First attempt failed with "empty address string is not allowed" —
the same trap as the D2 entry: a pre-encoded `MsgSend` bytes value
as a TOP-level message encodes as empty; fixed with the SDK's
`msg.bank.send` composer.

**Live effect (read 30 Nov 2026 ~08:00 UTC, minutes after go-live).**
Deployer grants 14 → 9 (5 stale probe grants revoked by the hosted
watcher itself); new-agent balance 356,989 → 185,788 uqor. **Update
~08:05 UTC: grants 9 → 7, balance 185,788 → 17,571 uqor** — 7 stale
grants revoked in total, but the agent is now effectively broke: the
~339k uqor spent exceeds 7 revokes (~238k at ~34k actually charged
each), so ~100k went to the parallel Beat-Attenua code now live on
the service (heartbeat window-opens/anchors, `d6c0000`). **Five stale
grants still stand and the agent cannot afford another revoke.**
**Residual (URGENT): the production agent needs a deployer top-up of
~0.5 QOR (QoreX, browser) before judging week** — ~0.2 QOR to clear
the 5 remaining stale grants plus a buffer for live revokes during
judging. They expire 6 Dec anyway, so the exposure is bounded, but a
broke agent cannot do its job if a new dangerous grant appears.

**Side note — a scan that cost nothing.** A read-only deployer scan
run during this work (30 Nov ~07:32 UTC) was executed with the
DEFAULT key (`data/keys/agent.json`, the retired agent) because
`CLAWBACK_AGENT_KEY` was not set — the same default-key trap as the
`grant-agent` default (D5). All 14 revoke attempts failed in
simulation ("authorization not found", old agent holds 0 deployer
grants) and none landed on chain: no `clawback:` memo in any block
11016018–11016080, so no fee was paid — 0 QOR spent. The 14
failed attempts are in the local decision log (215 → 229 entries,
hash check still OK) as honest records. Lesson recorded: always pass
`CLAWBACK_AGENT_KEY=data/keys/agent-unified.json` for production
scans; the hosted service does this by construction.

## 16. Missing owner2 feegrant half restored + 07:32 staleness root-caused and fixed (30 Nov 2026)

**The missing grant.** `node scripts/verify-readme.mjs` went 100/1 —
the single failure `owner2 agent grants`. Live state, read first-hand:
owner2 `qor178777…` held exactly ONE grant to the new agent
`qor10f54…`, `GenericAuthorization(MsgRevoke)`, exp
2026-12-07T07:01:16Z; the `GenericAuthorization(MsgRevokeAllowance)`
half never existed. The grant that did exist is tx `8DB574C8…`,
height 11014747 (§13) — a single `MsgGrant` for the MsgRevoke half
only. (Full hash not recovered: the LCD tx-search endpoint returns
empty for both `tx.height` and `message.sender` event queries, so the
prefix + height + live grant row stand as the record.)

**Why it was missing — a CLI gap, not a chain failure.** The owner2
grant was made with a bare `clawback grant-agent`, and until this fix
that command called ONLY `grantAgentRevokeOnly`: the
`grantAgentRevokeAllowance` helper existed in
`packages/watcher/src/signer.ts` (used only by the `feegrant-proof.ts`
script) but NO command called it, so there was no CLI path to the
second half at all. The deployer's pair came via the QoreX re-grant
page (both halves, `BD109362…` + `8CB63E40…`); owner2's came via the
CLI and silently stopped at half. A bare re-grant could never again
produce a fully-granted agent — until the fix below, it could never
produce one at all through the CLI.

**Correction to the check itself.** The failing check as written did
NOT expect two new-agent grants: `scripts/verify-readme.mjs` still
filtered owner2's list by `AGENT` — the RETIRED agent — a line the
rotation commit `0834262` never updated (the deployer section of the
same script WAS rotated to `NEW_AGENT` + "0 to the retired agent").
Owner2's retired-agent grants are gone from the live list (they were
still present at 07:02 UTC, decisions lines 213–214, KEEP
R-ALLOWLIST; most likely cleared by the hosted watcher after go-live
via owner discovery — no tx pinned down here), so the old
expectation could never pass again. The line now filters `NEW_AGENT`,
mirroring the deployer check. The end state the check asserts is
unchanged in intent: the §8b owner holds exactly the new agent's 2
install grants.

**Restoration (CLI, no browser).** Owner2's own key file
`data/keys/verify2-owner.json` (test-owner key on disk; env seed and
deployer key never used or read), explicit `--key
data/keys/agent-unified.json` (the new agent), `--allowance-only` so
only the missing half was created:

`npx tsx src/cli.ts grant-agent --owner-key data/keys/verify2-owner.json --key data/keys/agent-unified.json --owner qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6 --allowance-only`

- Tx `5D003C812B7F87F1E3CC5296A7278C1F3AC391BCEC6DD502F9E46CF2AFF4FD00`,
  height 11019094, code 0, memo `clawback: grant agent revoke-allowance`,
  `MsgGrant` owner2 → new agent,
  `GenericAuthorization(/cosmos.feegrant.v1beta1.MsgRevokeAllowance)`,
  exp **2026-12-07T08:46:56.564Z** (~7 days).
- Live list after: exactly 2 grants to the new agent — MsgRevoke exp
  2026-12-07T07:01:16Z, MsgRevokeAllowance exp 2026-12-07T08:46:56Z.
- Spend: owner2 balance 49,058 → 23,155 uqor = **25,903 uqor
  (~0.026 QOR)** fee, paid by the test owner. Agent balance untouched.
- `node scripts/verify-readme.mjs`: **101/101** after the grant and
  the check correction.

**Staleness investigation — the 07:32 flip.** Same grant, two
opposite decisions 34 minutes apart (local decision log,
`packages/watcher/data/decisions.jsonl`):

- 06:58:27Z, lines 204–205: owner1's new-agent grants KEEP,
  R-AGENT-GRANT (+ R-NEW-GRANT). The run was connected with the NEW
  agent key (`CLAWBACK_AGENT_KEY=data/keys/agent-unified.json`, the
  rotation-proof run).
- 07:32:25Z / 07:32:26Z, lines 223–224 (`dec-900310f61a1a`,
  `dec-1c47fb41dd70`): the SAME grants REVOKE, R-UNKNOWN only. All 14
  decisions in lines 216–229 are deployer-owner, R-UNKNOWN, no
  R-NEW-GRANT (firstSeen was already >10 min old — the grants were
  re-scanned, not new).

Findings, each verified rather than assumed:

1. **R-AGENT-GRANT is NOT new-grant-only.** The exemption has no age
   condition: the old agent's grants, first seen 17:54 UTC 29 Nov,
   were still KEEP R-AGENT-GRANT at 19:37 (lines 12–13). The flip
   was not grant age.
2. **Root cause 1 — the engine gate matched only the connected key.**
   `isAgentOwnGrant` compared the grantee to `agentAddress ?? AGENT_ADDRESS`:
   with a connected key it NEVER consulted the production address.
   The 07:32 run connected with the DEFAULT key file — the retired
   agent `qor12gcm3…` — because `CLAWBACK_AGENT_KEY` was unset, so
   the new agent's grants looked like unknown grantees. Fix
   (`packages/watcher/src/rules.ts`): a grant is agent-own if its
   grantee equals the connected address OR the production
   `AGENT_ADDRESS`. Which key is connected now decides who SIGNS
   revokes, never whether the production agent's install grants are
   protected. The exemption stays narrow (MsgRevoke /
   MsgRevokeAllowance only; MsgSend to the agent still revokes;
   expiry and AI-flag still beat it, as before).
3. **Root cause 2 — the default key pointed at the retired agent.**
   `loadConfig` hard-coded `agentKeyPath: "data/keys/agent.json"`,
   which stopped being the production identity at the rotation.
   Fix (`packages/watcher/src/config.ts`): new exported
   `defaultAgentKeyPath(dataDir)` prefers
   `<dataDir>/keys/agent-unified.json` when it exists, else
   `agent.json` — the same resolution the MCP server already had
   (`packages/mcp-server/src/config.ts`). An explicit
   `CLAWBACK_AGENT_KEY` always wins. This fixes the default for
   every CLI command (scan / watch / grant-agent / pause), not just
   the one that bit.
4. **Why the failed revokes named the OLD agent.** The inner
   `MsgRevoke` was built CORRECTLY — `agentRevokeGrant` passes
   `grant.grantee` (the new agent) and the grant's own `msgTypeUrl`
   (`packages/watcher/src/watch.ts` call site; no builder bug
   there). The error names the MsgExec EXECUTOR: the chain checks
   whether the executor holds a grant from the granter for the
   nested message type, i.e. (owner1, retired agent, MsgRevoke) —
   and the retired agent holds 0 deployer grants (§13). So the
   simulation failed before the inner message was ever reached.
   Independent confirmation the attempts cost nothing: all 14
   entries have `txHash: null` (simulation failure = no broadcast,
   not a landed failed tx), the retired agent's balance is still
   exactly **14,056 uqor** — unchanged since the §15 sweep — and
   §15's no-`clawback:`-memo check over blocks 11016018–11016080
   stands.
5. **The hosted watcher is exonerated.** At 07:32 UTC the Render
   service was not live yet: the first deploy failed, the live code
   (`d6c0000`) deployed ~08:00, D5 documented 08:03. The hosted
   service runs with `CLAWBACK_AGENT_KEY_JSON` =
   `agent-unified.json` by construction and revoked 7 stale grants
   live after go-live. The 07:32 run was a LOCAL mis-keyed scan.
6. **The web dashboard was checked, not affected.**
   `apps/web/src/lib/rules.ts` compares against the production
   `AGENT_ADDRESS` (new agent since `0834262`) and has no
   connected-key concept, so it could never make this flip.
7. **How close this came to real damage.** The mis-decision alone
   was harmless only because the stale identity held no deployer
   authority. The retired agent DID still hold owner2 grants at
   07:02 (lines 213–214) — had the 07:32 run also scanned owner2,
   its MsgExec would have passed simulation and the watcher would
   have revoked the production agent's own owner2 grant live. The
   rules fix (finding 2) closes that hole even if a stale key is
   ever connected again.

**Fixes (branch `fix/owner2-feegrant`, this commit).**

- `packages/watcher/src/cli.ts` — `grant-agent` grants BOTH halves
  by default; `--revoke-only` / `--allowance-only` grant a single
  half; usage text updated (was: "revoke-only authority (7 days)").
- `packages/watcher/src/signer.ts` — `resolveGrantHalves(argv)` pure
  helper (`both` default).
- `packages/watcher/src/rules.ts` — `isAgentOwnGrant` also matches
  the production `AGENT_ADDRESS`.
- `packages/watcher/src/config.ts` — `defaultAgentKeyPath(dataDir)`
  + `loadConfig` uses it when `CLAWBACK_AGENT_KEY` is unset.
- `scripts/verify-readme.mjs` — owner2 check filters `NEW_AGENT`.
- Tests: `test/rules.test.ts` (+1: production grant KEEP under a
  stale connected key, both halves, stranger still revokes),
  `test/config.test.ts` (new, 5: unified-preferred / legacy
  fallback / env-wins), `test/signer.test.ts` (+2: halves default
  and flags). Watcher vitest **93/93 (12 files)**, `tsc` clean.
  README test table + `verify-readme` count updated to match
  (93/93, 101/101).

**Spend for this fix:** 25,903 uqor (~0.026 QOR) from the §8b test
owner for the restoration grant; 0 QOR for the 07:32 attempts
(simulation failures, no broadcast); 0 QOR for the code fixes and
test runs.

**Residual (unchanged, D6 scheduled).** Both owner2 halves expire
7 Dec 2026 (MsgRevoke 07:01:16Z, MsgRevokeAllowance 08:46:56Z) and
the deployer's the same day 06:49:08Z; re-grant ~5–6 Dec so the
fresh 7-day grants cover judging through 15 Dec. A bare
`grant-agent` can no longer half-grant, so the D6 re-grant needs no
flags.
