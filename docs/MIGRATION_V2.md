# DecisionLogV2 migration package (APPLIED on this branch, 30 Nov 2026)

**Status:** applied on branch `decisionlog-v2` — the watcher, the
config, the frontend and `verify-readme` now point at v2, and the
watcher itself anchored nonce 3 live (tx `0xabc56f84…`, block
11019584). The v1 contract (`0xdd957eBb73FDE0697b1fAad938b777A3dab56b90`)
stays live as history. Merge into main is the coordinator's call,
after a fresh independent re-judge.

**Branch:** `decisionlog-v2` (this work). **New contract address:**
_TBD — filled by the browser deploy run into
`contracts/deployment-v2.json`._

## 1. What changes (and what does NOT)

| File | Change | Touched here? |
|---|---|---|
| `packages/watcher/src/config.ts` | `DECISION_LOG_DEFAULT`: v1 → v2 address | **YES — applied 30 Nov 2026** |
| `packages/watcher/src/evmAnchor.ts` | `anchor()` calldata: new 8-arg PQ-gated call + signature plumbing (see §2) | **YES — applied 30 Nov 2026** |
| `apps/web/src/lib/*` (config/data) | DecisionLog address + new reads (`anchorStatus`, `reputation`, `challengeDeadline`) | **YES — applied 30 Nov 2026** |
| `scripts/verify-readme.mjs` | v2 proofs (deploy tx, anchor txs, challenge txs, settle tx) | **YES — applied 30 Nov 2026** |
| `contracts/DecisionLog.sol` (v1) | untouched, stays live as history | — |
| Everything in this package | new files only (`DecisionLogV2.sol`, tests, scripts, docs) | YES — on this branch |

## 2. Watcher changes (evmAnchor.ts) — the only logic change

Today the watcher anchors with the agent's EVM key through the agent's
scoped window (`anchorDecision()`). With v2 the anchor is PQ-gated but
**relayer-submittable**, so the watcher no longer needs the agent's EVM
window for anchoring at all:

1. **Sign locally, don't send from the agent.** After the watcher
   computes a decision entry, build the canonical message exactly as
   `DecisionLogV2.decisionMessage()` does (JS builder:
   `scripts/v2-sign.mjs` `decisionMessage()` — copy it, don't
   re-derive it), and sign `PREFIX + canonical` with the agent's
   canonical PQC keypair:
   ```ts
   import { derivePqcCanonical, pqcSign } from "@qorechain/sdk";
   const pqcKeypair = derivePqcCanonical(agentAddress, key.mnemonic);
   const sig = pqcSign(pqcKeypair.secretKey, Buffer.from(PREFIX + canonical));
   ```
   (Same keypair the hybrid signer already uses; no QoreX round-trip,
   no new key material. The mnemonic never leaves the key file.)
2. **Nonce from chain.** Read `agentNonce(agent)` from v2 before
   signing — anchors must land in nonce order. If the read fails or
   the anchor reverts `BadNonce`, re-read and re-sign; never guess.
3. **Submit from whoever has a window.** Call `anchor(agent,
   decisionHash, owner, grantee, msgTypeUrl, decision, nonce,
   signature)` — from the operator's window (the deployer/operator
   already holds one) or the agent's window scoped to v2. `anchoredBy`
   is the agent either way.
4. **Pre-check first.** Call `verifyAnchor(...)` (eth_call, free)
   before sending; only send when it returns `(true, true, true)`.
5. **Keep the v1 reads.** `anchored()` / `anchoredBy()` keep their
   names and meaning on v2, so the existing read-back checks work
   unchanged. Add `anchorStatus()` to the proof log (1 LIVE / 2
   CHALLENGED / 3 SETTLED) and `reputation(agent)` to the dashboard.

## 3. Config change (one line, at switch)

```ts
// packages/watcher/src/config.ts
export const DECISION_LOG_DEFAULT = "<V2_ADDRESS>"; // was 0xdd957eBb73FDE0697b1fAad938b777A3dab56b90
```

plus the frontend's DecisionLog address constant (same value) and a
`verify-readme.mjs` update to assert the v2 proofs instead of the v1
ones. Nothing else in config changes: the agent address, owner,
grants, and windows are all the same.

## 4. Switch checklist (coordinator)

- [x] v2 deployed + byte-identical (16,492 bytes, sha256 `351166f4…`)
- [x] Live tests green: anchor-good, anchor-bad (revert receipt),
      owner-veto challenge (rep 100→90), contradiction challenge
      (rep 90→80), settle (rep 80→81) — all tx hashes recorded in
      `contracts/deployment-v2.json` + README evidence
- [x] `contracts/deployment-v2.json` filled with the real address
- [x] Apply §2 + §3, run watcher vitest + `forge test` + `verify-readme`
      (watcher vitest 90/90, forge 61/61, verify-readme 126/126 — all
      green 30 Nov 2026), plus the watcher itself anchored nonce 3
      live on v2 (tx `0xabc56f84…`, block 11019584, status LIVE)
- [ ] Redeploy the site; verify the live bundle + proof log show v2
      (Vercel auto-deploys on push — verify the preview/production
      bundle after the merge)
- [ ] Grants: v2 needs NO new grants (the contract holds no funds
      and grants no permissions). The agent's existing revoke grants
      (expiry 2026-12-07T06:49:08Z) are unaffected — re-grant separately
      before expiry regardless of this migration.
- [ ] Hosted watcher (Render, D5): redeploy with the merged code
      after the merge — it still runs main/v1 (fresh v1 window at
      height 11019589) until redeployed.

## 5. Rollback

v1 is untouched and its anchors remain valid history. Rolling back is
the one-line config change in reverse (§3) + redeploy. No state
migrates: v2 anchors are new entries (nonces start at 0 on v2); the
watcher must re-read `agentNonce` from whichever contract is active.
