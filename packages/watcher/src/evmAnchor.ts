/**
 * DecisionLogV2 anchoring (production switch, 30 Nov 2026 — see
 * docs/MIGRATION_V2.md §2): the agent's OWN scoped EVM window, used
 * for its only EVM action — anchoring a decision hash on
 * DecisionLogV2 (0x53EBdEe0…, Diana EVM chain 9800).
 *
 * v2 vs v1: the anchor is PQ-gated but relayer-submittable. The
 * watcher no longer needs the agent's EVM window for the *trust* —
 * the agent's ML-DSA-87 signature does that — but it still submits
 * from the agent's own window (the watcher holds no other key):
 *
 *   1. open/ensure the agent's window scoped to exactly one target
 *      (DecisionLogV2), 1,200 blocks (~30 min), 5 txs, 1 QOR cap
 *      (value + max fee, per the chain's accounting);
 *   2. read `agentNonce(agent)` from the chain — anchors must land
 *      in nonce order; never guess;
 *   3. build the canonical message EXACTLY as
 *      DecisionLogV2.decisionMessage() does (builder copied from
 *      scripts/v2-sign.mjs — do not re-derive it) and sign
 *      `PREFIX + canonical` locally with the agent's canonical PQC
 *      keypair (the same keypair the hybrid signer already uses; the
 *      mnemonic never leaves the key file);
 *   4. pre-check `verifyAnchor(...)` by eth_call (free) and send
 *      ONLY when it returns (true, true, true);
 *   5. send the value-0 anchor() call from the agent's own EVM
 *      address through that window, then read back anchored() /
 *      anchoredBy() / anchorStatus() / reputation(agent) and require
 *      anchoredBy to be the agent.
 *
 * On BadNonce (verify triple false with a moved nonce, or a reverted
 * anchor tx after the nonce moved) the watcher re-reads the nonce
 * and re-signs — never guesses.
 *
 * Safety: anchor() holds no funds and moves no value; the window
 * admits ONLY DecisionLogV2; the agent key is the same key the
 * watcher already signs revokes with. Anchoring is best-effort and
 * NEVER blocks a revoke: a failed anchor is logged and the revoke
 * stands (watch.ts).
 *
 * Funding (live, 30 Nov 2026): the agent holds ~1.87 QOR. One v2
 * anchor costs ~0.066 QOR in fees at the observed 112.5 gwei /
 * ~590,000 gas (anchor1 tx 0xcceed30c…, block 11017761); the
 * window-open Cosmos tx costs ~0.08 QOR. A window covers ~4 anchors
 * at the observed ~80,000 uqor max-fee reservation each.
 *
 * History: v1 (0xdd957eBb…, permissionless, first-write-wins) stays
 * live as history; its anchors remain valid. The v1 reads
 * anchored() / anchoredBy() keep their names and meaning on v2.
 */

import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  http,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  fetchEvmWindow,
  openEvmWindowMsg,
  qorToEvm,
  type EvmWindow,
} from "@qorechain/sdk";
import { pqSign } from "@qorechain/qoresign";
import type { WatcherConfig } from "./config.js";
import { EVM_CHAIN_ID } from "./config.js";
import type { AgentConnection } from "./signer.js";
import type { DecisionEntry } from "./store.js";

/** The agent's window: short, few txs, small cap, ONE target. */
export const AGENT_WINDOW_BLOCKS = 1200;
export const AGENT_WINDOW_MAX_TXS = 5;
export const AGENT_WINDOW_MAX_VALUE_UQOR = "1000000"; // 1 QOR (value + max fee)
/** uqor of window value one anchor reserves (observed ~80,000 for a
 * v2 anchor; the 250,000 figure keeps the old v1 headroom). */
export const ANCHOR_WINDOW_RESERVE_UQOR = 250000n;
/** DecisionLogV2 decision byte: keep 0, revoke 1, review 2 (DecisionLogV2.sol). */
export const DECISION_BYTES: Record<DecisionEntry["decision"], number> = {
  keep: 0,
  revoke: 1,
  review: 2,
};

/** QoreX signArbitrary prefix for Diana: "qorechain-msg-v1|<chainId>|".
 * The contract verifies pqcVerify(pubkey, sig, PREFIX + canonical) —
 * never the raw message (same rule as the Tillmark checkout). */
export const SIGN_ARBITRARY_PREFIX = "qorechain-msg-v1|qorechain-diana|";

/** Byte-exact copy of DecisionLogV2.decisionMessage() — copied from
 * scripts/v2-sign.mjs `decisionMessage()` (which the forge test
 * testDecisionMessageMatchesJsBuilder pins against the contract).
 * Do NOT re-derive it: any drift breaks the on-chain PQ gate. */
export function decisionMessage(
  contract: string,
  agent: string,
  decisionHash: string,
  owner: string,
  grantee: string,
  msgTypeUrl: string,
  decision: number,
  nonce: bigint | number,
): string {
  return (
    `clawback:decision-v2|${EVM_CHAIN_ID}|${contract.toLowerCase()}|` +
    `${agent.toLowerCase()}|${decisionHash.toLowerCase()}|${owner.toLowerCase()}|` +
    `${grantee.toLowerCase()}|${msgTypeUrl}|${decision}|${nonce}`
  );
}

/** The signed bytes for one decision: PREFIX + canonical message. */
export function signedDecisionMessage(
  contract: string,
  agent: string,
  decisionHash: string,
  owner: string,
  grantee: string,
  msgTypeUrl: string,
  decision: number,
  nonce: bigint | number,
): Uint8Array {
  return new TextEncoder().encode(
    SIGN_ARBITRARY_PREFIX +
      decisionMessage(contract, agent, decisionHash, owner, grantee, msgTypeUrl, decision, nonce),
  );
}

/** Sign PREFIX + canonical with the agent's canonical PQC keypair.
 * Returns the 4,627-byte ML-DSA-87 signature as 0x hex. */
export function signDecision(
  pqcSecretKey: Uint8Array,
  contract: string,
  agent: string,
  decisionHash: string,
  owner: string,
  grantee: string,
  msgTypeUrl: string,
  decision: number,
  nonce: bigint | number,
): Hex {
  const signed = signedDecisionMessage(
    contract,
    agent,
    decisionHash,
    owner,
    grantee,
    msgTypeUrl,
    decision,
    nonce,
  );
  const sig = pqSign(pqcSecretKey, signed);
  if (sig.length !== 4627) {
    throw new Error(`unexpected ML-DSA-87 signature length ${sig.length} (expected 4627)`);
  }
  return `0x${Buffer.from(sig).toString("hex")}` as Hex;
}

export const DECISION_LOG_ABI = [
  {
    name: "anchor",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "agent", type: "address" },
      { name: "decisionHash", type: "bytes32" },
      { name: "owner", type: "address" },
      { name: "grantee", type: "address" },
      { name: "msgTypeUrl", type: "string" },
      { name: "decision", type: "uint8" },
      { name: "nonce", type: "uint256" },
      { name: "signature", type: "bytes" },
    ],
    outputs: [],
  },
  {
    name: "verifyAnchor",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "agent", type: "address" },
      { name: "decisionHash", type: "bytes32" },
      { name: "owner", type: "address" },
      { name: "grantee", type: "address" },
      { name: "msgTypeUrl", type: "string" },
      { name: "decision", type: "uint8" },
      { name: "nonce", type: "uint256" },
      { name: "signature", type: "bytes" },
    ],
    outputs: [
      { name: "", type: "bool" },
      { name: "", type: "bool" },
      { name: "", type: "bool" },
    ],
  },
  {
    name: "anchored",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "decisionHash", type: "bytes32" }],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    name: "anchoredBy",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "decisionHash", type: "bytes32" }],
    outputs: [{ name: "", type: "address" }],
  },
  {
    name: "anchorStatus",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "decisionHash", type: "bytes32" }],
    outputs: [{ name: "", type: "uint8" }],
  },
  {
    name: "reputation",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "agent", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "agentNonce",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "agent", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "challengeDeadline",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "decisionHash", type: "bytes32" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

/** Anchor lifecycle status (DecisionLogV2 STATUS_*): 0 NONE, 1 LIVE,
 * 2 CHALLENGED, 3 SETTLED. */
export const ANCHOR_STATUS_LABELS: Record<number, string> = {
  0: "NONE",
  1: "LIVE",
  2: "CHALLENGED",
  3: "SETTLED",
};

export function decisionToUint8(decision: DecisionEntry["decision"]): number {
  return DECISION_BYTES[decision];
}

/** Pure: the anchor() calldata for a decision entry, signed for the
 * given agent nonce with the given ML-DSA-87 signature. */
export function buildAnchorCalldata(
  entry: DecisionEntry,
  agentEvm: string,
  nonce: bigint | number,
  signature: Hex,
): Hex {
  return encodeFunctionData({
    abi: DECISION_LOG_ABI,
    functionName: "anchor",
    args: [
      agentEvm as Address,
      `0x${entry.hash}` as Hex,
      qorToEvm(entry.owner) as Address,
      qorToEvm(entry.grantee) as Address,
      entry.msgTypeUrl,
      decisionToUint8(entry.decision),
      BigInt(nonce),
      signature,
    ],
  });
}

/**
 * Whether this key can sign EVM transactions attributed to the account.
 * The chain recovers the EVM sender from the signature, so the signing
 * key's own address must equal the account's EVM address. That holds
 * for unified (coin-60) accounts, whose address IS keccak(pubkey)[12:].
 * It does NOT hold for legacy coin-118 keys. Live proof 30 Nov 2026:
 * an anchor signed with the legacy agent key was refused with
 * "sender balance < tx cost (0 < …)" — the recovered sender
 * (0xA368…, balance 0) is not the funded account. Unblocker: rotate
 * the agent to a unified account (new key, owner re-grant, funding).
 * The production agent rotated to unified qor10f54… on 30 Nov 2026,
 * so this guard passes for it.
 */
export function canSignForAccount(evmPrivateKey: Uint8Array, evmAddress: string): boolean {
  const key = `0x${Buffer.from(evmPrivateKey).toString("hex")}` as Hex;
  return privateKeyToAccount(key).address.toLowerCase() === evmAddress.toLowerCase();
}

export interface AgentWindowState {
  window: EvmWindow;
  /** True when this call opened a fresh window. */
  opened: boolean;
  openTxHash?: string;
}

/** Does this stored window admit one more anchor to DecisionLogV2? */
export function windowAdmitsAnchor(window: EvmWindow, decisionLog: string): boolean {
  if (!window.found || !window.live) return false;
  if (window.remainingTxs < 1n || window.remainingBlocks < 1n) return false;
  if (window.remainingValue < ANCHOR_WINDOW_RESERVE_UQOR) return false;
  const targets = window.allowedTargets.map((t) => t.toLowerCase());
  // An empty target list is an UNSCOPED window: it admits any target.
  // Live proof: the §8 anchor (tx 0x4d5c66f0…) landed through the
  // owner's unscoped window (allowedTargets []). A non-empty list must
  // name DecisionLogV2. (Before this fix the empty list was read as
  // "admits nothing", which blocked the round-3 operator anchor even
  // though the deployer held a live unscoped window.)
  if (targets.length === 0) return true;
  return targets.includes(decisionLog.toLowerCase());
}

/**
 * Ensure the agent holds a live window scoped to DecisionLogV2 only.
 * Opens one (agent-signed Cosmos tx, hybrid-signed like its revokes)
 * when the stored window is missing, expired, exhausted, or scoped
 * to anything else. Re-reads the window after opening.
 */
export async function ensureAgentWindow(
  agent: AgentConnection,
  cfg: WatcherConfig,
): Promise<AgentWindowState> {
  const before = await fetchEvmWindow({ rest: cfg.rest, address: agent.agentAddress });
  if (windowAdmitsAnchor(before, cfg.decisionLog)) {
    return { window: before, opened: false };
  }
  const open = openEvmWindowMsg({
    sender: agent.agentAddress,
    blocks: AGENT_WINDOW_BLOCKS,
    maxTxs: AGENT_WINDOW_MAX_TXS,
    maxValue: AGENT_WINDOW_MAX_VALUE_UQOR,
    allowedTargets: [cfg.decisionLog],
  });
  const res = await agent.tx.signAndBroadcast(
    [open],
    "auto",
    "clawback: open agent scoped EVM window (DecisionLogV2 only)",
  );
  if (res.code !== 0) {
    throw new Error(`MsgOpenEVMWindow failed on chain (code ${res.code}).`);
  }
  const after = await fetchEvmWindow({ rest: cfg.rest, address: agent.agentAddress });
  if (!windowAdmitsAnchor(after, cfg.decisionLog)) {
    throw new Error(
      `Window opened (tx ${res.transactionHash}) but does not admit an anchor: ` +
        `live=${after.live} remainingTxs=${after.remainingTxs} ` +
        `remainingValue=${after.remainingValue} targets=${JSON.stringify(after.allowedTargets)}.`,
    );
  }
  return { window: after, opened: true, openTxHash: res.transactionHash };
}

export interface AnchorResult {
  /** Cosmos tx that opened the window, when this call opened one. */
  openTxHash?: string;
  /** EVM tx hash of the anchor() call. */
  txHash: string;
  blockNumber: bigint;
  gasUsed: bigint;
  anchoredBy: string;
  /** Agent nonce the anchor landed with (read from chain, never guessed). */
  nonce: bigint;
  /** Anchor lifecycle status after landing (1 LIVE expected). */
  anchorStatus: number;
  /** Agent reputation after landing. */
  reputation: bigint;
}

export interface VerifyAnchorResult {
  registered: boolean;
  possessionProven: boolean;
  signatureValid: boolean;
}

export interface AnchorProof {
  anchored: boolean;
  anchoredBy: string;
  anchorStatus: number;
  reputation: bigint;
  challengeDeadline: bigint;
}

function dianaChain(evmRpc: string) {
  return defineChain({
    id: 9800,
    name: "QoreChain Diana",
    nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
    rpcUrls: { default: { http: [evmRpc] } },
  });
}

/** Read the next agent nonce from DecisionLogV2 (replay protection:
 * anchors must land in nonce order). */
export async function readAgentNonce(
  client: PublicClient,
  decisionLog: string,
  agentEvm: string,
): Promise<bigint> {
  return (await client.readContract({
    address: decisionLog as Address,
    abi: DECISION_LOG_ABI,
    functionName: "agentNonce",
    args: [agentEvm as Address],
  })) as bigint;
}

/** Gas-free pre-check: would this (agent, decision, signature)
 * triple anchor? Only send when it returns (true, true, true). */
export async function verifyAnchor(
  client: PublicClient,
  decisionLog: string,
  entry: DecisionEntry,
  agentEvm: string,
  nonce: bigint,
  signature: Hex,
): Promise<VerifyAnchorResult> {
  const [registered, possessionProven, signatureValid] = (await client.readContract({
    address: decisionLog as Address,
    abi: DECISION_LOG_ABI,
    functionName: "verifyAnchor",
    args: [
      agentEvm as Address,
      `0x${entry.hash}` as Hex,
      qorToEvm(entry.owner) as Address,
      qorToEvm(entry.grantee) as Address,
      entry.msgTypeUrl,
      decisionToUint8(entry.decision),
      nonce,
      signature,
    ],
  })) as readonly [boolean, boolean, boolean];
  return { registered, possessionProven, signatureValid };
}

/** Read the proof-log / dashboard reads for one decision hash:
 * anchored() + anchoredBy() (v1-compatible) plus anchorStatus()
 * and reputation(agent) and challengeDeadline(). */
export async function readAnchorProof(
  client: PublicClient,
  decisionLog: string,
  decisionHash: string,
  agentEvm: string,
): Promise<AnchorProof> {
  const [anchored, anchoredBy, anchorStatus, reputation, challengeDeadline] = await Promise.all([
    client.readContract({
      address: decisionLog as Address,
      abi: DECISION_LOG_ABI,
      functionName: "anchored",
      args: [`0x${decisionHash}` as Hex],
    }),
    client.readContract({
      address: decisionLog as Address,
      abi: DECISION_LOG_ABI,
      functionName: "anchoredBy",
      args: [`0x${decisionHash}` as Hex],
    }),
    client.readContract({
      address: decisionLog as Address,
      abi: DECISION_LOG_ABI,
      functionName: "anchorStatus",
      args: [`0x${decisionHash}` as Hex],
    }),
    client.readContract({
      address: decisionLog as Address,
      abi: DECISION_LOG_ABI,
      functionName: "reputation",
      args: [agentEvm as Address],
    }),
    client.readContract({
      address: decisionLog as Address,
      abi: DECISION_LOG_ABI,
      functionName: "challengeDeadline",
      args: [`0x${decisionHash}` as Hex],
    }),
  ]);
  return {
    anchored: anchored as boolean,
    anchoredBy: anchoredBy as string,
    anchorStatus: anchorStatus as number,
    reputation: reputation as bigint,
    challengeDeadline: challengeDeadline as bigint,
  };
}

/**
 * Anchor one decision entry's hash on DecisionLogV2 from the agent's
 * own EVM address through the agent's own scoped window. Signs
 * locally with the agent's PQC key, pre-checks verifyAnchor, and
 * verifies on chain that anchoredBy is the agent. Throws on any
 * failure — callers treat anchoring as best-effort (watch.ts).
 *
 * Retries (max 3 attempts) only when the on-chain nonce moved under
 * us (BadNonce): re-read the nonce and re-sign. A verify triple
 * that is not (true, true, true) with an unchanged nonce, or a
 * reverted anchor tx with an unchanged nonce, is a hard failure —
 * the signature or the gate is wrong, and re-sending would burn gas.
 */
export async function anchorDecision(
  agent: AgentConnection,
  cfg: WatcherConfig,
  entry: DecisionEntry,
): Promise<AnchorResult> {
  // Fail fast BEFORE opening a window: a legacy key that cannot sign
  // for its own account would burn a window-open fee on every attempt
  // and the anchor could never land (see canSignForAccount).
  if (!canSignForAccount(agent.evmPrivateKey, agent.evmAddress)) {
    throw new Error(
      `Agent key cannot sign EVM txs for its own account ${agent.evmAddress} ` +
        `(legacy coin-118 derivation: the key's address differs from the account id; ` +
        `the chain recovers the sender from the signature and reports sender balance 0). ` +
        `Unblocker: rotate the agent to a unified (coin-60) account. No window was opened.`,
    );
  }
  const { opened, openTxHash } = await ensureAgentWindow(agent, cfg);
  const chain = dianaChain(cfg.evmRpc);
  const transport = http(cfg.evmRpc);
  const publicClient = createPublicClient({ chain, transport });
  const privateKey = `0x${Buffer.from(agent.evmPrivateKey).toString("hex")}` as Hex;
  // The sender is recovered from the signature, so this IS the sender:
  // the guard above guarantees keyAccount.address == agent.evmAddress
  // (unified keys only). No custom from-address is possible.
  const account = privateKeyToAccount(privateKey);
  // Opening the window advanced the EVM nonce: read it AFTER the open,
  // for the agent's EVM address.
  let txNonce = await publicClient.getTransactionCount({
    address: account.address,
    blockTag: "pending",
  });

  for (let attempt = 0; attempt < 3; attempt++) {
    // Nonce from chain, fresh every attempt — never guessed.
    const nonce = await readAgentNonce(publicClient, cfg.decisionLog, agent.evmAddress);
    const signature = signDecision(
      agent.pqcKeypair.secretKey,
      cfg.decisionLog,
      agent.evmAddress,
      `0x${entry.hash}`,
      qorToEvm(entry.owner),
      qorToEvm(entry.grantee),
      entry.msgTypeUrl,
      decisionToUint8(entry.decision),
      nonce,
    );
    // Pre-check first (eth_call, free): only send on (true, true, true).
    const check = await verifyAnchor(publicClient, cfg.decisionLog, entry, agent.evmAddress, nonce, signature);
    if (!check.registered || !check.possessionProven || !check.signatureValid) {
      const freshNonce = await readAgentNonce(publicClient, cfg.decisionLog, agent.evmAddress);
      if (freshNonce !== nonce) continue; // nonce moved under us — re-read and re-sign
      throw new Error(
        `verifyAnchor refused the anchor (registered=${check.registered} ` +
          `possessionProven=${check.possessionProven} signatureValid=${check.signatureValid}) ` +
          `for nonce ${nonce}; not sending.`,
      );
    }
    const data = buildAnchorCalldata(entry, agent.evmAddress, nonce, signature);
    const gas = await publicClient.estimateGas({
      account: account.address,
      to: cfg.decisionLog as Address,
      data,
      value: 0n,
    });
    const gasLimit = (gas * 120n) / 100n;
    const walletClient = createWalletClient({ account, chain, transport });
    const txHash = await walletClient.sendTransaction({
      account,
      to: cfg.decisionLog as Address,
      data,
      value: 0n,
      gas: gasLimit,
      nonce: txNonce,
      chain,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    if (receipt.status !== "success") {
      const freshNonce = await readAgentNonce(publicClient, cfg.decisionLog, agent.evmAddress);
      if (freshNonce !== nonce) {
        // BadNonce: the nonce moved — re-read the EVM nonce too and
        // re-sign for the new nonce.
        txNonce = await publicClient.getTransactionCount({
          address: account.address,
          blockTag: "pending",
        });
        continue;
      }
      throw new Error(`anchor() tx ${txHash} reverted (block ${receipt.blockNumber}).`);
    }
    const proof = await readAnchorProof(publicClient, cfg.decisionLog, entry.hash, agent.evmAddress);
    if (!proof.anchored || proof.anchoredBy.toLowerCase() !== account.address.toLowerCase()) {
      throw new Error(
        `anchor() landed (tx ${txHash}) but anchored=${proof.anchored}, anchoredBy is ${proof.anchoredBy}, ` +
          `not the agent ${account.address}.`,
      );
    }
    return {
      openTxHash: opened ? openTxHash : undefined,
      txHash,
      blockNumber: receipt.blockNumber,
      gasUsed: receipt.gasUsed,
      anchoredBy: proof.anchoredBy,
      nonce,
      anchorStatus: proof.anchorStatus,
      reputation: proof.reputation,
    };
  }
  throw new Error("anchor() failed after 3 attempts: the agent nonce kept moving; not sending blind.");
}
