#!/usr/bin/env node
/**
 * Generate cbom.json — the Clawback Cryptography Bill of Materials
 * (CycloneDX 1.6, bomFormat "CycloneDX").
 *
 * Every version + integrity hash below is read from the repo's own
 * lockfiles (the package-lock.json files, foundry.lock) or computed
 * from the repo's contract sources at generation time — nothing is
 * hand-typed. The two live key entries (ML-DSA-87 + ML-KEM-1024
 * public-key SHA-256) are registry facts verified first-hand on
 * 30 Nov 2026 (see docs/CBOM.md for the re-verification commands);
 * they are constants here because this script must stay deterministic
 * and offline — it never fetches the chain.
 *
 *   node scripts/cbom.mjs            # regenerate cbom.json in place
 *   node scripts/cbom.mjs --check    # exit 1 if cbom.json is stale
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "cbom.json");
const GENERATED = "2026-11-30";

/** Live registry facts, verified first-hand 30 Nov 2026 (docs/CBOM.md). */
const LIVE_KEYS = {
  mldsa87: {
    address: "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
    algorithmId: 1,
    algorithmName: "dilithium5",
    publicKeyBytes: 2592,
    publicKeySha256:
      "1fe20e1737fff7853b41384320c524a474fcc3b27ce2b42b4b4018c231b39e8b",
    possessionProven: true,
    createdHeight: 11009738,
  },
  mlkem1024: {
    address: "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
    algorithmId: 2,
    algorithmName: "mlkem1024",
    publicKeyBytes: 1568,
    publicKeySha256:
      "6a8c7d687692c3942dc5e99dfdce9b5f4ae4fe1d6d6c8529bc0d8e182c6e518a",
    registeredHeight: 11018742,
  },
};

function sha256File(rel) {
  return createHash("sha256").update(readFileSync(path.join(ROOT, rel))).digest("hex");
}

function lockPkg(lockRel, name) {
  const lock = JSON.parse(readFileSync(path.join(ROOT, lockRel), "utf8"));
  const pkgs = lock.packages ?? {};
  for (const [k, v] of Object.entries(pkgs)) {
    if (k === `node_modules/${name}` || k.endsWith(`/node_modules/${name}`)) {
      return { version: v.version, integrity: v.integrity ?? null };
    }
  }
  throw new Error(`cbom: ${name} not found in ${lockRel}`);
}

function lib(name, version, integrity, scope, description) {
  const hashes = [];
  if (integrity) {
    // npm integrity is "sha512-<base64>"; CycloneDX wants hex.
    const [alg, b64] = integrity.split("-", 2);
    hashes.push({
      alg: alg.toUpperCase().replace("SHA", "SHA-"),
      content: Buffer.from(b64, "base64").toString("hex"),
    });
  }
  return {
    type: "library",
    "bom-ref": `pkg:npm/${name.replace("@", "%40")}@${version}`,
    name,
    version,
    purl: `pkg:npm/${name.replace("@", "%40")}@${version}`,
    hashes,
    scope,
    description,
  };
}

function cryptoAsset(ref, name, props) {
  return {
    type: "cryptographic-asset",
    "bom-ref": ref,
    name,
    properties: Object.entries(props).map(([k, v]) => ({ name: k, value: String(v) })),
  };
}

function build() {
  const sdk = lockPkg("packages/watcher/package-lock.json", "@qorechain/sdk");
  const qoreseal = lockPkg("packages/watcher/package-lock.json", "@qorechain/qoreseal");
  const qoresign = lockPkg("packages/watcher/package-lock.json", "@qorechain/qoresign");
  const pqc = lockPkg(
    "packages/watcher/package-lock.json",
    "@qorechain/pqc",
  );
  const viemW = lockPkg("packages/watcher/package-lock.json", "viem");
  const nobleCurvesW = lockPkg("packages/watcher/package-lock.json", "@noble/curves");
  const nobleHashesW = lockPkg("packages/watcher/package-lock.json", "@noble/hashes");
  const bip39W = lockPkg("packages/watcher/package-lock.json", "@scure/bip39");
  const cosmjsCrypto = lockPkg("packages/watcher/package-lock.json", "@cosmjs/crypto");
  const mcpSdk = lockPkg("packages/mcp-server/package-lock.json", "@modelcontextprotocol/sdk");
  const foundry = JSON.parse(readFileSync(path.join(ROOT, "foundry.lock"), "utf8"));
  const forgeStd = foundry["contracts/lib/forge-std"].tag;

  const v2SolSha = sha256File("contracts/DecisionLogV2.sol");
  const v1SolSha = sha256File("contracts/DecisionLog.sol");

  return {
    bomFormat: "CycloneDX",
    specVersion: "1.6",
    version: 1,
    metadata: {
      timestamp: `${GENERATED}T00:00:00Z`,
      tools: [{ vendor: "clawback", name: "scripts/cbom.mjs", version: "1.0.0" }],
      component: {
        type: "application",
        "bom-ref": "clawback@0.1.0",
        name: "clawback",
        version: "0.1.0",
        description:
          "Post-quantum AI agent that watches QoreChain grants and revokes the dangerous ones (Diana testnet).",
      },
      properties: [
        { name: "clawback:generated", value: GENERATED },
        {
          name: "clawback:generator",
          value: "node scripts/cbom.mjs (versions + hashes from lockfiles, contract sources hashed at generation)",
        },
        {
          name: "clawback:live-key-verification",
          value: "ML-DSA-87 + ML-KEM-1024 public-key SHA-256 verified first-hand against the QoreChain PQC/KEM registry 30 Nov 2026; re-verify with the commands in docs/CBOM.md",
        },
      ],
    },
    components: [
      // ---- Cryptographic assets (what the cryptography IS) ----
      cryptoAsset("crypto:mldsa87-agent-key", "ML-DSA-87 agent key (dilithium5)", {
        "crypto:algorithm": "ML-DSA-87 (FIPS 204, Dilithium5)",
        "crypto:key-size-bytes": LIVE_KEYS.mldsa87.publicKeyBytes,
        "crypto:public-key-sha256": LIVE_KEYS.mldsa87.publicKeySha256,
        "crypto:holder": LIVE_KEYS.mldsa87.address,
        "crypto:registry": "GET /qorechain/pqc/v1/account/<agent> — found:true, algorithm_id 1, possessionProven:true",
        "crypto:created-height": LIVE_KEYS.mldsa87.createdHeight,
        "crypto:used-for":
          "Agent identity; ML-DSA-87 signatures on every DecisionLogV2 anchor, verified on chain through the pqcVerify precompile (contracts/DecisionLogV2.sol, packages/watcher/src/evmAnchor.ts)",
        "crypto:implemented-by": "@qorechain/pqc, @qorechain/sdk",
      }),
      cryptoAsset("crypto:mlkem1024-seal-key", "ML-KEM-1024 seal key (QoreSeal)", {
        "crypto:algorithm": "ML-KEM-1024 (FIPS 203)",
        "crypto:key-size-bytes": LIVE_KEYS.mlkem1024.publicKeyBytes,
        "crypto:public-key-sha256": LIVE_KEYS.mlkem1024.publicKeySha256,
        "crypto:holder": LIVE_KEYS.mlkem1024.address,
        "crypto:registry": "GET /qorechain/pqc/v1/kem/<agent> — found:true, algorithm_id 2",
        "crypto:registered-height": LIVE_KEYS.mlkem1024.registeredHeight,
        "crypto:used-for":
          "QoreSeal sealing of every decision payload (packages/watcher/src/seal.ts, mode mlkem); recipient is the agent — the granter has no registered KEM key (registry found:false), so sealing to the granter is impossible until one is registered",
        "crypto:implemented-by": "@qorechain/qoreseal",
        "crypto:live-proof":
          "4 sealed decisions in packages/watcher/data/decisions.jsonl (dec-e6ec8a687f80 et al.); seal-verify re-opens 4/4; dec-e6ec8a687f80 anchored live, tx 0xb313674fe652a14b20cdcd44b4ac38b60a436ef56bda360f8d9d6dfa632f0f40, block 11018779",
      }),
      cryptoAsset("crypto:secp256k1-agent-key", "ECDSA secp256k1 agent key (coin-60)", {
        "crypto:algorithm": "ECDSA over secp256k1",
        "crypto:used-for":
          "Agent's unified EVM account (0x7a69502382a0288041e1c1584faefb4ce2a1cc3d): submits anchor() transactions; the chain attributes the anchor to the agent because the key IS the account (packages/watcher/src/signer.ts, keys.ts)",
        "crypto:implemented-by": "@qorechain/sdk (deriveUnifiedAccount), viem, @noble/curves",
        "crypto:note":
          "Private key material is NEVER in this CBOM. The public key is on chain in the PQC account record (ecdsa_pubkey, hybrid key type).",
      }),
      cryptoAsset("crypto:sha256", "SHA-256", {
        "crypto:algorithm": "SHA-256",
        "crypto:used-for":
          "Decision-log entry hashes (packages/watcher/src/store.ts), QoreSeal envelope + plaintext hashes (packages/watcher/src/seal.ts), contract artifact hashes",
        "crypto:implemented-by": "node:crypto (built-in), @noble/hashes",
      }),
      cryptoAsset("crypto:keccak256", "Keccak-256", {
        "crypto:algorithm": "Keccak-256",
        "crypto:used-for": "EVM addressing and hashing (contract calls, function selectors)",
        "crypto:implemented-by": "viem, @noble/hashes",
      }),
      cryptoAsset("crypto:bip39-mnemonic", "BIP-39 mnemonic (agent key derivation)", {
        "crypto:algorithm": "BIP-39 mnemonic + BIP-32 derivation (coin-60 unified, coin-118 legacy)",
        "crypto:used-for":
          "Derives the agent's keys from its key file (packages/watcher/src/keys.ts, signer.ts). The mnemonic itself is secret and NEVER in this CBOM.",
        "crypto:implemented-by": "@qorechain/sdk, @scure/bip39, @scure/bip32",
      }),
      cryptoAsset("crypto:x25519-not-used", "X25519 — NOT USED", {
        "crypto:algorithm": "X25519 (NOT USED)",
        "crypto:used-for":
          "Explicitly absent: QoreSeal sealing uses mode mlkem because the on-chain KEM registry publishes only the ML-KEM-1024 encapsulation key — there is no X25519 key on chain, so the hybrid seal mode cannot be used for a registry-sourced recipient (packages/watcher/src/seal.ts)",
      }),

      // ---- Libraries that implement the cryptography ----
      lib("@qorechain/sdk", sdk.version, sdk.integrity, "required",
        "PQC key derivation (derivePqcCanonical, deriveUnifiedAccount), hybrid signing, KEM registry reads, EVM window calls."),
      lib("@qorechain/pqc", pqc.version, pqc.integrity, "required",
        "ML-DSA-87 implementation behind @qorechain/sdk; also a direct devDependency of @clawback/watcher (0.2.3) — the Foundry test helper packages/watcher/test/helpers/pqc.mjs signs with it."),
      lib("@qorechain/qoreseal", qoreseal.version, qoreseal.integrity, "required",
        "QoreSeal ML-KEM-1024 seal/open (deriveSealKeys, seal, open)."),
      lib("@qorechain/qoresign", qoresign.version, qoresign.integrity, "required",
        "ML-DSA-87 signing for anchored decisions: packages/watcher/src/evmAnchor.ts signDecision() signs PREFIX + canonical with pqSign (verified 1 Dec 2026 — same deterministic FIPS-204 signatures as the SDK's pqcSign)."),
      lib("viem", viemW.version, viemW.integrity, "required",
        "EVM client: anchor() calls, eth_call reads (anchored/anchoredBy/anchorStatus), Keccak-256."),
      lib("@noble/curves", nobleCurvesW.version, nobleCurvesW.integrity, "required",
        "secp256k1 (watcher resolution; 2.4.0 is also resolved in apps/web and packages/mcp-server)."),
      lib("@noble/hashes", nobleHashesW.version, nobleHashesW.integrity, "required",
        "SHA-256 / Keccak-256 (watcher resolution; 2.4.0 is also resolved in apps/web and packages/mcp-server)."),
      lib("@scure/bip39", bip39W.version, bip39W.integrity, "required",
        "BIP-39 mnemonic handling (watcher resolution; 2.4.0 is also resolved in apps/web and packages/mcp-server)."),
      lib("@cosmjs/crypto", cosmjsCrypto.version, cosmjsCrypto.integrity, "required",
        "Cosmos signing helpers (secp256k1, SHA-256, ripemd160) for the authz/feegrant revoke path."),
      lib("@modelcontextprotocol/sdk", mcpSdk.version, mcpSdk.integrity, "required",
        "Official MCP SDK (stdio + Streamable HTTP transports for packages/mcp-server). No cryptography of its own; listed because the MCP server is part of the audited surface."),
      {
        type: "library",
        "bom-ref": "pkg:generic/node-crypto@24.22.1",
        name: "node:crypto (Node.js built-in)",
        version: "24.22.1",
        description:
          "SHA-256 for decision hashes and seal hashes (packages/watcher/src/store.ts, seal.ts). Version is the Node.js runtime the repo was verified on (node --version, 30 Nov 2026); the module ships with the runtime, not npm.",
        scope: "required",
      },

      // ---- On-chain contracts ----
      {
        type: "file",
        "bom-ref": "contracts/DecisionLogV2.sol",
        name: "contracts/DecisionLogV2.sol",
        version: "0.1.0",
        hashes: [{ alg: "SHA-256", content: v2SolSha }],
        description:
          "DecisionLogV2: PQ-gated anchors (pqcVerify precompile), 1000-block challenge window (challengeByOwner / challengeContradiction), reputation. Deployed 0x53EBdEe08096D256ce37C62442fc35C976F68691, Diana chain 9800, tx 0x55b8acdcebf0255ba46b4100b92b842dd0ea1f941c0e07ebe8fc70a07fb775c8, block 11017665; on-chain code SHA-256 44f0faa94f49ad7a0ec030e7236df059d67a983416da1798529818f4f01249cc (byte-identical to the compiled artifact, see contracts/deployment-v2.json).",
        scope: "required",
      },
      {
        type: "file",
        "bom-ref": "contracts/DecisionLog.sol",
        name: "contracts/DecisionLog.sol",
        version: "0.1.0",
        hashes: [{ alg: "SHA-256", content: v1SolSha }],
        description:
          "DecisionLog v1 (legacy, permissionless): history only since the 30 Nov 2026 v2 switch. Deployed 0xdd957eBb73FDE0697b1fAad938b777A3dab56b90, block 10952634.",
        scope: "required",
      },
      {
        type: "library",
        "bom-ref": `forge-std@${forgeStd.name}`,
        name: "forge-std",
        version: forgeStd.name,
        description: `Foundry test standard library (contracts/lib/forge-std, git rev ${forgeStd.rev}). Test-only; not deployed.`,
        scope: "optional",
      },
    ],
  };
}

const bom = build();
const out = JSON.stringify(bom, null, 2) + "\n";
if (process.argv.includes("--check")) {
  const current = readFileSync(OUT, "utf8");
  if (current !== out) {
    console.error("cbom.json is stale — regenerate with: node scripts/cbom.mjs");
    process.exit(1);
  }
  console.log("cbom.json is current.");
} else {
  writeFileSync(OUT, out);
  console.log(`wrote ${OUT} (${bom.components.length} components)`);
}
