# Pass-2 revoke fixture — deliberately-created risky grant (test loop 1)

Status (29 Nov 2026, 19:26 UTC, block 10986185): **FUNDED — both grants
planted live.** `grant-agent` tx `994916C030D0552EBE857624D8DE6FEA9B872CEB4FD916BC1D5A4A5185C55388`
(height 10962745, code 0) and `plant-grant` tx `965F6B5C3A73A01CE026D48B8D566279DDF9DA37D7A78B649F96ABF8DADD8064`
(height 10962748, code 0), both from the 29 Nov ~09:53 UTC run
(`packages/watcher/data/pass2-fixture.json`, `funded: true`). The
fixture's `verify-grants-live` step read the stranger grant as
not-yet-live at 09:53 (propagation lag); re-checked live 19:26 UTC,
BOTH grants are listed (see §3). What remains is the pass-2 watcher
run (§2 step 2) — it needs the operator-held agent key.

## 1. The fixture (exact grant)

| Role | Address | Notes |
|---|---|---|
| Test granter (throwaway, fresh) | `qor1vmu9c42a0a5fsdfjpxqgvtjfml6cf5cvwhmzjm` | Created by `npm run pass2-fixture` 29 Nov 2026. Key in `packages/watcher/data/pass2-fixture-keys.json` (chmod 600, gitignored) — never committed, never printed. |
| Test stranger (throwaway, fresh) | `qor1q5j6aelh2qccya3j09py2wt9w2gv26k8af3thm` | Same key file. Receives the risky grant; later attempts the spend that must be refused. |
| Agent (real, production) | `qor1rs0tn0y04uhv559rt6m8dt69a2vp8d9fpqfeug` | The same agent installed for the real owner. The fixture grants it revoke-only authority from the TEST granter, so the watcher can revoke the stranger grant. |

Grants the script plants (once funded), both 7-day expiry:

1. **Agent install (test granter → agent):**
   `MsgGrant{ GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke) }`,
   granter `qor1vmu9…`, grantee `qor1rs0t…`, 7-day expiry.
2. **Risky grant (test granter → stranger):**
   `MsgGrant{ SendAuthorization, spend limit 10 QOR (10,000,000 uqor) }`,
   granter `qor1vmu9…`, grantee `qor1q5j6…`, 7-day expiry. Broad on
   purpose: the watcher trips **R-UNKNOWN + R-LARGE-LIMIT** on it (its
   limit threshold is 1 QOR) and the dashboard trips **unknown-grantee +
   send-to-unknown** on it. The agent's own grant trips **R-AGENT-GRANT
   → keep** (C-1 fix) in the same scan — the fixture proves both
   verdicts at once.

What this fixture is NOT: the user's real wallet (`qor1h8zf7…`) is never
the granter of anything here, and the agent's own install grant from the
real owner (expiry 2026-12-06T09:21:16Z) is only READ by the script to
confirm it is untouched — never written. The existing live-lab stranger
(`qor1lwde…`) is not used; this fixture is fully separate.

## 2. How pass 2 triggers the revoke

1. Fund the throwaways (see §3), then plant the fixture:
   ```bash
   cd packages/watcher
   npm run pass2-fixture
   ```
   Expect: `grant-agent` tx code 0, `plant-grant` tx code 0,
   `verify-grants-live` ok, `real-owner-untouched` ok. Tx hashes and
   heights land in `data/pass2-fixture.json`. The script stops there —
   it does NOT revoke anything. Recorded 29 Nov ~09:53 UTC run:
   `grant-agent` and `plant-grant` both code 0; `verify-grants-live`
   read the stranger grant as not-yet-live (propagation lag — confirmed
   live on re-check, §3); `real-owner-untouched` ok.
2. Start the watcher with the operator-held agent key, watching the
   TEST granter (not the real owner):
   ```bash
   cd packages/watcher
   CLAWBACK_OWNER=qor1vmu9c42a0a5fsdfjpxqgvtjfml6cf5cvwhmzjm CLAWBACK_AGENT_KEY=data/keys/agent.json \
     npx tsx src/cli.ts watch --owner qor1vmu9c42a0a5fsdfjpxqgvtjfml6cf5cvwhmzjm
   ```
   Within one poll the watcher flags the stranger grant and the agent
   submits `MsgExec{MsgRevoke}` (memo `clawback:<hash16>`, the
   decision-log hash). The dashboard `/app` lookup for the test
   granter shows the stranger grant as **Verdict: Revoke** before the
   revoke and gone from the list after it; the agent's own grant shows
   **Verdict: Keep — the agent's own install grant**.
3. Verify the spend refusal (TEAM step, stranger key, operator-held):
   the stranger attempts a 0.01 QOR `MsgExec{MsgSend}` under the revoked
   grant (the watcher's `clawback e2e` step 6 does exactly this shape).
   Paste the attempt's tx hash into the dashboard lab's step-3 field;
   the page reads the chain's verdict.

## 3. Funding — DONE 29 Nov 2026

The throwaways were funded before the 29 Nov ~09:53 UTC fixture run
(who funded them is not recorded in the fixture — do not claim a
funder). Live balances, checked 29 Nov 19:26 UTC (block 10986185):

- Granter `qor1vmu9c42a0a5fsdfjpxqgvtjfml6cf5cvwhmzjm`: **1,364,533 uqor
  (1.364533 QOR)** — below the original ≥ 2 QOR target after paying
  gas for the two `MsgGrant` txs, still funded.
- Stranger `qor1q5j6aelh2qccya3j09py2wt9w2gv26k8af3thm`: **2,000,000 uqor
  (2.0 QOR)**.

Both grants are listed live for the test granter:

- Agent: `GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke)`,
  grantee `qor1rs0t…`, expiry `2026-12-06T09:53:38Z`.
- Stranger: `SendAuthorization`, spend limit 10 QOR (10,000,000 uqor),
  grantee `qor1q5j6…`, expiry `2026-12-06T09:53:43Z`.

There is no public faucet endpoint — the dashboard faucet
(dashboard.qorechain.io/faucet) is sign-in only. If the throwaways ever
need topping up, fund BOTH addresses with ≥ 2 QOR each (the stranger
needs gas for pass 2's spend-refusal check), then re-run
`npm run pass2-fixture`:

- Granter: `qor1vmu9c42a0a5fsdfjpxqgvtjfml6cf5cvwhmzjm`
- Stranger: `qor1q5j6aelh2qccya3j09py2wt9w2gv26k8af3thm`

Funding them from the user's real wallet would be a ~4 QOR testnet
spend, not a grant of any authority — but that spend is the operator's
call, not this script's. (History: before funding, the script exited
non-zero after its rules self-check with the funding instruction and
`data/pass2-fixture.json` recorded `funded: false`; the 09:53 UTC run
recorded `funded: true`.)

The pass-2 watcher run also needs the operator-held agent key
(`data/keys/agent.json`); the demo watcher on Render watches no owner
and cannot run this.

## 4. Expected on-chain evidence (pass 2 must collect)

- [x] `grant-agent` tx: `MsgGrant` (test granter → agent, MsgRevoke), code 0.
      `994916C030D0552EBE857624D8DE6FEA9B872CEB4FD916BC1D5A4A5185C55388`,
      height 10962745 (29 Nov ~09:53 UTC).
- [x] `plant-grant` tx: `MsgGrant` (test granter → stranger, SendAuthorization 10 QOR), code 0.
      `965F6B5C3A73A01CE026D48B8D566279DDF9DA37D7A78B649F96ABF8DADD8064`,
      height 10962748 (29 Nov ~09:53 UTC).
- [ ] Watcher decision log: stranger grant `revoke` (R-UNKNOWN, R-LARGE-LIMIT);
      agent grant `keep` (R-AGENT-GRANT).
- [ ] Revoke tx: `MsgExec{MsgRevoke}` from the agent, **code 0**, memo
      `clawback:<hash16>`; the DecisionLog entry hash matches the memo.
- [ ] `GET /cosmos/authz/v1beta1/grants/granter/qor1vmu9c42a0a5fsdfjpxqgvtjfml6cf5cvwhmzjm`
      no longer lists the stranger grant.
- [ ] Stranger spend attempt after the revoke: refused on chain
      (`authorization not found`, code 2 — same refusal shape as the
      P0.1 proof tx `59AAD1D2…` / refusal tx `CC6D939B…`).
- [x] Real owner's install grant untouched: still listed for granter
      `qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz`, grantee the agent,
      expiry `2026-12-06T09:21:16.476Z` — confirmed live 29 Nov 19:26 UTC
      (block 10986185); the fixture's 09:53 run also verified it.

## 5. Files

- `packages/watcher/src/pass2fixture.ts` — creation script
  (`npm run pass2-fixture`).
- `packages/watcher/data/pass2-fixture.json` — public report (addresses
  + tx hashes + pass-2 steps; committed, updated on each run).
- `packages/watcher/data/pass2-fixture-keys.json` — SECRET key file
  (chmod 600, gitignored). Never commit, never print, never paste.
- `packages/watcher/src/rules.ts` (R-AGENT-GRANT) and
  `apps/web/src/lib/rules.ts` (`agent-own-grant`) — the C-1 exemption
  this fixture exercises.
