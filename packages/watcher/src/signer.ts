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
  deriveUnifiedAccount,
  directSignerFromPrivateKey,
  deriveNativeAccount,
  ensurePqcRegistered,
  EthNativeSigner,
  fetchPqcStatus,
  msg,
  qorToEvm,
  type BroadcastResult,
  type PqcKeypair,
  type QoreChainClient,
  type TxClient,
  type UnifiedAccount,
} from "@qorechain/sdk";
import type { EncodeObject } from "@cosmjs/proto-signing";
import type { StdFee } from "@cosmjs/amino";
import { getJson } from "./indexer.js";
import { GenericAuthorization } from "cosmjs-types/cosmos/authz/v1beta1/authz";
import { MsgRevoke } from "cosmjs-types/cosmos/authz/v1beta1/tx";
import { SendAuthorization } from "cosmjs-types/cosmos/bank/v1beta1/authz";
import { BasicAllowance } from "cosmjs-types/cosmos/feegrant/v1beta1/feegrant";
import { MsgRevokeAllowance } from "cosmjs-types/cosmos/feegrant/v1beta1/tx";
import { Timestamp } from "cosmjs-types/google/protobuf/timestamp";
import type { WatcherConfig } from "./config.js";
import { CHAIN_ID, MSG_REVOKE, MSG_REVOKE_ALLOWANCE } from "./config.js";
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
  /** The agent's canonical ML-DSA-87 keypair (derivePqcCanonical,
   * address + mnemonic — the same keypair the hybrid signer uses for
   * Cosmos txs). The watcher signs DecisionLogV2 anchors locally with
   * this key (evmAnchor.ts); the mnemonic itself never leaves the key
   * file, and the secret key is never logged or written anywhere. */
  pqcKeypair: PqcKeypair;
}

export function expiryTimestamp(daysFromNow: number): Timestamp {
  const ms = Date.now() + daysFromNow * 24 * 60 * 60 * 1000;
  return {
    seconds: BigInt(Math.floor(ms / 1000)),
    nanos: (ms % 1000) * 1_000_000,
  };
}

/** Connect a key file as a hybrid-signed TxClient (registers its PQC key once).
 * Branches on `key.derivation`: "unified" (coin-60) derives via
 * deriveUnifiedAccount and signs via the SDK's EthNativeSigner — the key
 * address IS the EVM address, so the agent can sign EVM txs for its own
 * account; "native" (coin-118, default) derives via deriveNativeAccount
 * as before. The canonical PQC key (derivePqcCanonical, address +
 * mnemonic) is identical for both derivations (verified 30 Nov 2026:
 * unified pqc == canonical), so the hybrid path is shared. */
export async function connectKey(
  cfg: WatcherConfig,
  key: KeyFile,
): Promise<AgentConnection> {
  if (key.derivation === "unified") {
    const unified = await deriveUnifiedAccount(key.mnemonic);
    if (unified.cosmos !== key.address) {
      throw new Error(`Key file address mismatch for ${key.label}.`);
    }
    const address = unified.cosmos;
    const privateKeyBytes = new Uint8Array(Buffer.from(unified.privateKey.slice(2), "hex"));
    const pqcKeypair = derivePqcCanonical(address, key.mnemonic);
    const client = createClient();
    const tx = connectUnifiedTx(cfg, unified);
    await ensurePqcRegistered(tx, { pqcKeypair, rest: cfg.rest });
    return {
      client,
      tx,
      agentAddress: address,
      evmAddress: qorToEvm(address),
      evmPrivateKey: privateKeyBytes,
      pqcKeypair,
    };
  }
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
    pqcKeypair,
  };
}

/**
 * TxClient-compatible adapter for a unified (coin-60) account, built on
 * the SDK's EthNativeSigner — the SDK's documented path for signing
 * native txs from a unified eth-native account.
 *
 * Why not directSignerFromPrivateKey (the native path)? It builds a
 * cosmjs DirectSecp256k1Wallet, which derives the LEGACY ripemd160
 * address from the key. For a unified key that address
 * (qor14cdd… for the rotated agent) does not exist on chain — the
 * TxClient then fails with "Account ... does not exist on chain"
 * before signing anything (found live 30 Nov 2026). EthNativeSigner
 * signs with the eth_secp256k1 pubkey type, so the chain attributes
 * the tx to the unified qor1 address.
 *
 * Fee: fixed per-message table mirroring the proven Tillmark scripts
 * (step2/step4/step5: MsgSend 400k gas / 40k uqor, window-open 400k /
 * 80k, PQC registration 600k / 60k). The watcher always passes "auto";
 * the adapter ignores it and uses the table.
 *
 * Sign mode: classical while the account has no PQ key yet (the
 * bootstrap registration must be classical-only, like Tillmark step5),
 * hybrid afterwards — decided per call from fetchPqcStatus.
 *
 * Broadcast: REST sync-broadcast, then poll until the tx is indexed,
 * so the returned code/height are the DeliverTx result, like the
 * TxClient's commit mode.
 */
function connectUnifiedTx(
  cfg: WatcherConfig,
  unified: UnifiedAccount,
  forceClassical = false,
): TxClient {
  const rest = cfg.rest;
  const hybridSigner = new EthNativeSigner(unified, { rest });
  const classicalSigner = new EthNativeSigner(unified, { rest, signMode: "classical" });
  const transport = {
    async broadcastTx(txBytes: Uint8Array): Promise<{
      code: number;
      transactionHash: string;
      height?: number;
      gasUsed?: bigint;
      gasWanted?: bigint;
      rawLog?: string;
    }> {
      return broadcastAndWaitTx(rest, txBytes);
    },
  };
  return {
    senderAddress: unified.cosmos,
    async signAndBroadcast(
      messages: readonly EncodeObject[],
      _fee: unknown,
      memo?: string,
    ): Promise<BroadcastResult> {
      const status = forceClassical
        ? null
        : await fetchPqcStatus({ rest, address: unified.cosmos });
      const signer = forceClassical || !status?.registered ? classicalSigner : hybridSigner;
      const { accountNumber, sequence } = await fetchAccountSequence(rest, unified.cosmos);
      const res = await signer.signAndBroadcast(transport, {
        chainId: CHAIN_ID,
        messages,
        fee: unifiedFee(messages),
        memo: memo ?? "",
        accountNumber,
        sequence,
      });
      return {
        transactionHash: res.transactionHash,
        code: res.code,
        height: res.height,
        gasUsed: res.gasUsed,
        gasWanted: res.gasWanted,
        rawLog: res.rawLog,
      };
    },
  } as unknown as TxClient;
}

/** Fixed fee table for unified txs (see connectUnifiedTx). */
export function unifiedFee(messages: readonly EncodeObject[]): StdFee {
  const types = messages.map((m) => m.typeUrl);
  if (types.some((t) => t.includes("MsgRegisterPQCKey"))) {
    return { amount: [{ denom: "uqor", amount: "60000" }], gas: "600000" };
  }
  if (types.includes("/qorechain.pqc.v1.MsgOpenEVMWindow")) {
    return { amount: [{ denom: "uqor", amount: "80000" }], gas: "400000" };
  }
  return { amount: [{ denom: "uqor", amount: "40000" }], gas: "400000" };
}

async function fetchAccountSequence(
  rest: string,
  address: string,
): Promise<{ accountNumber: bigint; sequence: bigint }> {
  const j = await getJson<{
    account: { account_number: string; sequence: string };
  }>(`${rest}/cosmos/auth/v1beta1/accounts/${address}`);
  return {
    accountNumber: BigInt(j.account.account_number),
    sequence: BigInt(j.account.sequence),
  };
}

export async function broadcastAndWaitTx(
  rest: string,
  txBytes: Uint8Array,
): Promise<{
  code: number;
  transactionHash: string;
  height?: number;
  gasUsed?: bigint;
  gasWanted?: bigint;
  rawLog?: string;
}> {
  const b64 = Buffer.from(txBytes).toString("base64");
  const res = await fetch(`${rest}/cosmos/tx/v1beta1/txs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tx_bytes: b64, mode: "BROADCAST_MODE_SYNC" }),
  });
  const j = (await res.json()) as {
    tx_response?: { txhash: string; code: number; raw_log?: string };
  };
  const txr = j.tx_response;
  if (!txr?.txhash) throw new Error("broadcast returned no tx hash");
  const hash = txr.txhash.toUpperCase();
  if (Number(txr.code) !== 0) {
    return { code: Number(txr.code), transactionHash: hash, rawLog: txr.raw_log };
  }
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const r = await fetch(`${rest}/cosmos/tx/v1beta1/txs/${hash}`);
    if (r.ok) {
      const jj = (await r.json()) as {
        tx_response: {
          code: number;
          height: string;
          gas_used: string;
          gas_wanted: string;
          raw_log?: string;
        };
      };
      const t = jj.tx_response;
      return {
        code: Number(t.code),
        transactionHash: hash,
        height: Number(t.height),
        gasUsed: BigInt(t.gas_used),
        gasWanted: BigInt(t.gas_wanted),
        rawLog: t.raw_log,
      };
    }
  }
  throw new Error(`tx ${hash} not indexed after 60s`);
}

/** Classical-only connection for a key that must NEVER register a PQC
 * key (the Attack Lab stranger, labSpend.ts): a fresh account signs
 * classically — that is what fresh accounts use before PQC
 * registration — and no registration is attempted. Unified (coin-60)
 * keys only: the stranger key is generated unified for exactly this
 * reason. Returns a TxClient so callers signAndBroadcast like the
 * agent; the fee table is the same fixed table (40,000 uqor / 400k
 * gas for a MsgExec). */
export async function connectClassicalKey(
  cfg: WatcherConfig,
  key: KeyFile,
): Promise<{ tx: TxClient; address: string; evmAddress: string }> {
  if (key.derivation !== "unified") {
    throw new Error(
      `Classical-only connection needs a unified (coin-60) key file; ${key.label} is ${key.derivation ?? "native"}.`,
    );
  }
  const unified = await deriveUnifiedAccount(key.mnemonic);
  if (unified.cosmos !== key.address) {
    throw new Error(`Key file address mismatch for ${key.label}.`);
  }
  return {
    tx: connectUnifiedTx(cfg, unified, true),
    address: unified.cosmos,
    evmAddress: qorToEvm(unified.cosmos),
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

/** Which halves of the agent's authority `clawback grant-agent` grants.
 * Default is BOTH: the agent needs MsgRevoke AND MsgRevokeAllowance to
 * do its job, and granting only one half leaves a half-granted agent.
 * That is exactly what happened to the §8b test owner on 30 Nov 2026:
 * a bare `grant-agent` run granted only MsgRevoke (tx 8DB574C8…), the
 * MsgRevokeAllowance half was never created, and verify-readme went
 * red on the missing half (EVIDENCE.md §16). Before this fix the CLI
 * had no way to grant the second half at all — grantAgentRevokeAllowance
 * existed in this file but no command called it. */
export type GrantAgentHalves = "both" | "revoke-only" | "allowance-only";
export function resolveGrantHalves(argv: string[]): GrantAgentHalves {
  if (argv.includes("--allowance-only")) return "allowance-only";
  if (argv.includes("--revoke-only")) return "revoke-only";
  return "both";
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
