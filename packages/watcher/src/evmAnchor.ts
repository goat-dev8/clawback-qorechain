/**
 * Proposal A (compliance audit § Clawback gap proposals, 30 Nov 2026):
 * the agent's OWN scoped EVM window, used for its only EVM action —
 * anchoring a decision hash on DecisionLog.
 *
 * Before this module the agent made NO EVM calls (Cosmos MsgExec only),
 * so it held no EVM window at all (audit #8 PARTIAL), and DecisionLog
 * anchors were broadcast by the deployer by hand. Now the watcher:
 *
 *   1. opens a window for the AGENT account, scoped to exactly one
 *      target (DecisionLog), 1,200 blocks (~30 min), 5 txs, 1 QOR cap
 *      (value + max fee, per the chain's accounting);
 *   2. sends the value-0 anchor() call from the agent's own EVM
 *      address through that window, after the window-open tx (opening
 *      advances the EVM nonce — open first, then read the nonce);
 *   3. reads back anchored()/anchoredBy() and requires anchoredBy to
 *      be the agent's own address.
 *
 * Safety: anchor() is permissionless, holds no funds and moves no
 * value; the window admits ONLY DecisionLog; the agent key is the
 * same key the watcher already signs revokes with. Anchoring is
 * best-effort and NEVER blocks a revoke: a failed anchor is logged
 * and the revoke stands (watch.ts).
 *
 * Funding (live, 30 Nov 2026): the agent holds ~0.84 QOR. One anchor
 * costs ~0.014 QOR in fees at the observed 112.5 gwei / 125,000 gas
 * (deployer anchor tx 0x4d5c66f0…, block 10978331); the window-open
 * Cosmos tx costs ~0.04–0.08 QOR. A window covers ~4 anchors at the
 * observed ~212,500 uqor max-fee reservation each.
 *
 * Key subtlety — BLOCKER, found live 30 Nov 2026: the agent key was
 * created with the LEGACY coin-118 derivation (deriveNativeAccount),
 * so the key's own address (0xA368…) is NOT the agent's EVM address
 * (its 20-byte account id, 0x5231… — proven live: the EVM nonce there
 * is 7, equal to the agent's Cosmos sequence; the other candidates
 * read 0). The chain recovers the EVM sender from the signature, so
 * a tx signed with the agent key is attributed to 0xA368… (balance 0)
 * and refused with "sender balance < tx cost (0 < …)". The window
 * itself opened fine (live, DecisionLog-only, tx 573D13F0… block
 * 10996608), but no anchor can land from this key. Unblocker: rotate
 * the agent to a UNIFIED (coin-60) account, whose key address and
 * account id coincide — new key, owner re-grant, funding; a
 * user/owner decision, not done here. anchorDecision() fails fast
 * with that message (canSignForAccount) BEFORE opening a window, so
 * the watcher never burns window-open fees on an impossible anchor.
 */

import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  http,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  fetchEvmWindow,
  openEvmWindowMsg,
  qorToEvm,
  type EvmWindow,
} from "@qorechain/sdk";
import type { WatcherConfig } from "./config.js";
import type { AgentConnection } from "./signer.js";
import type { DecisionEntry } from "./store.js";

/** The agent's window: short, few txs, small cap, ONE target. */
export const AGENT_WINDOW_BLOCKS = 1200;
export const AGENT_WINDOW_MAX_TXS = 5;
export const AGENT_WINDOW_MAX_VALUE_UQOR = "1000000"; // 1 QOR (value + max fee)
/** uqor of window value one anchor reserves (observed 212,500). */
export const ANCHOR_WINDOW_RESERVE_UQOR = 250000n;
/** DecisionLog decision byte: keep 0, revoke 1, review 2 (DecisionLog.t.sol). */
export const DECISION_BYTES: Record<DecisionEntry["decision"], number> = {
  keep: 0,
  revoke: 1,
  review: 2,
};

export const DECISION_LOG_ABI = [
  {
    name: "anchor",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "decisionHash", type: "bytes32" },
      { name: "owner", type: "address" },
      { name: "grantee", type: "address" },
      { name: "msgTypeUrl", type: "string" },
      { name: "decision", type: "uint8" },
    ],
    outputs: [],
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
] as const;

export function decisionToUint8(decision: DecisionEntry["decision"]): number {
  return DECISION_BYTES[decision];
}

/** Pure: the anchor() calldata for a decision entry. */
export function buildAnchorCalldata(entry: DecisionEntry): Hex {
  return encodeFunctionData({
    abi: DECISION_LOG_ABI,
    functionName: "anchor",
    args: [
      `0x${entry.hash}` as Hex,
      qorToEvm(entry.owner) as Address,
      qorToEvm(entry.grantee) as Address,
      entry.msgTypeUrl,
      decisionToUint8(entry.decision),
    ],
  });
}

/**
 * Whether this key can sign EVM transactions attributed to the account.
 * The chain recovers the EVM sender from the signature, so the signing
 * key's own address must equal the account's EVM address. That holds
 * for unified (coin-60) accounts, whose address IS keccak(pubkey)[12:].
 * It does NOT hold for the production agent: a legacy coin-118 key
 * whose recovery address (0xA368…) differs from its account id
 * (0x5231…). Live proof 30 Nov 2026: an anchor signed with the agent
 * key was refused with "sender balance < tx cost (0 < …)" — the
 * recovered sender (0xA368…, balance 0) is not the funded account.
 * Unblocker: rotate the agent to a unified account (new key, owner
 * re-grant, funding) — a user/owner decision, not done here.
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

/** Does this stored window admit one more anchor to DecisionLog? */
export function windowAdmitsAnchor(window: EvmWindow, decisionLog: string): boolean {
  if (!window.found || !window.live) return false;
  if (window.remainingTxs < 1n || window.remainingBlocks < 1n) return false;
  if (window.remainingValue < ANCHOR_WINDOW_RESERVE_UQOR) return false;
  const targets = window.allowedTargets.map((t) => t.toLowerCase());
  // An empty target list is an UNSCOPED window: it admits any target.
  // Live proof: the §8 anchor (tx 0x4d5c66f0…) landed through the
  // owner's unscoped window (allowedTargets []). A non-empty list must
  // name DecisionLog. (Before this fix the empty list was read as
  // "admits nothing", which blocked the round-3 operator anchor even
  // though the deployer held a live unscoped window.)
  if (targets.length === 0) return true;
  return targets.includes(decisionLog.toLowerCase());
}

/**
 * Ensure the agent holds a live window scoped to DecisionLog only.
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
    "clawback: open agent scoped EVM window (DecisionLog only)",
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
}

function dianaChain(evmRpc: string) {
  return defineChain({
    id: 9800,
    name: "QoreChain Diana",
    nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
    rpcUrls: { default: { http: [evmRpc] } },
  });
}

/**
 * Anchor one decision entry's hash on DecisionLog from the agent's own
 * EVM address through the agent's own scoped window. Verifies on chain
 * that anchoredBy is the agent. Throws on any failure — callers treat
 * anchoring as best-effort (watch.ts).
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
  const nonce = await publicClient.getTransactionCount({
    address: account.address,
    blockTag: "pending",
  });
  const data = buildAnchorCalldata(entry);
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
    nonce,
    chain,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  if (receipt.status !== "success") {
    throw new Error(`anchor() tx ${txHash} reverted (block ${receipt.blockNumber}).`);
  }
  const anchoredBy = (await publicClient.readContract({
    address: cfg.decisionLog as Address,
    abi: DECISION_LOG_ABI,
    functionName: "anchoredBy",
    args: [`0x${entry.hash}` as Hex],
  })) as string;
  if (anchoredBy.toLowerCase() !== account.address.toLowerCase()) {
    throw new Error(
      `anchor() landed (tx ${txHash}) but anchoredBy is ${anchoredBy}, not the agent ${account.address}.`,
    );
  }
  return {
    openTxHash: opened ? openTxHash : undefined,
    txHash,
    blockNumber: receipt.blockNumber,
    gasUsed: receipt.gasUsed,
    anchoredBy,
  };
}
