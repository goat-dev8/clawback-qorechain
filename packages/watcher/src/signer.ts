/**
 * Agent signer: the agent's OWN key, hybrid-signed (ML-DSA-87 + secp256k1).
 * PQ-registered accounts on qorechain-diana REQUIRE hybrid signatures
 * (hybrid_signature_mode: required, allow_classical_fallback: false).
 *
 * The agent submits exactly one thing: MsgExec{MsgRevoke} (or
 * MsgExec{MsgRevokeAllowance} for feegrants). It can never spend: the owner
 * grants it ONLY GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke) and,
 * for the feegrant path, GenericAuthorization(/cosmos.feegrant.v1beta1.
 * MsgRevokeAllowance). A compromised agent key can grief (revoke
 * legitimate grants), not steal.
 */

import {
  createClient,
  derivePqcCanonical,
  directSignerFromPrivateKey,
  deriveNativeAccount,
  ensurePqcRegistered,
  msg,
  qorToEvm,
  type BroadcastResult,
  type QoreChainClient,
  type TxClient,
} from "@qorechain/sdk";
import { GenericAuthorization } from "cosmjs-types/cosmos/authz/v1beta1/authz";
import { MsgRevoke } from "cosmjs-types/cosmos/authz/v1beta1/tx";
import { SendAuthorization } from "cosmjs-types/cosmos/bank/v1beta1/authz";
import { BasicAllowance } from "cosmjs-types/cosmos/feegrant/v1beta1/feegrant";
import { MsgRevokeAllowance } from "cosmjs-types/cosmos/feegrant/v1beta1/tx";
import { Timestamp } from "cosmjs-types/google/protobuf/timestamp";
import type { WatcherConfig } from "./config.js";
import { MSG_REVOKE, MSG_REVOKE_ALLOWANCE } from "./config.js";
import type { KeyFile } from "./keys.js";

export interface AgentConnection {
  client: QoreChainClient;
  tx: TxClient;
  agentAddress: string;
  /** The agent's 0x address (same unified key as the qor1 address). */
  evmAddress: string;
  /** The agent's 32-byte secp256k1 key, for its own EVM calls (anchor()).
   * Same trust level as the TxClient signer, which already holds this
   * key; never logged, never written anywhere. */
  evmPrivateKey: Uint8Array;
}

export function expiryTimestamp(daysFromNow: number): Timestamp {
  const ms = Date.now() + daysFromNow * 24 * 60 * 60 * 1000;
  return {
    seconds: BigInt(Math.floor(ms / 1000)),
    nanos: (ms % 1000) * 1_000_000,
  };
}

/** Connect a key file as a hybrid-signed TxClient (registers its PQC key once). */
export async function connectKey(
  cfg: WatcherConfig,
  key: KeyFile,
): Promise<AgentConnection> {
  const account = await deriveNativeAccount(key.mnemonic);
  if (account.address !== key.address) {
    throw new Error(`Key file address mismatch for ${key.label}.`);
  }
  const pqcKeypair = derivePqcCanonical(account.address, key.mnemonic);
  const signer = await directSignerFromPrivateKey(account.privateKey, "qor");
  const client = createClient();
  const tx = await client.connectTx(signer, { pqcKeypair });
  await ensurePqcRegistered(tx, { pqcKeypair, rest: cfg.rest });
  return {
    client,
    tx,
    agentAddress: account.address,
    evmAddress: qorToEvm(account.address),
    evmPrivateKey: account.privateKey,
  };
}

/** Owner grants the agent ONLY GenericAuthorization(MsgRevoke), expiring.
 * Signed by the OWNER's key (their own machine / wallet). */
export async function grantAgentRevokeOnly(
  ownerTx: TxClient,
  ownerAddress: string,
  agentAddress: string,
  expiryDays = 7,
): Promise<BroadcastResult> {
  const authValue = GenericAuthorization.encode({ msg: MSG_REVOKE }).finish();
  const grant = msg.authz.grant({
    granter: ownerAddress,
    grantee: agentAddress,
    grant: {
      authorization: { typeUrl: "/cosmos.authz.v1beta1.GenericAuthorization", value: authValue },
      expiration: expiryTimestamp(expiryDays),
    },
  });
  return ownerTx.signAndBroadcast([grant], "auto", "clawback: grant agent revoke-only");
}

/** Owner grants the agent GenericAuthorization(MsgRevokeAllowance), expiring.
 * The feegrant half of the agent's authority: without it the agent cannot
 * submit MsgExec{MsgRevokeAllowance} for the owner's allowances. Signed by
 * the OWNER's key (their own machine / wallet). */
export async function grantAgentRevokeAllowance(
  ownerTx: TxClient,
  ownerAddress: string,
  agentAddress: string,
  expiryDays = 7,
): Promise<BroadcastResult> {
  const authValue = GenericAuthorization.encode({ msg: MSG_REVOKE_ALLOWANCE }).finish();
  const grant = msg.authz.grant({
    granter: ownerAddress,
    grantee: agentAddress,
    grant: {
      authorization: { typeUrl: "/cosmos.authz.v1beta1.GenericAuthorization", value: authValue },
      expiration: expiryTimestamp(expiryDays),
    },
  });
  return ownerTx.signAndBroadcast([grant], "auto", "clawback: grant agent revoke-allowance");
}

/** Owner grants a third address a capped feegrant BasicAllowance (fee payer).
 * Signed by the OWNER's key. The allowance value is protobuf-encoded, like
 * every nested Any in this file. */
export async function grantFeegrantAllowance(
  ownerTx: TxClient,
  ownerAddress: string,
  grantee: string,
  limitUqor: string,
  expiryDays = 7,
): Promise<BroadcastResult> {
  const allowanceValue = BasicAllowance.encode({
    spendLimit: [{ denom: "uqor", amount: limitUqor }],
    expiration: expiryTimestamp(expiryDays),
  }).finish();
  const grant = msg.feegrant.grant({
    granter: ownerAddress,
    grantee,
    allowance: {
      typeUrl: "/cosmos.feegrant.v1beta1.BasicAllowance",
      value: allowanceValue,
    },
  });
  return ownerTx.signAndBroadcast([grant], "auto", "clawback: grant feegrant allowance");
}

/** Demo/E2E helper: owner grants a third address a capped SendAuthorization. */
export async function plantSendGrant(
  ownerTx: TxClient,
  ownerAddress: string,
  grantee: string,
  limitUqor: string,
  expiryDays = 7,
): Promise<BroadcastResult> {
  const authValue = SendAuthorization.encode({
    spendLimit: [{ denom: "uqor", amount: limitUqor }],
    allowList: [],
  }).finish();
  const grant = msg.authz.grant({
    granter: ownerAddress,
    grantee,
    grant: {
      authorization: { typeUrl: "/cosmos.bank.v1beta1.SendAuthorization", value: authValue },
      expiration: expiryTimestamp(expiryDays),
    },
  });
  return ownerTx.signAndBroadcast([grant], "auto", "clawback: demo plant grant");
}

/** The agent revokes one authz grant: MsgExec{MsgRevoke}. Memo anchors the
 * decision-log hash (clawback:<first 16 hex chars of the entry hash>).
 *
 * The nested MsgRevoke MUST be protobuf-encoded bytes here: the SDK's
 * `msg.*` composers return `{ typeUrl, value: <plain object> }`, and a
 * plain object nested inside MsgExec encodes as EMPTY bytes on chain —
 * the chain then sees a MsgRevoke with empty granter/grantee and refuses
 * it with "empty address string is not allowed". That is exactly what
 * happened on the first live run (29 Nov 2026, agent
 * qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9): the watcher detected the
 * dangerous grant and decided "revoke", but the revoke tx failed on
 * chain. Fixed by encoding the inner message with MsgRevoke.encode
 * (cosmjs-types, already a dependency) before nesting it. */
export async function agentRevokeGrant(
  agent: AgentConnection,
  owner: string,
  grantee: string,
  msgTypeUrl: string,
  decisionHash: string,
): Promise<BroadcastResult> {
  const innerValue = MsgRevoke.encode({ granter: owner, grantee, msgTypeUrl }).finish();
  const exec = msg.authz.exec({
    grantee: agent.agentAddress,
    msgs: [{ typeUrl: "/cosmos.authz.v1beta1.MsgRevoke", value: innerValue }],
  });
  return agent.tx.signAndBroadcast(
    [exec],
    "auto",
    `clawback:${decisionHash.slice(0, 16)}`,
  );
}

/**
 * The agent revokes one feegrant allowance: MsgExec{MsgRevokeAllowance}.
 * Memo anchors the decision-log hash (clawback:<first 16 hex chars>).
 *
 * RE-ENABLED 29 Nov 2026 (W-1): probe D passed that morning (grant
 * 084B728B…, revoke A65CFF0A…, both code 0) and the raw agent-side path
 * was proven twice via the SDK (latest tx 8DF45874…, height 10952704),
 * so the watcher now submits feegrant revokes itself when the rules
 * say revoke. The nested MsgRevokeAllowance MUST be protobuf-encoded
 * bytes here — same trap as agentRevokeGrant: a plain object nested
 * inside MsgExec encodes as EMPTY bytes on chain.
 */
export async function agentRevokeFeegrant(
  agent: AgentConnection,
  owner: string,
  grantee: string,
  decisionHash: string,
): Promise<BroadcastResult> {
  const innerValue = MsgRevokeAllowance.encode({ granter: owner, grantee }).finish();
  const exec = msg.authz.exec({
    grantee: agent.agentAddress,
    msgs: [{ typeUrl: MSG_REVOKE_ALLOWANCE, value: innerValue }],
  });
  return agent.tx.signAndBroadcast(
    [exec],
    "auto",
    `clawback:${decisionHash.slice(0, 16)}`,
  );
}

/** Owner pauses the agent: owner-signed MsgRevoke of the agent's own grant.
 * This is the `clawback pause` path — the owner signs with their own key. */
export async function ownerRevokeAgent(
  ownerTx: TxClient,
  ownerAddress: string,
  agentAddress: string,
): Promise<BroadcastResult> {
  const revoke = msg.authz.revoke({
    granter: ownerAddress,
    grantee: agentAddress,
    msgTypeUrl: MSG_REVOKE,
  });
  return ownerTx.signAndBroadcast([revoke], "auto", "clawback: pause agent");
}
