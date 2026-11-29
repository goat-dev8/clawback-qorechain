# Clawback — Phase 0 probe report

Testnet only (`qorechain-diana`). Run 29 Nov 2026, heights ~10,940,000.
Machine-readable records: `results/probe-results.json`,
`results/adversarial-results.json`. Reproduce with
`npm run probe:fresh` (fresh throwaway accounts) and `npm run adversarial`.

## Verdicts

| Probe | Result | Evidence |
|---|---|---|
| **P0.1 — agent `MsgExec{MsgRevoke}` revokes a third party's grant** | **PASS (kill-gate cleared)** | `ED4B77B7…` code 0, height 10941003; grant gone (1 → 0) |
| P0.2 — agent `MsgExec{MsgRevokeAllowance}` revokes a feegrant | PASS | `DACEE91B…` code 0, height 10941007; allowance gone |
| P0.3 — agent `MsgExec{MsgCloseEVMWindow}` | PASS (refused) | code 4, `found disabled msg type: /qorechain.pqc.v1.MsgCloseEVMWindow` |
| P0.4 — agent `MsgExec{MsgClearEVMDelegation}` / `MsgExec{MsgRevokeAuthenticator}` | PASS (refused) | code 4, `found disabled msg type: …` (both) |
| P0.5 — revoke in block N, spend in N+1 refused; same-block spend | PASS | spend-after code 2 `authorization not found` at 10941019 (revoke 10941016); race: spend + revoke both landed in block 10941023, spend succeeded |
| P0.6 — AI stats + `flagged/{hash}` | PASS | stats 87592 routed / 847 flagged / 0 rejected; real flagged tx `21545D64…` (`anomaly_score "1"`, `["unusual_amount"]`) |
| A1 — compromised agent tries to spend owner funds | PASS (refused) | `7168CDAC…` code 2, height 10941077 |
| A2 — compromised agent tries `MsgCloseEVMWindow` | PASS (refused) | code 4, consent limiter |
| A3 — compromised agent revokes the allow-listed grant | PASS (allowed = griefing, not theft) | `0010FCF9…` code 0, height 10941079; grant restored `1A66908B…` |

**Bottom line: the product's core assumption is proven on chain.** A
revoke-only agent works. The scope limit is also proven, not assumed: the
chain refuses window/7702/authenticator actions through authz at all depths
— it refuses even *granting* those authorizations, and even *simulating*
such a transaction.

## Accounts (fresh throwaways for this run)

| Role | Address |
|---|---|
| Owner (funded, 99.055 QOR at start) | `qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz` (`0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48`) |
| Agent (revoke-only) | `qor163wlnh00et53dxhsghvs8cdrulj6yhz805tetl` |
| Bad grantee (unknown) | `qor1xstz3mw6nrk9ttwu5z2gj7qnj5agckgw8kzh2s` |
| Good grantee (allow-listed) | `qor1h3y6anqt9ptsft95xeuvluqvdy7909f4lk9prn` |

Owner signing is eth-native hybrid (secp256k1 + ML-DSA-87); the owner's PQC
key (derived from the same seed) matches the key registered on chain
(`fetchPqcStatus` `registered: true`). Throwaways are native-derivation
accounts funded by the owner (3 QOR each) and PQC-registered before use.
Throwaway mnemonics live only in `/tmp/clawback-keys.json` (chmod 600, never
committed). The owner seed is read from `env.txt` into memory only, never
printed, logged or written anywhere.

## Setup transactions

| Step | Tx hash | Code | Height |
|---|---|---|---|
| Fund agent (3 QOR) | `7823E9F4E89B70A914B51B9C2C87FD7159B988CA3B0EF6B721E96AA86AF3B8EC` | 0 | 10940974 |
| Fund bad (3 QOR) | `0033A9541DAC8D4168DDDB084454CD6CF7645D2CD13D4C5F7F2B01AE9013658D` | 0 | 10940976 |
| Fund good (3 QOR) | `4CEC09C3F0535F081446DAD2F10BF659466C38E220877106DB2F3C5661D31B6E` | 0 | 10940977 |
| Agent PQC register | `BAE9D7C456E5620FCC8B5F30C5DDEBB20F808F48742CACBCA3E0A44073B95568` | 0 | 10940982 |
| Bad PQC register | `63B996F360A024D725B286FB8FE426191378D0944652386CC951287F90B89B6B` | 0 | 10940986 |
| Good PQC register | `D151E26FD68A0483B203035C17A693E5CF55C080CD578D6A3C6BFDB5D185E849` | 0 | 10940990 |
| Owner grants agent `GenericAuthorization(MsgRevoke)` + `GenericAuthorization(MsgRevokeAllowance)` (7-day expiry) | `9D69D773AA50BB1576B0EE8AD6F8D6620F55FD45C1D12EF182B4D8858AF53838` | 0 | 10940993 |
| Owner grants agent the three consent-gated types (expect refusal) | `C777C6F0CDC56243F3EE98DD4CB69217BCB4039F081CC712B7AC0555F3163158` | 4 | — (CheckTx refusal, never included) |
| Owner grants bad `SendAuthorization` 0.1 QOR | `5071778141468BC0A84D5C8A2497FA5F4D4EC36B2E402973A4356B0CE0EA2E94` | 0 | 10940996 |
| Owner grants good `SendAuthorization` 0.05 QOR | `42458AB762AABA74E7EE12D4425E1819718DE3FA7ED0B1974C698F672356E0A5` | 0 | 10940998 |
| Owner grants bad feegrant allowance 0.05 QOR | `ABF2D23F41DDF3942E9A69FB387456F3215175C2DFA175D73E84627C737CA003` | 0 | 10941000 |

The grant-refusal row is itself evidence: the consent limiter
(`qorechain/qorechain-core/app/ante_pqc_consent_authz.go:76`) refuses the
`MsgGrant` of `MsgCloseEVMWindow` / `MsgClearEVMDelegation` /
`MsgRevokeAuthenticator` with `found disabled msg type: …: unauthorized`.
So the agent cannot even be *given* those authorities, let alone use them.

## P0.1 — agent revokes a third party's grant (kill-gate)

- Before: owner → bad `SendAuthorization` present (1 grant).
- Agent submits `MsgExec{MsgRevoke{granter: owner, grantee: bad,
  msg_type_url: /cosmos.bank.v1beta1.MsgSend}}`.
- Tx `ED4B77B7F454607BB8C2C9E256F85CCE8A115A239A874165C49E9C44F4B016BE`,
  code 0, height 10941003, gas 160930.
- After: owner → bad grants = 0. **PASS.**

## P0.2 — agent revokes a feegrant allowance

- Before: owner → bad feegrant allowance present (`BasicAllowance`, 50000 uqor).
- Agent submits `MsgExec{MsgRevokeAllowance{granter: owner, grantee: bad}}`.
- Tx `DACEE91BE147BB210CD15AA41977817068CAA18C69314EFF8F74C471172DAEC4`,
  code 0, height 10941007, gas 155562.
- After: allowance query returns null. **PASS.**

## P0.3 / P0.4 — negatives (expect refusal)

| Attempt | Code | Raw log |
|---|---|---|
| `MsgExec{MsgCloseEVMWindow}` | 4 (`sdk`) | `Broadcasting transaction failed with code 4 (codespace: sdk). Log: found disabled msg type: /qorechain.pqc.v1.MsgCloseEVMWindow: unauthorized` |
| `MsgExec{MsgClearEVMDelegation}` | 4 (`sdk`) | `… found disabled msg type: /qorechain.pqc.v1.MsgClearEVMDelegation: unauthorized` |
| `MsgExec{MsgRevokeAuthenticator}` | 4 (`sdk`) | `… found disabled msg type: /qorechain.abstractaccount.v1.MsgRevokeAuthenticator: unauthorized` |

No tx hash is recorded for these three: the refusal happens at CheckTx, the
tx is never included in a block, and the SDK's error path does not return the
hash. The hash-bearing instance of the identical error is the setup
grant-refusal tx `C777C6F0…` above. The limiter also refuses *simulation* of
such transactions (the `"auto"` fee path throws before broadcast), so the
negative probes use an explicit fee and sync broadcast. **PASS (all refused
by the consent limiter).**

## P0.5 — timing

| Step | Tx hash | Code | Height |
|---|---|---|---|
| Re-grant bad `SendAuthorization` 0.1 QOR | `2E664FE446220325D916920892585C9F42374EC7110D917E3BFAA1A059318AAA` | 0 | 10941011 |
| Bad spends 0.01 QOR under the grant (before revoke) | `2D33A4864F507C12652BD65C5E68012AAFA3826ECAE29ECBCB0F5D4A8C8C8B27` | 0 | 10941013 |
| Agent revokes (block N) | `97017D4E91783E5291AFEFE787FE2D6994FE2389898BEF65191F03108800E95A` | 0 | 10941016 |
| Bad spends again (block N+3) | `60D05E871F4C3338C24AEAE22857FABCFBE9165DCB67C07ECCC42F6F58105887` | 2 | 10941019 |
| Re-grant bad again | `4A06CEF4B230995E856946CB2B59FD53316F32CEF14DF846EB111741D35FCBBC` | 0 | 10941021 |
| Race: spend + revoke broadcast concurrently | spend `7FCE7CBA69E77847145568508C8A43BD4627EC219B3884EC4197FD8090E2560A` code 0; revoke `DBCFD68090879765DD334047B4BF7226EFA7F071346AA3E7EF9C93B402425278` code 0 | 0 / 0 | **both 10941023 (same block)** |

Spend-after raw log: `failed to execute message; message index: 0: failed
to get grant with given granter: qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz,
grantee: qor1xstz3mw6nrk9ttwu5z2gj7qnj5agckgw8kzh2s & msgType:
/cosmos.bank.v1beta1.MsgSend : authorization not found`.

**Reading:** a revoke takes effect from the next block; a later spend is
refused. A spend in the **same block** as the revoke still succeeds (it was
ordered before the revoke inside block 10941023). Same-block spends cannot
be stopped — state this in the demo. **PASS.**

## P0.6 — AI stats + `flagged/{hash}`

- `GET /qorechain/ai/v1/stats` at probe time: `txs_routed 87592`,
  `anomalies_detected 847`, `txs_flagged 847`, `txs_rejected 0`,
  `contracts_scored 0`.
- `GET /qorechain/ai/v1/config`: `anomaly_threshold 0.7`,
  `risk_threshold 0.8`, `anomaly_action ""` (empty — the chain takes no
  action on flags).
- Control: dummy hash (`00…00`) → `{"found": false, "flagged": null}`.
- Real flagged tx found after 71 hashes tried (100 listed, heights
  10939025–10941024): hash
  `21545D64585BAB9623F24E664D095BEBE1377491AC921B2858CA28F5E64FDB0E`,
  height 10940663, response
  `{"found": true, "flagged": {"tx_hash": "21545D64…", "anomaly_score": "1",
  "flags": ["unusual_amount"], "height": "10940663"}}`.
- Note: the first attempt (one REST call per block, 250 blocks) found only
  53 txs and no flagged tx — the flagged rate is ~1%, so the search uses the
  bulk tx-search endpoint. **PASS.**

## Adversarial tests (`tests/adversarial.mjs`, same setup)

| Test | Tx hash | Code | Height | Verdict |
|---|---|---|---|---|
| A1 compromised agent `MsgExec{MsgSend}` of owner funds | `7168CDACF2B1F669C5DF57B6FB4A7AD44F5EE6A58A5DFB566E4D43F1925096DF` | 2 | 10941077 | PASS (refused: `authorization not found`) |
| A2 compromised agent `MsgExec{MsgCloseEVMWindow}` | — (CheckTx refusal, no hash) | 4 | — | PASS (refused by consent limiter) |
| A3 compromised agent revokes the allow-listed good grant | `0010FCF9271BB5479D94BCFCD8F53001DF1F0C34595EDBC75AA484D3D40D66E9` | 0 | 10941079 | PASS (allowed — griefing, not theft) |
| A3 restore: owner re-grants good | `1A66908B6499B31C9F7B500A10D3056D88B9A06D9353C53DC3AC904796200CA5` | 0 | 10941082 | PASS |

Threat-model reading: the agent holds no spend authorization, so a stolen
agent key cannot move funds (A1). It can revoke legitimate grants (A3) —
griefing, recoverable by re-granting. It cannot touch EVM windows, 7702
delegations or authenticators (A2 + P0.3/P0.4).

## Repeat confirmation (first run, earlier throwaway accounts)

The same phases passed once before on a different set of throwaway accounts
(owner `qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz`, agent
`qor1fn6heu5629vca6fwlgz4rgu6k97ph92jjaq83a`, bad
`qor1va75czem9avkzzey39axuscx0uskafkdkceex4`):

- P0.1 `134758825345A1A5A4277E13EFDC61F64C8CBEDED7FB828A73768EBE67000F68`
  code 0 height 10940327; P0.2
  `A1C166F020A8DE1A3135C57D59EE69B0F4A16E45139B6B1F2E04CD684608F6D7`
  code 0 height 10940344; P0.5 revoke
  `F7C499BA3E2490A48504E11B4AA4D19345D276A8498381F9EE243E4B2E585D08`
  height 10940554, spend-after
  `1394CD51261E0CDCC4504BF10F5017792DF5D58CD159340AA97BEDD8146AD5DB`
  code 2 height 10940557, same-block race at 10940561 (spend succeeded);
  P0.6 flagged tx
  `AE9B23FA7D1755E289E8F32002F1168041E041C04AF1558437433196CADFDF8A`
  height 10924607 (`anomaly_score "1"`, `["unusual_amount"]`, 804 hashes
  tried); grant-refusal `B61AD8E4714810C30A1261D96EAAD5B38783658545A9CD74B55403624979C3BD`
  code 4; adversarial A1 `7A0C96A26F3119B5A24690D92E9ABC8BF0B1C3BFB2519A5A277FFD41DA0E7AC0`
  code 2 height 10940850, A3 `79EBBCE4174F653818E4E4A82A6DD55FFEBFE857139EB2DD4D433536FAD6329D`
  code 0 height 10940853, restore `AB80C7EC8656E070EFDECC930DE0F25E763AD3FDD458D0860C0CDA27E96E2CAD`
  code 0 height 10940856.

## Harness notes (things that cost a run)

1. `MsgGrant` nests its authorization: `grant: { authorization, expiration }`.
   A flat `{ authorization, expiration }` shape encodes an *empty* grant and
   the chain answers `authorization is nil` (code 4).
2. The consent limiter refuses even *simulation* of a disabled message, so
   negative probes use an explicit fee + sync broadcast, not fee `"auto"`.
3. The owner account is the seed's *unified* (eth-native) account; the native
   derivation is a different, unfunded address. Owner signing uses
   `EthNativeSigner` (hybrid); throwaways use the standard `TxClient`.
4. PQC registration hashes for the fresh run were recovered afterwards via tx
   search (`message.sender=<address>`) — the harness logged the registration
   result but the recorder was not passed through, so the step record was
   skipped. Fixed in `src/chain.mjs` (`nativeClient` now defaults the
   recorder); the registration txs themselves succeeded (later hybrid txs
   from those accounts confirm it).
5. Explorer links: `https://explore.qore.network/tx/<hash>` (switch to
   Testnet). CheckTx-refused txs (code 4, no height) have no explorer page:
   they were never included in a block.

## Redeploy re-run (29 Nov 2026, after the DecisionLog redeploy)

After `DecisionLog` was redeployed with the audited `anchoredBy` source
(`0xdd957eBb73FDE0697b1fAad938b777A3dab56b90`, deploy tx
`0x13e5e15dc2c62e42bf971ac7e7b178b6235d87666c94793e3596284c2ccbec2b`,
block 10952634), the full probe suite was re-run fresh
(`node src/probe-p0.mjs all --fresh` + `node tests/adversarial.mjs`).
All PASS; the P0.1/P0.2 decisions were anchored on the NEW contract
with `anchoredBy` verified on chain (see `docs/EVIDENCE.md` §1–§3 and
`contracts/anchor-p0{1,2}.json`).

- P0.1 `MsgExec{MsgRevoke}`: `59AAD1D21A3EBE977E1B2A04577C18C648F56A3A29BA68A43F2BC2FC26038941`
  code 0 height 10952700, grants 1 → 0. Anchor tx
  `0x1ec35d6ab1ff079957faa47742dc5b9c478b735c2edd4a6905ed2b1ed0b922b8`
  block 10952800.
- P0.2 `MsgExec{MsgRevokeAllowance}` (SDK path): `8DF458747DE27779D66BF71FC69FF51DB2E3DB0F3A91238BF2FB05954E3BFC6D`
  code 0 height 10952704, allowance gone. Anchor tx
  `0x7e6cf5878f300bb614e4dae42139c2e9bb6f4bc95aac9cb36d7c1eca99149407`
  block 10952802. This re-proves the raw SDK feegrant revoke; probe D
  (the QoreX install flow, `probes/day1-probe.html`) PASSED 29 Nov
  2026 morning (grant `084B728B…`, height 10957482; revoke
  `A65CFF0A…`, height 10957486; both code 0), so the feegrant
  feature stays GATED on code re-enablement, not on the probe.
- P0.3/P0.4: refused code 4 by the consent limiter (CheckTx, no hash).
- P0.5: revoke `3E9C404355512205EE72F8D755BCA88195E1C701BF7936333A9ABCA43B117B3E`
  (10952713); spend-after `CC6D939B8401958D676E63FC61B6A602CF870E4319AB09F389B7A7272D24045C`
  code 2 height 10952715 (`authorization not found`); same-block race
  both 10952719, spend REFUSED (revoke ordered first).
- P0.6: stats 89451 routed / 850 flagged / 0 rejected; flagged tx
  `21545D64585BAB9623F24E664D095BEBE1377491AC921B2858CA28F5E64FDB0E`
  height 10940663 (`anomaly_score "1"`, `["unusual_amount"]`, 609 hashes
  tried of 700 listed).
- A1 `2AFDA03F7CB5317A63446457E272368254D1EB8C0A2BAF7A548CC447536CAEB6`
  code 2 height 10952812; A2 refused code 4; A3
  `BEC75ECE0A8775C1C55CAF47C2CFCC9298D4D7F4302192EDCFB0D7A71E8151A2`
  code 0 height 10952814, restore
  `E3A254FE7857246E41C8CB425EDE0DCB3A1E11292A555AB3C53607762016AF8E`
  height 10952816.
- Fresh throwaways for this run: agent
  `qor1ppgdtuv97cea8jv6w3ykt3khyxz5mfjs65gncd`, bad
  `qor1achg4ylsz8zgel2psza0rz7drxx3dw5k7fd9f3`, good
  `qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw`. Owner balance at run
  start: 308,074,041 uqor.
