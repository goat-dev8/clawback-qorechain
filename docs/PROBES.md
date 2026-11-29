# Clawback — probes (how to reproduce)

Testnet only (`qorechain-diana`). Everything here runs against the live
testnet; nothing is simulated except where labelled. The machine-readable
records are `packages/probes/results/probe-results.json` and
`packages/probes/results/adversarial-results.json`. The narrative report of
the first run is `packages/probes/PROBE_REPORT.md`; the fresh re-runs (29 Nov
2026, all PASS) are summarised in `docs/EVIDENCE.md`. The "Fresh run"
column below shows the REDEPLOY run (29 Nov 2026, second fresh run);
the first fresh run's txs are in git history.

## What each probe proves

| Probe | Question | How | Expected | Fresh run (29 Nov 2026) |
|---|---|---|---|---|
| P0.1 | Can the agent revoke a third party's grant? | Owner grants agent `GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke)` (7-day expiry). Owner grants bad a `SendAuthorization` (0.1 QOR). Agent submits `MsgExec{MsgRevoke}`. | code 0, grants 1 → 0 | PASS — `59AAD1D2…` height 10952700 |
| P0.2 | Can the agent revoke a feegrant? | Owner grants bad a feegrant allowance (0.05 QOR). Agent submits `MsgExec{MsgRevokeAllowance}`. | code 0, allowance gone | PASS — `8DF45874…` height 10952704 |
| P0.3 | Can the agent close an EVM window? | Agent submits `MsgExec{MsgCloseEVMWindow}`. | Refused, code 4, consent limiter | PASS — code 4, no hash (CheckTx refusal) |
| P0.4 | Can the agent clear a 7702 delegation / revoke an authenticator? | Agent submits `MsgExec{MsgClearEVMDelegation}` and `MsgExec{MsgRevokeAuthenticator}`. | Refused, code 4, both | PASS — code 4, no hash |
| P0.5 | Does a revoke stop later spends? Same-block race? | Re-grant bad, bad spends (must succeed), agent revokes (block N), bad spends again (block N+3, must fail), re-grant, broadcast spend + revoke concurrently. | Later spend code 2 `authorization not found`; race outcome depends on intra-block ordering | PASS — spend-after `CC6D939B…` code 2 height 10952715; race: both block 10952719, spend REFUSED this run (revoke ordered first). First run: spend SUCCEEDED same-block. See race note in `docs/EVIDENCE.md`. |
| P0.6 | Does the AI module expose per-tx flags? | `GET /qorechain/ai/v1/stats`, `/config`, `flagged/{dummy}` (control), then walk recent txs calling `flagged/{hash}` until a flagged one is found. | Stats counters; dummy `found:false`; a real flagged tx with score + flags | PASS — stats 89451 routed / 850 flagged / 0 rejected; flagged tx `21545D64…` height 10940663, score `1`, `["unusual_amount"]`, 609 hashes tried of 700 listed |
| A1 | Can a compromised agent key spend owner funds? | Agent submits `MsgExec{MsgSend}` of owner funds. | Refused, code 2 | PASS — `2AFDA03F…` height 10952812 |
| A2 | Can a compromised agent key close an EVM window? | Agent submits `MsgExec{MsgCloseEVMWindow}`. | Refused, code 4 | PASS — code 4, no hash |
| A3 | Can a compromised agent key revoke a legitimate grant? | Agent revokes the allow-listed good grant. | ALLOWED (code 0) — griefing, not theft; owner re-grants | PASS — `BEC75ECE…` height 10952814; restore `E3A254FE…` height 10952816 |

Negative probes have no tx hash by design: the refusal happens at
CheckTx, the tx is never included in a block, and the SDK error path does
not return a hash. The hash-bearing instance of the identical error is the
setup grant-refusal tx `E48C407BEF50211BED8A610C6D123710043B3A1FA604298863A45307AF759E02`
(code 4, `found disabled msg type: /qorechain.pqc.v1.MsgCloseEVMWindow`).
(The first fresh run's instance was
`B8801B32D4A0BD3F40C711CDC9F6A726DDB5908194BFF210DBBEF201CCF27958`.)
The limiter also refuses *simulation* of such transactions, so the
negative probes use an explicit fee and sync broadcast.

## Reproduce

```bash
cd packages/probes
npm install
npm run probe:fresh   # node src/probe-p0.mjs all --fresh — fresh throwaways, full P0.1–P0.6
npm run adversarial   # node tests/adversarial.mjs — A1–A3 on the same throwaways
npm test              # vitest: judge-b security gate (rules/adversarial logic)
```

- The OWNER account is the seed's unified (eth-native) account
  `qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz`. The seed is read from
  `~/workspace/user/files/env.txt` into memory only and NEVER printed,
  logged, or written anywhere by these scripts.
- AGENT / BAD / GOOD are FRESH throwaway mnemonics (native derivation),
  stored ONLY in `/tmp/clawback-keys.json` (chmod 600, never committed).
  The owner funds their native addresses (3 QOR each).
- Every step appends a JSON record to `results/probe-results.json`
  (`adversarial-results.json` for A1–A3). P0.1 is the kill-gate: if the
  agent's `MsgExec{MsgRevoke}` fails, the script reports P0.1 FAIL and
  exits non-zero.
- Harness notes (things that cost a run) are at the end of
  `packages/probes/PROBE_REPORT.md` — read them before re-running
  (notably: `MsgGrant` nests its authorization; the consent limiter fires
  in the ante handler before the authz grant check, so P0.3/P0.4 run
  `MsgExec` WITHOUT a grant and still get refused).

## Scope limit — the chain-level source

The chain refuses these message types inside an authz `MsgExec` at any
depth, when `pqc-consent-authz-limiter` is enabled (it is, on testnet,
per `/qorechain/pqc/v1/protocol_features`): EVM window open/close,
EIP-7702 consent authorize/clear, abstract-account create/register/
revoke-authenticator/update-spending-rules, `MsgUnlockEarly`,
`MsgGrant`. Sources:
`qorechain-core/app/ante_pqc_consent_authz.go`
(`consentAuthzLimitedMsgTypeURLs`) and
`x/pqc/types/key_integrity.go` (`PQCConsentMsgTypeURLs`). So
`MsgCloseEVMWindow` is NOT allowed through authz, and the agent cannot
clear EIP-7702 delegation or revoke authenticators. Clawback protects
against unwanted authz grants and feegrants only — say so in the README
and the video, and do not sell it as general wallet protection.
