# Live lab runbook — operator side (Part B, 29 Nov 2026)

The dashboard's live lab (`/app`, "Live lab" section) runs five
steps. Steps 1–2 happen in the owner's browser (QoreX); steps 3–4
happen on chain; step 5 is a TEAM action verified on chain. This file
is the operator runbook for making all five pass live.

## Prereqs

1. **An owner with testnet QOR** and QoreX on Diana testnet.
2. **The agent installed for that owner** — dashboard "Protect me"
   (Pattern B, verified live 29 Nov 2026 — the current agent's live
   install grant from the live-unblock owner expires
   2026-12-06T16:05:28Z), or
   `clawback grant-agent --owner-key <owner key file> --owner <owner>`.
3. **A watcher actually watching that owner with the agent key**
   (see `docs/AGENT.md` — key custody). Without this, the lab
   correctly reports "no revoke happened" instead of faking one:
   ```bash
   cd packages/watcher
   CLAWBACK_OWNER=<owner> CLAWBACK_AGENT_KEY=data/keys/agent.json \
     npx tsx src/cli.ts watch --owner <owner>
   ```
   Expect `Agent connected (hybrid-signed):
   qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9` on stdout. The demo
   watcher on Render watches no owner — it cannot run the lab.
4. **The TEAM stranger key** (operator-held throwaway for
   `qor1lwde06upms3923ldzcurtt5ex2xujg6kcpl55l`, funded) for step 5.

## The five steps

1. **Create a risky test grant** — owner clicks "Create a risky test
   grant" in the lab. QoreX signs `MsgGrant` of `SendAuthorization`
   (limit 0.05 QOR, 7-day expiry) to the TEAM stranger. The page
   shows the grant tx hash + height. (LIVE: the MsgGrant-from-a-page
   mechanism was proven by the install, verified 29 Nov 2026.)
2. **Watcher detects it** — within one poll (15 s local, 30 s demo)
   the watcher reads the new grant and the rules flag it
   (`unknown-grantee`, `send-to-unknown`). The page polls the live
   grants list until the grant appears.
3. **Agent revokes it** — the agent broadcasts
   `MsgExec{MsgRevoke}`; the page polls until the grant disappears
   from the live list, then finds the revoke tx via CometBFT
   `tx_search` (`message.sender='<agent>'`) and shows "Revoked" +
   the rules reason + the tx hash + the memo (`clawback:<hash16>`,
   the decision-log hash anchored on chain). The page waits up to
   2 minutes.
4. **Grant is gone** — the live grants list no longer contains the
   stranger grant (the page verified this by polling, not by
   assertion).
5. **TEAM: the stranger tries to use it** — the team spends 0.01 QOR
   under the (now revoked) grant from the stranger key, e.g. with
   the watcher's E2E helper (`clawback e2e` step 6 does exactly
   this) or by hand. The chain must refuse with
   `authorization not found` (code 2 — verified live on tx
   `CC6D939B8401958D676E63FC61B6A602CF870E4319AB09F389B7A7272D24045C`,
   height 10952715, redeploy probe run). Paste that attempt's tx hash into the lab's
   step 3 field; the page reads the tx and shows "Refused on chain".

## If the lab reports "no revoke happened"

- Check the watcher is running, watching THIS owner, with the agent
  key connected (not READ-ONLY mode).
- Check the agent's grant is still live for this owner (expiry 7
  days) — re-install if it lapsed.
- Check the test grant is actually in the live grants list (the lab
  polls it; if it never appears, the grant tx may still be
  propagating or the owner address differs).
- The test grant stays live until revoked: remove it yourself from
  QoreX (`MsgRevoke` of the stranger's `MsgSend` grant) and retry
  once the watcher is running.

## What the lab never does

- It never presents a step as live without a tx hash (or a TEAM tag
  for the team-played step).
- It never claims the demo watcher is watching — the page says
  plainly that the demo watcher watches no owner.
- The stranger is never presented as a real attacker: it is the
  TEAM's own throwaway, labelled TEAM in every step.

## Pass-2 revoke fixture (separate from this lab)

Test loop 1 pass 2 revokes a deliberately-created risky grant that
uses ONLY throwaway accounts — never the real owner's wallet as
granter. Runbook + exact grant: `docs/PASS2_REVOKE_FIXTURE.md`
(script `packages/watcher/src/pass2fixture.ts`, `npm run
pass2-fixture`). The fixture was funded 29 Nov 2026 ~09:53 UTC and both
grants are planted live — `grant-agent` tx `994916C0…` (height 10962745,
code 0) and `plant-grant` tx `965F6B5C…` (height 10962748, code 0).
Live-checked 29 Nov 19:26 UTC (block 10986185): granter holds 1.364533
QOR, stranger holds 2.0 QOR, and both grants are listed live. Full
record: `docs/PASS2_REVOKE_FIXTURE.md` §3 and
`packages/watcher/data/pass2-fixture.json`.
