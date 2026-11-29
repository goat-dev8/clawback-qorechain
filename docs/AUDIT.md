# Clawback — audit notes (two-stage QCAI)

Status: 29 Nov 2026. **QCAI Stage 1 DONE, Stage 2 DONE** — see below. No code changed between the stages.
Contract: `DecisionLog`, deployed on Diana at
`0xdd957eBb73FDE0697b1fAad938b777A3dab56b90`
(deploy tx `0x13e5e15d…`, block 10952634; 1,679 bytes).
Source: `contracts/DecisionLog.sol` (Solidity ^0.8.20, no dependencies).
The contract holds no funds and grants no permissions — it only anchors
decision hashes so anyone can check a logged decision existed at a given
time. The watcher (JSONL log) is the source of truth.

## QCAI Stage 1 — DONE (29 Nov 2026)

- **Score: 85/100, MEDIUM** (0 Critical, 0 High, 1 Medium, 1 Low, 1 Info).
- **Report:** https://dashboard.qorechain.io/audits/QCAIA-1795976969192-422C4A55
  (public; created 2026-11-29T18:29:29Z; setting "Ethereum (EVM/Solidity)").
- **Files:** `docs/audit/stage-1-2026-11-29.pdf` (generated locally from the
  dashboard's public API data — the dashboard's own "Export PDF" button is
  only shown in a signed-in session; the PDF content is the verbatim report
  text) + `docs/audit/stage-1-2026-11-29.json` (raw API response).
- **Cost:** 150 QOR (testnet). "Quantum Safe: Not scored" — expected on the
  EVM/Solidity setting.
- **Verdict after first-hand code review: 0 real findings.** The front-running
  property is real but was already documented in the contract itself with
  its mitigation before the audit ran. No code change, no redeploy.

| ID | Severity | Finding | Verdict + evidence |
|----|----------|---------|--------------------|
| ETH-001 | MEDIUM | "Front-Running Vulnerability in Hash Anchoring" — `anchor()` is permissionless first-write-wins, hash not bound to metadata | **DOCUMENTED BY DESIGN.** The contract's own `@dev` audit note (29 Nov 2026, written before the QCAI run) states exactly this: "anchoring is permissionless and first-write-wins, so the hash is NOT bound to the metadata by this contract — a front-runner could anchor a hash first with different metadata. The mitigation recorded here is attribution, not prevention: `anchoredBy[decisionHash]` records who anchored first, and the event carries it, so an auditor MUST check that the anchorer is the known watcher/agent address before trusting an anchor." Binding metadata on chain would require the metadata itself on chain, which contradicts the design (watcher log is the source of truth; the contract is only a timestamp anchor). The recommendation's "restrict anchoring to an authorized address" is already noted in the contract as the future option if the watcher address is ever fixed at deploy time. No change. |
| ETH-002 | LOW | "Missing Access Control for Anchor Function" — anyone can anchor | **BY DESIGN.** Same reasoning as ETH-001: the contract holds no funds and grants no permissions; spam costs the spammer gas; a junk anchor of an arbitrary hash is meaningless without the watcher's metadata, and it cannot affect legitimate anchors (different `decisionHash`). No change. |
| ETH-003 | INFO | "No ERC Standard Compliance Required" | **NO ACTION.** The auditor itself says "No action required as compliance with ERC standards is not necessary for this use case." No change. |

## QCAI Stage 2 — DONE (29 Nov 2026)

- **Score: 85/100, MEDIUM** (0 Critical, 0 High, 1 Medium, 1 Low, 1 Info).
  Same score as Stage 1 on the **same unchanged source** — the findings
  are the same three themes, reworded.
- **Report:** listed on the profile's Audit tab as **#5E83** (setting
  "Ethereum (EVM/Solidity)"). The dashboard does not expose a separate
  per-report URL for Stage 2 runs — the report renders inline on the
  auditor page.
- **Files:** `docs/audit/stage-2-2026-11-29.pdf` — **pending upload**:
  the dashboard-exported PDF was downloaded to the user's Chrome; it
  still needs to be uploaded here and saved under that name.
- **Cost:** 150 QOR (testnet). "Quantum Safe: Not scored" — expected on
  the EVM/Solidity setting.
- **Verdict after first-hand code review: 0 real findings.** Same
  verdicts as Stage 1; no code change, no redeploy.

| Severity | Finding | Verdict + evidence |
|----------|---------|--------------------|
| MEDIUM | "Front-Running Vulnerability in Hash Anchoring" | **DOCUMENTED BY DESIGN.** Same as Stage 1 ETH-001: the contract's own `@dev` audit note (written before the QCAI runs) states anchoring is permissionless first-write-wins and the mitigation is attribution (`anchoredBy` + event), not prevention. An auditor must check the anchorer is the known watcher/agent address. No change. |
| LOW | "Missing Access Control for Anchor Function" | **BY DESIGN.** Same as Stage 1 ETH-002: the contract holds no funds and grants no permissions; spam costs the spammer gas; a junk anchor is meaningless without the watcher's metadata. No change. |
| INFO | "No ERC Standard Compliance Required" | **NO ACTION.** The auditor itself says no action is required. No change. |

## Stage 2

All Stage 1 findings are worked through above and **no code changed**, so
Stage 2 can run now on the same source with the same "Ethereum
(EVM/Solidity)" setting — no redeploy needed. Run it, save the PDF to
`docs/audit/`, and record the score + findings here the same way.
