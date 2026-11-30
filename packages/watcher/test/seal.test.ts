import { describe, expect, it } from "vitest";
import {
  deriveSealKeys,
  open,
  parseEnvelope,
  recipientOf,
  seal,
} from "@qorechain/qoreseal";
import { CHAIN_ID } from "../src/config.js";
import { SEAL_PURPOSE, sealPlaintextJson, sha256Hex, type SealPlaintext } from "../src/seal.js";
import { Store, buildDecisionEntry } from "../src/store.js";
import { buildSealedEntry } from "../src/watch.js";

// Well-known BIP-39 test-vector mnemonic — no value, never funded.
// Its seal keys stand in for the agent's in these offline tests; the
// live proof (register + fetchKemKey + seal-verify on chain) runs in
// the seal-status / seal-verify CLI commands, not here.
const TEST_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const RECIPIENT = "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l";

function testDetails(): SealPlaintext {
  return {
    owner: "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
    grantee: "qor1lwde06upms3923ldzcurtt5ex2xujg6kcpl55l",
    kind: "authz",
    msgTypeUrl: "/cosmos.bank.v1beta1.MsgSend",
    decision: "revoke",
    rulesHit: ["R-UNKNOWN"],
    explanation: "Unknown grantee with a 0.05 QOR send grant.",
    llmText: null,
    llmPrompt: null,
    aiFlagged: false,
    grantExpiration: "2026-12-07T06:49:08.782Z",
    ts: "2026-11-30T09:00:00.000Z",
  };
}

describe("QoreSeal decision envelopes (offline, real @qorechain/qoreseal)", () => {
  it("seals to a registry-shaped ML-KEM-1024 key and opens to the same plaintext", () => {
    const keys = deriveSealKeys({ mnemonic: TEST_MNEMONIC });
    expect(keys.mlkemPublicKey.length).toBe(1568);
    const details = testDetails();
    const plaintext = new TextEncoder().encode(sealPlaintextJson(details));
    const envelope = seal({
      chainId: CHAIN_ID,
      purpose: SEAL_PURPOSE,
      recipients: [recipientOf(keys)],
      plaintext,
      mode: "mlkem",
    });
    // Envelope structure: version 1, mlkem mode, exactly one entry.
    const parsed = parseEnvelope(envelope);
    expect(parsed.mode).toBe("mlkem");
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0].mlkemCiphertext.length).toBe(1568);
    // The registered-key holder opens it to exactly the sealed JSON.
    const opened = open({
      chainId: CHAIN_ID,
      purpose: SEAL_PURPOSE,
      envelope,
      keys,
    });
    expect(new TextDecoder().decode(opened)).toBe(sealPlaintextJson(details));
    expect(JSON.parse(new TextDecoder().decode(opened))).toEqual(details);
    // A different mnemonic's keys cannot open it.
    const other = deriveSealKeys({
      mnemonic:
        "zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong",
    });
    expect(() =>
      open({ chainId: CHAIN_ID, purpose: SEAL_PURPOSE, envelope, keys: other }),
    ).toThrow();
    // Wrong purpose cannot open it either (purpose is bound into the KDF).
    expect(() =>
      open({ chainId: CHAIN_ID, purpose: "something-else", envelope, keys }),
    ).toThrow();
  });

  it("plaintextSha256 commits to the sealed content", () => {
    const details = testDetails();
    expect(sha256Hex(sealPlaintextJson(details))).toBe(
      sha256Hex(new TextEncoder().encode(sealPlaintextJson(details))),
    );
    expect(sha256Hex(sealPlaintextJson({ ...details, decision: "keep" }))).not.toBe(
      sha256Hex(sealPlaintextJson(details)),
    );
  });
});

describe("buildSealedEntry", () => {
  // Structural stub of Sealer delegating to the real seal() — proves
  // the entry integration (sealed field present, hash commits to it,
  // log verifies) without any chain access.
  function stubSealer() {
    const keys = deriveSealKeys({ mnemonic: TEST_MNEMONIC });
    return {
      recipient: {
        address: RECIPIENT,
        mlkemPublicKey: keys.mlkemPublicKey,
        registeredHeight: 11000000n,
        isAgent: true,
      },
      agentSealKeys: keys,
      sealDecision(details: SealPlaintext) {
        const plaintext = new TextEncoder().encode(sealPlaintextJson(details));
        const envelope = seal({
          chainId: CHAIN_ID,
          purpose: SEAL_PURPOSE,
          recipients: [{ mlkemPublicKey: keys.mlkemPublicKey }],
          plaintext,
          mode: "mlkem",
        });
        return {
          recipient: RECIPIENT,
          algorithm: "mlkem1024" as const,
          mode: "mlkem" as const,
          envelope: Buffer.from(envelope).toString("base64"),
          envelopeSha256: sha256Hex(envelope),
          plaintextSha256: sha256Hex(plaintext),
        };
      },
      openDecision() {
        throw new Error("stub");
      },
    };
  }

  const base = {
    owner: "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
    grantee: "qor1lwde06upms3923ldzcurtt5ex2xujg6kcpl55l",
    kind: "authz",
    msgTypeUrl: "/cosmos.bank.v1beta1.MsgSend",
    decision: "revoke" as const,
    rulesHit: ["R-UNKNOWN"],
    explanation: "Unknown grantee with a 0.05 QOR send grant.",
    llmText: null,
    llmPrompt: null,
    aiFlagged: false,
    txHash: null as string | null,
    grantExpiration: "2026-12-07T06:49:08.782Z",
    ts: "2026-11-30T09:00:00.000Z",
  };

  it("seals the entry, hashes the envelope, and verifies", () => {
    const entry = buildSealedEntry(base, stubSealer() as never);
    expect(entry.sealed).not.toBeNull();
    expect(entry.sealed!.recipient).toBe(RECIPIENT);
    expect(entry.sealed!.algorithm).toBe("mlkem1024");
    expect(entry.sealed!.mode).toBe("mlkem");
    // The envelope opens to exactly this entry's content.
    const keys = deriveSealKeys({ mnemonic: TEST_MNEMONIC });
    const opened = open({
      chainId: CHAIN_ID,
      purpose: SEAL_PURPOSE,
      envelope: Buffer.from(entry.sealed!.envelope, "base64"),
      keys,
    });
    expect(JSON.parse(new TextDecoder().decode(opened))).toEqual({
      owner: base.owner,
      grantee: base.grantee,
      kind: base.kind,
      msgTypeUrl: base.msgTypeUrl,
      decision: base.decision,
      rulesHit: base.rulesHit,
      explanation: base.explanation,
      llmText: null,
      llmPrompt: null,
      aiFlagged: false,
      grantExpiration: base.grantExpiration,
      ts: base.ts,
    });
    // The stored hash commits to the envelope: changing it breaks verify.
    expect(Store.verifyDecisions([entry]).ok).toBe(true);
    const tampered = { ...entry, sealed: { ...entry.sealed!, envelopeSha256: "0".repeat(64) } };
    expect(Store.verifyDecisions([tampered]).ok).toBe(false);
    // A different seal (fresh randomness) changes the hash.
    const entry2 = buildSealedEntry(base, stubSealer() as never);
    expect(entry2.hash).not.toBe(entry.hash);
    expect(Store.verifyDecisions([entry, entry2]).ok).toBe(true);
  });

  it("without a sealer the entry is unsealed and still verifies", () => {
    const entry = buildSealedEntry(base);
    expect(entry.sealed).toBeNull();
    expect(Store.verifyDecisions([entry]).ok).toBe(true);
    // And it equals the plain builder's entry.
    expect(entry.hash).toBe(buildDecisionEntry(base).hash);
  });
});
