# Clawback — submission prep checklist (needs the user)

Deadline: **2 Dec 2026 23:59 UTC**. Testnet only. This file is the
ready-to-run list for the three gaps that need a user decision or user
participation. Nothing here is done yet — each item says exactly what is
missing, what to do, and what evidence to collect.

## Status of what is already done (29 Nov 2026)

- [x] Core probes P0.1–P0.6 + adversarial A1–A3, fresh run all PASS
  (`docs/EVIDENCE.md`, `docs/PROBES.md`).
- [x] `DecisionLog` redeployed on Diana with the audited `anchoredBy`
  source (`0xdd957eBb73FDE0697b1fAad938b777A3dab56b90`, tx `0x13e5e15d…`,
  block 10952634, 1,679 bytes — exact bytecode match) with two live
  decision anchors (`anchoredBy` verified on chain).
- [x] Tests: Foundry 17/17 (`DecisionLog`), watcher vitest 35/35, frontend vitest 92/92, Playwright 67 passed / 3 throttled-mobile perf-gate failures (see `docs/EVIDENCE.md` §5).
- [x] Watcher/agent documented and runnable by the owner
  (`packages/watcher/README.md`).
- [ ] Outside users — see below.
- [ ] Video — see below.
- [ ] Project page — see below.

## 1. Outside users (5+ outside owners) — NOT STARTED

**What is needed:** 5+ outside owners who, on testnet, each (a) grant
their own Clawback agent a revoke-only authority
(`GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke)`, expiring), then
(b) the team plants a test grant (to a test grantee) and the agent
revokes it. Each revoke is a real tx.

**Exact steps per outside owner (send them this):**

1. Owner creates an agent key on their own machine:
   `cd packages/watcher && npm install && npx tsx src/cli.ts init`
   (key file stays on their machine, chmod 600).
2. Owner funds the agent address with testnet QOR (dashboard faucet).
3. Owner grants the agent revoke-only authority (owner signs with their
   own key): `npx tsx src/cli.ts grant-agent --owner-key <owner key file>
   --owner <their qor1...>`.
4. Owner grants a test grantee a small `SendAuthorization` (e.g. 0.1 QOR)
   — or the team plants it if the owner prefers, with the owner's
   permission.
5. Owner runs `npx tsx src/cli.ts watch --owner <their qor1...>` (or the
   team runs the watcher against their address with the agent key they
   provision — owner machine preferred).
6. The watcher flags the test grant and revokes it. Record: grant tx,
   revoke tx, and a spend-after attempt showing refusal.

**Rules (non-negotiable):** do NOT ask anyone for a mnemonic or a key.
Owners sign their own grants in their own wallet / on their own machine.
Testnet only; testnet QOR is not money.

**Evidence to collect per owner:** owner `qor1...` address, agent
address, grant tx hash, revoke tx hash, spend-after refusal tx hash (or
code + height). Add a row per owner to `docs/EVIDENCE.md` when done.

**Who finds them:** the user (fest Discord / fest session / friends with
a testnet wallet). No outside owner is recruited yet.

## 2. Video (≤ 3 minutes) — NOT STARTED

**30-second beat (must show a real refusal and a real revoke) — script:**

- 0–5 s: owner account shows two live authz grants (one `SendAuthorization`
  0.1 QOR to a legitimate address, one to an unknown grantee). Read from
  REST, on screen.
- 5–15 s: the unknown grantee submits a spend under the grant. Show it
  succeeding (testnet) — or being refused if the grant's limit was
  exhausted. Be exact about what happens in the take.
- 15–25 s: the watcher flags the new grant, the plain-English explanation
  prints, and the agent submits `MsgExec{MsgRevoke}`. The tx hash appears
  on screen.
- 25–30 s: refresh the grants list. The unknown grant is gone. The next
  spend from that grantee is refused with the authz error code.

**Rest of the video (to 3:00 max):** the scope table up front (what it can
revoke: authz + feegrant; what it cannot: EVM window, 7702 delegation,
authenticators — with the refused code-4 evidence), the threat model
(griefing not theft), and the same-block honesty note. Open with the
30-second beat. All hashes on screen must be the real ones from
`docs/EVIDENCE.md` — no invented hashes.

**What is ready for filming:** the fresh probe txs exist and can be
replayed on screen from the explorer; the watcher CLI is runnable. What
is NOT ready: no footage has been recorded; no narrator/script final
recording; no editing.

**Who films:** the user (or a teammate with a screen recorder). Needs a
live run of the 30-second beat — the grant/revoke cycle takes ~2 minutes
of block time, so film the real run, do not fake the timing.

## 3. Project page (build.qorechain.io) — NOT STARTED

**What is needed:** fill/verify the project page and link the evidence.

- Project page URL: **unconfirmed** — `https://build.qorechain.io/p/clawback`
  returned 404 on 29 Nov 2026. The page may be under a different slug or
  not published yet. The user must confirm the actual project-page URL
  and fix this line when filling the page.
- Repo: `https://github.com/goat-dev8/clawback-qorechain` (public, MIT).
- Testnet addresses to list on the page (then press **Check again**):
  owner `qor1xcex7lr7vmcretdvyh588009qmlqer7shdydfp` (live-unblock owner,
  29 Nov 2026), agent
  `qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9` (current agent; the
  previous agent `qor1rs0tn0y04uhv559rt6m8dt69a2vp8d9fpqfeug` is
  superseded — its key was lost, see `docs/AGENT.md`), plus the
  `DecisionLog` deployer EVM address
  `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48`. A tx from an address that
  is not listed does not count.
- "How it's made" field: link `docs/EVIDENCE.md` (probe hashes,
  DecisionLog address + deploy tx, anchors) and `docs/PROBES.md`
  (reproduction steps).
- README: one line pointing at `docs/EVIDENCE.md` (DecisionLog deploy +
  anchors) — add when the page is filled.
- Video: upload the ≤3-minute video and link it on the page + in the
  README.

**Who does it:** the user (the project page needs the user's fest
account / sign-in; a subagent cannot operate it).
