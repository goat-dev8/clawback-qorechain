/**
 * KEM sealing (QoreSeal ML-KEM-1024): the agent seals the details of every
 * decision it logs to a CHAIN-REGISTERED ML-KEM-1024 key, so the decision
 * content is readable only by the holder of the matching decapsulation
 * key — real QoreSeal use in the critical path, not a demo envelope.
 *
 * Recipient (env CLAWBACK_SEAL_RECIPIENT, default: the agent itself):
 * the watcher reads the recipient's key from the on-chain KEM registry
 * (GET /qorechain/pqc/v1/kem/{address}) and seals with mode "mlkem":
 * the registry publishes ONLY the ML-KEM-1024 encapsulation key (1,568
 * bytes) — there is no X25519 key on chain, so the hybrid mode (which
 * needs the recipient's X25519 pubkey) cannot be used for a
 * registry-sourced recipient.
 *
 * Why the recipient is the AGENT, not the granter (owner), for now —
 * read this before "fixing" it:
 * - The granter (deployer qor1h8zf7…) has NO registered KEM key
 *   (verified live 30 Nov 2026: GET /qorechain/pqc/v1/kem/<granter>
 *   returns {"found":false}). Sealing to the granter is impossible
 *   until a key is registered for that address.
 * - Registering the granter's key has NO authorized path available to
 *   this watcher: QoreX refuses MsgRegisterKEMKey from any website
 *   ("managed by the wallet itself, not by a website", proven 29 Nov
 *   2026, kem-probe.json) and QoreX v0.4.5 has no KEM/QoreSeal
 *   screen; signing with the deployer key locally would need the env
 *   seed, which is forbidden. The missing step is exactly one thing:
 *   the granter registers a KEM key (QoreX update, or a user-authorized
 *   path) — then set CLAWBACK_SEAL_RECIPIENT to the granter address
 *   and the watcher seals to it with no code change.
 * - The agent's OWN key is registrable by the watcher itself: the
 *   watcher already holds the agent mnemonic (same trust level as the
 *   revoke signer), derives the canonical mnemonic seal key
 *   (deriveSealKeys — recoverable, same pattern as the Lockstep member
 *   KEM registrations 30 Nov 2026), registers it with
 *   MsgRegisterKEMKey from the agent account, and verifies it back
 *   from the registry before sealing anything. Sealing to the agent's
 *   registered key proves the mechanism end-to-end on chain; it does
 *   NOT add confidentiality against the agent (it already knows the
 *   decisions) — the confidentiality gain lands when the recipient
 *   flips to the granter. Both facts are stated here and in the docs,
 *   not hidden.
 *
 * What is sealed: the decision content (owner, grantee, kind,
 * msgTypeUrl, decision, rulesHit, explanation, llmText, llmPrompt,
 * aiFlagged, grantExpiration, ts) as canonical JSON — everything the
 * log entry commits to except the tx linkage (txHash, anchorTxHash)
 * and the envelope itself. The envelope is stored on the entry
 * (`sealed`, base64) and IS part of the entry hash, so a sealed entry
 * verifies exactly like an unsealed one. `clawback seal-verify`
 * re-opens every sealed envelope with the agent's seal keys and
 * checks the plaintext matches the stored entry field-for-field —
 * the proof the seals are real and openable by the registered key
 * holder (the agent, while it is the recipient).
 *
 * Sealing never blocks a revoke: if the recipient key is missing and
 * cannot be registered, the watcher logs a loud warning and continues
 * UNSEALED (revokes and anchors unaffected). A failed seal of one
 * entry likewise logs and continues with that entry unsealed.
 */

import { createHash } from "node:crypto";
import {
  deriveSealKeys,
  open,
  parseEnvelope,
  recipientOf,
  seal,
  validateMlkemPublicKey,
  type SealKeyPair,
} from "@qorechain/qoreseal";
import { fetchKemKey, msg } from "@qorechain/sdk";
import { canonicalJson } from "./store.js";
import type { WatcherConfig } from "./config.js";
import { CHAIN_ID } from "./config.js";
import type { AgentConnection } from "./signer.js";
import type { KeyFile } from "./keys.js";

/** QoreSeal purpose string bound into every decision envelope. */
export const SEAL_PURPOSE = "clawback-decision";
/** Algorithm label stored on sealed entries. */
export const SEAL_ALGORITHM = "mlkem1024";

/** The sealed envelope as stored on a decision entry (part of its hash). */
export interface SealedDecision {
  /** qor1 address whose registered KEM key this envelope is sealed to. */
  recipient: string;
  algorithm: typeof SEAL_ALGORITHM;
  /** QoreSeal mode: "mlkem" (registry publishes ML-KEM only, no X25519). */
  mode: "mlkem";
  /** Binary QoreSeal envelope, base64. */
  envelope: string;
  /** SHA-256 hex of the envelope bytes (integrity check without opening). */
  envelopeSha256: string;
  /** SHA-256 hex of the sealed plaintext (proves what is inside, blind). */
  plaintextSha256: string;
}

/** The decision content a seal commits to (no tx linkage, no envelope). */
export interface SealPlaintext {
  owner: string;
  grantee: string;
  kind: string;
  msgTypeUrl: string;
  decision: string;
  rulesHit: string[];
  explanation: string;
  llmText: string | null;
  llmPrompt: string | null;
  aiFlagged: boolean;
  grantExpiration: string | null;
  ts: string;
}

export function sealPlaintextJson(details: SealPlaintext): string {
  return canonicalJson(details);
}

export function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256")
    .update(typeof data === "string" ? data : Buffer.from(data))
    .digest("hex");
}

/** A resolved seal recipient: address + the REGISTERED key to seal to. */
export interface SealRecipient {
  address: string;
  /** The registered ML-KEM-1024 public key bytes (1,568). */
  mlkemPublicKey: Uint8Array;
  /** Height that published this key (registry read-back). */
  registeredHeight: bigint;
  /** True when this recipient is the agent itself. */
  isAgent: boolean;
}

export class Sealer {
  readonly recipient: SealRecipient;
  /** The agent's seal keypair, in memory only — present only when the
   * recipient IS the agent (needed for seal-verify round-trips, and
   * held at the same trust level as the agent mnemonic itself). */
  readonly agentSealKeys: SealKeyPair | null;

  private constructor(recipient: SealRecipient, agentSealKeys: SealKeyPair | null) {
    this.recipient = recipient;
    this.agentSealKeys = agentSealKeys;
  }

  /**
   * Resolve the seal recipient for this run. `recipientAddress` comes
   * from CLAWBACK_SEAL_RECIPIENT (default: the agent). When the
   * recipient is the agent and no key is registered yet, registers
   * the agent's canonical mnemonic-derived seal key on chain first
   * (one MsgRegisterKEMKey from the agent account, ~40,000 uqor) and
   * verifies it back from the registry. When the recipient is anyone
   * else and no key is registered, returns null — the caller logs the
   * exact missing step and continues unsealed; it NEVER registers a
   * key for an address it does not hold.
   */
  static async resolve(
    cfg: WatcherConfig,
    agent: AgentConnection,
    agentKey: KeyFile,
    recipientAddress?: string,
  ): Promise<Sealer | null> {
    const recipient = (recipientAddress ?? agent.agentAddress).trim();
    const isAgent = recipient.toLowerCase() === agent.agentAddress.toLowerCase();
    const found = await fetchKemKey({ rest: cfg.rest, address: recipient });
    if (found.found && found.key) {
      validateMlkemPublicKey(found.key.publicKey);
      const agentSealKeys = isAgent ? deriveSealKeys({ mnemonic: agentKey.mnemonic }) : null;
      return new Sealer(
        {
          address: recipient,
          mlkemPublicKey: found.key.publicKey,
          registeredHeight: found.key.registeredHeight,
          isAgent,
        },
        agentSealKeys,
      );
    }
    if (!isAgent) {
      console.error(
        `[clawback] KEM sealing DISABLED: seal recipient ${recipient} has NO registered KEM key ` +
          `(GET /qorechain/pqc/v1/kem/${recipient} -> found:false). ` +
          `Decisions will be logged UNSEALED. To enable: the recipient must register an ML-KEM-1024 ` +
          `key (MsgRegisterKEMKey) — for the deployer/granter there is currently no authorized path ` +
          `(QoreX v0.4.5 has no KEM screen and refuses the message from websites; the env seed is never used).`,
      );
      return null;
    }
    // Recipient is the agent and no key is registered: register the
    // agent's canonical mnemonic-derived seal key from the agent
    // account itself (same key the watcher already signs revokes with).
    const keys = deriveSealKeys({ mnemonic: agentKey.mnemonic });
    validateMlkemPublicKey(keys.mlkemPublicKey);
    console.log(
      `[clawback] registering agent KEM key on chain (ML-KEM-1024, pubkey sha256 ` +
        `${sha256Hex(keys.mlkemPublicKey).slice(0, 16)}…)…`,
    );
    const message = msg.pqc.registerKemKey({
      sender: agent.agentAddress,
      publicKey: keys.mlkemPublicKey,
    });
    const res = await agent.tx.signAndBroadcast(
      [message],
      "auto",
      "clawback: register agent KEM key (ML-KEM-1024)",
    );
    if (res.code !== 0) {
      console.error(
        `[clawback] KEM registration FAILED (code ${res.code}): ${res.rawLog ?? ""} — ` +
          `continuing UNSEALED.`,
      );
      return null;
    }
    console.log(
      `[clawback] agent KEM key registered: tx=${res.transactionHash} height=${res.height}`,
    );
    const after = await fetchKemKey({ rest: cfg.rest, address: recipient });
    if (!after.found || !after.key) {
      console.error(
        `[clawback] KEM registration tx landed (${res.transactionHash}) but the registry ` +
          `still reports found:false — continuing UNSEALED.`,
      );
      return null;
    }
    if (sha256Hex(after.key.publicKey) !== sha256Hex(keys.mlkemPublicKey)) {
      console.error(
        `[clawback] registry key does NOT match the derived key after registration — ` +
          `continuing UNSEALED (refusing to seal to an unexpected key).`,
      );
      return null;
    }
    return new Sealer(
      {
        address: recipient,
        mlkemPublicKey: after.key.publicKey,
        registeredHeight: after.key.registeredHeight,
        isAgent: true,
      },
      keys,
    );
  }

  /**
   * Read-only resolution for `seal-verify`: derive the agent's seal
   * keys and read the registered key back, but NEVER register — a
   * verify command must not change chain state. Returns null when no
   * key is registered (nothing to verify against).
   */
  static async openOnly(
    cfg: WatcherConfig,
    agent: AgentConnection,
    agentKey: KeyFile,
  ): Promise<Sealer | null> {
    const found = await fetchKemKey({ rest: cfg.rest, address: agent.agentAddress });
    if (!found.found || !found.key) return null;
    return new Sealer(
      {
        address: agent.agentAddress,
        mlkemPublicKey: found.key.publicKey,
        registeredHeight: found.key.registeredHeight,
        isAgent: true,
      },
      deriveSealKeys({ mnemonic: agentKey.mnemonic }),
    );
  }

  /** Seal one decision's content to the registered recipient key. */
  sealDecision(details: SealPlaintext): SealedDecision {
    const plaintext = new TextEncoder().encode(sealPlaintextJson(details));
    const envelope = seal({
      chainId: CHAIN_ID,
      purpose: SEAL_PURPOSE,
      recipients: [{ mlkemPublicKey: this.recipient.mlkemPublicKey }],
      plaintext,
      mode: "mlkem",
    });
    return {
      recipient: this.recipient.address,
      algorithm: SEAL_ALGORITHM,
      mode: "mlkem",
      envelope: Buffer.from(envelope).toString("base64"),
      envelopeSha256: sha256Hex(envelope),
      plaintextSha256: sha256Hex(plaintext),
    };
  }

  /**
   * Open a sealed envelope with the agent's seal keys and return the
   * plaintext details. Only works when the recipient IS the agent
   * (the watcher holds no other recipient's secret key) — that is
   * the point: anyone else holding the recipient secret can open it
   * the same way with `open({chainId, purpose, envelope, keys})`.
   */
  openDecision(sealed: SealedDecision): SealPlaintext {
    if (!this.agentSealKeys) {
      throw new Error("cannot open: seal recipient is not the agent (no secret key held)");
    }
    if (sealed.recipient.toLowerCase() !== this.recipient.address.toLowerCase()) {
      throw new Error(`cannot open: envelope recipient ${sealed.recipient} != ${this.recipient.address}`);
    }
    const envelope = Buffer.from(sealed.envelope, "base64");
    const parsed = parseEnvelope(envelope);
    if (parsed.mode !== "mlkem") {
      throw new Error(`cannot open: unexpected envelope mode ${parsed.mode}`);
    }
    if (sha256Hex(envelope) !== sealed.envelopeSha256) {
      throw new Error("cannot open: envelope sha256 mismatch (stored envelope corrupted)");
    }
    const plaintext = open({
      chainId: CHAIN_ID,
      purpose: SEAL_PURPOSE,
      envelope,
      keys: this.agentSealKeys,
    });
    const text = new TextDecoder().decode(plaintext);
    if (sha256Hex(text) !== sealed.plaintextSha256) {
      throw new Error("cannot open: plaintext sha256 mismatch");
    }
    return JSON.parse(text) as SealPlaintext;
  }
}
