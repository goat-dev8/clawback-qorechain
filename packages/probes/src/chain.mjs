// Shared chain helpers for Clawback probes + adversarial chain tests.
// Testnet only (qorechain-diana). No secrets are ever printed or written by
// this module: the owner seed is read from env.txt into memory only, and
// throwaway keys live only in /tmp/clawback-keys.json (chmod 600).
import { readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync } from "node:fs";
import { Registry } from "@cosmjs/proto-signing";
import { defaultRegistryTypes } from "@cosmjs/stargate";
import { GenericAuthorization } from "cosmjs-types/cosmos/authz/v1beta1/authz";
import { SendAuthorization } from "cosmjs-types/cosmos/bank/v1beta1/authz";
import { BasicAllowance } from "cosmjs-types/cosmos/feegrant/v1beta1/feegrant";
import {
  createClient,
  deriveNativeAccount,
  derivePqcCanonical,
  deriveUnifiedAccount,
  directSignerFromPrivateKey,
  ensurePqcRegistered,
  generateMnemonic,
  authz,
  feegrant,
  bank,
  closeEvmWindowMsg,
  clearEvmDelegationMsg,
  revokeAuthenticatorMsg,
  qorechainRegistryTypes,
  EthNativeSigner,
  QoreTxError,
  fetchMinGasPriceUqor,
} from "@qorechain/sdk";

export const REST = "https://api-testnet.qore.host";
export const CHAIN_ID = "qorechain-diana";
export const EXPLORER = "https://explore.qore.network";
export const KEYS_FILE = "/tmp/clawback-keys.json";
export const EXPLICIT_FEE = { amount: [{ denom: "uqor", amount: "45000" }], gas: "300000" };

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const nowSecs = () => Math.floor(Date.now() / 1000);
export const EXPIRY = () => ({ seconds: BigInt(nowSecs() + 7 * 86400), nanos: 0 });
export const safeJson = (v) => JSON.stringify(v, (k, x) => (typeof x === "bigint" ? x.toString() : x));

export const registry = new Registry([
  ...defaultRegistryTypes,
  ...qorechainRegistryTypes,
  ["/cosmos.authz.v1beta1.GenericAuthorization", GenericAuthorization],
  ["/cosmos.bank.v1beta1.SendAuthorization", SendAuthorization],
  ["/cosmos.feegrant.v1beta1.BasicAllowance", BasicAllowance],
]);
export const any = (o) => ({ typeUrl: o.typeUrl, value: registry.encode(o) });
export const genericAuth = (msg) =>
  any({ typeUrl: "/cosmos.authz.v1beta1.GenericAuthorization", value: { msg } });
export { authz, feegrant, bank, closeEvmWindowMsg, clearEvmDelegationMsg, revokeAuthenticatorMsg };

// ---------------------------------------------------------------- REST helpers
export async function rest(path, init) {
  const r = await fetch(REST + path, init);
  const t = await r.text();
  try {
    return JSON.parse(t);
  } catch {
    return { _raw: t, _status: r.status };
  }
}
export async function getTx(hash) {
  for (let i = 0; i < 15; i++) {
    const j = await rest(`/cosmos/tx/v1beta1/txs/${hash}`);
    if (j.tx_response) return j.tx_response;
    await sleep(1500);
  }
  return null;
}
export async function latestHeight() {
  const j = await rest("/cosmos/base/tendermint/v1beta1/blocks/latest");
  return Number(j.block.header.height);
}
export async function grantsByGranter(granter) {
  const j = await rest(`/cosmos/authz/v1beta1/grants/granter/${granter}`);
  return j.grants ?? [];
}
export async function feegrantAllowance(granter, grantee) {
  const j = await rest(`/cosmos/feegrant/v1beta1/allowance/${granter}/${grantee}`);
  return j.allowance ?? null;
}
export async function balance(addr) {
  const j = await rest(`/cosmos/bank/v1beta1/balances/${addr}`);
  return (j.balances ?? []).map((c) => `${c.amount}${c.denom}`).join(", ") || "(empty)";
}
export async function accountSeq(addr) {
  const j = await rest(`/cosmos/auth/v1beta1/accounts/${addr}`);
  const a = j.account;
  if (!a) throw new Error(`account ${addr} not found on chain`);
  return { accountNumber: BigInt(a.account_number), sequence: BigInt(a.sequence) };
}
export async function simulateGas(txRawBytes) {
  const j = await rest("/cosmos/tx/v1beta1/simulate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tx_bytes: Buffer.from(txRawBytes).toString("base64") }),
  });
  if (!j.gas_info) throw new Error(`simulate failed: ${JSON.stringify(j).slice(0, 300)}`);
  return Number(j.gas_info.gas_used);
}

// ---------------------------------------------------------------- results log
export function makeRecorder(resultsFile) {
  mkdirSync(new URL("../results", import.meta.url).pathname, { recursive: true });
  const file = resultsFile ?? new URL("../results/probe-results.json", import.meta.url).pathname;
  function record(step, data) {
    const line = JSON.parse(safeJson({ step, at: new Date().toISOString(), ...data }));
    const prev = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
    prev.push(line);
    writeFileSync(file, JSON.stringify(prev, null, 2));
    return line;
  }
  function show(step, data) {
    console.log(`[${step}]`, safeJson(data));
    return record(step, data);
  }
  return { record, show };
}

// ---------------------------------------------------------------- accounts
export function loadOwnerMnemonic() {
  const env = readFileSync(process.env.HOME + "/workspace/user/files/env.txt", "utf8");
  const line = env.split(/\r?\n/).find((l) => l.startsWith("seed="));
  if (!line) throw new Error("seed= not found in env.txt");
  return line.slice(5).trim();
}
export async function loadOwner() {
  const unified = await deriveUnifiedAccount(loadOwnerMnemonic());
  return ethClient(unified);
}
export async function genKeys() {
  const keys = {};
  for (const role of ["agent", "bad", "good"]) {
    const mnemonic = generateMnemonic();
    const acct = await deriveNativeAccount(mnemonic);
    keys[role] = { role, mnemonic, qor: acct.address };
  }
  writeFileSync(KEYS_FILE, JSON.stringify(keys, null, 2));
  chmodSync(KEYS_FILE, 0o600);
  return keys;
}
export function loadKeys(fresh) {
  if (!fresh && existsSync(KEYS_FILE)) return JSON.parse(readFileSync(KEYS_FILE, "utf8"));
  return null;
}

// ---------------------------------------------------------------- signing clients
// Both client kinds expose: { address, send(msgs, memo, fee?, mode?) ->
// {hash, code, height, gasUsed, rawLog, ...} }. A refused tx returns its
// non-zero code instead of throwing, so negative probes keep their evidence.
let gasPriceUqor = null;
async function getGasPrice() {
  if (gasPriceUqor === null) {
    try {
      gasPriceUqor = Number(await fetchMinGasPriceUqor({ rest: REST }));
    } catch {
      gasPriceUqor = 0.15;
    }
  }
  return gasPriceUqor;
}

// Eth-native client (owner): unified account, hybrid-signed via EthNativeSigner.
// Fee by simulate-then-rebuild; broadcast via REST sync + poll.
export function ethClient(unified) {
  const signer = new EthNativeSigner(unified, { registry, rest: REST });
  const address = unified.cosmos;
  async function send(msgs, memo) {
    const { accountNumber, sequence } = await accountSeq(address);
    const version = await signer.resolveSignBytesVersion(CHAIN_ID);
    const price = await getGasPrice();
    const feeFor = (gas) => ({
      amount: [{ denom: "uqor", amount: String(Math.ceil(gas * price)) }],
      gas: String(gas),
    });
    try {
      const draft = signer.sign({
        accountNumber,
        sequence,
        chainId: CHAIN_ID,
        messages: msgs,
        fee: feeFor(600000),
        memo,
        signBytesVersion: version,
      });
      let gas = 300000;
      try {
        gas = Math.ceil((await simulateGas(draft.txRawBytes)) * 1.4);
      } catch (e) {
        console.log(`[eth-simulate-fallback] ${String(e).slice(0, 200)}`);
      }
      const signed = signer.sign({
        accountNumber,
        sequence,
        chainId: CHAIN_ID,
        messages: msgs,
        fee: feeFor(gas),
        memo,
        signBytesVersion: version,
      });
      const b = await rest("/cosmos/tx/v1beta1/txs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tx_bytes: Buffer.from(signed.txRawBytes).toString("base64"), mode: "BROADCAST_MODE_SYNC" }),
      });
      const hash = b.tx_response?.txhash;
      if (!hash) throw new Error(`broadcast failed: ${JSON.stringify(b).slice(0, 300)}`);
      if (b.tx_response.code !== 0) {
        return { hash, code: b.tx_response.code, height: null, rawLog: (b.tx_response.raw_log ?? "").slice(0, 500), thrown: false };
      }
      const tr = await getTx(hash);
      if (!tr) throw new Error(`tx ${hash} not found after broadcast`);
      return {
        hash,
        code: tr.code,
        height: Number(tr.height),
        gasUsed: tr.gas_used,
        rawLog: (tr.raw_log ?? "").slice(0, 500),
      };
    } catch (e) {
      if (e instanceof QoreTxError || typeof e?.code === "number") {
        let height = null;
        if (e.txHash) {
          const tr = await getTx(e.txHash);
          if (tr) height = Number(tr.height);
        }
        return { hash: e.txHash ?? null, code: e.code, codespace: e.codespace, kind: e.kind, height, rawLog: (e.rawLog ?? e.message ?? "").slice(0, 500), thrown: true };
      }
      throw e;
    }
  }
  return { address, send, kind: "eth-native" };
}

// Native client (throwaways): standard TxClient, fee "auto" unless overridden.
// `fee` overrides "auto": negative probes need an explicit fee because the
// chain's consent limiter refuses even SIMULATION of a disabled msg, so
// "auto" (simulate-then-price) throws before any broadcast. An explicit fee
// lets the tx reach CheckTx and come back with a real code.
export async function nativeClient(mnemonic, qorAddr, recorder = makeRecorder()) {
  const acct = await deriveNativeAccount(mnemonic);
  if (acct.address !== qorAddr) throw new Error(`native derivation mismatch for ${qorAddr}`);
  const signer = await directSignerFromPrivateKey(acct.privateKey, "qor");
  const pqcKeypair = derivePqcCanonical(qorAddr, mnemonic);
  const client = createClient();
  const tx = await client.connectTx(signer, { pqcKeypair, registry });
  async function send(msgs, memo, fee, mode) {
    try {
      const res = await tx.signAndBroadcast(msgs, fee ?? "auto", memo, mode ? { mode } : undefined);
      if ((mode === "sync" || mode === "async") && res.transactionHash) {
        // Sync mode returns before inclusion: poll for the delivery result.
        const tr = await getTx(res.transactionHash);
        if (tr) {
          return { hash: res.transactionHash, code: tr.code, height: Number(tr.height), gasUsed: tr.gas_used, rawLog: (tr.raw_log ?? "").slice(0, 500) };
        }
      }
      return { hash: res.transactionHash, code: res.code, height: res.height, gasUsed: res.gasUsed?.toString(), rawLog: (res.rawLog ?? "").slice(0, 500) };
    } catch (e) {
      if (e instanceof QoreTxError || typeof e?.code === "number") {
        let height = null;
        if (e.txHash) {
          const tr = await getTx(e.txHash);
          if (tr) height = Number(tr.height);
        }
        return { hash: e.txHash ?? null, code: e.code, codespace: e.codespace, kind: e.kind, height, rawLog: (e.rawLog ?? e.message ?? "").slice(0, 500), thrown: true };
      }
      throw e;
    }
  }
  async function ensureRegistered(label) {
    const r = await ensurePqcRegistered(tx, { pqcKeypair, rest: REST });
    if (recorder) recorder.show(`${label}-pqc-register`, { result: safeJson(r).slice(0, 300) });
    return r;
  }
  return { address: qorAddr, send, ensureRegistered, kind: "native" };
}
