# Clawback — a revoke-only watcher agent

**Testnet only: `qorechain-diana` (EVM chain 9800). No mainnet claim.**

Clawback watches the permissions you granted to other addresses and takes
them back when they look dangerous. The owner grants the agent
`GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke)` — and, for the
feegrant path, `GenericAuthorization(/cosmos.feegrant.v1beta1.
MsgRevokeAllowance)` — so the agent can only remove permissions. It can
never spend, never move tokens, never grant anything.

## Scope — what it can and cannot do

| Permission | Clawback can revoke it? |
|---|---|
| Cosmos authz grant (`MsgRevoke` via `MsgExec`) | **Yes** — this is the product |
| Feegrant allowance (`MsgRevokeAllowance` via `MsgExec`) | **Yes — live in the watcher since W-1 (29 Nov 2026)** — P0.2 proved the agent-side revoke twice via the SDK, probe D proved the QoreX flow, and the watcher itself revoked a stranger's 10-QOR allowance live (tx `C184A33E…`, height 10986637, code 0). The owner must also grant the agent `GenericAuthorization(MsgRevokeAllowance)`. See `docs/EVIDENCE.md` §4. |
| Open EVM window (`MsgCloseEVMWindow`) | **No** — the chain refuses it inside authz |
| EIP-7702 delegation (`MsgClearEVMDelegation`) | **No** — the chain refuses it inside authz |
| Abstract-account authenticator (`MsgRevokeAuthenticator`) | **No** — the chain refuses it inside authz |
| `MsgGrant`, `MsgUnlockEarly` via authz | **No** — refused inside authz |

The refusal is chain-level and verified live: `pqc-consent-authz-limiter`
is enabled on testnet, and the refused list is in
`qorechain-core/app/ante_pqc_consent_authz.go`
(`consentAuthzLimitedMsgTypeURLs`) plus
`x/pqc/types/key_integrity.go` (`PQCConsentMsgTypeURLs`).
EVM windows and EIP-7702 delegations are shown to the owner read-only, with
an explanation that only the owner's own signature can change them.

Other honest limits:

- A grant and its spend can land in the **same block** (~1.43 s block time).
  A revoke lands in the next block, so a same-block spend cannot be stopped.
- The chain's AI module reports **aggregate counters only**
  (`/qorechain/ai/v1/stats` — 29 Nov 2026, redeploy probe run: 89,451 routed, 850 flagged,
  **0 rejected**). Per-transaction flags need `GET /qorechain/ai/v1/flagged/{tx_hash}`;
  there is **no list endpoint** (list-style routes return 501). The watcher
  walks transactions itself and budgets those calls. The flag count is shown
  as "chain-reported, not acted on" — it is not protection by itself.
- AI precompiles `0x0B01` / `0x0B02` are **not active** on testnet. Clawback
  does not use them.
- A compromised agent key can **grief** (revoke legitimate grants), not
  steal. The owner pauses the agent by revoking its grant
  (`clawback pause`).

## How it works

1. Owner creates an agent key (`clawback init`) and grants it both halves
   of revoke authority — `GenericAuthorization(MsgRevoke)` and
   `GenericAuthorization(MsgRevokeAllowance)` — expiring in 7 days
   (`clawback grant-agent`; `--revoke-only` / `--allowance-only` grant a
   single half).
2. The watcher (`clawback watch --owner <addr>`) polls the Cosmos REST API
   for new blocks, collects authz grants and feegrant allowances for the
   owner, and checks the chain AI flag for transactions touching those
   grants (budgeted calls).
3. The explainer decides by **deterministic rules first** (allow-list, spend
   limit threshold, grant age, expiry) and then writes a plain-English
   summary. No LLM key is available, so the explainer is rules + templates;
   an optional LLM endpoint (`CLAWBACK_LLM_ENDPOINT`) may rewrite the
   summary — it never decides and never signs.
4. For a revoke decision the agent submits `MsgExec{MsgRevoke}`,
   hybrid-signed (ML-DSA-87 + secp256k1; the chain requires hybrid
   signatures for PQ-registered accounts).
5. Every decision (inputs, rule hit, explanation text, tx hash) is appended
   to a JSON decision log, SHA-256 hashed; the hash is anchored as the memo
   of the revoke transaction (`clawback:<hash16>`) and optionally in the
   `DecisionLog` EVM contract (`contracts/DecisionLog.sol`).

## Local-first (no hosted relay holding keys)

The agent is designed to be run by the **owner on their own machine**.
Keys live in local files (`data/keys/*.json`, chmod 600, gitignored) and are
never printed, never committed, never sent anywhere. The Render deployment
below is a **demo watcher instance only** (read-only unless an operator
deliberately provisions an agent key on it); it never holds owner keys.

## Quick start

```bash
cd packages/watcher
npm install
npm test            # vitest: rules, explainer, decision-log hashing, indexer parsing
npm run build

# 1. Create the agent key (local file, chmod 600)
npx tsx src/cli.ts init
# 2. Fund the agent address with testnet QOR (dashboard faucet)
# 3. Owner grants the agent both halves of revoke authority (owner signs with own key)
npx tsx src/cli.ts grant-agent --owner-key <owner key file> --owner <qor1...>
# 4. Watch
npx tsx src/cli.ts watch --owner <qor1...>
# Read-only single pass (no agent key needed):
npx tsx src/cli.ts scan --owner <qor1...>
# Status + recent decisions:
npx tsx src/cli.ts status --owner <qor1...>
# Pause the agent (owner revokes the agent's own grant):
npx tsx src/cli.ts pause --owner-key <owner key file> --owner <qor1...>
```

Environment (see `.env.example`): `CLAWBACK_REST` (default
`https://api-testnet.qore.host`), `CLAWBACK_OWNER`, `CLAWBACK_ALLOWLIST`
(comma-separated), `CLAWBACK_LIMIT_UQOR` (default `1000000` = 1 QOR),
`CLAWBACK_FLAG_BUDGET` (default 10), `CLAWBACK_POLL_SECONDS` (default 15),
`CLAWBACK_LLM_ENDPOINT` (optional), `CLAWBACK_AGENT_KEY`.

## Live end-to-end run

`npm run e2e` (or `clawback e2e`) runs grant → detect → revoke → verify on
Diana with fresh throwaway accounts: plant a 10 QOR send grant to a
stranger, prove the stranger can spend under it, let the watcher revoke it,
verify the grant is gone, and verify the stranger's next spend is refused.
It also submits the negative probe (`MsgCloseEVMWindow` via authz, expected
refusal). Report: `packages/watcher/data/e2e-report.json`.

**Status 29 Nov 2026: E2E is BLOCKED on funding, not on code.** The dashboard
faucet (`dashboard.qorechain.io/faucet`) is sign-in only; there is no public
faucet endpoint (confirmed in the docs). The three throwaway E2E addresses
are in `data/e2e-report.json` — fund each with 100 QOR from the dashboard
faucet and re-run `clawback e2e`. No owner or agent key material is in the
repo; the E2E key files are gitignored.

## Decision log

`packages/watcher/data/decisions.jsonl` — one JSON object per decision,
including `hash` (SHA-256 of the canonical entry). Verify with
`clawback status` (hash check) or `Store.verifyDecisions`.

## Demo service (optional)

`render.yaml` deploys the watcher as a **demo instance** (read-only unless
an agent key is provisioned by the operator). See `packages/watcher/Dockerfile`.

## Layout

- `packages/watcher/src/rules.ts` — deterministic rule table
- `packages/watcher/src/explainer.ts` — rules-first explainer + optional LLM hook
- `packages/watcher/src/indexer.ts` — REST polling, grants, feegrants, AI flags
- `packages/watcher/src/signer.ts` — hybrid-signed agent signer
- `packages/watcher/src/store.ts` — local store + hashed decision log
- `packages/watcher/src/watch.ts` — scan pass / watch loop
- `packages/watcher/src/e2e.ts` — live end-to-end run
- `packages/watcher/src/cli.ts` — `clawback` CLI
- `contracts/DecisionLog.sol` — optional EVM anchor for decision hashes
  (Foundry tests: 17/17 pass, `forge test` from the repo root).
  **Redeployed on Diana 29 Nov 2026 (audited source with `anchoredBy`):**
  `0xdd957eBb73FDE0697b1fAad938b777A3dab56b90`, deploy tx
  `0x13e5e15dc2c62e42bf971ac7e7b178b6235d87666c94793e3596284c2ccbec2b`,
  block 10952634, `eth_getCode` 1,679 bytes (exact match with the compiled
  artifact). Two live anchors (P0.1, P0.2) with `anchoredBy` verified on
  chain — see `docs/EVIDENCE.md` and `contracts/anchor-p0{1,2}.json`.
  Previous deployment `0xc092e988…` (pre-audit source) is superseded;
  its record is in `contracts/deployment.json`.
