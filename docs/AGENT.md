# Clawback agent identity — verified live (live-unblock run, 29 Nov 2026)

The install flow ("Protect me") grants revoke-only authority to ONE
agent account. This file is the verification record for that account:
what it is, what proves it works, who holds its key, and what is
gated.

## The agent

| Field | Value |
|---|---|
| Agent address | `qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9` |
| Chain | qorechain-diana (testnet) |
| Account | native-only (no EVM twin in use); funded 2 QOR, balance 1,926,792 uqor after the live run (read live 29 Nov 2026) |
| PQC key | registered and verified: `pqcKeyStatus` registered=true, algorithmId=1 (ML-DSA-87), possessionProven=true, public key 2592 bytes; registration tx `711B6BABF18F52D9C2E06E61715FEB481BF619CDEE11B7944D83CF16E896C317`, height 10977934 |
| Core proof | **The watcher itself** detected a dangerous grant and revoked it: `MsgExec{MsgRevoke}`, tx `8EB60B6545EDD62BB38A5CC99F4EB878F5679247420205F9401DDD1AF83CCE2B`, block 10978102, code 0. Grants 3 → 2; spend-after refused ("authorization not found"). Decision anchored in the revoke memo (`clawback:03fc6f728e1f59fa`) and in DecisionLog (anchor tx `0x4d5c66f00d87a92bd9ec67f4102088db65431380b845d41664861245dd5a92a0`, block 10978331). Full run: `docs/EVIDENCE.md` §8, `contracts/anchor-live-unblock.json` |
| Live grant (live-unblock owner) | `qor1xcex7lr7vmcretdvyh588009qmlqer7shdydfp` → agent, `GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke)`, expiry `2026-12-06T16:05:28Z` (read live from `/cosmos/authz/v1beta1/grants/granter/<owner>`; the agent's `MsgRevokeAllowance` grant from the same owner expires `2026-12-06T16:05:32Z`) |

The agent has no browser and no QoreX. It signs its own
`MsgExec{MsgRevoke}` with its own hybrid ML-DSA-87 key; the chain
verifies the signature on every action. It can only revoke — never
spend, never grant, never move tokens.

**Superseded agent:** `qor1rs0tn0y04uhv559rt6m8dt69a2vp8d9fpqfeug`
(balance 2,752,950 uqor, account_number 20747) was the installed agent
until 29 Nov 2026, but its key file (`data/keys/agent.json`) was never
on disk or on Render — the live revoke was BLOCKED on the missing key.
Instead of waiting for it, a fresh identity (this page) was created and
the watcher ran live with it. The old agent's grants from the probe
owner (`qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz`, exp 2026-12-06)
lapse on their own; the install flow, the watcher config
(`AGENT_ADDRESS`) and the dashboard now point at the new agent. The
old P0.1/P0.2 proofs (redeploy probe run, txs `59AAD1D2…` /
`8DF45874…`) remain valid history for the mechanism — see
`docs/PROBES.md` and `docs/EVIDENCE.md` §3.

## Key custody — read this before running the watcher

The agent's key file lives on the operator machine at
`packages/watcher/data/keys/agent.json` (chmod 600, gitignored) and is
**never in this repo**. The watcher connects it on `scan`/`watch`
(hybrid-signed, PQC registered) and says so on stdout (`Agent
connected (hybrid-signed): <address>`). Without it, it says `No agent
key found — running in READ-ONLY mode`. The demo watcher on Render
(`render.yaml`) has no agent key by design and watches no owner
(`CLAWBACK_OWNER` is empty).

To make the agent actually watch an owner:

```bash
cd packages/watcher
# 1. Create (or place) the agent key file, chmod 600:
npx tsx src/cli.ts init            # creates data/keys/agent.json
# 2. Fund the agent address with testnet QOR (it pays its own gas).
# 3. Watch the owner:
npx tsx src/cli.ts watch --owner <qor1...>
```

Live run (29 Nov 2026): the owner in step 3 was the test owner
`qor1xcex7lr7vmcretdvyh588009qmlqer7shdydfp` (Lockstep member2,
faucet-origin test funds) and the watcher revoked a planted dangerous
grant on its first live pass — see `docs/EVIDENCE.md` §8.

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
  `MsgRevokeAllowance`, expiry `2026-12-06T03:03:36Z`). That was the
  superseded agent (`qor1rs0tn0y04uhv559rt6m8dt69a2vp8d9fpqfeug`); the
  install flow itself is unchanged and now grants the current agent
  (`qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9`). The install flow is
  defensive (a refusal is a human message, the dashboard keeps working)
  and labelled LIVE with the live grant expiry. The
  `MsgExec{MsgRevoke}` itself is proven on chain — most recently by the
  watcher itself (live-unblock run, tx `8EB60B65…`, height 10978102).

## The agent's own grant is pre-allow-listed (C-1)

The rules engine exempts the agent's own install grant from revoke
verdicts — in the watcher (`R-AGENT-GRANT`, `packages/watcher/src/rules.ts`)
and on the dashboard (`agent-own-grant`, `apps/web/src/lib/rules.ts`).
The exemption is narrow: grantee must be the agent AND the message
must be one of the agent's own authority types — `MsgRevoke` or
`MsgRevokeAllowance`. The agent holds TWO such grants live from the
live-unblock owner qor1xcex7… (MsgRevoke, exp 2026-12-06T16:05:28Z;
MsgRevokeAllowance, exp 2026-12-06T16:05:32Z) and both are exempt: the authz grants endpoint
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
for it, and Pause is the deliberate way to remove it. (Live-unblock
run, 29 Nov 2026: the current agent's own two grants from the test
owner — MsgRevoke exp 2026-12-06T16:05:28Z, MsgRevokeAllowance exp
2026-12-06T16:05:32Z — were both kept by this exemption on the
watcher's live pass; the superseded agent's grants, exp
2026-12-06T09:21:16Z / 2026-12-06T03:03:36Z, were the ones in the
original C-1 finding.)

## Feegrant — LIVE in the watcher (W-1, 29 Nov 2026)

Probe D PASSED 29 Nov 2026 morning: feegrant grant tx
`084B728BD31A86C6E4185F75C4BD3E1A986BBA5252D8AF22FC5D4E5D332B66C8`
(height 10957482, code 0, `set_feegrant`, 1-QOR BasicAllowance) and
revoke tx
`A65CFF0AD6F2483370663C98DE1D3F0A54C7E4EE0B1DBFEEDEB3A3202FEADEA6`
(height 10957486, code 0, `revoke_feegrant`) — both from QoreX in
the browser, both read live from the chain. The code re-enablement
landed the same evening (W-1): the watcher now submits feegrant
revokes itself when the rules say revoke — it revoked a stranger's
10-QOR allowance live (`C184A33E…`, height 10986637, code 0,
`revoke_feegrant` event), rules `R-UNKNOWN` + `R-LARGE-LIMIT` +
`R-FEEGRANT-LARGE`. An allow-listed grantee's allowance still goes to
human review, never auto-revoke. The dashboard copy now matches the
live feature — commits `5877327` (dashboard) and `9489682`/`698998d`
(landing) rewrote the old "On hold" wording; the rules mirror returns
`revoke` for unknown-grantee feegrants, proven live by `C184A33E…`
(height 10986637, code 0). Full run:
`docs/EVIDENCE.md` §4 addendum.

- The install grants `MsgRevoke` ONLY by default — an owner must
  additionally grant `GenericAuthorization(MsgRevokeAllowance)` for
  the watcher to revoke their allowances (the W-1 owner did so in
  `C599DCA9…`, height 10986567, code 0).

P0.2 proved the agent-side `MsgExec{MsgRevokeAllowance}` twice via the
SDK — first run (tx `FCC04761D05B8DFA7179EC603FD343511F9956C90A70743CCE771D70630E79C2`,
height 10945923) and redeploy run (tx
`8DF458747DE27779D66BF71FC69FF51DB2E3DB0F3A91238BF2FB05954E3BFC6D`,
height 10952704) — and probe D then proved the QoreX install flow
for feegrants (grant `084B728B…`, revoke `A65CFF0A…`, 29 Nov 2026).
The feature IS live since W-1: `agentRevokeFeegrant` and the
rules/watch gates were restored the same evening (29 Nov 2026), and
the watcher proved it live by revoking a stranger's 10-QOR allowance
(`C184A33E…`, height 10986637, code 0; post-revoke spend refused,
code 38).

## Live lab stranger (TEAM)

The lab grants a TEAM-held throwaway address,
`qor1lwde06upms3923ldzcurtt5ex2xujg6kcpl55l` — not the probe run's
unknown grantee (`qor1xstz3…`, whose grant was already revoked in the
probe run) — a capped
SendAuthorization (0.05 QOR) so the watcher can revoke it in front
of the owner. That address is funded and held by the TEAM (throwaway
key, operator-held) and is labelled TEAM everywhere it appears — it
is never presented as a real attacker. Runbook: `docs/LAB.md`.
