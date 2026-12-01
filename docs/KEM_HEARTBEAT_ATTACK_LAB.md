# Clawback — KEM sealing + heartbeat + Public Attack Lab

**Status: KEM + heartbeat LIVE (30 Nov 2026 ~08:41 UTC).** Code is written,
tested, committed and pushed (`d6c0000` watcher, `346c01b` web, `c052bd8`
docs). The Attack Lab live test in §6 is the remaining proof; anything
marked **TBD** has not happened yet and is not claimed.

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
visible from here), so no hosted heartbeat anchor existed on chain before
the local scan landed the first one (§5). The hosted watcher's own next
heartbeat is due ~1,200 blocks after its start; the local state is separate,
so the two schedules will each anchor until a hosted restart unifies them.

## 3. Public Attack Lab — design

Route **`/lab`** (lazy chunk `AttackLab-*.js`), live site
`https://clawback-qorechain.vercel.app/lab` once the current deploy lands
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

**LIVE (30 Nov 2026, ~08:40 UTC).**

- **Agent KEM registration:** tx
  `3E0CD1044004CAE3FEBBC57E1CCD82A801FF44581C13EBF5A56956726D491C67`,
  height 11018742, code 0, gas 269,157, fee 40,000 uqor.
  Registry check (REST, independent of the CLI):
  `found:true`, `algorithm_id: 2`, `algorithm_name: mlkem1024`,
  `registered_height: 11018742`, pubkey 1,568 bytes, sha256
  `6a8c7d687692c3942dc5e99dfdce9b5f4ae4fe1d6d6c8529bc0d8e182c6e518a`.
- **Granter KEM: still `found:false`** (re-confirmed by the same
  `seal-status` run). Sealing to the granter remains impossible until the
  granter registers; the recipient stays the agent (see §1).
- **First sealed decisions** (scan 30 Nov 2026 ~08:41 UTC, `clawback scan`,
  sealing ON: recipient agent, mlkem1024, registered height 11018742):
  4 sealed entries in the local decision log — the heartbeat
  `dec-e6ec8a687f80` plus 3 keep decisions (2 deployer install grants,
  1 §8b-owner install grant). Heartbeat sealed envelope: 2,996 chars,
  prefix `UVNFTAECAgEBAENw8wvodfD7q0fG4UzcajIAAZ/7vOxFzDopJhQBMQn8IIQuzwUjWrNdw1cvAzT4lCFpfI7eC6pmASRENKjJJRHfuzN1QyPy6AhgVQ6x9riS…`,
  envelopeSha256 `a8c27fa1fbd8bf0f65907ca16ccc9fbae60e446849eefaa0b0442361b347b5a2`,
  plaintextSha256 `fdbff04a01097ae259f50350a1b36624efdafa5c0672f425d2df1babcb822948`,
  recipient `qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l`.
- **`clawback seal-verify`: 4/4 sealed envelopes opened and field-matched**
  ("All sealed envelopes open to exactly the stored decision content").

## 5. Live proofs — heartbeat

**LIVE — first anchor (30 Nov 2026, ~08:41 UTC).**

- Decision `dec-e6ec8a687f80`, hash
  `0xe6ec8a687f806047a7d8e5477ded94851902e35848babe0921e1ded73768332e`,
  msg `clawback.v1/Heartbeat`, rule `HB-1`, owner deployer, sealed (see §4).
- Anchor tx `0xb313674fe652a14b20cdcd44b4ac38b60a436ef56bda360f8d9d6dfa632f0f40`,
  block **11018779**, status 1, gas 72,914 @ 112.5 gwei (~8,203 uqor).
- Window-open tx
  `2EE15D48799DBBA994993BF4FC4AA691BA2D570EB4483CC46924B9B8A87B798C`,
  height 11018776, code 0, fee 80,000 uqor, memo "clawback: open agent
  scoped EVM window (DecisionLog only)".
- Verified live, independent of the CLI: `anchored()` = true,
  `anchoredBy()` = `0x7a69502382a0288041e1c1584faefb4ce2a1cc3d` (the agent),
  and the `DecisionAnchored` event at block 11018779 (owner
  `0xb9c49f02…`, grantee `0x7a695023…`, msg `clawback.v1/Heartbeat`,
  decision 0, by the agent).
- **Interval N = 1,200 blocks (~29 min), fixed.** This anchor is from the
  LOCAL one-shot scan (first pass after restart, `lastHeartbeatHeight == 0`)
  — labelled local until the hosted watcher takes over the schedule. The
  hosted watcher's own next heartbeat is due ~1,200 blocks after its start
  height; the local state (`lastHeartbeatHeight = 11018772`) is separate
  from the hosted service's state, so the two schedules will each anchor
  until the hosted restart unifies them (see §8). Next local due:
  ~block 11019972.
- The anchor is recorded in `DECISION_LOG_V1_ANCHORS` in
  `apps/web/src/lib/data.ts` (label `heartbeat-1`), so the Attack Lab's
  watcher-alive strip shows it (recorded — v1 has no challenge
  mechanism; the strip reads the v1 list for the heartbeat series).

## 6. Live proofs — Attack Lab

**VERIFIED — first complete run, 30 Nov 2026 ~09:22 UTC**
(`RECORDED_LAB_RUN` in `apps/web/src/lib/attackLab.ts` — the /lab page's
"Last verified run" section). Owner: the §8b throwaway owner
`qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6` (verify2-owner, local key —
the deployer was the granter of the earlier partial run; this run used
the throwaway so no browser / real wallet was needed). The hosted
watcher revoked; the spend probe ran locally from
`packages/watcher/src/lab-run.ts` because the hosted watcher holds no
stranger key (see the lab-run.ts header).

- Plant: `800822F180FA355DB659B490ED71228E9198DE77B315D5466F7DD5C7C6670117`
  h11020413, code 0 — SendAuthorization, 50,000 uqor (0.05 QOR), 7-day
  expiry, to the TEAM stranger `qor16vsrv28l7ysj9py6q3mumacavz0lqecp339qhg`,
  memo "Clawback lab: risky test grant (TEAM stranger)". Fee 25,568 uqor.
- Spend-before: `4A1BF6B2C75E1CF41E1E411022A42F7561627F4B1B304A07CA61EE39F6DF9A84`
  h11020415, code 0 — MsgExec{MsgSend{from: owner, to: stranger, 1,000 uqor}},
  memo "clawback-lab:spend-before". The grant was live: the stranger took
  1,000 uqor. Fee 40,000 uqor.
- Revoke: `D95E4140C64AB4A7485FB1FD092F38ADCD6351FDCEA81B98FE6C75CEAC339FEA`
  h11020415, code 0 — hosted watcher, MsgExec{MsgRevoke},
  memo `clawback:8c836d13373c6041`. Same block as spend-before (the spend
  executed first — proven by its code 0).
- Spend-after: `741D4663D0BA9D772BA7CEC382CACF62A36F24B424555280FE3DED5A227CA779`
  h11020564, code 2 — the identical spend, refused: "failed to get grant
  with given granter: qor178777…, grantee: qor16vsrv… & msgType:
  /cosmos.bank.v1beta1.MsgSend : authorization not found". Memo
  "clawback-lab:spend-after". Fee 40,000 uqor.
- Anchor: EVM `0x703289d37bb4fb2c4c4009209f43f6e85a024f887b1cb5fae45b0818619d38ca`
  block 11020417, decision
  `0x5f9fec8b72591ed94682dcfc8caa76d698be1ddf43909c3cbcd0721231157e71`
  (owner / grantee / msgType / decision decoded from the calldata all
  match the revoke; `anchored()` true, `anchoredBy()` the agent
  `0x7a69502382A0288041e1C1584fAefb4CE2a1Cc3D`). V1 DecisionLog
  (`0xdd957eBb73FDE0697b1fAad938b777A3dab56b90`) — the run predates the
  v2 production switch (21e6dad). (The memo prefix `8c836d13…` is the
  pre-revoke entry hash; the anchored hash is the re-hashed entry with
  the revoke tx hash included — that is why the two differ.)

Two live findings from this run, both fixed in code:
1. The stranger must be PQC-registered and sign HYBRID. Its first
   classical spend was refused before inclusion — "account has no PQC
   key and classical fallback is disabled" (chain:
   `hybrid_signature_mode: required, allow_classical_fallback: false`).
   `lab-run.ts` and the watcher's own probe wiring (`cli.ts`) now
   connect the stranger via `connectKey`, which registers its canonical
   PQC key first (`28E39220…` h11020408, fee 60,000 uqor) and
   hybrid-signs after that. `labSpend.ts` documents the correction.
2. A refused spend THROWS in the SDK instead of returning: the
   spend-after arrived as an exception carrying the broadcast hash, and
   the tx DOES land in a block (code 2). `attemptLabSpend`
   (`labSpend.ts`) now extracts the hash and re-reads the tx from the
   LCD, so the probe records the refusal instead of losing it.
3. Same-block boundary: spend-before and the revoke shared block
   11020415, and the classifier required `height < revokeHeight`, so
   the live path would have missed a valid spend-before.
   `classifyLabSpendTx` (`attackLab.ts`) now accepts `height <=
   revokeHeight` for code-0 spends — code 0 in the revoke block proves
   the spend executed before the revoke — with a unit test for the
   boundary.

First attempt the same morning (partial, superseded): plant
`1E46FDB669529EDD1A962FC493F8EE3C401A3D8A4353842421F441E1A40241F7`
h11020303, revoke `B8071FF7DAC26504467BA4BD917371E50D9932672F6C15C3ABAB3B4392CD51DD`
h11020324, memo `clawback:4f3de2c7af43bec6` — the hosted watcher revoked,
but both spend halves were missing (classical-spend refusal, finding 1
above). The owner for that attempt was funded first
(`E14D441840DB35787D39945B9CABD7DB88268796696782EF43337ED54A7226E5`
h11020298: agent → owner 200,000 uqor, fee 40,000).

## 7. Spend table

Funding is free (deployer ~4,213 QOR); every spend is recorded here.

| When (UTC) | What | Tx | Amount / fee |
|---|---|---|---|
| 30 Nov ~07:57 | Fund attack-lab stranger 120,000 uqor (verify2-owner) | `3966B3F79864ADDD2371D5E9380C28E3D35186BFDC3F0FA12FC09D6FA113B818` h11017122 | 120,000 uqor |
| 30 Nov ~07:58 | Top up agent 150,000 uqor (live-stranger) | `336EE5957E53C726E0F71F29F9706F0D2E4E4988349E786A218AFB40A8DAEA45` h11017190 | 150,000 uqor |
| 30 Nov ~07:58 | Top up agent 230,000 uqor (pass2-stranger) | `BC2AE9D5E8176141F8860242CF84AB2A10B4AC5796714F1B16E6237732DF19C9` h11017287 | 230,000 uqor |
| 30 Nov ~07:59 | Top up agent 170,000 uqor (verify2-stranger) | `E149A5CEC936872C56868CFC4AA5001497F0723C9D09BD1A0EC410B0C2600487` h11017290 | 170,000 uqor |
| 30 Nov ~07:58 | Hosted watcher sweep: 7 stale deployer grants revoked + window-open + 5 anchors (burst h11017297–11017314) | e.g. revoke `40783C34…` h11017314, window-open `4CB5C7DE…` h11017307 | ~409,352 uqor total agent-side burn at the peak (revoke ~40k + anchor ~22.3k each, window-open 80k) |
| 30 Nov ~08:32 | **Deployer → agent top-up 2 QOR via QoreX (v5 coordinator, browser)** — the funding this task was waiting on | `77E08FAD22AD5ACCC552E2F8A9B24E61387939910488361A3DC3F4D37BF15717` h11018499, code 0 | 2,000,000 uqor (agent 8,219 → 2,008,219) |
| 30 Nov ~08:40 | Agent KEM registration (MsgRegisterKEMKey, `clawback seal-status`) | `3E0CD1044004CAE3FEBBC57E1CCD82A801FF44581C13EBF5A56956726D491C67` h11018742, code 0, gas 269,157 | 40,000 uqor |
| 30 Nov ~08:41 | Heartbeat: window-open (MsgOpenEVMWindow) + anchor (EVM `anchor()`) | window `2EE15D48799DBBA994993BF4FC4AA691BA2D570EB4483CC46924B9B8A87B798C` h11018776, code 0; anchor `0xb313674fe652a14b20cdcd44b4ac38b60a436ef56bda360f8d9d6dfa632f0f40` block 11018779, status 1 | 80,000 + ~8,203 uqor |
| 30 Nov ~09:15 | Lab run 1 (partial): fund verify2-owner 200,000 uqor (agent key) | `E14D441840DB35787D39945B9CABD7DB88268796696782EF43337ED54A7226E5` h11020298, code 0 | 200,000 + 40,000 fee |
| 30 Nov ~09:16 | Lab run 1 (partial): plant lab grant (verify2-owner → stranger, 50,000 uqor) | `1E46FDB669529EDD1A962FC493F8EE3C401A3D8A4353842421F441E1A40241F7` h11020303, code 0 | 25,522 fee |
| 30 Nov ~09:16 | Lab run 1 (partial): hosted revoke (no spend halves — classical spend refused) | `B8071FF7DAC26504467BA4BD917371E50D9932672F6C15C3ABAB3B4392CD51DD` h11020324, code 0, memo `clawback:4f3de2c7af43bec6` | agent-side ~40,000 |
| 30 Nov ~09:18 | Lab run 2 (VERIFIED): top up stranger 100,000 uqor (agent key) | `2C352CB40172037442F0722013FF98FC27C63CCC1328BC3B34D351D789DDD643` h11020404, code 0 | 100,000 + 40,000 fee |
| 30 Nov ~09:18 | Lab run 2: stranger PQC registration (MsgRegisterPQCKeyV2) | `28E39220EF31D65F5D3532081A020DD1A174EB359F07BD1506B60C5C23B9BDB2` h11020408, code 0 | 60,000 fee |
| 30 Nov ~09:18 | Lab run 2: plant lab grant (verify2-owner → stranger, 50,000 uqor) | `800822F180FA355DB659B490ED71228E9198DE77B315D5466F7DD5C7C6670117` h11020413, code 0 | 25,568 fee |
| 30 Nov ~09:18 | Lab run 2: spend-before (1,000 uqor, code 0) | `4A1BF6B2C75E1CF41E1E411022A42F7561627F4B1B304A07CA61EE39F6DF9A84` h11020415, code 0 | 40,000 fee |
| 30 Nov ~09:18 | Lab run 2: hosted revoke | `D95E4140C64AB4A7485FB1FD092F38ADCD6351FDCEA81B98FE6C75CEAC339FEA` h11020415, code 0, memo `clawback:8c836d13373c6041` | agent-side ~40,000 |
| 30 Nov ~09:18 | Lab run 2: anchor (EVM, V1 DecisionLog) | `0x703289d37bb4fb2c4c4009209f43f6e85a024f887b1cb5fae45b0818619d38ca` block 11020417 | agent-side EVM fee |
| 30 Nov ~09:20 | Lab run 2: top up stranger 79,000 uqor (agent key, resume) | `65306C6D6EFA4B4362D30330F934B0DE07C54BBF6B90316BFA957006D1F15B55` h11020468, code 0 | 79,000 + 40,000 fee |
| 30 Nov ~09:22 | Lab run 2: spend-after (code 2, authorization not found) | `741D4663D0BA9D772BA7CEC382CACF62A36F24B424555280FE3DED5A227CA779` h11020564, code 2 | 40,000 fee |

Agent balance timeline 30 Nov 2026: 356,989 uqor (~07:47 UTC) → 8,219 uqor
(08:05 UTC) → **2,008,219** (08:37 UTC, after the coordinator's 2 QOR
top-up) → **1,880,016** (08:42 UTC, after KEM 40,000 + heartbeat 88,203)
→ **1,588,884** (~09:10 UTC, after heartbeats/revokes/anchors) →
**849,339** (~09:23 UTC, after the lab runs: 499,000 uqor of agent-side
lab funding — 200,000 owner fund + 100,000 + 79,000 stranger top-ups +
120,000 fees — plus the hosted watcher's two lab revokes + anchors).
The deployer's stale probe grants are ALL cleared now (grants-by-deployer
query returns only the 2 grants to the agent itself); the §8b owner has no
dangerous grants standing either.

## 8. Coordination notes

- The hosted watcher runs `d6c0000` (this code) and is the live watcher.
  A local `clawback watch` must NOT run concurrently — two watchers with
  the same key race sequences and double-anchor. Local runs are one-shot
  CLI commands (`seal-status`, `scan`, `heartbeat --force`, `seal-verify`).
- The hosted watcher's sealer resolution failed at its ~08:00 UTC start
  (sequence race with its own sweep) and `watch` never retries it — the
  hosted instance is currently running unsealed. Restarting the Render
  service after the agent is funded should re-resolve the sealer (and
  register the KEM key — already registered now, so the restart only needs
  to re-resolve); that restart is the gap agent's / parent's call, not
  this task's. Until then, sealed decisions come from local one-shot scans
  and the heartbeat schedule is split between the local state and the
  hosted state (see §5).
- The v5 coordinator funded the agent (2 QOR, tx `77E08FAD…` h11018499)
  under the lock `v5-coordinator-clawback-fund-agent` (since 08:29:48Z);
  this task's own funding script
  (`~/workspace/chrome-machine/scripts/clawback-fund-agent.mjs`) was
  therefore not used. Browser phases (lab test) wait for the lock.
