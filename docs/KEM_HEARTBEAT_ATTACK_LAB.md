# Clawback — KEM sealing + heartbeat + Public Attack Lab

**Status: IN PROGRESS (30 Nov 2026).** Code is written, tested, committed and
pushed (`d6c0000` watcher, `346c01b` web). The live chain proofs in §4–§6 are
filled in as they land; anything marked **TBD** has not happened yet and is
not claimed.

No competitor is named anywhere in this document, in the code, or in any
commit. The work answers a track gap: the field's strongest entries show an
on-chain heartbeat and a live attack lab; Clawback had neither.

## 1. The granter KEM problem (honest blocker)

**Granter (deployer) KEM key: `found:false`.** Verified live twice via
`GET /qorechain/pqc/v1/kem/qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz`
(30 Nov 2026 ~09:47 EET and again 08:13 UTC) and via the SDK's
`fetchKemKey`. The granter has NO registered ML-KEM-1024 key, so sealing a
decision *to the granter* is impossible until one is registered.

**Registration has no authorized path available to this agent.** First-hand
evidence (29 Nov 2026, `~/workspace/qorechain-friend/first-place/kem-local-signer-prep-2026-11-30.md`):
QoreX refuses `MsgRegisterKEMKey` from any website ("managed by the wallet
itself, not by a website") and QoreX v0.4.5 has no KEM/QoreSeal screen.
Signing with the deployer key locally would need the env seed, which is
forbidden. The exact missing step is therefore reported, not worked around:
**the granter's KEM key must be registered from QoreX's own screen (or a
future QoreX version that exposes one).** A re-probe of the QoreX KEM screen
is folded into the next browser session if the lock allows.

**Design decision (documented, not hidden): sealing recipient = the agent
itself** (default; `CLAWBACK_SEAL_RECIPIENT` flips it to the granter with no
code change once the granter registers). The watcher holds the agent
mnemonic, derives the canonical mnemonic seal key (`deriveSealKeys`),
registers it via `MsgRegisterKEMKey` from the agent account, and verifies it
back from the registry. Sealing to the agent proves the mechanism end to end
but adds no confidentiality against the agent; the confidentiality gain lands
when the recipient flips to the granter. Seal mode is `mlkem` (the chain
registry publishes only the ML-KEM-1024 pubkey, 1,568 bytes; no X25519 key
is on chain). Purpose `clawback-decision`, chainId `qorechain-diana`.

**Agent KEM key: `found:false`** (last checked 30 Nov 2026 08:13 UTC).
The agent's ML-DSA-87 PQC key IS registered (algorithmId 1, possessionProven
true) — the KEM prerequisite is met. Registration has not landed yet:
four `seal-status` attempts failed on insufficient funds (agent 8,219 uqor)
and sequence races with the hosted watcher's sweep. It lands as soon as the
agent is funded (see §7).

## 2. Heartbeat

**Interval: 1,200 blocks (~29 min), fixed constant** — `HEARTBEAT_INTERVAL_BLOCKS`
in `packages/watcher/src/heartbeat.ts`. Diana block time measured 30 Nov 2026
~1.45 s/block (143 blocks in 207 s). 1,200 blocks also equals one agent EVM
window lifetime. First heartbeat fires on the first pass after (re)start
(`lastHeartbeatHeight == 0`); the height advances on attempt (success or
not), so a failed anchor never retries every pass. Rule `HB-1`, message type
`clawback.v1/Heartbeat`.

**Hosted watcher note.** The hosted watcher (Render worker `clawback-watcher`,
`d6c0000` code, live since 30 Nov 2026 ~08:00 UTC) runs this heartbeat code.
Its first heartbeat attempt apparently predates the EVM window-open that the
revoke anchors needed (inference — the hosted watcher's own log is not
visible from here), so **no heartbeat anchor exists on chain yet** (verified via
`eth_getLogs` for `DecisionAnchored` — 11 events since block 11017000, all
revoke decisions, all by the agent `0x7a695023…`, none with msg
`clawback.v1/Heartbeat`). The next hosted heartbeat is due ~1,200 blocks
after its start. The first heartbeat anchor in §5 is whichever lands first —
hosted or local — and is labelled as such.

## 3. Public Attack Lab — design

Route **`/lab`** (lazy chunk `AttackLab-*.js`), live site
`https://clawback-v4.vercel.app/lab` once the current deploy lands
(the deployed bundles as of 30 Nov 2026 08:10 UTC do not contain the route
yet; the build does — `dist/assets/index-*.js` contains `/lab` and
`AttackLab`).

The deal, stated on the page itself: the visitor connects their own QoreX
wallet, installs the agent (revoke-only), plants a real 0.05 QOR
SendAuthorization to the TEAM stranger
`qor16vsrv28l7ysj9py6q3mumacavz0lqecp339qhg`, and watches the agent revoke
it — with the stranger's spend-before (code 0) and spend-after (code 2,
"authorization not found") shown with tx hashes and the raw logs decoded
literally. The spends are executed by the watcher (`labSpend.ts`), not by
the page: a spend is signed by the grantee, and the stranger key never
ships in a web page. The page finds the two spend txs live via CometBFT
`tx_search` (`message.sender = stranger`) and decodes them
(`lib/attackLab.ts`, 11/11 unit tests). A paste-a-hash fallback
(`verifySpendRefusal`) covers the case where the search misses one.

Honesty rules: LIVE means read from the chain on the visit; RECORDED means
it ran on the date shown and the hashes are re-read live. If no revoke lands
in 2 minutes the page says "not-revoked" instead of faking one. The probe
moves 1,000 uqor (0.001 QOR) from the visitor's account to the stranger
while the grant is live — the page says so before anything is planted.
The stranger is TEAM-played and labelled so everywhere.

The watcher discovers owners via `GET /cosmos/authz/v1beta1/grants/grantee/{agent}` —
anyone who installs the agent is discovered and watched from the next pass.
Verified live 30 Nov 2026: the endpoint returns the deployer's 2 grants +
the §8b owner's MsgRevoke grant.

Local vite gap fixed: `vite.config.ts` now proxies `/api/qore-rpc/` to the
CometBFT RPC (production already rewrites it); without this the lab's
`tx_search` fails in local dev.

## 4. Live proofs — KEM sealing

**TBD — not live yet.** To fill in: agent KEM registration tx + height +
fee; `fetchKemKey` `found:true` + algorithm `mlkem1024`; first sealed
decision (decision id, sealed envelope ciphertext prefix, `seal-verify`
output showing field-for-field round-trip).

## 5. Live proofs — heartbeat

**TBD — no heartbeat anchor on chain yet** (verified 30 Nov 2026 08:15 UTC:
0 heartbeat anchors in `DecisionAnchored` events since block 11017000).
To fill in: first heartbeat anchor tx hash + block + decision hash, verified
via `anchored()` / `anchoredBy()` eth_call, and whether it came from the
hosted or the local watcher; second anchor showing the 1,200-block spacing.

## 6. Live proofs — Attack Lab

**TBD — no verified run recorded yet** (`RECORDED_LAB_RUN` is null until the
first live run). To fill in: owner, plant tx + height, spend-before tx +
height (code 0), revoke tx + height + memo, spend-after tx + height
(code 2), anchor tx + block, decision hash.

## 7. Spend table

Funding is free (deployer ~4,213 QOR); every spend is recorded here.

| When (UTC) | What | Tx | Amount / fee |
|---|---|---|---|
| 30 Nov ~07:57 | Fund attack-lab stranger 120,000 uqor (verify2-owner) | `3966B3F79864ADDD2371D5E9380C28E3D35186BFDC3F0FA12FC09D6FA113B818` h11017122 | 120,000 uqor |
| 30 Nov ~07:58 | Top up agent 150,000 uqor (live-stranger) | `336EE5957E53C726E0F71F29F9706F0D2E4E4988349E786A218AFB40A8DAEA45` h11017190 | 150,000 uqor |
| 30 Nov ~07:58 | Top up agent 230,000 uqor (pass2-stranger) | `BC2AE9D5E8176141F8860242CF84AB2A10B4AC5796714F1B16E6237732DF19C9` h11017287 | 230,000 uqor |
| 30 Nov ~07:59 | Top up agent 170,000 uqor (verify2-stranger) | `E149A5CEC936872C56868CFC4AA5001497F0723C9D09BD1A0EC410B0C2600487` h11017290 | 170,000 uqor |
| 30 Nov ~07:58 | Hosted watcher sweep: 7 stale deployer grants revoked + window-open + 5 anchors (burst h11017297–11017314) | e.g. revoke `40783C34…` h11017314, window-open `4CB5C7DE…` h11017307 | ~409,352 uqor total agent-side burn at the peak (revoke ~40k + anchor ~22.3k each, window-open 80k) |
| **TBD** | Deployer → agent top-up 2 QOR via QoreX (browser) | TBD | 2,000,000 uqor |
| **TBD** | Agent KEM registration (MsgRegisterKEMKey) | TBD | ~40,000 uqor |
| **TBD** | Heartbeat window-open + anchor | TBD | ~80,000 + ~22,400 uqor |
| **TBD** | Lab revoke + anchor (hosted watcher) | TBD | ~40,000 + ~22,400 uqor |

Agent balance timeline 30 Nov 2026: 356,989 uqor (~07:47 UTC) → 8,219 uqor
(08:05 UTC, unchanged since). The deployer's stale probe grants are ALL
cleared now (grants-by-deployer query returns only the 2 grants to the
agent itself); the §8b owner has no dangerous grants standing either.

## 8. Coordination notes

- The hosted watcher runs `d6c0000` (this code) and is the live watcher.
  A local `clawback watch` must NOT run concurrently — two watchers with
  the same key race sequences and double-anchor. Local runs are one-shot
  CLI commands (`seal-status`, `scan`, `heartbeat --force`, `seal-verify`).
- The hosted watcher's sealer resolution failed at its ~08:00 UTC start
  (sequence race with its own sweep) and `watch` never retries it — the
  hosted instance is currently running unsealed. Restarting the Render
  service after the agent is funded should re-resolve the sealer (and
  register the KEM key); that restart is the gap agent's / parent's call,
  not this task's.
- The gap-filling agent holds the rig-lock for a v2 deploy
  (`v5-coordinator-clawback-v2-deploy`, since 08:00:32Z). Browser phases
  (funding, lab test) wait for the lock. The lab page is pushed to `main`
  and rides their redeploy — no separate deploy from this task.
