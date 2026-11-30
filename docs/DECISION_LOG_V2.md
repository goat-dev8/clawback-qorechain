# DecisionLogV2 — the immune-system log

Clawback is not a revoke button. It is an **immune system for AI agents**:
a watcher that detects a dangerous grant, decides (keep / revoke / review),
and anchors that decision where anyone can audit it. v1 proved the loop
works (live revokes, agent-anchored hashes) — but the anchor itself was
the weak cell: permissionless, first-write-wins, protected only by
attribution. v2 makes the anchor itself trustworthy.

## 1. PQ-verified anchors (the v1 hole, closed)

**v1 flaw (audit note, DecisionLog.sol):** anyone could anchor any hash
first with wrong metadata; the legitimate anchor then reverted, and the
only defence was checking `anchoredBy` against the known watcher address.

**v2 rule:** an anchor lands ONLY with a valid **ML-DSA-87 signature from
the agent's own post-quantum key**, verified **on chain** through the
`pqcVerify` precompile (`0x0A01`) — same fail-closed pattern as the
Tillmark checkout (`pqcKeyStatus` + `pqcVerify`, registered + algorithm 1
+ 2592-byte pubkey + possession proven, precompile-inactive reverts).

- The agent signs the **canonical decision message** (byte-exact):
  `clawback:decision-v2|<chainId>|<contract>|<agent>|<decisionHash>|<owner>|<grantee>|<msgTypeUrl>|<decision>|<nonce>`
  (addresses + hash lowercase hex, chainId/decision/nonce decimal),
  as **QoreX signArbitrary bytes**: `qorechain-msg-v1|qorechain-diana|` +
  canonical. A signature made over the raw message does NOT verify.
- The message binds chain + contract + agent + every decision field +
  **sequential per-agent nonce**: no replay across chains, deployments,
  agents, decisions, or a second time. Anchors must land in nonce order.
- **Anyone may submit the transaction** (relayer model): the submitter
  pays gas, the agent's signature does the trusting. A relayer can
  censor, never forge. `anchoredBy` is now the **signer** (the agent),
  never `msg.sender` — attribution is cryptographic, not circumstantial.
- `verifyAnchor(...)` is a gas-free `eth_call` pre-check ("would this
  triple anchor?"), and `agentKeyStatus(...)` exposes the live key read
  for dashboards. The v1-compatible `anchored()` / `anchoredBy()` reads
  are kept so the watcher migration is a one-line address change plus
  the new calldata.

## 2. Challenges + reputation (self-accountability)

Every anchor lives in a **challenge window of 1000 blocks (~25 min)**.
Inside it, anyone can hold the agent to account. Two grounds, both
fully checkable on chain:

| Ground | Who | Evidence (on-chain verifiable) |
|---|---|---|
| **Self-contradiction** (`challengeContradiction`) | anyone | A LATER agent-signed decision for the SAME grant (owner, grantee, msgTypeUrl) with a DIFFERENT verdict and a HIGHER nonce — the agent's own key proving it flipped its verdict |
| **Owner veto** (`challengeByOwner`) | the anchor's owner address | `msg.sender == anchor.owner` — the body the immune system protects overrules it |

An upheld challenge marks the anchor `CHALLENGED` and docks the agent's
**on-chain reputation by 10** (floor 0). One contradiction record can
only be spent once (`contradictionUsed`) — one flipped verdict, one penalty.

**Why no bond / no griefing:** a failed challenge just reverts — the
challenger pays gas and nothing else. No bond is needed because the
evidence is cryptographic: you cannot even open a challenge without a
real agent signature or the owner's own address, so griefing cannot
touch reputation. (The one trust assumption is the owner veto itself:
a compromised owner key can dock its own agent. That is by design —
the agent serves the owner, not the other way round.)

**Reputation accumulates:** every agent starts at **100**. An anchor
that survives its window unchallenged can be settled by anyone
(`settle`, permissionless keeper call) and banks **+1** (cap **200**).
Ten good decisions repay one bad one. Rotation (`setAgent`, owner only)
does not wash reputation: a returning agent keeps its record; a new
agent starts at 100.

| Event | Reputation |
|---|---|
| Anchor settled unchallenged | +1 (cap 200) |
| Challenge upheld (either ground) | −10 (floor 0) |
| Failed challenge | 0 (challenger pays gas only) |

Lifecycle: `0 NONE → 1 LIVE (in window) → 2 CHALLENGED` or `→ 3 SETTLED`.

## 3. Live evidence

### Proven live on Diana (30 Nov 2026, before deploy)

`node scripts/v2-sign.mjs` (no browser, no deployer key, no env seed —
the agent's own test-wallet key file, the same key the watcher signs
revokes with; mnemonic/secret never printed or stored):

- Agent PQ key live: `pqcKeyStatus` precompile (`0x0A02`, `eth_call`) —
  **registered=true, algorithmId=1 (ML-DSA-87), pubkey 2592 bytes,
  possessionProven=true**, and the on-chain pubkey is byte-identical to
  the keypair derived from the agent key file.
- Real ML-DSA-87 signature over the exact canonical message (probe
  decision `0x758bb2b00125f8f6919cc704ebd0320ed53135c2e3585e8b0258b11c55d72f24`,
  nonce 0): **off-chain `pqcVerify` true, on-chain `pqcVerify`
  precompile (`0x0A01`, `eth_call`) true**; tampered message **false**;
  wrong-message signature **false**. The whole PQ gate behaves as the
  contract requires, against the live precompiles.
- JS ↔ Solidity byte parity: `testDecisionMessageMatchesJsBuilder`
  asserts the JS builder's output equals `decisionMessage()` exactly.
- Full proof file: `scripts/v2-precompile-proof.json`.

### Deployed + proven live on Diana (30 Nov 2026, ~10:10–10:40 EET)

**DecisionLogV2 `0x53EBdEe08096D256ce37C62442fc35C976F68691`** — deploy tx
`0x55b8acdcebf0255ba46b4100b92b842dd0ea1f941c0e07ebe8fc70a07fb775c8`,
block 11017665, status 1, gas 3,683,487 (fee 0.414 QOR), 16,492 bytes.
Byte-identical to the compiled artifact (see the note in
`contracts/deployment-v2.json`: the deploy page's raw-hash check is a
false alarm — `owner` is the only immutable, and patching it in
reproduces the on-chain sha256 exactly). Agent
`0x7a695023…`, owner `0xB9c49f02…`, reputation starts at 100.

Full tx-by-tx record: `contracts/deployment-v2.json`. What landed:

- **anchor #1** (nonce 0) — tx `0xcceed30c…`, block 11017761, status 1:
  anchored, LIVE, rep 100. First pqcVerify-gated anchor on chain.
- **anchor-bad, first attempt** — tx `0xddebeec6…`, block 11017780,
  status 0: refused on chain, but the revert was `AlreadyAnchored`
  (it reused anchor #1's hash), so the reason is confounded — it
  proves refusal, not the bad-signature gate.
- **owner-veto challenge #1** — tx `0x15078443…`, block 11018146:
  anchor #1 CHALLENGED, rep 100 → 90.
- **anchor #2** (nonce 1) — tx `0xde929c89…`, block 11018155, status 1:
  anchored, LIVE, rep 90. **Settled (Phase C, 30 Nov ~11:00 EET)** — tx
  `0x39c7d1c2…`, block 11019174, status 1, gas 43,739: anchor #2 status 3
  (SETTLED), rep 80 → 81. Final on-chain state: anchor #1 CHALLENGED,
  anchor #2 SETTLED, anchor #3 CHALLENGED, reputation 81, agentNonce 3.
- **anchor #3** (nonce 2) — tx `0x50a67f0b…`, block 11018174, status 1:
  anchored, LIVE, rep 90.
- **contradiction challenge #3** — tx `0xeb272275…`, block 11018183:
  anchor #3 CHALLENGED, rep 90 → 80. (The challenge verifies the
  agent's later signature but does not consume `agentNonce` — it stays
  3; the contradiction signature could still anchor its own hash, a
  different agent-signed decision, which is authorized, not a replay.)
- **bad-fresh (CLEAN bad-signature test)** — tx `0xf49e55dd…`, block
  11018262, status 0: a fresh hash + a signature made for a different
  message, nonce 3. `eth_call` reverted `BadAgentSignature`
  (`0x8ab00260`); the on-chain receipt is status 0; the fresh hash
  stays unanchored and `agentNonce` stays 3. This is the isolated
  proof the first anchor-bad test could not give (proof file:
  `scripts/v2-bad-fresh.json`).

`verifyAnchor` note: it requires `nonce == agentNonce` (current), so an
anchor reports `(false, false, false)` before its turn — the page's
"WARNING: does NOT verify" lines for anchor #2/#3 before anchor #1
lands are expected, not defects; each anchor verifies exactly when its
nonce comes due. Deployer spend for the whole v2 sequence: 0.879 QOR
(878,767 uqor); window-2 (tx `0x2D714A21…`, height 11018023, expiry
11035303) still live with ~810k uqor of quota left.

### Still to run

The merge into main — after a fresh independent re-judge of the v2
story. The production switch itself is DONE on branch
`decisionlog-v2` (30 Nov 2026): the watcher signs + anchors via the
v2 path (`packages/watcher/src/evmAnchor.ts`), `DECISION_LOG_DEFAULT`
and the frontend point at v2, `verify-readme` asserts the v2 proofs
(126 checks green), and the watcher itself anchored nonce 3 live
(tx `0xabc56f84…`, block 11019584, status LIVE, rep 81). After the
merge, the hosted watcher (Render, D5) must be redeployed with the
merged code — it still runs main/v1 and opened a fresh v1-scoped
window at height 11019589 after the v2 anchor landed.

## 4. Deploy + live tests (browser handoff)

The deployer cannot be funded any other way: the agent holds only
~0.125 QOR and there is no public faucet (dashboard faucet is sign-in
only), while the v2 deployment alone costs ~3.8M gas (~0.43 QOR at
112.5 gwei). The deployer key is never used for local signing (env
seed ban), so deployment goes through the VM Chrome MetaMask (:9227),
which already holds the deployer:

1. **Build the page:** `node scripts/v2-build-deploy-page.mjs`
   (embeds the exact compiled bytecode + ABI; re-run after any
   contract change).
2. **Open `scripts/v2-browser-deploy.html` in VM Chrome :9227**
   (MetaMask unlocked, Diana). Steps 0–1: connect (must be
   `0xB9c49f02…`), check the deployer EVM window (deploy needs a live
   one — QoreX step4 screen if missing), deploy. The page verifies
   the on-chain code is byte-identical (16,492 bytes, sha256
   `351166f4…`) before continuing.
3. **On the build machine:** `node scripts/v2-sign.mjs <contract>`
   → writes `scripts/v2-signatures.json` (3 anchor signatures nonces
   0/1/2, contradiction signature nonce 3, wrong-message signature).
4. **Back in the page:** paste the JSON (step 2), run the `verifyAnchor`
   pre-checks, then steps 3–9: anchor #1 good, anchor #1 bad (on-chain
   revert receipt), owner-veto challenge #1, anchor #2, anchor #3,
   contradiction challenge #3, settle #2 (after its 1000-block window
   — the page shows the countdown; Phase B is a second sitting ~25 min
   after the anchors). Copy the summary JSON into the report.
5. **Fill `contracts/deployment-v2.json`** with the real address /
   deploy tx / block / gas, and record every tx + fee.

## 5. Security notes (honest limits)

- The contract holds no funds and grants no permissions. It is the
  audit trail, not the authority.
- A contradiction challenge needs the agent to have actually signed a
  later, different verdict for the same grant. An agent that never
  flips can only be challenged by its owner. That is the design's
  boundary: the chain can prove self-contradiction and owner dissent,
  not ground truth about whether a grant was "really" dangerous.
- `settle` is permissionless by design (anyone banks the agent's +1);
  that is harmless — settling only pays out after the window, and only
  to the agent's reputation, never funds.
- The owner-veto path trusts the owner address. If the owner's EVM key
  is compromised, the attacker can dock reputation — but cannot forge
  anchors (those need the agent's PQ key) and cannot move funds.
- Signatures are deterministic ML-DSA-87 (FIPS-204, rnd = zeros) via
  the SDK — the same `(secretKey, message)` always yields the same
  signature. Replays are stopped by the nonce + contract binding, not
  by signature randomness.
