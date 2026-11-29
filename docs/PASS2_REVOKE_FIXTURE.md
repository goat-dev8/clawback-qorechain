# Pass-2 revoke fixture — deliberately-created risky grant (test loop 1)

Status (29 Nov 2026, ~09:40 UTC): **keys created, grant NOT yet planted —
the throwaways are unfunded.** The creation script is ready and its
rules self-check passes. What remains is one funding decision (see §3).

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
   it does NOT revoke anything.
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

## 3. What remains: funding (open decision)

The throwaways hold **0 QOR** (checked live 29 Nov 2026 ~09:40 UTC).
There is no public faucet endpoint — the dashboard faucet
(dashboard.qorechain.io/faucet) is sign-in only. Fund **BOTH**
addresses with **≥ 2 QOR each** (the stranger needs gas for pass 2's
spend-refusal check), then re-run `npm run pass2-fixture`:

- Granter: `qor1vmu9c42a0a5fsdfjpxqgvtjfml6cf5cvwhmzjm`
- Stranger: `qor1q5j6aelh2qccya3j09py2wt9w2gv26k8af3thm`

Who funds them is an operator decision this fix deliberately does NOT
make: it could be the dashboard faucet or any funded testnet account.
Funding them from the user's real wallet would be a ~4 QOR testnet
spend, not a grant of any authority — but that spend is the operator's
call, not this script's. Until funded, the script exits non-zero after
its rules self-check with the exact funding instruction (see
`data/pass2-fixture.json`, `funded: false`).

The pass-2 watcher run also needs the operator-held agent key
(`data/keys/agent.json`); the demo watcher on Render watches no owner
and cannot run this.

## 4. Expected on-chain evidence (pass 2 must collect)

- [ ] `grant-agent` tx: `MsgGrant` (test granter → agent, MsgRevoke), code 0.
- [ ] `plant-grant` tx: `MsgGrant` (test granter → stranger, SendAuthorization 10 QOR), code 0.
- [ ] Watcher decision log: stranger grant `revoke` (R-UNKNOWN, R-LARGE-LIMIT);
      agent grant `keep` (R-AGENT-GRANT).
- [ ] Revoke tx: `MsgExec{MsgRevoke}` from the agent, **code 0**, memo
      `clawback:<hash16>`; the DecisionLog entry hash matches the memo.
- [ ] `GET /cosmos/authz/v1beta1/grants/granter/qor1vmu9c42a0a5fsdfjpxqgvtjfml6cf5cvwhmzjm`
      no longer lists the stranger grant.
- [ ] Stranger spend attempt after the revoke: refused on chain
      (`authorization not found`, code 2 — same refusal shape as the
      P0.1 proof tx `59AAD1D2…` / refusal tx `CC6D939B…`).
- [ ] Real owner's install grant untouched: still listed for granter
      `qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz`, grantee the agent,
      expiry `2026-12-06T09:21:16.476Z`.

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
