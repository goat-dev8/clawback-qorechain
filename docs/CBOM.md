# Clawback CBOM — Cryptography Bill of Materials

**File:** [`cbom.json`](../cbom.json) (CycloneDX 1.6) · **Generated:** 30 Nov 2026 ·
**Generator:** [`scripts/cbom.mjs`](../scripts/cbom.mjs)

This is the cryptography inventory of the Clawback watcher, MCP server,
contracts, and site — every algorithm, every key, and every library that
implements them, with exact versions and hashes. A judge (or an auditor)
should be able to answer "what crypto does this project depend on, and
where is it proven?" from this file alone.

## Regenerate / verify

```sh
node scripts/cbom.mjs          # regenerate cbom.json in place
node scripts/cbom.mjs --check  # exit 1 if cbom.json is stale
```

The generator reads versions + integrity hashes from the repo's own
lockfiles (`packages/watcher/package-lock.json`,
`packages/mcp-server/package-lock.json`, `foundry.lock`) and hashes the
contract sources at generation time. Nothing in the file is hand-typed
except the two live key entries below, which are registry facts — the
generator stays offline and deterministic on purpose.

## The cryptography, in one table

| Asset | Where it lives | Live proof |
|---|---|---|
| **ML-DSA-87** (dilithium5) | Agent identity + every DecisionLogV2 anchor signature, verified on chain via the `pqcVerify` precompile | PQC registry `found:true`, algorithm_id 1, PoP true, pubkey 2,592 bytes, SHA-256 `1fe20e17…` (re-verify below) |
| **ML-KEM-1024** (QoreSeal) | Seals every decision payload (`packages/watcher/src/seal.ts`, mode `mlkem`) | KEM registry `found:true`, algorithm_id 2, pubkey 1,568 bytes, SHA-256 `6a8c7d68…`, registered height 11018742; 4 sealed decisions in the log, `seal-verify` 4/4, one anchored live (tx `0xb313674f…`, block 11018779) |
| **ECDSA secp256k1** | Agent's unified EVM account — submits `anchor()` txs | The key IS the account (`0x7a695023…`); pubkey on chain in the PQC account record (hybrid key type) |
| **SHA-256** | Decision-log entry hashes, seal envelope/plaintext hashes | `node:crypto` + `@noble/hashes`; recomputed by `clawback verify` / `seal-verify` |
| **Keccak-256** | EVM addressing + hashing | `viem` |
| **BIP-39 mnemonic** | Agent key derivation only | Secret — never in this CBOM, never logged, never committed |

## Honest exclusions and limits

- **X25519 is NOT used.** QoreSeal sealing uses mode `mlkem` because
  the on-chain KEM registry publishes only the ML-KEM-1024
  encapsulation key — there is no X25519 key on chain, so the hybrid
  seal mode cannot be used for a registry-sourced recipient. The CBOM
  records this as an explicit `X25519 — NOT USED` asset so the absence
  is a statement, not an oversight.
- **Sealing recipient is the agent, not the granter.** The granter
  (deployer) has no registered KEM key (registry `found:false`,
  re-confirmed live 30 Nov 2026), so sealing to the granter is
  impossible until a key is registered for that address — and
  registering it has no authorized path available to this watcher
  (QoreX refuses `MsgRegisterKEMKey` from any website; signing with
  the deployer key locally would need the env seed, which is
  forbidden). Sealing to the agent's registered key proves the
  mechanism end to end; the confidentiality gain lands when the
  recipient flips to the granter (`CLAWBACK_SEAL_RECIPIENT`, no code
  change). Full reasoning: `docs/KEM_HEARTBEAT_ATTACK_LAB.md` §1.
- **`@qorechain/qoresign` is imported by the watcher.** `packages/watcher/src/evmAnchor.ts` `signDecision()` signs every anchored decision with `pqSign` from `@qorechain/qoresign` 0.2.0 (since 1 Dec 2026; previously the ML-DSA-87 path went through `@qorechain/sdk` → `@qorechain/pqc` 0.2.3 — same deterministic FIPS-204 signatures, verified by the existing `evmAnchor.test.ts` cross-check which verifies with the SDK's `pqcVerify`). It is listed in the CBOM as `required`.
- **`@qorechain/pqc` is a direct devDependency of the watcher** (0.2.3, since 1 Dec 2026): the Foundry test helper `packages/watcher/test/helpers/pqc.mjs` imports it to sign test vectors. Test-only use — it is not on the production path.
- **Version skew is recorded, not hidden.** `@noble/curves` /
  `@noble/hashes` / `@scure/bip39` resolve to different versions in
  different packages (watcher 1.9.7/1.8.0/1.6.0 vs web + MCP server
  2.4.0). The CBOM lists the watcher resolution, which is the one on
  the revoke/seal/anchor path, and notes the others.
- **The vendored `scripts/ethers.umd.min.js`** (browser deploy page
  helper) is not a crypto dependency of the watcher and is not in the
  CBOM; it is a build-time artifact for the deploy page only.

## Re-verify the live key hashes (no keys, no wallet)

```sh
# ML-DSA-87 public key SHA-256 (expect 1fe20e1737fff785…)
curl -s "https://api-testnet.qore.host/qorechain/pqc/v1/account/qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l" \
  | python3 -c "import json,sys,hashlib,base64; d=json.load(sys.stdin)['account']; print(hashlib.sha256(base64.b64decode(d['public_key'])).hexdigest(), len(base64.b64decode(d['public_key'])))"

# ML-KEM-1024 public key SHA-256 (expect 6a8c7d687692c394…)
curl -s "https://api-testnet.qore.host/qorechain/pqc/v1/kem/qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l" \
  | python3 -c "import json,sys,hashlib,base64; k=json.load(sys.stdin)['key']; print(hashlib.sha256(base64.b64decode(k['public_key'])).hexdigest(), len(base64.b64decode(k['public_key'])))"

# Granter KEM: expect found:false
curl -s "https://api-testnet.qore.host/qorechain/pqc/v1/kem/qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz"

# Sealed decisions still open: 4/4 field-matched
cd packages/watcher && node dist/cli.js seal-verify
```

## Contracts in the CBOM

`DecisionLogV2.sol` is listed with its source SHA-256 and the deployed
on-chain code SHA-256 (`44f0faa9…`, byte-identical to the compiled
artifact — see `contracts/deployment-v2.json`); `DecisionLog.sol` (v1)
is listed as history. The CBOM covers cryptography, not the full
dependency tree — for the full tree, read the lockfiles.
