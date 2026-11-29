/**
 * Agent signer: the agent's OWN key, hybrid-signed (ML-DSA-87 + secp256k1).
 * PQ-registered accounts on qorechain-diana REQUIRE hybrid signatures
 * (hybrid_signature_mode: required, allow_classical_fallback: false).
 *
 * The agent submits exactly one thing: MsgExec{MsgRevoke} (or
 * MsgExec{MsgRevokeAllowance} for feegrants). It can never spend: the owner
 * grants it ONLY GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke).
 * A compromised agent key can grief (revoke legitimate grants), not steal.
 */

import {
  createClient,
  derivePqcCanonical,
  directSignerFromPrivateKey,
  deriveNativeAccount,
  ensurePqcRegistered,
  msg,
  type BroadcastResult,
  type QoreChainClient,
  type TxClient,
} from "@qorechain/sdk";
import { GenericAuthorization } from "cosmjs-types/cosmos/authz/v1beta1/authz";
import { MsgRevoke } from "cosmjs-types/cosmos/authz/v1beta1/tx";
import { SendAuthorization } from "cosmjs-types/cosmos/bank/v1beta1/authz";
import { Timestamp } from "cosmjs-types/google/protobuf/timestamp";
import type { WatcherConfig } from "./config.js";
import { MSG_REVOKE } from "./config.js";
import type { KeyFile } from "./keys.js";

export interface AgentConnection {
  client: QoreChainClient;
  tx: TxClient;
  agentAddress: string;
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
  return { client, tx, agentAddress: account.address };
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
 * SUSPENDED until probe D passes (probes/day1-probe.html): the feegrant
 * grant/revoke path is UNKNOWN (no refusal list, no docs). This function
 * FAILS CLOSED — it never submits MsgExec{MsgRevokeAllowance}. P0.2
 * proved the agent-side revoke twice via the SDK (latest tx 8DF45874…,
 * height 10952704, redeploy run 29 Nov 2026), but the feature is gated
 * on the probe, not on those runs. Re-enable by
 * restoring the body below once probe D passes.
 */
export async function agentRevokeFeegrant(
  _agent: AgentConnection,
  _owner: string,
  _grantee: string,
  _decisionHash: string,
): Promise<BroadcastResult> {
  void _agent;
  void _owner;
  void _grantee;
  void _decisionHash;
  throw new Error(
    "Suspended: feegrant revokes are gated on probe D (probes/day1-probe.html). " +
      "The feegrant grant/revoke path is UNKNOWN — no MsgExec{MsgRevokeAllowance} is submitted.",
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
