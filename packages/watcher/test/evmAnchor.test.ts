/**
 * Proposal A unit tests: the agent's own scoped EVM window + DecisionLog
 * anchor calldata. Pure functions only — no network, no key, no tx.
 */
import { describe, expect, it } from "vitest";
import { decodeFunctionData } from "viem";
import {
  AGENT_WINDOW_BLOCKS,
  AGENT_WINDOW_MAX_TXS,
  AGENT_WINDOW_MAX_VALUE_UQOR,
  ANCHOR_STATUS_LABELS,
  ANCHOR_WINDOW_RESERVE_UQOR,
  DECISION_LOG_ABI,
  buildAnchorCalldata,
  decisionMessage,
  decisionToUint8,
  signDecision,
  signedDecisionMessage,
  windowAdmitsAnchor,
  type AgentWindowState,
} from "../src/evmAnchor.js";
import type { EvmWindow } from "@qorechain/sdk";
import { DECISION_LOG_DEFAULT } from "../src/config.js";
import { buildDecisionEntry } from "../src/store.js";

function testEntry() {
  return buildDecisionEntry({
    owner: "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
    grantee: "qor1ayx8pet0nr4hf98uk0fnyplpljfxjj4ngwxdq9",
    kind: "test",
    msgTypeUrl: "/cosmos.bank.v1beta1.MsgSend",
    decision: "revoke",
    rulesHit: ["ANCHOR-TEST"],
    explanation: "test",
    llmText: null,
    llmPrompt: null,
    aiFlagged: false,
    txHash: null,
  });
}

function window(over: Partial<EvmWindow>): EvmWindow {
  return {
    found: true,
    live: true,
    openedHeight: 10996000n,
    expiryHeight: 10997200n,
    maxTxs: 5n,
    usedTxs: 0n,
    maxValue: 1000000n,
    usedValue: 0n,
    remainingBlocks: 1200n,
    remainingTxs: 5n,
    remainingValue: 1000000n,
    nativeOnly: false,
    allowedTargets: [DECISION_LOG_DEFAULT],
    ...over,
  };
}

describe("decision bytes", () => {
  it("maps keep/revoke/review to 0/1/2 (DecisionLog.t.sol)", () => {
    expect(decisionToUint8("keep")).toBe(0);
    expect(decisionToUint8("revoke")).toBe(1);
    expect(decisionToUint8("review")).toBe(2);
  });
});

describe("canonical decision message (DecisionLogV2.decisionMessage)", () => {
  it("is byte-exact with the contract (same string as the forge test pins)", () => {
    expect(
      decisionMessage(
        "0x1111111111111111111111111111111111111111",
        "0x7a69502382a0288041e1c1584faefb4ce2a1cc3d",
        "0x758bb2b00125f8f6919cc704ebd0320ed53135c2e3585e8b0258b11c55d72f24",
        "0xb9c49f02fbcfad4390a255f5647410e2e38d0d48",
        "0x1111111111111111111111111111111111111111",
        "/cosmos.authz.v1beta1.MsgRevoke",
        1,
        0,
      ),
    ).toBe(
      "clawback:decision-v2|9800|0x1111111111111111111111111111111111111111|0x7a69502382a0288041e1c1584faefb4ce2a1cc3d|0x758bb2b00125f8f6919cc704ebd0320ed53135c2e3585e8b0258b11c55d72f24|0xb9c49f02fbcfad4390a255f5647410e2e38d0d48|0x1111111111111111111111111111111111111111|/cosmos.authz.v1beta1.MsgRevoke|1|0",
    );
  });

  it("lowercases addresses/hashes and binds the nonce", () => {
    const a = decisionMessage(
      "0x53EBDEE08096D256CE37C62442FC35C976F68691",
      "0x7A69502382A0288041E1C1584FAEFB4CE2A1CC3D",
      "0x758BB2B00125F8F6919CC704EBD0320ED53135C2E3585E8B0258B11C55D72F24",
      "0xB9C49F02FBCFAD4390A255F5647410E2E38D0D48",
      "0x1111111111111111111111111111111111111111",
      "/cosmos.authz.v1beta1.MsgRevoke",
      1,
      3,
    );
    expect(a).toContain("|9800|0x53ebdee08096d256ce37c62442fc35c976f68691|");
    expect(a.endsWith("|1|3")).toBe(true);
    expect(a).not.toBe(
      decisionMessage(
        "0x53ebdee08096d256ce37c62442fc35c976f68691",
        "0x7a69502382a0288041e1c1584faefb4ce2a1cc3d",
        "0x758bb2b00125f8f6919cc704ebd0320ed53135c2e3585e8b0258b11c55d72f24",
        "0xb9c49f02fbcfad4390a255f5647410e2e38d0d48",
        "0x1111111111111111111111111111111111111111",
        "/cosmos.authz.v1beta1.MsgRevoke",
        1,
        4,
      ),
    );
  });

  it("signDecision signs PREFIX + canonical (4,627-byte ML-DSA-87) and verifies off chain", async () => {
    const { derivePqcCanonical, generateMnemonic, pqcVerify } = await import("@qorechain/sdk");
    const mnemonic = generateMnemonic();
    const kp = derivePqcCanonical("qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l", mnemonic);
    const contract = "0x53ebdee08096d256ce37c62442fc35c976f68691";
    const agent = "0x7a69502382a0288041e1c1584faefb4ce2a1cc3d";
    const hash = "0x758bb2b00125f8f6919cc704ebd0320ed53135c2e3585e8b0258b11c55d72f24";
    const sig = signDecision(
      kp.secretKey,
      contract,
      agent,
      hash,
      "0xb9c49f02fbcfad4390a255f5647410e2e38d0d48",
      "0x1111111111111111111111111111111111111111",
      "/cosmos.authz.v1beta1.MsgRevoke",
      1,
      3n,
    );
    expect(sig.length).toBe(2 + 4627 * 2);
    const signed = signedDecisionMessage(
      contract,
      agent,
      hash,
      "0xb9c49f02fbcfad4390a255f5647410e2e38d0d48",
      "0x1111111111111111111111111111111111111111",
      "/cosmos.authz.v1beta1.MsgRevoke",
      1,
      3n,
    );
    expect(new TextDecoder().decode(signed).startsWith("qorechain-msg-v1|qorechain-diana|clawback:decision-v2|")).toBe(true);
    expect(pqcVerify(kp.publicKey, signed, new Uint8Array(Buffer.from(sig.slice(2), "hex")))).toBe(true);
    const tampered = new Uint8Array(signed);
    tampered[tampered.length - 1] ^= 1;
    expect(pqcVerify(kp.publicKey, tampered, new Uint8Array(Buffer.from(sig.slice(2), "hex")))).toBe(false);
  });

  it("anchor status labels cover the v2 lifecycle", () => {
    expect(ANCHOR_STATUS_LABELS).toEqual({ 0: "NONE", 1: "LIVE", 2: "CHALLENGED", 3: "SETTLED" });
  });
});

describe("anchor calldata", () => {
  const AGENT_EVM = "0x7a69502382a0288041e1c1584faefb4ce2a1cc3d";
  const DUMMY_SIG = `0x${"ab".repeat(4627)}` as `0x${string}`;

  it("encodes anchor() and round-trips through the v2 ABI", () => {
    const entry = testEntry();
    const data = buildAnchorCalldata(entry, AGENT_EVM, 3n, DUMMY_SIG);
    expect(data.startsWith("0x")).toBe(true);
    const decoded = decodeFunctionData({ abi: DECISION_LOG_ABI, data });
    expect(decoded.functionName).toBe("anchor");
    const args = decoded.args as readonly unknown[];
    expect((args[0] as string).toLowerCase()).toBe(AGENT_EVM.toLowerCase());
    expect(args[1]).toBe(`0x${entry.hash}`);
    // owner/grantee are the qor1 addresses converted to 0x
    expect(typeof args[2]).toBe("string");
    expect(typeof args[3]).toBe("string");
    expect((args[2] as string).toLowerCase()).not.toBe((args[3] as string).toLowerCase());
    expect(args[4]).toBe("/cosmos.bank.v1beta1.MsgSend");
    expect(args[5]).toBe(1);
    expect(args[6]).toBe(3n);
    expect(args[7]).toBe(DUMMY_SIG);
  });

  it("is deterministic for the same entry", () => {
    const entry = testEntry();
    expect(buildAnchorCalldata(entry, AGENT_EVM, 3n, DUMMY_SIG)).toBe(
      buildAnchorCalldata(entry, AGENT_EVM, 3n, DUMMY_SIG),
    );
  });

  it("changes when the decision hash changes", () => {
    const a = testEntry();
    const b = buildDecisionEntry({ ...a, txHash: "deadbeef" } as never);
    expect(buildAnchorCalldata(a, AGENT_EVM, 3n, DUMMY_SIG)).not.toBe(
      buildAnchorCalldata(b, AGENT_EVM, 3n, DUMMY_SIG),
    );
  });

  it("changes when the nonce changes (replay binding)", () => {
    const entry = testEntry();
    expect(buildAnchorCalldata(entry, AGENT_EVM, 3n, DUMMY_SIG)).not.toBe(
      buildAnchorCalldata(entry, AGENT_EVM, 4n, DUMMY_SIG),
    );
  });
});

describe("window scope check", () => {
  it("admits an anchor when live, funded and scoped to DecisionLog only", () => {
    expect(windowAdmitsAnchor(window({}), DECISION_LOG_DEFAULT)).toBe(true);
  });

  it("refuses a missing, expired or exhausted window", () => {
    expect(windowAdmitsAnchor(window({ found: false }), DECISION_LOG_DEFAULT)).toBe(false);
    expect(windowAdmitsAnchor(window({ live: false }), DECISION_LOG_DEFAULT)).toBe(false);
    expect(windowAdmitsAnchor(window({ remainingTxs: 0n }), DECISION_LOG_DEFAULT)).toBe(false);
    expect(
      windowAdmitsAnchor(window({ remainingValue: ANCHOR_WINDOW_RESERVE_UQOR - 1n }), DECISION_LOG_DEFAULT),
    ).toBe(false);
  });

  it("admits an unscoped window (empty target list admits any target)", () => {
    // Live proof: the §8 anchor (tx 0x4d5c66f0…) landed through the
    // owner's unscoped window (allowedTargets []).
    expect(windowAdmitsAnchor(window({ allowedTargets: [] }), DECISION_LOG_DEFAULT)).toBe(true);
  });

  it("refuses a window scoped to anything but DecisionLog", () => {
    expect(
      windowAdmitsAnchor(
        window({ allowedTargets: ["0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e"] }),
        DECISION_LOG_DEFAULT,
      ),
    ).toBe(false);
  });
});

describe("canSignForAccount (legacy-key guard)", () => {
  it("is true when the key address equals the account, false otherwise", async () => {
    const { generatePrivateKey } = await import("viem/accounts");
    const { canSignForAccount } = await import("../src/evmAnchor.js");
    const { privateKeyToAccount } = await import("viem/accounts");
    const keyHex = generatePrivateKey();
    const keyBytes = new Uint8Array(
      Buffer.from(keyHex.slice(2), "hex"),
    );
    const own = privateKeyToAccount(keyHex).address;
    expect(canSignForAccount(keyBytes, own)).toBe(true);
    expect(canSignForAccount(keyBytes, "0x5231b8b8ed93f0239ac1cb4aea82f246fbf18383")).toBe(false);
  });
});

describe("unified agent identity (rotation, 30 Nov 2026)", () => {
  it("a coin-60 key's address IS its EVM address, so it can sign for its own account", async () => {
    const { deriveUnifiedAccount, generateMnemonic, qorToEvm } = await import("@qorechain/sdk");
    const { canSignForAccount } = await import("../src/evmAnchor.js");
    const { privateKeyToAccount } = await import("viem/accounts");
    const u = await deriveUnifiedAccount(generateMnemonic());
    const keyBytes = new Uint8Array(Buffer.from(u.privateKey.slice(2), "hex"));
    expect(qorToEvm(u.cosmos).toLowerCase()).toBe(u.evm.toLowerCase());
    expect(privateKeyToAccount(u.privateKey).address.toLowerCase()).toBe(u.evm.toLowerCase());
    expect(canSignForAccount(keyBytes, u.evm)).toBe(true);
  });

  it("the unified PQC key equals the canonical PQC key, so connectKey's hybrid path is shared", async () => {
    const { derivePqcCanonical, deriveUnifiedAccount, generateMnemonic } = await import("@qorechain/sdk");
    const mnemonic = generateMnemonic();
    const u = await deriveUnifiedAccount(mnemonic);
    const canon = derivePqcCanonical(u.cosmos, mnemonic);
    expect(Buffer.from(u.pqc.publicKey).toString("hex")).toBe(
      Buffer.from(canon.publicKey).toString("hex"),
    );
  });
});

describe("legacy agent identity (found live 30 Nov 2026)", () => {
  it("the agent EVM address is its account id, not its key address", async () => {
    const { qorToEvm } = await import("@qorechain/sdk");
    // Agent qor12gcm3… is a legacy coin-118 account: its key's keccak
    // address is 0xA368…, its coin-60 address is 0xBdcE…, but the
    // chain tracks its EVM nonce (7 = Cosmos sequence) at the account
    // id below. anchorDecision signs with the registered key but sends
    // FROM this address.
    expect(qorToEvm("qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9").toLowerCase()).toBe(
      "0x5231b8b8ed93f0239ac1cb4aea82f246fbf18383",
    );
  });
});

describe("agent window params", () => {
  it("stay inside the chain bounds (17280 blocks, 1000 txs, 16 targets)", () => {
    expect(AGENT_WINDOW_BLOCKS).toBeGreaterThan(0);
    expect(AGENT_WINDOW_BLOCKS).toBeLessThanOrEqual(17280);
    expect(AGENT_WINDOW_MAX_TXS).toBeGreaterThan(0);
    expect(AGENT_WINDOW_MAX_TXS).toBeLessThanOrEqual(1000);
    expect(BigInt(AGENT_WINDOW_MAX_VALUE_UQOR)).toBeGreaterThan(0n);
    // one window holds ~4 anchors at the observed reservation
    expect(BigInt(AGENT_WINDOW_MAX_VALUE_UQOR) / ANCHOR_WINDOW_RESERVE_UQOR).toBeGreaterThanOrEqual(4n);
  });

  it("AgentWindowState type is importable (wiring smoke test)", () => {
    const s: AgentWindowState = { window: window({}), opened: false };
    expect(s.opened).toBe(false);
  });
});
