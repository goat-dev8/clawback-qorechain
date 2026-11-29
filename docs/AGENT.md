# Clawback agent identity — verified live (Part B, 29 Nov 2026)

The install flow ("Protect me") grants revoke-only authority to ONE
agent account. This file is the verification record for that account:
what it is, what proves it works, who holds its key, and what is
gated.

## The agent

| Field | Value |
|---|---|
| Agent address | `qor1rs0tn0y04uhv559rt6m8dt69a2vp8d9fpqfeug` |
| Chain | qorechain-diana (testnet) |
| Account | exists, account_number 20747, sequence 7 (read live 29 Nov 2026, ~05:20 UTC) |
| Balance | 2,752,950 uqor (~2.75 QOR) |
| PQC key | registered and verified (probe run 29 Nov 00:44 UTC: `agent-pqc-register` alreadyRegistered=true, keyVerified=true) |
| Core proof | P0.1 `MsgExec{MsgRevoke}`, tx `59AAD1D21A3EBE977E1B2A04577C18C648F56A3A29BA68A43F2BC2FC26038941`, block 10952700, code 0 (redeploy probe run 29 Nov 2026; fresh throwaway agent — same mechanism this agent uses) |
| Live grant (probe owner) | `qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz` → agent, `GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke)`, expiry `2026-12-06T09:21:16.476Z` (read live from `/cosmos/authz/v1beta1/grants/granter/<owner>`, re-verified 29 Nov 2026; the agent's `MsgRevokeAllowance` grant from the same owner expires `2026-12-06T03:03:36Z`) |

The agent has no browser and no QoreX. It signs its own
`MsgExec{MsgRevoke}` with its own hybrid ML-DSA-87 key; the chain
verifies the signature on every action. It can only revoke — never
spend, never grant, never move tokens.

## Key custody — read this before running the watcher

The agent's key file is held by the operator and is **never in this
repo**: no `packages/watcher/data/keys/agent.json` exists, and the
only key files in the repo are the gitignored E2E throwaways. That
means the watcher, as checked out, runs **read-only**: it prints
decisions and submits nothing.

To make the agent actually watch an owner:

```bash
cd packages/watcher
# 1. Create (or place) the agent key file, chmod 600:
npx tsx src/cli.ts init            # creates data/keys/agent.json
# 2. Fund the agent address with testnet QOR (it pays its own gas).
# 3. Watch the owner:
npx tsx src/cli.ts watch --owner <qor1...>
```

`clawback watch` connects the key file when it exists (hybrid-signed,
PQC registered) and says so on stdout (`Agent connected
(hybrid-signed): <address>`). Without it, it says `No agent key
found — running in READ-ONLY mode`. The demo watcher on Render
(`render.yaml`) has no agent key by design and watches no owner
(`CLAWBACK_OWNER` is empty).

## Install / uninstall (owner side, via QoreX — Pattern B)

- **Install ("Protect me"):** the owner signs `MsgGrant` of
  `GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke)` to the agent
  address above, 7-day expiry, in QoreX (`signAndBroadcast`). The
  dashboard shows the grant text, what the agent can and cannot do,
  the tx hash, the QoreX `shield` state, and a live re-read proving
  the grant is on chain.
- **Uninstall (Pause):** the owner signs `MsgRevoke` of the agent's
  own grant in QoreX. Same flow, same sheet, agent address prefilled.
- **VERIFIED LIVE 29 Nov 2026 (probe C passed):** `MsgGrant` from a page via
  QoreX was signed in the browser and the agent's grant read back on chain
  (`GenericAuthorization(MsgRevoke)`, expiry `2026-12-06T09:21:16.476Z`;
  `MsgRevokeAllowance`, expiry `2026-12-06T03:03:36Z`). The install flow is
  defensive (a refusal is a human message, the dashboard keeps working)
  and labelled LIVE with the live grant expiry. The
  `MsgExec{MsgRevoke}` itself is proven on chain (P0.1 above).

## The agent's own grant is pre-allow-listed (C-1)

The rules engine exempts the agent's own install grant from revoke
verdicts — in the watcher (`R-AGENT-GRANT`, `packages/watcher/src/rules.ts`)
and on the dashboard (`agent-own-grant`, `apps/web/src/lib/rules.ts`).
The exemption is narrow: grantee must be the agent AND the message
must be one of the agent's own authority types — `MsgRevoke` or
`MsgRevokeAllowance`. The agent holds TWO such grants live from the
owner (MsgRevoke, exp 2026-12-06T09:21:16Z; MsgRevokeAllowance, exp
2026-12-06T03:03:36Z) and both are exempt: the authz grants endpoint
returns the second one as an authz row, so without it the watcher
would submit `MsgExec{MsgRevoke}` against its own feegrant authority.
A grant to the agent for anything else (e.g. `MsgSend`) is judged
like any other grant. Expiry still beats the exemption: an expired
agent grant revokes as cleanup, and an AI flag still escalates it to
human review.

Why: real-wallet test loop 1 (29 Nov 2026) found the dashboard showing
the agent's own live install grant as "Verdict: Revoke —
unknown-grantee", because no allow-list was set. An agent following
its own verdicts would have revoked its own authorisation. The
dashboard now reads "Verdict: Keep — the agent's own install grant"
for it, and Pause is the deliberate way to remove it.

## Feegrant — SUSPENDED

The feegrant grant/revoke path is UNKNOWN until probe D passes
(`probes/day1-probe.html`, NOT RUN). Nothing in Clawback builds on
it while suspended:

- The install grants `MsgRevoke` ONLY — never `MsgRevokeAllowance`.
- The watcher reads allowances read-only; its rules return `review`
  with `R-FEEGRANT-SUSPENDED` for every feegrant, the watch loop has
  a guard that never submits a feegrant revoke, and
  `agentRevokeFeegrant` fails closed (throws).
- The dashboard shows feegrants read-only, verdict "On hold".

P0.2 proved the agent-side `MsgExec{MsgRevokeAllowance}` twice via the
SDK — first run (tx `FCC04761D05B8DFA7179EC603FD343511F9956C90A70743CCE771D70630E79C2`,
height 10945923) and redeploy run (tx
`8DF458747DE27779D66BF71FC69FF51DB2E3DB0F3A91238BF2FB05954E3BFC6D`,
height 10952704) — but the QoreX install flow for feegrants (probe D)
is still NOT RUN, so that is a historical proof, not a live feature.
Re-enable by restoring `agentRevokeFeegrant` and the rules/watch
gates once probe D passes.

## Live lab stranger (TEAM)

The lab grants the probe run's unknown grantee,
`qor1lwde06upms3923ldzcurtt5ex2xujg6kcpl55l`, a capped
SendAuthorization (0.05 QOR) so the watcher can revoke it in front
of the owner. That address is funded and held by the TEAM (throwaway
key, operator-held) and is labelled TEAM everywhere it appears — it
is never presented as a real attacker. Runbook: `docs/LAB.md`.
