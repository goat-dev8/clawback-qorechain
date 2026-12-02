<video src="https://raw.githubusercontent.com/goat-dev8/clawback-qorechain/main/docs/demo.mp4" poster="https://raw.githubusercontent.com/goat-dev8/clawback-qorechain/main/docs/cover.webp" controls preload="metadata" width="100%"></video>

**Watch the demo (2:37, 1080p)** — the full real flow filmed live on the testnet site: the watcher revoking a dangerous grant, the proof on chain, the decision log. Press play above — no YouTube, no download.

# Clawback — take a permission back

> **A post-quantum AI agent that watches your QoreChain grants and revokes the dangerous ones — and can do nothing else.**
> It holds exactly two authorizations: `GenericAuthorization(MsgRevoke)` and `GenericAuthorization(MsgRevokeAllowance)`. It cannot send funds, cannot grant permissions, cannot steal. It can only take a permission back.
>
> The install flow grants `MsgRevoke`; the owner grants `MsgRevokeAllowance` separately. Both are live — see [Live revokes](#live-revokes) and the install tile below.

![Clawback hero](docs/hero-diagram.svg)

**Live site:** <https://clawback-qorechain.vercel.app> · **Track:** Post-Quantum AI Agents · **Chain:** QoreChain Diana testnet (EVM chain id 9800) — testnet only, no mainnet claim anywhere.
 **Featured image (project page):** [`docs/cover.webp`](docs/cover.webp) — 2048×1152, the cover uploaded to build.qorechain.io.

**Last verified: 2 Dec 2026** — every number below was re-checked against the live chain, the live site, or a test run on that date (see [Verification](#verification)). If a deploy or a fix lands, this README is updated in the same commit — that is the rule, not a wish.

**How to read the evidence tags:** `LIVE` = read from the chain in the verification run. `RECORDED` = from a committed file or source read. `SNAPSHOT` = a captured chain read with its capture time. `DEMO` = walkthrough text, not a measurement. Anything without a tag and without a link is a claim you should not trust — tell us.

---

## What it is

You grant apps permission to spend on your behalf — Cosmos `authz` grants (`SendAuthorization`) and feegrant allowances. Most of the time that is fine. Sometimes the grantee is a stranger, or the limit is absurd, or the grant appeared minutes ago. Clawback is a watcher that:

1. **Scans** your grants and allowances, plus the chain's own AI flags (`/qorechain/ai/v1/flagged/{hash}`).
2. **Decides with deterministic rules** — allow-list, spend-limit threshold (default 1 QOR), grant age, expiry. Rules decide; nothing else does.
3. **Revokes** by submitting a hybrid-signed `MsgExec{MsgRevoke}` from its ML-DSA-87 agent key.
4. **Logs every decision** as JSON, SHA-256 hashed, with the hash carried in the revoke transaction memo and optionally anchored on the `DecisionLog` contract.

**Live proof, in one line:** the watcher itself revoked a stranger's 10 QOR grant twice, end to end, on chain — [revoke 1](#live-revokes) `8EB60B65…` block 10978102, [revoke 2](#live-revokes) `A153118C…` block 10982398 — and a spend under each revoked grant was afterwards refused on chain (`authorization not found`).

## What it is not

- **Not a general wallet protector.** It revokes Cosmos authz grants and feegrant allowances only. It cannot close an EVM window or remove an EIP-7702 delegation — the chain refuses those inside authz (see [Scope](#scope)).
- **Not a manual revoker with a button.** The agent watches and acts on its own. The dashboard never signs anything and no key or mnemonic ever enters the browser.
- **Not an LLM with a wallet.** An optional LLM endpoint may rewrite the plain-English summary of a decision. It never decides and never signs. If it is not configured, the watcher works exactly the same with template text.
- **Not a same-block guarantee.** A revoke takes effect from the next block. A spend in the *same* block is decided by intra-block ordering and can go either way — it went both ways in our probes. See [The same-block race](#the-same-block-race).

---

## How the post-quantum part actually works

No hand-waving. The moving parts, each with its evidence:

| Piece | How it works | Evidence |
|---|---|---|
| **Agent identity** | The agent is a QoreChain PQC account: ML-DSA-87 key, possession proven (PoP), 2,592-byte public key. | `LIVE` — `GET /qorechain/pqc/v1/account/qor10f54…` (production agent since the 30 Nov 2026 rotation) returns `found: true`, `algorithmId: 1`, `possessionProven: true`, pubkey 2,592 bytes (re-read 30 Nov 2026). The retired agent `qor12gcm3…` is also still PQC-registered, but holds 0 deployer grants. |
| **Least authority** | The owner grants the agent exactly two authorizations — `GenericAuthorization(MsgRevoke)` and `GenericAuthorization(MsgRevokeAllowance)` — 45-day expiry (live re-grant 1 Dec 2026, exp 2027-01-15T20:04:53Z). Nothing else. The install flow grants `MsgRevoke`; the feegrant half is granted separately by the owner. | `LIVE` — the deployer grants list (re-read 2 Dec 2026) holds exactly these 2 grants and nothing else. |
| **Hybrid-signed revoke** | The watcher submits `MsgExec` wrapping a protobuf-encoded `MsgRevoke` (granter, grantee, `/cosmos.bank.v1beta1.MsgSend`), signed with the agent's hybrid key. | `LIVE` — both revoke txs decode on chain to exactly that payload (verified from `/cosmos/tx/v1beta1/txs/{hash}`). |
| **Decision log** | Every decision is appended to a JSONL log. The entry's SHA-256 (over canonical JSON, without the hash field itself) is the commitment; the first 16 hex chars ride in the revoke tx memo as `clawback:<hash16>`. | `RECORDED` — `packages/watcher/src/store.ts` (`createHash("sha256")`); `LIVE` — both revoke memos match their pre-tx decision hashes (see §8b note in `docs/EVIDENCE.md`). |
| **On-chain anchor** | `DecisionLog.anchor(decisionHash, owner, grantee, msgTypeUrl, decision)` — permissionless, first-write-wins, with `anchoredBy[hash]` recording *who* anchored first. The contract holds no funds and grants no permissions. **v1, history only — production is v2, see [DecisionLogV2](#decisionlogv2--production-switch-30-nov-2026) below.** | `LIVE` — both anchors below read back `anchored() == true` with the expected anchorer. |
| **Front-running, honestly** | Anchoring is permissionless, so a front-runner *could* anchor a hash first with different metadata. The mitigation is attribution, not prevention: the contract records `anchoredBy`, and an auditor **must** check the anchorer is the known watcher/agent address before trusting an anchor. A front-run hash is visible on chain (wrong anchorer + wrong metadata) and the legitimate anchor then reverts. | `RECORDED` — the audit note in `contracts/DecisionLog.sol` itself; see [Audit](#audit). This is the QCAI finding we can ground in code. |

### Agent's own scoped EVM window and spending rules (30 Nov 2026)

- **Scoped EVM window — ROTATED, anchor LANDED from the agent itself (30 Nov 2026).** The old agent key was a legacy coin-118 key whose address differs from the agent's EVM account id, so no anchor could land from it. The agent was rotated to a fresh unified (coin-60) account `qor10f54…` (EVM `0x7a695023…`), funded from the OLD agent's own balance — the deployer/env seed was never used or read. Full record: [Agent rotation](#agent-rotation--unified-coin-60-key-30-nov-2026).
- **Re-grant — 45-day (1 Dec 2026).** The deployer re-granted the new agent for 45 days: `MsgRevoke` tx `FAED6C62…` (h11106072) + `MsgRevokeAllowance` tx `AF774E26…` (h11106078), both code 0, expiry **2027-01-15T20:04:53Z**. Live re-read 2 Dec 2026: exactly 2 grants to `qor10f54…`, 0 to the retired agent. This supersedes the 30 Nov 7-day grants — no re-grant is needed before judging week.
- **Spending rules — owner-side, ready but unexecuted.** The agent
  cannot set spending rules (the chain refuses
  `MsgUpdateSpendingRules` inside authz), so the owner signs them for
  their own abstract account instead. `RECORDED` —
  `packages/watcher/src/spending-rules.ts` +
  `docs/SPENDING_RULES.md`; the `--print` dry run was verified
  30 Nov 2026 with nothing signed or broadcast. Prerequisite verified
  live: the owner has no abstract account yet, so the live submission
  waits on the owner's decision.

The sample decision hash on the landing page (`79aeaae323e7e488732979986ac2a14500f511269f6818a4ef2fd7d7b5505935`) is a `RECORDED` sample entry in `apps/web/public/snapshot.json` — SHA-256 of a sample decision, computed locally. It is not a live decision.

![Architecture](docs/architecture-diagram.svg)

### The rules (the deciding layer)

`packages/watcher/src/rules.ts` — deterministic, no model in the loop:

| Rule | Fires when | Effect |
|---|---|---|
| `R-AGENT-GRANT` | The grant is the agent's own install grant | `keep` — pre-allow-listed, so the agent never revokes its own authority (found in the real-wallet test loop, 29 Nov 2026) |
| `R-UNKNOWN` | Grantee is not on the owner's allow-list | `revoke` candidate |
| `R-LARGE-LIMIT` | Spend limit above the owner's threshold (default 1 QOR = 1,000,000 uqor, `CLAWBACK_LIMIT_UQOR`) | `revoke` candidate |
| `R-NEW-GRANT` | First seen less than 10 minutes ago | Informational — new grants to unknown grantees deserve a fast look |
| `R-STALE` | First seen longer ago than `maxAgeMs` (off when unset) | `revoke` candidate |
| `R-FEEGRANT-LARGE` | Feegrant allowance above the owner's threshold | `revoke` candidate (with `R-UNKNOWN`) — see below |
| `review` | Allow-listed grantee with an AI flag, or an allow-listed grantee's feegrant allowance | Logged, **not** auto-revoked — a human decides |

**Feegrant, precisely:** `MsgExec{MsgRevokeAllowance}` is proven on chain twice raw (P0.2, `8DF45874…`, and the first fresh run, `FCC04761…`), the install/watcher feegrant path passed probe D (grant `084B728B…`, revoke `A65CFF0A…`), and since W-1 (29 Nov 2026 evening) the *watcher* submits feegrant revokes itself: it revoked a stranger's 10-QOR allowance live (`C184A33E…`, height 10986637, code 0, `revoke_feegrant` event) under rules `R-UNKNOWN` + `R-LARGE-LIMIT` + `R-FEEGRANT-LARGE`, after the allowance was proven live by a fee-grant-funded spend (`8F9011E8…`, height 10986611, code 0) and the post-revoke spend was refused (code 38, fee-grant not found). An owner must grant the agent `GenericAuthorization(MsgRevokeAllowance)` for this path — the live-unblock owner did so directly (`qor1xcex7…`), and the W-1 owner `qor178777…` granted it in `C599DCA9…`. An allow-listed grantee's allowance still goes to human review, never auto-revoke. Full run: `docs/EVIDENCE.md` §4 addendum.

---

## Evidence

Every hash below is the full hash. Every link goes to the explorer or the API it names. All `LIVE` rows were re-read on 29 Nov 2026 in the verification run for this README (contract + receipts + tx payloads + grants lists + PQC account + AI stats). Probe txs P0.1–P0.6/A1–A3 were re-checked the same day: all codes and heights match `docs/EVIDENCE.md`.

### The contract

| Field | Value |
|---|---|
| Contract | `DecisionLog` (`contracts/DecisionLog.sol`) |
| Address | [`0xdd957eBb73FDE0697b1fAad938b777A3dab56b90`](https://explore.qore.network/address/0xdd957eBb73FDE0697b1fAad938b777A3dab56b90?network=testnet) |
| Deploy tx | [`0x13e5e15dc2c62e42bf971ac7e7b178b6235d87666c94793e3596284c2ccbec2b`](https://explore.qore.network/tx/0x13e5e15dc2c62e42bf971ac7e7b178b6235d87666c94793e3596284c2ccbec2b) |
| Deploy block | 10952634 · receipt `status 1`, gas used 415,500 (`LIVE`) |
| Deployer | `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48` |
| Code | 1,679 bytes, SHA-256 `1cec59740ef9265bba1c301225c6b5e50a74b306f11f52fa1cce7bacc357eff0` — **byte-identical to the freshly compiled artifact** (`LIVE`, `cast` + `eth_getCode`) |
| Source pinned to | `contracts/DecisionLog.sol` with the `anchoredBy` attribution fix; previous deployment `0xc092e988f05e5edafc7b8daac95034b61805179f` (block 10946015, pre-audit source) is superseded — its anchors remain valid history on that address. Full record: `contracts/deployment.json` |

### DecisionLogV2 — production switch (30 Nov 2026)

The v1 anchor was permissionless and first-write-wins (see the table in [How it works](#how-it-works)): a front-runner could anchor a hash first with wrong metadata. **DecisionLogV2 closes that hole by construction** — an anchor lands only with a valid ML-DSA-87 signature from the agent's own post-quantum key, verified on chain through the `pqcVerify` precompile, and anyone may submit the transaction (relayer model: the submitter pays gas, the agent's signature does the trusting; `anchoredBy` is the signer, never `msg.sender`). Every anchor lives in a 1000-block challenge window: an owner veto or a self-contradiction (a later agent-signed decision for the same grant with a different verdict and a higher nonce) marks it `CHALLENGED` and docks reputation by 10; an anchor that survives settles for +1. Full design + live evidence: `docs/DECISION_LOG_V2.md`, `contracts/deployment-v2.json`. The watcher switched to v2 in `packages/watcher/src/evmAnchor.ts` (signs locally with the agent's canonical PQC key, reads `agentNonce` from chain, pre-checks `verifyAnchor` before sending) and the site reads v2 live — the v1 contract above stays live as history.

| Field | Value |
|---|---|
| Contract | `DecisionLogV2` (`contracts/DecisionLogV2.sol`) |
| Address | [`0x53EBdEe08096D256ce37C62442fc35C976F68691`](https://explore.qore.network/address/0x53EBdEe08096D256ce37C62442fc35C976F68691?network=testnet) |
| Deploy tx | [`0x55b8acdcebf0255ba46b4100b92b842dd0ea1f941c0e07ebe8fc70a07fb775c8`](https://explore.qore.network/tx/0x55b8acdcebf0255ba46b4100b92b842dd0ea1f941c0e07ebe8fc70a07fb775c8) |
| Deploy block | 11017665 · receipt `status 1`, gas used 3,683,487 (`LIVE`) |
| Code | 16,492 bytes, SHA-256 `44f0faa94f49ad7a0ec030e7236df059d67a983416da1798529818f4f01249cc` — **byte-identical to the compiled artifact** (owner immutable patched in; raw artifact hash `351166f4…`) |

| Anchor | Decision hash | Tx | Block | Status | Note |
|---|---|---|---|---|---|
| anchor-1 (nonce 0) | `0x758bb2b0…` | [`0xcceed30c…`](https://explore.qore.network/tx/0xcceed30cc9914907bfdfc970bd0cb79437d956a1a999efceb6a4e16f9d7cf22f) | 11017761 | CHALLENGED | Owner veto [`0x15078443…`](https://explore.qore.network/tx/0x1507844312830f1c8b9567c5a39cb27aabc3febe0f8bfbea7f0643c583d09745) (11018146), rep 100 → 90 |
| anchor-2 (nonce 1) | `0x0360ad29…` | [`0xde929c89…`](https://explore.qore.network/tx/0xde929c891d3db15575cb7ba54fe7564ddcbd9b91f1e3e9dc5e8267131d0aac23) | 11018155 | SETTLED | Settled [`0x39c7d1c2…`](https://explore.qore.network/tx/0x39c7d1c2ee5fba28a65bcfb534001b4683b43903ec540eb476fd3886a320b978) (11019174), rep 80 → 81 |
| anchor-3 (nonce 2) | `0x7ccfbd00…` | [`0x50a67f0b…`](https://explore.qore.network/tx/0x50a67f0b5fe07cf7c5afdcb4ffe22023ec75ceee1295cf9a75fada1f89022568) | 11018174 | CHALLENGED | Contradiction [`0xeb272275…`](https://explore.qore.network/tx/0xeb272275ff58c78a1f1dbc3d06025b0efb9365a51c59908260074aac2b7e34e8) (11018183), rep 90 → 80 |
| watcher-v2 (nonce 3) | `0x78364db8…` | [`0xabc56f84…`](https://explore.qore.network/tx/0xabc56f848bcca0508d84b927d108068edd3bc558f00e9b558b873cf003ae9cd9) | 11019584 | LIVE | First anchor the watcher submitted itself (local PQ sign + `verifyAnchor` pre-check, agent's own DecisionLogV2-only window [`B319DC6B…`](https://explore.qore.network/tx/B319DC6B881706B4668BDC1CB9A82240865100506C8983CE599C80F39A6FA0C9) height 11019581); `anchoredBy` = agent, challenge deadline block 11020584, `agentNonce` ≥ 11 at the 30 Nov 2026 check (head 11027356) after heartbeats 4–10 (below), reputation 81 |
| heartbeat-4 (nonce 4) | `0x0d1ee938…` | [`0xea658a72…`](https://explore.qore.network/tx/0xea658a722f58aa3d150f88070ce5974aaaa5950a3db392789293b246997f3f00) | 11020654 | LIVE | Hosted watcher heartbeat, decision `dec-0d1ee938d7b7` (`clawback.v1/Heartbeat`); submitted by the agent itself, `anchoredBy` = agent, challenge deadline block 11021654, reputation 81 — first v2 heartbeat from the hosted watcher (v1 stream silent after 11020417) |
| heartbeat-5 (nonce 5) | `0x8a97fbb8…` | [`0xc7009eb0…`](https://explore.qore.network/tx/0xc7009eb0a809dec40cf21a944ee4a1f62573625ca491bfee7a1f28669b975843) | 11020998 | LIVE | Hosted watcher heartbeat, decision `dec-8a97fbb88a80` (`clawback.v1/Heartbeat`); submitted by the agent itself, `anchoredBy` = agent, challenge deadline block 11021998, reputation 81 |
| heartbeat-6 (nonce 6) | `0x6e23603a…` | [`0x4a50c4ca…`](https://explore.qore.network/tx/0x4a50c4ca7d04ae0c5e4f717238fb46759508db3bf793c7728355506f4a653a17) | 11022209 | LIVE | Hosted watcher heartbeat, decision `dec-6e23603a8f11` (`clawback.v1/Heartbeat`); submitted by the agent itself, `anchoredBy` = agent, challenge deadline block 11023209, reputation 81 |
| heartbeat-7 (nonce 7) | `0x29bebc3a…` | [`0xdf088bd4…`](https://explore.qore.network/tx/0xdf088bd475aaab599e837db312a95989623218a1530f93ac5d508729cd77863e) | 11022379 | LIVE | Hosted watcher heartbeat, decision `dec-29bebc3a3653` (`clawback.v1/Heartbeat`); submitted by the agent itself, `anchoredBy` = agent, challenge deadline block 11023379, reputation 81 |
| heartbeat-8 (nonce 8) | `0x2c3b2428…` | [`0x18170486…`](https://explore.qore.network/tx/0x18170486d9c13f0e7255d08c57ff714e3c0b67e3816a6cb21a68dd0ed7d254eb) | 11022580 | LIVE | Hosted watcher heartbeat, decision `dec-2c3b2428167e` (`clawback.v1/Heartbeat`); submitted by the agent itself, `anchoredBy` = agent, challenge deadline block 11023580, reputation 81 |
| heartbeat-9 (nonce 9) | `0x4b13ab6a…` | [`0x5acba103…`](https://explore.qore.network/tx/0x5acba103d334d64363693633e0d0848dcf34880e7766a119ea3018b232f0a90b) | 11023797 | LIVE | Hosted watcher heartbeat, decision `dec-4b13ab6ac522` (`clawback.v1/Heartbeat`); submitted by the agent itself, `anchoredBy` = agent, challenge deadline block 11024797, reputation 81 |
| heartbeat-10 (nonce 10) | `0xd1d73018…` | [`0x84fb8547…`](https://explore.qore.network/tx/0x84fb854798155c2fc8f7ce555a3859b7649d82a849f8dbd1eb9f3ada1ef9a781) | 11025010 | LIVE | Hosted watcher heartbeat, decision `dec-d1d7301879a1` (`clawback.v1/Heartbeat`); submitted by the agent itself, `anchoredBy` = agent, challenge deadline block 11026010, reputation 81 |

**Anchor snapshot — dated 30 Nov 2026** (head 11027356, `agentNonce` 11). The watcher anchors a heartbeat every ~1200 blocks, so the live count keeps growing: live `agentNonce` is **29** (2 Dec 2026, read from DecisionLogV2). The site's Proof log reads `agentNonce` live and lists the newest anchors from `DecisionAnchored` events on every visit, so no number there can go stale (see `apps/web/src/lib/data.ts`).

The clean bad-signature proof also landed on chain: a fresh hash + a signature made for a different message, nonce 3 — [`0xf49e55dd…`](https://explore.qore.network/tx/0xf49e55dda284c3fad87cbf79655a1cf73447f43acbebb6f8d005b9e671dfa17a) (11018262), receipt `status 0`, `eth_call` reverted `BadAgentSignature`. Re-run everything with `node scripts/verify-readme.mjs` (202 checks, all live).

### KEM sealing — every decision payload is sealed (30 Nov 2026)

**Sealing:** the watcher seals each decision's content with QoreSeal ML-KEM-1024 to a chain-registered KEM key (`packages/watcher/src/seal.ts`, mode `mlkem`). The seal is stored on the decision entry and is part of its hash, so a sealed entry verifies exactly like an unsealed one.

| Live proof | Value |
|---|---|
| Agent KEM key registered | `found:true`, `mlkem1024`, height 11018742, pubkey 1,568 bytes (SHA-256 `6a8c7d68…`) — `GET /qorechain/pqc/v1/kem/qor10f54…` (re-confirmed `found:true`, `mlkem1024` live 2 Dec 2026; re-verify with the commands in `docs/CBOM.md`) |
| Sealed decisions re-opened | 4/4 field-matched (`clawback seal-verify`, re-run 30 Nov 2026) |
| Sealed decision anchored live | Heartbeat `dec-e6ec8a687f80`, anchor tx [`0xb313674f…`](https://explore.qore.network/tx/0xb313674fe652a14b20cdcd44b4ac38b60a436ef56bda360f8d9d6dfa632f0f40) (block 11018779, `anchored()=true`, `anchoredBy` = the agent) |

> **Honest limit:** the recipient is the **agent**, not the granter — the granter has no registered KEM key (`found:false`, re-confirmed live 2 Dec 2026), so sealing to the granter is impossible until a key is registered for that address, and registering it has no authorized path available to this watcher (QoreX refuses `MsgRegisterKEMKey` from any website; signing with the deployer key locally would need the env seed, which is forbidden). Sealing to the agent proves the mechanism end to end; the confidentiality gain lands when the recipient flips to the granter (`CLAWBACK_SEAL_RECIPIENT`, no code change). The MCP server exposes the seal per decision (`sealed` / `sealRecipient` in `clawback_list_decisions`). Full reasoning: `docs/KEM_HEARTBEAT_ATTACK_LAB.md` §1/§4; inventory: [`cbom.json`](cbom.json), [`docs/CBOM.md`](docs/CBOM.md).

### Live revokes

The watcher itself detected the dangerous grant and revoked it — no manual revoke, no throwaway probe agent.

**Round 1 — 29 Nov 2026.** Owner `qor1xcex7lr7vmcretdvyh588009qmlqer7shdydfp`, agent `qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9`, stranger `qor1j8qgkj0zjnrshgy7qt927vqwelseg69rzrqj29`.

| Step | Tx | Code | Height |
|---|---|---|---|
| Owner grants agent `GenericAuthorization(MsgRevoke)`, exp 2026-12-06T16:05:28Z | [`6695219B970EAED0D407CBCA11C4D66597DF07D6E0D205FB36D5E84440DAE9F4`](https://explore.qore.network/tx/0x6695219B970EAED0D407CBCA11C4D66597DF07D6E0D205FB36D5E84440DAE9F4) | 0 | 10977941 |
| Owner grants agent `GenericAuthorization(MsgRevokeAllowance)`, exp 2026-12-06T16:05:32Z | [`8EF9CD407416D04D5B9668D2B09F4C52C1D6E3E6967C2DAB575E340281507F7D`](https://explore.qore.network/tx/0x8EF9CD407416D04D5B9668D2B09F4C52C1D6E3E6967C2DAB575E340281507F7D) | 0 | 10977943 |
| Owner plants dangerous grant: stranger `SendAuthorization` 10 QOR | [`12FF7C7445C8A74632FDB118EA0F4C776A8D79D4C2C0249ED41D577C007822F5`](https://explore.qore.network/tx/0x12FF7C7445C8A74632FDB118EA0F4C776A8D79D4C2C0249ED41D577C007822F5) | 0 | 10977945 |
| Stranger spends 0.01 QOR under the grant (proves it live) | [`35400B84DC187B922B1F48D06BE61A73242948424460F252AE577ECF15701C3D`](https://explore.qore.network/tx/0x35400B84DC187B922B1F48D06BE61A73242948424460F252AE577ECF15701C3D) | 0 | 10977949 |
| **Watcher revokes the stranger grant — `MsgExec{MsgRevoke}`, memo `clawback:03fc6f728e1f59fa`** | [**`8EB60B6545EDD62BB38A5CC99F4EB878F5679247420205F9401DDD1AF83CCE2B`**](https://explore.qore.network/tx/0x8EB60B6545EDD62BB38A5CC99F4EB878F5679247420205F9401DDD1AF83CCE2B) | **0** | **10978102** |
| Decision anchored on DecisionLog (hash `0xdd2dcd79…`, `anchoredBy` = owner EVM `0x36326F7c…`) | [`0x4d5c66f00d87a92bd9ec67f4102088db65431380b845d41664861245dd5a92a0`](https://explore.qore.network/tx/0x4d5c66f00d87a92bd9ec67f4102088db65431380b845d41664861245dd5a92a0) | success | 10978331 |

Watcher verdicts on the live pass (height 10977967): both agent-owned grants `keep` (`R-AGENT-GRANT`); stranger grant `revoke` (`R-UNKNOWN`, `R-LARGE-LIMIT` — 9.99 QOR over the 1 QOR threshold, `R-NEW-GRANT`). Verification after the revoke (`LIVE`): the owner grants list shows exactly 2 grants, both the agent's — the stranger grant is gone. A spend under it afterwards is refused on chain: `failed to get grant … authorization not found`.

**Round 2 — 29 Nov 2026, same agent, fresh owner.** Owner `qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6`, stranger `qor1u5drj2kmcgy8cauh0ypv2prekysrsukjvpx22s`. Independent re-verification from scratch.

| Step | Tx | Code | Height |
|---|---|---|---|
| Agent funds fresh owner 1 QOR | [`7C8C051F2EBCD1D6117B92C7ECC3DC9C60EE82FCE869F4285371F00DECFE5C87`](https://explore.qore.network/tx/0x7C8C051F2EBCD1D6117B92C7ECC3DC9C60EE82FCE869F4285371F00DECFE5C87) | 0 | 10981968 |
| Owner funds stranger 0.3 QOR | [`3B11C5520ED71F38169A82409A4B48709A7182EECC08D64F06E47B4B53756AE2`](https://explore.qore.network/tx/0x3B11C5520ED71F38169A82409A4B48709A7182EECC08D64F06E47B4B53756AE2) | 0 | 10981977 |
| Owner plants dangerous grant: stranger `SendAuthorization` 10 QOR | [`21647918183E791B8BFF6179F49B5C56FF20D14928E1925092D913F67AB32640`](https://explore.qore.network/tx/0x21647918183E791B8BFF6179F49B5C56FF20D14928E1925092D913F67AB32640) | 0 | 10981983 |
| Stranger spends 0.01 QOR under the grant (proves it live) | [`EE873005ADA6E349F7793A5C06361C3021251E5368D379EFB349A6D1269B19AE`](https://explore.qore.network/tx/0xEE873005ADA6E349F7793A5C06361C3021251E5368D379EFB349A6D1269B19AE) | 0 | 10981986 |
| Owner grants agent `GenericAuthorization(MsgRevoke)` via the CLI install flow | [`6CBA211FE4EED7DD7ED02F7EE6D1FDDA5804228E56D88C20D4ECAF23B205294B`](https://explore.qore.network/tx/0x6CBA211FE4EED7DD7ED02F7EE6D1FDDA5804228E56D88C20D4ECAF23B205294B) | 0 | 10982299 |
| **Watcher revokes the stranger grant — memo `clawback:80442613807af547`** | [**`A153118C9F291B86348E8C2283EE3A99D0DCD076781A2EA9A69FD1F3D66630F5`**](https://explore.qore.network/tx/0xA153118C9F291B86348E8C2283EE3A99D0DCD076781A2EA9A69FD1F3D66630F5) | **0** | **10982398** |

Verification after the revoke (`LIVE` at the time): the owner grants list held exactly 1 grant (the agent's own `MsgRevoke`, expiry 2026-12-06T17:52:04Z); a spend under the revoked grant is refused on chain (`authorization not found`). **Since then (W-1, same evening) the owner also granted the agent `MsgRevokeAllowance`** (expiry 2026-12-06T19:36:10Z) so the watcher can revoke feegrant allowances live (`C184A33E…`, height 10986637, code 0 — see `docs/EVIDENCE.md`); the list then held exactly those 2 agent grants, and the stranger grant is still gone. **Correction (1 Dec 2026, re-verified live):** those two grants belonged to the retired agent `qor12gcm3…` and were superseded by the 30 Nov 2026 rotation — the deployer re-granted the new agent `qor10f54…` (`MsgRevoke` tx `BD109362…`, `MsgRevokeAllowance` tx `8CB63E40…`, both code 0, expiry 2026-12-07T06:49:08Z). **Superseded again 1 Dec 2026 ~23:12 EET by the 45-day re-grant** (`MsgRevoke` tx `FAED6C62…`, h11106072; `MsgRevokeAllowance` tx `AF774E26…`, h11106078; both code 0, expiry **2027-01-15T20:04:53Z**). Live re-read 2 Dec 2026: exactly 2 grants to `qor10f54…`, both expiring 2027-01-15T20:04:53.442Z; 0 grants to the old agent. Decision-log entry `dec-1f7eaea30026`, hash `1f7eaea300261efbaf83167277aa152ea34eec5c7a1b7356a96ac7fc632cadc0`. This round's decision was **not** anchored on DecisionLog (the fresh owner has no EVM twin in use; the memo + JSONL log carry the proof) — stated here so nobody has to discover it.

**How the revoke tx was itself verified:** the tx decodes on chain to `MsgExec{grantee: qor12gcm3…, msgs: [MsgRevoke{granter: qor1xcex7…, grantee: qor1j8qgkj…, msg_type_url: /cosmos.bank.v1beta1.MsgSend}]}` for round 1 (round 2 identical in shape). The memo anchors the pre-tx decision hash; the stored entry is re-hashed with `txHash` included, so its final hash differs from the memo by design — an auditor recomputing the hash from the entry minus `txHash` gets the memo prefix back exactly.

**The first live attempt failed — and why.** The watcher's first live pass decided `revoke` correctly but the revoke failed on chain: `empty address string is not allowed`. Root cause: the SDK's composers return `{ typeUrl, value: <plain object> }`, and `agentRevokeGrant` nested that plain object inside `MsgExec` — which encodes as empty bytes, so the chain saw a `MsgRevoke` with empty granter/grantee. The failure happened before inclusion (no tx hash, no height), so nothing was revoked and the watcher logged it and would retry. Fix (`packages/watcher/src/signer.ts`): protobuf-encode the inner message with `MsgRevoke.encode(...).finish()` before nesting. Regression test `packages/watcher/test/signer.test.ts` captures the broadcast and decodes the nested message back. The probe proofs were never affected — the probe harness encodes nested messages with the registry. Full story: `docs/EVIDENCE.md` §8.

### Probe run — scope, proved on chain (P0.1–P0.6, A1–A3)

Fresh throwaway accounts, redeploy run, 29 Nov 2026. Machine records: `packages/probes/results/probe-results.json`, `packages/probes/results/adversarial-results.json`. Every tx below was re-checked 29 Nov 2026 (code + height from `/cosmos/tx/v1beta1/txs/{hash}`).

| Probe | Result | Tx | Code | Height |
|---|---|---|---|---|
| P0.1 agent `MsgExec{MsgRevoke}` revokes bad's grant (grants 1 → 0) | PASS | [`59AAD1D21A3EBE977E1B2A04577C18C648F56A3A29BA68A43F2BC2FC26038941`](https://explore.qore.network/tx/0x59AAD1D21A3EBE977E1B2A04577C18C648F56A3A29BA68A43F2BC2FC26038941) | 0 | 10952700 |
| P0.2 agent `MsgExec{MsgRevokeAllowance}` revokes bad's feegrant | PASS | [`8DF458747DE27779D66BF71FC69FF51DB2E3DB0F3A91238BF2FB05954E3BFC6D`](https://explore.qore.network/tx/0x8DF458747DE27779D66BF71FC69FF51DB2E3DB0F3A91238BF2FB05954E3BFC6D) | 0 | 10952704 |
| P0.3 agent `MsgExec{MsgCloseEVMWindow}` | PASS (refused) | — (CheckTx refusal, never included) | 4 | — |
| P0.4 agent `MsgExec{MsgClearEVMDelegation}` / `MsgExec{MsgRevokeAuthenticator}` | PASS (refused, both) | — (CheckTx refusal) | 4 | — |
| P0.5 revoke then spend-after refused | PASS | revoke [`3E9C404355512205EE72F8D755BCA88195E1C701BF7936333A9ABCA43B117B3E`](https://explore.qore.network/tx/0x3E9C404355512205EE72F8D755BCA88195E1C701BF7936333A9ABCA43B117B3E) (10952713); spend-after [`CC6D939B8401958D676E63FC61B6A602CF870E4319AB09F389B7A7272D24045C`](https://explore.qore.network/tx/0xCC6D939B8401958D676E63FC61B6A602CF870E4319AB09F389B7A7272D24045C) (10952715) | 0 / 2 | — |
| P0.5 same-block race | spend REFUSED, revoke ok, same block 10952719 | spend [`DA8D6099092A3D26C2ADDF5D8FF9947074A432B42BDED85ECDCA752F77F72AE3`](https://explore.qore.network/tx/0xDA8D6099092A3D26C2ADDF5D8FF9947074A432B42BDED85ECDCA752F77F72AE3); revoke [`07576E7454772B3D062CB7287E0DFAF19410D37F9F6C5DDBB1739DE24D37AEE6`](https://explore.qore.network/tx/0x07576E7454772B3D062CB7287E0DFAF19410D37F9F6C5DDBB1739DE24D37AEE6) | 2 / 0 | 10952719 |
| P0.6 AI stats + `flagged/{hash}` | PASS | flagged tx `21545D64585BAB9623F24E664D095BEBE1377491AC921B2858CA28F5E64FDB0E` (height 10940663, `anomaly_score "1"`, flags `["unusual_amount"]`) | — | — |
| A1 compromised agent tries `MsgExec{MsgSend}` of owner funds | PASS (refused) | [`2AFDA03F7CB5317A63446457E272368254D1EB8C0A2BAF7A548CC447536CAEB6`](https://explore.qore.network/tx/0x2AFDA03F7CB5317A63446457E272368254D1EB8C0A2BAF7A548CC447536CAEB6) | 2 | 10952812 |
| A2 compromised agent tries `MsgCloseEVMWindow` | PASS (refused) | — (CheckTx refusal) | 4 | — |
| A3 compromised agent revokes the allow-listed good grant | PASS (allowed = griefing, not theft) | [`BEC75ECE0A8775C1C55CAF47C2CFCC9298D4D7F4302192EDCFB0D7A71E8151A2`](https://explore.qore.network/tx/0xBEC75ECE0A8775C1C55CAF47C2CFCC9298D4D7F4302192EDCFB0D7A71E8151A2) | 0 | 10952814 |
| A3 restore: owner re-grants good | PASS | [`E3A254FE7857246E41C8CB425EDE0DCB3A1E11292A555AB3C53607762016AF8E`](https://explore.qore.network/tx/0xE3A254FE7857246E41C8CB425EDE0DCB3A1E11292A555AB3C53607762016AF8E) | 0 | 10952816 |

Refusal text (P0.3/P0.4/A2, and the grant refusal): `found disabled msg type: /qorechain.pqc.v1.MsgCloseEVMWindow: unauthorized` (and the corresponding type for the other two), from `qorechain-core/app/ante_pqc_consent_authz.go:76`.

### Decision anchors on DecisionLog

| Decision | Decision hash | Anchor tx | Block | `anchored()` | `anchoredBy()` |
|---|---|---|---|---|---|
| P0.1 revoke (unknown grantee, `MsgSend`) | `0xe181e81fa535cc7fda87b4e0493f595c9f9904c5e2e90e3a8d6bfd6449ceb061` | [`0x1ec35d6ab1ff079957faa47742dc5b9c478b735c2edd4a6905ed2b1ed0b922b8`](https://explore.qore.network/tx/0x1ec35d6ab1ff079957faa47742dc5b9c478b735c2edd4a6905ed2b1ed0b922b8) | 10952800 | true (`LIVE`) | `0xB9c49f02…` (`LIVE`) |
| P0.2 revoke (unknown grantee feegrant) | `0xbb8203a6f5e1b2d85b62cc355ebc8fafb7f88b627fd889e308024b12ad22d375` | [`0x7e6cf5878f300bb614e4dae42139c2e9bb6f4bc95aac9cb36d7c1eca99149407`](https://explore.qore.network/tx/0x7e6cf5878f300bb614e4dae42139c2e9bb6f4bc95aac9cb36d7c1eca99149407) | 10952802 | true (`LIVE`) | `0xB9c49f02…` (`LIVE`) |
| Live-unblock revoke (round 1) | `0xdd2dcd791d43abf412531d772127b7948ad6c139a79456ef7f4560a42ca7f1cc` | [`0x4d5c66f00d87a92bd9ec67f4102088db65431380b845d41664861245dd5a92a0`](https://explore.qore.network/tx/0x4d5c66f00d87a92bd9ec67f4102088db65431380b845d41664861245dd5a92a0) | 10978331 | true (`LIVE`) | `0x36326F7c…` (`LIVE`) |
| Rotation anchor (unified agent, test decision `dec-1618c0ad25cd`) | `0x1618c0ad25cdb32dc535f300fefa9e2b2d8f6f276fc04c5dc8180ea208d9a693` | [`0x11ec9311d64dbecb5906a85a71878184ad83ab85068575742a5631fd7e482109`](https://explore.qore.network/tx/0x11ec9311d64dbecb5906a85a71878184ad83ab85068575742a5631fd7e482109) | 11009742 | true (`LIVE`) | `0x7a695023…` — the agent itself (`LIVE`) |

### Agent rotation — unified coin-60 key (30 Nov 2026)

The old agent's legacy coin-118 key could not sign EVM transactions for its
own account, so its scoped window (tx `573D13F0…`, block 10996608) never
produced an anchor. The rotation closes that half: a fresh unified account,
funded from the OLD agent's own balance, PQ-registered, opened its own
DecisionLog-only window, and anchored a decision hash through it — with
`anchoredBy` equal to the agent's own EVM address, not the operator's.
**The deployer seed was never used or read.** Full evidence:
`docs/EVIDENCE.md` §13. `scripts/verify-readme.mjs` re-checks every tx
below plus the new agent's PQC account and the anchor's `anchoredBy`.

| Step | Tx | Code | Height |
|---|---|---|---|
| Fund new agent: old agent → new agent, 400,000 uqor | [`A660ED6247470A9C4268BD16D9D714882AF36118F72CBEF374BBECA3EF0A9715`](https://explore.qore.network/tx/A660ED6247470A9C4268BD16D9D714882AF36118F72CBEF374BBECA3EF0A9715) | 0 | 11009607 |
| PQ registration: `MsgRegisterPQCKeyV2` (classical bootstrap) | [`F3EB019FE8AEBB345D7301709AB91FEB3CBFDDA5FC10FF3AD3BF79B3A7B8FF2C`](https://explore.qore.network/tx/F3EB019FE8AEBB345D7301709AB91FEB3CBFDDA5FC10FF3AD3BF79B3A7B8FF2C) | 0 | 11009738 |
| Scoped window: `MsgOpenEVMWindow`, DecisionLog only, 1,200 blocks, 5 txs, 1,000,000 uqor | [`8E481968396FEED0E6487CB52BF4D48466EA99200C849ABF65CF6633AA4C376C`](https://explore.qore.network/tx/8E481968396FEED0E6487CB52BF4D48466EA99200C849ABF65CF6633AA4C376C) | 0 | 11009740 |
| **Anchor from the agent itself** — EVM tx from `0x7a695023…`, DecisionLog `anchor()` | [**`0x11ec9311d64dbecb5906a85a71878184ad83ab85068575742a5631fd7e482109`**](https://explore.qore.network/tx/0x11ec9311d64dbecb5906a85a71878184ad83ab85068575742a5631fd7e482109) | success | **11009742** |

New agent: `qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l`, EVM
`0x7a69502382a0288041e1c1584faefb4ce2a1cc3d` — PQC account `found=true`,
ML-DSA-87, PoP true, 2,592-byte public key (re-read live). Decision hash
`0x1618c0ad25cdb32dc535f300fefa9e2b2d8f6f276fc04c5dc8180ea208d9a693`
(`dec-1618c0ad25cd`): `anchored() == true`, `anchoredBy() ==
0x7a69502382a0288041e1c1584faefb4ce2a1cc3d`. Cosmos-side `MsgEthereumTx`
`FC6C6F1005DA1EDA4790DFBCFDC6C664F5C25C71E4782F1089682DA09FF8A54C`, height
11009742, code 0. Window read-back: `found=true live=true`, opened
11009740, expiry 11010940, `used_txs=1`,
`allowed_targets: ["0xdd957ebb73fde0697b1faad938b777a3dab56b90"]`.
Spend: 0.428 QOR from the old agent (0.4 funded + 0.028 fee) and 0.148213
QOR from the new agent's own balance (0.06 + 0.08 + 0.008213 EVM gas); new
agent balance after all steps 251,787 uqor. No deployer funds used.

**LANDED — owner re-grant (30 Nov 2026 ~06:52 UTC).** The new agent
now holds revoke authority from the deployer: `GenericAuthorization(MsgRevoke)`
tx `BD109362A4A58C393C85EF7A7F7482DC845618BA1FA3C42A492BFF374E212A5E`
(h11014366) and `GenericAuthorization(MsgRevokeAllowance)` tx
`8CB63E40C424D29F1AC0CFFE7DB998D55359BB203389B560E7D2AD9541C511CC`
(h11014373), both code 0, expiry 2026-12-07T06:49:08Z. The deployer
grants list holds exactly these 2 grants to `qor10f54…` and 0 to the old
agent `qor12gcm3…`. Production switched to the new agent
(`AGENT_ADDRESS` → `qor10f54…` in `packages/watcher/src/config.ts` and
`apps/web/src/lib/agent.ts`); the new agent then revoked live under the
§8b test owner — plant `12FD6827…` (h11014786), spend-before `A343E659…`
(h11014790), revoke `61DD9C24…` (h11014795, `MsgExec{MsgRevoke}`, memo
`clawback:dcacf789768fda9c`), anchor `0xcfdfd0e8…` (block 11014798,
`anchoredBy` = the agent), spend-after `8758C7D2…` (h11014800, code 2,
"authorization not found"). The rotation is complete. **Update (1 Dec 2026 ~23:12 EET): the 7-day grants were superseded by a 45-day re-grant** — `MsgRevoke` tx `FAED6C62…` (h11106072), `MsgRevokeAllowance` tx `AF774E26…` (h11106078), both code 0, expiry **2027-01-15T20:04:53Z**. Live re-read 2 Dec 2026: exactly 2 grants to `qor10f54…`, 0 to the old agent. No re-grant is needed before judging week. Full evidence: `docs/EVIDENCE.md` §13.

Records: `contracts/anchor-p01.json`, `contracts/anchor-p02.json`, `contracts/anchor-live-unblock.json` — each holds the canonical JSON, so anyone can recompute `keccak256(canonical JSON)` and check it. The decision HASH is the commitment in both cases; the owner/grantee fields are informational and the contract does not bind them to the hash — the watcher must check that an anchor came from the known watcher/agent address before trusting it.

### Chain AI state (snapshot, not a Clawback measurement)

`SNAPSHOT` — `GET /qorechain/ai/v1/stats`, re-read 2 Dec 2026 ~07:03 EET: `txs_routed 136,986`, `anomalies_detected 983`, `txs_flagged 983`, `txs_rejected 0`, `contracts_scored 0`. These counters move — the README pins the read time, not the values (minutes later, the tile capture below already showed 137,028 routed). `GET /qorechain/ai/v1/config` (re-read 2 Dec 2026): `anomaly_threshold 0.7`, `risk_threshold 0.8`, `anomaly_action ""` (empty — the chain takes no action on flags). There is no list endpoint (list-style routes return 501); the watcher walks transactions itself. The dashboard snapshot in `apps/web/public/snapshot.json` was captured 29 Nov 2026 20:21 EET (`txs_routed 97,876`, `txs_flagged 874`) — same shape, earlier read.

---

## Tests

Re-run by hand on 2 Dec 2026 for this README. Commands are the ones to repeat.

| Suite | Result | Command | When |
|---|---|---|---|
| Foundry (`DecisionLog` + `DecisionLogV2`) | **61/61 pass** (2 suites: v1 + v2 incl. challenge, settle, reputation, fuzz 256 runs) | `forge test` (repo root) | 2 Dec 2026 |
| Watcher vitest | **101 passed, 1 skipped (102 total)** (12 files: rules, explainer, indexer, store, signer, evmAnchor, spending-rules, watch, discovery, heartbeat, seal, config) — the skip is the Postgres store round-trip, which needs a live `DATABASE_URL` | `npm test` in `packages/watcher` | 2 Dec 2026 |
| MCP server vitest | **18/18 pass** (mocked chain incl. v1/v2 anchor verification) | `npm test` in `packages/mcp-server` (build the watcher first: `npm run build` in `packages/watcher`) | 2 Dec 2026 |
| Frontend vitest | **142/142 pass** (12 files) | `npx vitest run` in `apps/web` | 2 Dec 2026 |
| Playwright (desktop + mobile) | **80 passed, 8 failed** (88 total) — 4 stale-expiry assertions × 2 viewports, see triage below | `npx playwright test` in `apps/web` | 2 Dec 2026 |

Notes: the frontend count moved from 103/103 (recorded in `docs/EVIDENCE.md` §5) to 114/114, then to 124/124, then to 142/142 in this round (12 files); the watcher from 42/42 to 45/45, then to 69/69 (unified-key rotation support + `test/evmAnchor.test.ts`), then to 70/70 (failed-revoke hash regression test, `docs/EVIDENCE.md` §14), then to 93/93 (owner2 feegrant restoration + 07:32 staleness regressions, `docs/EVIDENCE.md` §16), then to 98/98 (seal + heartbeat + anchor tests), then to 101 passed + 1 skipped (102 total) on 2 Dec 2026 (Postgres decision log, grant-agent `--days`, pqSign, attack lab); the Foundry suite from 17/17 (v1 only) to 61/61 (v1 + v2: challenge, settle, reputation, agent rotation, fuzz); the MCP suite from 14 to 18 (v1/v2 anchor verification). The numbers above are the ones this README round actually produced (re-run 2 Dec 2026).

**Playwright triage — read this, the number alone misleads.** The full run (80/88, 2 Dec 2026, local preview build) has 8 failures that are 4 tests × 2 viewports, all with the same root cause: the tests hard-code the old expiry `2026-12-06T16:05:28Z` (the round-1 agent grants) in `expect(...).toContainText(...)` — but the live site now correctly shows the 45-day re-grant expiry `2027-01-15T20:04:53.442Z`. The site is right; the tests are stale. The four tests: `e2e.spec.ts:214` (dashboard install link jumps to Protect me), `:400` (wallet connect), `:507` (install section verified live), `:526` (live lab TEAM stranger). Fix: update the four assertions to the live expiry — or assert against the live grants list instead of a hard-coded date. (Out of scope for this README pass; flagged for the coordinator.)

The 30 Nov flaky load gate (4x-CPU-throttled scroll `e2e.spec.ts:366`, Judge B `judge-b-qa.spec.ts:62`) **passed** on this run — those failures are gone.

The unit suites (61/101/18/142) are green. The Playwright figure is a snapshot of a loaded VM, not a verdict on the product — the coordinator's final verification round re-runs the suite on a quiet rig.

---

## Audit

**QCAI Stage 1 — DecisionLog: 85/100, MEDIUM (0 Critical, 0 High, 1 Medium, 1 Low, 1 Info).** Report: <https://dashboard.qorechain.io/audits/QCAIA-1795976969192-422C4A55> · Created 2026-11-29T18:29:29Z, setting "Ethereum (EVM/Solidity)" · Cost: 150 QOR (testnet) · "Quantum Safe: Not scored" on the report (expected on the EVM/Solidity setting).

**Verdict after first-hand code review: 0 real findings.** Full record: [`docs/AUDIT.md`](docs/AUDIT.md), raw report data [`docs/audit/stage-1-2026-11-29.json`](docs/audit/stage-1-2026-11-29.json) (`overallScore 85`, `riskLevel MEDIUM`, `auditId QCAIA-1795976969192-422C4A55` — re-read from the file for this README), verbatim PDF [`docs/audit/stage-1-2026-11-29.pdf`](docs/audit/stage-1-2026-11-29.pdf) (generated locally from the dashboard's public API data; the dashboard's own "Export PDF" button only exists in a signed-in session).

| ID | Severity | Finding | Verdict + evidence |
|---|---|---|---|
| ETH-001 | MEDIUM | "Front-Running Vulnerability in Hash Anchoring" — `anchor()` is permissionless first-write-wins, hash not bound to metadata | **Documented by design.** The contract's own `@dev` audit note (29 Nov 2026, written before the QCAI run) states exactly this. Mitigation is attribution, not prevention: `anchoredBy[decisionHash]` records who anchored first, and an auditor must check the anchorer is the known watcher/agent address. Binding metadata on chain would require the metadata itself on chain, which contradicts the design (watcher log is the source of truth; the contract is only a timestamp anchor). The recommendation's "restrict anchoring to an authorized address" is already noted in the contract as the future option if the watcher address is ever fixed at deploy time. No change. |
| ETH-002 | LOW | "Missing Access Control for Anchor Function" — anyone can anchor | **By design.** The contract holds no funds and grants no permissions; spam costs the spammer gas; a junk anchor of an arbitrary hash is meaningless without the watcher's metadata, and it cannot affect legitimate anchors (different `decisionHash`). No change. |
| ETH-003 | INFO | "No ERC Standard Compliance Required" | **No action.** The auditor itself says "No action required as compliance with ERC standards is not necessary for this use case." No change. |

The deployed contract is the audited source (byte-identical, § Evidence), so the audit applies to what is actually deployed, and no code changed as a result of Stage 1 — no redeploy needed.

**QCAI Stage 2 — DecisionLog: 85/100, MEDIUM (0 Critical, 0 High, 1 Medium, 1 Low, 1 Info).** Same score as Stage 1 on the **same unchanged source** — the findings are the same three themes, reworded. Report: <https://dashboard.qorechain.io/audits/QCAIA-1795980109070-75945E83> (profile short ID #5E83) · Created 2026-11-29T19:21:49Z, setting "Ethereum (EVM/Solidity)" · Cost: 150 QOR (testnet) · "Quantum Safe: Not scored" on the report (expected on the EVM/Solidity setting).

**Verdict after first-hand code review: 0 real findings.** Full record: [`docs/AUDIT.md`](docs/AUDIT.md), raw report data [`docs/audit/stage-2-2026-11-29.json`](docs/audit/stage-2-2026-11-29.json), PDF [`docs/audit/stage-2-2026-11-29.pdf`](docs/audit/stage-2-2026-11-29.pdf) (generated locally from the dashboard's public API data — the dashboard-exported PDF from the user's Chrome is still pending upload).

Note on re-verification: the report page itself is a JavaScript app and its audit API (`/api/proxy/user/audits`) requires authentication — unauthenticated requests return `Missing Authentication Token` / `Unauthorized`. That is why the findings are cited from the committed `docs/audit/` files (public API data) rather than a fresh page scrape, and why `scripts/verify-readme.mjs` checks the report URL is reachable instead of asserting the score.

---

## Scope

| Permission | Can Clawback revoke it? | Evidence |
|---|---|---|
| Cosmos authz grant (`MsgRevoke` via `MsgExec`) | **Yes** | P0.1 + both live revokes, code 0 |
| Feegrant allowance (`MsgRevokeAllowance` via `MsgExec`) | **Yes — live in the watcher** | P0.2 + probe D + W-1 watcher revoke `C184A33E…` (height 10986637, code 0), see § Rules |
| Open EVM window (`MsgCloseEVMWindow`) | **No** — chain refuses inside authz | P0.3, code 4 |
| EIP-7702 delegation (`MsgClearEVMDelegation`) | **No** | P0.4, code 4 |
| Abstract-account authenticator (`MsgRevokeAuthenticator`) | **No** | P0.4, code 4 |
| `MsgGrant`, `MsgUnlockEarly` via authz | **No** — refused inside authz | grant-refusal tx, code 4 |

### The same-block race

Blocks on Diana run ≈ 1.5 s (measured 22 s across 15 blocks at head 10,984,655, 29 Nov 2026). A revoke takes effect from the next block; a later spend is always refused. A **same-block** spend is decided by intra-block ordering and can go either way — it went both ways in our own probes:

- First probe run: spend **succeeded** (spend and revoke both in block 10941023, spend ordered first).
- Previous fresh run: spend **refused** (both in block 10945943, revoke ordered first).
- Redeploy run: spend **refused** (both in block 10952719, revoke ordered first).

Do not claim same-block spends are always stopped or always succeed. The demo says this. Clawback shortens the window to one block; it does not close it.

### Threat model

- **Compromised agent key:** the agent can only submit `MsgExec{MsgRevoke}` / `MsgExec{MsgRevokeAllowance}`. It cannot move funds (A1 refused, code 2), cannot grant (refused, code 4), cannot close windows or clear delegations (code 4). What it *can* do is grief: revoke a legitimate grant (A3, code 0 — allowed by the chain). The owner re-grants, and the decision log shows exactly what happened. Mitigation: the agent key lives in a local file (`chmod 600`, gitignored), the grant expires in 7 days, and the owner can pause the agent by revoking its grant.
- **Front-run anchor:** see [Audit](#audit) — attribution, not prevention.
- **Malicious or mistaken allow-list:** the allow-list is the owner's own list. An allow-listed grantee with an AI flag goes to `review`, never auto-revoke.
- **LLM compromise:** the LLM writes summaries only. Even a fully compromised LLM endpoint cannot cause a revoke or a signature — the rules and the signer do not read it.
- **Chain AI flags are advisory:** the chain flags transactions but takes no action (`txs_rejected 0`, `anomaly_action ""`). Clawback treats a flag as one input to the rules, never as a verdict on its own.
- **What Clawback does not defend against:** a spend that lands in the same block before the revoke (see above); a grant the owner gave directly to a stranger outside the watcher's view window before the watcher first scans; the owner account itself being compromised (then the attacker is the owner); EVM windows and 7702 delegations (out of scope by chain design).

### Other honest limits

- Test accounts were nearly drained by the live runs (member2 0.06 QOR, member0 0.004, member1 0.0004, agent 0.88 QOR at the end of round 2) — a third live round needs faucet funds or a new funded account.
- AI precompiles `0x0B01`/`0x0B02` are not active on testnet (active: 0901, 0A01, 0A02, 0C01); Clawback does not use them.
- The per-grant REST route (`/cosmos/authz/v1beta1/grants/<granter>/<grantee>/<msg>`) answers `code 12 "Not Implemented"` on this LCD — verification uses the granter grants list + the refused spend, not that route.
- The member2 test owner was not reused in round 2 (its mnemonic derives via the legacy coin-118 path while the watcher's `connectKey` uses the SDK canonical derivation, so the address check fails for it); a fresh owner was used instead. The round-1 member2 run stands on its own on-chain evidence above.

---

## Screenshots

**Real screenshots of the live site, taken 2 Dec 2026 ~07:15 EET** with Playwright from the live build — no wallet connected, no transaction approved. The dashboard without a wallet shows the connect state, not live grants; that is what a first visitor sees. The live Chain AI stats in the tiles (137,028 routed, 983 flagged, 0 rejected at capture) are the values the chain reported at capture time; they move, the README does not pin them.

| screenshot | what it proves |
|---|---|
| ![Landing hero](docs/screenshots/tile-hero.webp) | Take a permission back — the revoke-only agent, with live Chain AI stats underneath. |
| ![Proof on chain](docs/screenshots/tile-proof.webp) | Proof on chain, not a promise — four revokes the watcher did itself: `8EB60B65…` run 1 (block 10978102), `A153118C…` run 2 (10982398), `C184A33E…` feegrant (10986637), `61DD9C24…` rotation (11014795) — all code 0. |
| ![Install the agent](docs/screenshots/tile-install.webp) | Install flow: the install grants `MsgRevoke` only — never `MsgRevokeAllowance`. The agent also holds `MsgRevokeAllowance`, granted separately by the deployer — both live, both expiring 2027-01-15. |
| ![Live lab](docs/screenshots/tile-livelab.webp) | Live lab: make a risky grant, watch the watcher revoke it — proven twice end to end. |
| ![Proof log](docs/screenshots/tile-prooflog.webp) | Decision log: every decision hashed and anchored in DecisionLogV2, read live from the chain (29 anchors at capture). |

Re-take them any time: `node apps/web/shot-live.mjs` (Playwright, live site, no wallet), then convert to WebP — see the comment at the top of that script.

---

## Run it yourself

```bash
# Watcher / agent (runs on the OWNER's own machine; keys stay local)
cd packages/watcher
npm install
npm test            # vitest: 101 passed, 1 skipped (102)
npm run build
npx tsx src/cli.ts init                              # agent key, local file chmod 600
npx tsx src/cli.ts grant-agent --owner-key <owner key file> --owner <qor1...>
# ^ grants BOTH halves: GenericAuthorization(MsgRevoke) + (MsgRevokeAllowance), 7 days
npx tsx src/cli.ts watch --owner <qor1...>           # watch loop
npx tsx src/cli.ts scan --owner <qor1...>            # read-only single pass, no agent key
npx tsx src/cli.ts status --owner <qor1...>          # status + recent decisions (hash-checked)
npx tsx src/cli.ts pause --owner-key <owner key file> --owner <qor1...>  # owner revokes the agent's grant
```

**Hosted watcher — always on (30 Nov 2026).** The production watcher also runs
hosted, not only on the operator's machine: Render background worker
[`clawback-watcher`](https://dashboard.render.com/worker/srv-dc6ijh95efls73907dog)
(Docker build from `packages/watcher/Dockerfile`, plan starter, auto-deploy
on push to `main`), watching the deployer owner every 30s with the rotated
production agent (`qor10f54…`). The agent key is a Render secret env var
(`CLAWBACK_AGENT_KEY_JSON`) — never in the image, never in git; see
`render.yaml` + `packages/watcher/render-start.sh`. Live since 30 Nov 2026:
it revoked 7 stale deployer probe grants within minutes of go-live
(`docs/EVIDENCE.md` §15). **Funding — healthy:** the agent holds **47,789,272 uqor (~47.8 QOR)** (live balance read 2 Dec 2026 ~07:05 EET) — the revoke budget is funded; no top-up needed before judging week. (It was nearly dry at 17,571 uqor on 30 Nov ~08:05 UTC — topped up during the 1 Dec funding run.)

Full instructions: `packages/watcher/README.md`. Lab runbook: `docs/LAB.md`. Probe method: `docs/PROBES.md` and `packages/probes/PROBE_REPORT.md`. Agent identity, key custody and the live-lab runbook: `docs/AGENT.md`, `docs/LAB.md`.

```bash
# Contract
forge test           # 61/61
forge script contracts/script/Deploy.s.sol --broadcast   # Diana, chain 9800

# Frontend
cd apps/web
npx vitest run       # 142/142
npx playwright test  # desktop + mobile
```

---

## Verification

**Last verified: 2 Dec 2026** — `node scripts/verify-readme.mjs`: **202/202 checks passed** (contract, receipts, tx payloads, grants lists, PQC accounts, rotation + anchor-from-agent, re-grant to the new agent + live rotation revoke + agent anchors, AI stats, links — see the tables above for the per-item date and method).

```bash
node scripts/verify-readme.mjs
```

Re-checks every on-chain claim and every live link in this README and fails if anything drifted: contract code length + SHA-256, deploy and anchor receipts (status + block), `anchored()`/`anchoredBy()` for both decision hashes, both live revoke txs (code, height, memo, `MsgExec{MsgRevoke}` payload), both owner grants lists (stranger grant gone, agent grants present), agent PQC account (registered, ML-DSA-87, PoP true, 2,592-byte pubkey), AI stats endpoint, and every `https://` link in this file. It does not re-run the test suites and does not assert the QCAI score (see [Audit](#audit) for why).

**For judges, start here:** [`JUDGES.md`](JUDGES.md) is a 5-minute keyless walkthrough (no keys, no wallet) — every check is a copy-paste `curl` against the live chain, tested verbatim from a clean clone on 30 Nov 2026. Cryptography inventory: [`cbom.json`](cbom.json) (CycloneDX 1.6, 21 components) + [`docs/CBOM.md`](docs/CBOM.md).

**Rule: any deploy or fix updates this README in the same commit.** If a number moves, the README moves with it — or the number comes out. The coordinator's final verification round re-runs this script and the test suites before anything ships.

---

## Honesty table

| Claim | Status | Source |
|---|---|---|
| DecisionLog deployed, byte-identical to audited source | `LIVE` | `eth_getCode` + artifact SHA-256, 29 Nov 2026 |
| Watcher revoked a stranger's grant, twice | `LIVE` | Revoke txs `8EB60B65…`, `A153118C…`, code 0 |
| Agent holds exactly two authorizations (45-day, exp 2027-01-15) | `LIVE` 2 Dec 2026 | Deployer grants list: exactly 2 to `qor10f54…` (`MsgRevoke` + `MsgRevokeAllowance`) |
| Spend after revoke refused on chain | `LIVE` (round 1 + 2) | `authorization not found` on the post-revoke spend |
| Scope refusals (window / 7702 / authenticator) | `LIVE` | Probe txs, code 4, `found disabled msg type` |
| Same-block spend sometimes succeeds | `LIVE` | Three probe runs, both outcomes observed |
| AI stats (136,986 routed / 983 flagged / 0 rejected) | `SNAPSHOT` 2 Dec 2026 ~07:03 EET | `GET /qorechain/ai/v1/stats` — counters move |
| Sample decision hash on the landing page | `RECORDED` sample | `apps/web/public/snapshot.json` |
| QCAI 85/100 MEDIUM, 0C/0H/1M/1L/1Info | `RECORDED` 29 Nov 2026 — score + findings in `docs/audit/stage-1-2026-11-29.json` (`overallScore 85`); verdicts (0 real findings) in `docs/AUDIT.md` | [Report](https://dashboard.qorechain.io/audits/QCAIA-1795976969192-422C4A55) |
| QCAI Stage 2 85/100 MEDIUM, 0 real findings | `RECORDED` 29 Nov 2026 — same unchanged source; score + findings in `docs/audit/stage-2-2026-11-29.json`; verdicts in `docs/AUDIT.md` | [Report](https://dashboard.qorechain.io/audits/QCAIA-1795980109070-75945E83) |
| Harsh QA defects, 29 Nov 2026 (VM) | `FIXED — 17/18, LIVE` | 17 of 18 defects fixed in the round and live on Vercel (fix commits `eca7df9`, `bd911e8`, `ed1760e`, `205cbbb`, `39aedf4`, `6a3599e`, `e238f27`). D6 is still open: the MetaMask warning text was never captured — that needs a healthy rig, not a code fix. Suites re-run 29 Nov 2026: forge 17/17, watcher 45/45, frontend 114/114. Full report: `~/workspace/qorechain-friend/harsh-qa-vm-2026-11-29-clawback.md` (outside this repo). |
| Test counts (61 / 101+1 skipped / 18 / 142) | `RECORDED` from runs on 2 Dec 2026 | Commands in § Tests |
| Live site screenshots | `LIVE` capture 2 Dec 2026 ~07:15 EET | `docs/screenshots/`, no wallet |
| Agent balance 47,789,272 uqor (~47.8 QOR) | `LIVE` 2 Dec 2026 ~07:05 EET | `GET /cosmos/bank/v1beta1/balances/qor10f54…` |
| Outside owners (5 planned) | **NONE YET — 0/5** | All owners so far are team test accounts (live-unblock owner, round-2 owner, deployer owner); no outside owner has installed the watcher yet. |

Full evidence file: [`docs/EVIDENCE.md`](docs/EVIDENCE.md) (LIVE/RECORDED/ILLUSTRATION tags throughout). Identity brief (colours, type, what Clawback is not): `apps/web/design/IDENTITY_BRIEF.md`.

## MCP server — the watcher as MCP tools

`packages/mcp-server` exposes the live watcher as a real MCP server
(stdio + Streamable HTTP): `clawback_status`, `clawback_list_grants`,
`clawback_list_decisions`, `clawback_verify_decision`,
`clawback_verify_anchor`, `clawback_heartbeat`, `clawback_summary`, and
`clawback_revoke` — a real on-chain `MsgExec{MsgRevoke}` through the
agent key, only when the rules say `revoke` (dry-run preview first).
Every read tool hits the live chain and the live decision log.

```sh
npx @clawback/mcp-server            # stdio
npx @clawback/mcp-server --http     # Streamable HTTP on :3001/mcp
```

Live proof (30 Nov 2026): the tool revoked a 50,000 uqor lab grant to a
stranger — decision `dec-e116c983149f`, tx
`EA180C8B18A1A942010199D76E06E13E8367C54D3005DD7C69C35E95E104B931`
(code 0), anchor
`0x044d134e591d6a15e7fa61a1fc0eadcb6025c6e13164ec50569b3b674ed55161`
(`anchoredBy` = the agent). Full client transcript:
`packages/mcp-server/test/mcp-client-transcript.md`. Honest limits
(agent funds, no hosted loop in this package, slow cold start) are in
`packages/mcp-server/README.md`.

**Verification covers both anchor contracts (30 Nov 2026).** The v2
switch broke the verify tools: `clawback_verify_decision` reported a
live v1 anchor as unanchored, and `clawback_verify_anchor` refused to
decode v1 anchor txs at all (the build itself failed to compile
against the v2 ABI). Fixed the same day: both tools now read the
contract the anchor tx actually went to — v1 history
(`0xdd95…b90`) or v2 production (`0x53EB…691`) — and report which
one verified it. Unit tests 14 → 18 (mocked EVM RPC: v1 decode, v2
decode with nonce + challenge status, v1 fallback). Fresh live client
run after the fix: the sealed heartbeat `dec-e6ec8a687f80` verifies
`anchored=true, anchoredBy=agent` on DecisionLog (v1, legacy), the
rotation anchor and the MCP revoke anchor both decode and verify, and
decision summaries expose `sealed` / `sealRecipient` (KEM seal
visible through MCP). Keyless walkthrough for judges: [`JUDGES.md`](JUDGES.md).
