# Clawback — Phase 0 probes

Chain probes for Clawback (revoke-only agent) on the QoreChain testnet
(`qorechain-diana`). Testnet only. No mainnet claims.

## What was proven (29 Nov 2026, live chain)

See [`PROBE_REPORT.md`](PROBE_REPORT.md) for every transaction hash, code and
block height.

- **P0.1 (kill-gate) PASS** — the owner grants the agent only
  `GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke)` (plus
  `GenericAuthorization(/cosmos.feegrant.v1beta1.MsgRevokeAllowance)` for
  feegrants), and the agent revokes a third party's send grant with
  `MsgExec{MsgRevoke}`. Code 0; the grant is gone from the grants list.
- **P0.2 PASS** — the agent revokes a feegrant allowance with
  `MsgExec{MsgRevokeAllowance}`. Code 0; the allowance is gone.
- **P0.3 / P0.4 PASS (refused as expected)** — the chain's consent limiter
  refuses `MsgCloseEVMWindow`, `MsgClearEVMDelegation` and
  `MsgRevokeAuthenticator` inside authz, with code 4 and
  `found disabled msg type: …`. It refuses even *granting* those
  authorizations (the `MsgGrant` itself is refused), and it refuses even
  *simulating* such a transaction.
- **P0.5 PASS** — revoke in block N; a spend from the revoked grantee in a
  later block is refused (`authorization not found`, code 2). A spend in the
  **same block** as the revoke still succeeds: same-block spends cannot be
  stopped, exactly as the scope table says.
- **P0.6 PASS** — AI stats are aggregate counters (`txs_rejected` stays 0);
  `flagged/{hash}` returns a real flagged transaction
  (`anomaly_score "1"`, flags `["unusual_amount"]`).

## Scope (honest limits — also in the project README)

The agent can revoke Cosmos authz grants and feegrant allowances only. It
cannot close an EVM window, clear an EIP-7702 delegation, or revoke an
authenticator — the chain refuses those through authz (see P0.3/P0.4). A
compromised agent key can cause griefing (revoking legitimate grants), not
theft: the agent holds no spend authorization at all (see
`tests/adversarial.mjs`: A1 spend refused, A2 window-close refused, A3
allow-listed revoke allowed but logged as griefing).

## Run the probes

```sh
npm install
npm run probe:fresh   # full run: fresh throwaway accounts, setup + P0.1–P0.6
npm run probe -- p01  # one phase (setup must have run first)
npm run adversarial   # A1/A2/A3 against the live setup
```

- The owner account is derived from the seed in
  `~/workspace/user/files/env.txt` (EVM/unified derivation — the funded
  account). The seed is read into memory only, never printed, logged or
  written anywhere.
- Agent / bad-grantee / good-grantee accounts are fresh throwaway mnemonics,
  stored only in `/tmp/clawback-keys.json` (chmod 600, never committed).
  The owner funds their native addresses (3 QOR each).
- Every step appends a JSON record to `results/probe-results.json`
  (adversarial: `results/adversarial-results.json`).
- Owner signing is eth-native hybrid (secp256k1 + ML-DSA-87) via
  `EthNativeSigner`; throwaways use the standard `TxClient` path. See
  `src/chain.mjs`.
- Two things the harness learned the hard way (documented in the code):
  `MsgGrant` nests its authorization under `grant: { authorization,
  expiration }` (a flat shape encodes an empty grant, and the chain answers
  `authorization is nil`); and the consent limiter refuses even *simulation*
  of a disabled message, so negative probes use an explicit fee and sync
  broadcast instead of fee `"auto"`.

## Layout

- `src/probe-p0.mjs` — the Phase 0 probe phases (setup, P0.1–P0.6).
- `src/chain.mjs` — shared REST / signing / account helpers.
- `src/owner-check3.mjs` — one-off owner account + PQC-status check.
- `tests/adversarial.mjs` — A1/A2/A3 compromised-agent chain tests.
- `tests/judge-b-security-gate.test.ts` — static security-gate checks (J-B).
- `results/` — machine-readable probe records (hashes, codes, heights).
