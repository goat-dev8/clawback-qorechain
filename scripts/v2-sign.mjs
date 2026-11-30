// DecisionLogV2 live-signing + precompile proof script.
// Usage:
//   node scripts/v2-sign.mjs                    # precompile proof only
//   node scripts/v2-sign.mjs <contractAddress>  # + live signatures
//
// What it does (no browser, no deployer key, no env seed):
//   1. Derives the production agent's canonical ML-DSA-87 keypair from
//      its own test-wallet key file (packages/watcher/data/keys/
//      agent-unified.json — the same key the watcher already signs
//      revokes with). The mnemonic and secret key are NEVER printed,
//      logged, or written anywhere.
//   2. Reads the agent's PQ key LIVE from the pqcKeyStatus precompile
//      (0x0A02, eth_call) and asserts it is the derived key: registered,
//      algorithm 1 (ML-DSA-87), 2592 bytes, possession proven.
//   3. Builds the canonical decision messages EXACTLY as
//      DecisionLogV2.decisionMessage() does (same builder string as
//      the browser deploy page embeds — see scripts/v2-build-deploy-page.mjs)
//      and signs PREFIX + canonical with pqcSign.
//   4. Verifies every signature OFF-chain (SDK pqcVerify) AND ON-chain
//      (pqcVerify precompile 0x0A01, eth_call) — true for the good
//      triple, false for a tampered message and for the wrong-message
//      signature. That is the whole PQ gate, proven live before the
//      contract is even deployed.
//   5. With a contract address, writes scripts/v2-signatures.json:
//      the 3 live anchor signatures (nonces 0/1/2), the contradiction
//      signature (nonce 3, flipped verdict, same grant), and the
//      wrong-message signature for the bad-anchor test. The browser
//      deploy page pastes these in; the deployer pays the gas.
//
// The live decisions are SYNTHETIC test decisions (documented as such):
// the grant fields name the deployer as owner and a stranger test
// address as grantee; no real grant is revoked by these anchors.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';

const require = createRequire(
  new URL('../packages/watcher/package.json', import.meta.url),
);
const sdk = require('@qorechain/sdk');
const viem = require('viem');

const EVM_RPC = 'https://evm-testnet.qore.host';
const CHAIN_ID = 9800;
const PREFIX = 'qorechain-msg-v1|qorechain-diana|';
const PQC_VERIFY = '0x0000000000000000000000000000000000000a01';
const PQC_KEY_STATUS = '0x0000000000000000000000000000000000000a02';
const AGENT_QOR = 'qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l';
const AGENT_EVM = '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d';
const OWNER_EVM = '0xb9c49f02fbcfad4390a255f5647410e2e38d0d48';
const GRANTEE_EVM = '0x1111111111111111111111111111111111111111';
const MSG_TYPE = '/cosmos.authz.v1beta1.MsgRevoke';
const PLACEHOLDER = '0x1111111111111111111111111111111111111111';

const KEY_STATUS_ABI = [
  {
    name: 'pqcKeyStatus',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [
      { name: '', type: 'bool' },
      { name: '', type: 'uint8' },
      { name: '', type: 'bytes' },
      { name: '', type: 'bool' },
    ],
  },
];
const VERIFY_ABI = [
  {
    name: 'pqcVerify',
    type: 'function',
    stateMutability: 'view',
    inputs: [
      { name: 'pubkey', type: 'bytes' },
      { name: 'signature', type: 'bytes' },
      { name: 'message', type: 'bytes' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
];

async function ethCall(to, data) {
  const res = await fetch(EVM_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_call',
      params: [{ to, data }, 'latest'],
    }),
  });
  const j = await res.json();
  if (j.error) throw new Error(`eth_call ${to} failed: ${JSON.stringify(j.error)}`);
  return j.result;
}

const hex = (b) => `0x${Buffer.from(b).toString('hex')}`;
const toBytes = (s) => new TextEncoder().encode(s);

/** Byte-exact copy of DecisionLogV2.decisionMessage(). */
function decisionMessage(contract, agent, hash, owner, grantee, msgType, decision, nonce) {
  return (
    `clawback:decision-v2|${CHAIN_ID}|${contract.toLowerCase()}|` +
    `${agent.toLowerCase()}|${hash.toLowerCase()}|${owner.toLowerCase()}|` +
    `${grantee.toLowerCase()}|${msgType}|${decision}|${nonce}`
  );
}

const contract = (process.argv[2] ?? PLACEHOLDER).toLowerCase();
const liveMode = process.argv[2] !== undefined;
console.log('contract:', contract, liveMode ? '(live signatures)' : '(precompile proof only)');

// 1. Agent keypair (test-wallet key file; mnemonic never printed).
const keyFile = JSON.parse(
  readFileSync(
    new URL('../packages/watcher/data/keys/agent-unified.json', import.meta.url),
    'utf8',
  ),
);
if (keyFile.address !== AGENT_QOR) throw new Error('agent key file address mismatch');
const kp = sdk.derivePqcCanonical(keyFile.address, keyFile.mnemonic);
console.log('agent pubkey bytes:', kp.publicKey.length);

// 2. Live key status from the precompile.
const statusData = viem.encodeFunctionData({
  abi: KEY_STATUS_ABI,
  functionName: 'pqcKeyStatus',
  args: [AGENT_EVM],
});
const statusRaw = await ethCall(PQC_KEY_STATUS, statusData);
const [registered, algorithmId, onChainPubkey, possessionProven] =
  viem.decodeFunctionResult({ abi: KEY_STATUS_ABI, functionName: 'pqcKeyStatus', data: statusRaw });
const onChainPubkeyHex = viem.toHex(viem.hexToBytes(onChainPubkey));
const derivedPubkeyHex = hex(kp.publicKey);
console.log('on-chain key status:', JSON.stringify({
  registered,
  algorithmId,
  pubkeyBytes: viem.hexToBytes(onChainPubkey).length,
  possessionProven,
  pubkeyMatchesDerived: onChainPubkeyHex.toLowerCase() === derivedPubkeyHex.toLowerCase(),
}));
if (!registered || algorithmId !== 1 || viem.hexToBytes(onChainPubkey).length !== 2592 || !possessionProven) {
  throw new Error('agent PQ key is not live-registered as ML-DSA-87 with PoP');
}
if (onChainPubkeyHex.toLowerCase() !== derivedPubkeyHex.toLowerCase()) {
  throw new Error('derived pubkey does not match the on-chain registered key');
}

// 3+4. Sign + verify (off-chain and on-chain) for each record.
const keccak = (s) => viem.keccak256(toBytes(s));
const records = liveMode
  ? [
      { name: 'anchor1', hash: keccak('clawback-v2-live-1'), decision: 1, nonce: 0 },
      { name: 'anchor2', hash: keccak('clawback-v2-live-2'), decision: 1, nonce: 1 },
      { name: 'anchor3', hash: keccak('clawback-v2-live-3'), decision: 1, nonce: 2 },
      { name: 'contradiction-for-anchor3', hash: keccak('clawback-v2-live-3-flip'), decision: 0, nonce: 3 },
    ]
  : [{ name: 'probe', hash: keccak('clawback-v2-live-1'), decision: 1, nonce: 0 }];

const out = { contract, agent: AGENT_EVM, owner: OWNER_EVM, grantee: GRANTEE_EVM, chainId: CHAIN_ID, signatures: {} };
for (const r of records) {
  const canonical = decisionMessage(contract, AGENT_EVM, r.hash, OWNER_EVM, GRANTEE_EVM, MSG_TYPE, r.decision, r.nonce);
  const signed = toBytes(PREFIX + canonical);
  const sig = sdk.pqcSign(kp.secretKey, signed);
  if (sig.length !== 4627) throw new Error(`unexpected signature length ${sig.length}`);
  const localOk = sdk.pqcVerify(kp.publicKey, signed, sig);
  const tamperedOk = sdk.pqcVerify(kp.publicKey, toBytes(`${PREFIX}${canonical}X`), sig);
  const verifyData = viem.encodeFunctionData({
    abi: VERIFY_ABI,
    functionName: 'pqcVerify',
    args: [derivedPubkeyHex, hex(sig), hex(signed)],
  });
  const onChainRaw = await ethCall(PQC_VERIFY, verifyData);
  const onChainOk = viem.decodeFunctionResult({ abi: VERIFY_ABI, functionName: 'pqcVerify', data: onChainRaw });
  const tamperedData = viem.encodeFunctionData({
    abi: VERIFY_ABI,
    functionName: 'pqcVerify',
    args: [derivedPubkeyHex, hex(sig), hex(toBytes(`${PREFIX}${canonical}X`))],
  });
  const tamperedRaw = await ethCall(PQC_VERIFY, tamperedData);
  const onChainTamperedOk = viem.decodeFunctionResult({ abi: VERIFY_ABI, functionName: 'pqcVerify', data: tamperedRaw });
  console.log(r.name, JSON.stringify({
    decisionHash: r.hash, decision: r.decision, nonce: r.nonce,
    sigBytes: sig.length, localVerify: localOk, localTamperedVerify: tamperedOk,
    onChainVerify: onChainOk, onChainTamperedVerify: onChainTamperedOk,
  }));
  if (!localOk || tamperedOk || !onChainOk || onChainTamperedOk) {
    throw new Error(`${r.name}: PQ gate did not behave as expected`);
  }
  out.signatures[r.name] = {
    decisionHash: r.hash, decision: r.decision, nonce: r.nonce,
    canonicalMessage: canonical, signature: hex(sig), pubkey: derivedPubkeyHex,
  };
}

// Wrong-message signature for the bad-anchor test (valid format, wrong message).
const badCanonical = decisionMessage(contract, AGENT_EVM, keccak('clawback-v2-live-BAD'), OWNER_EVM, GRANTEE_EVM, MSG_TYPE, 1, 0);
const badSig = sdk.pqcSign(kp.secretKey, toBytes(PREFIX + badCanonical));
const badData = viem.encodeFunctionData({
  abi: VERIFY_ABI,
  functionName: 'pqcVerify',
  args: [derivedPubkeyHex, hex(badSig), hex(toBytes(PREFIX + decisionMessage(contract, AGENT_EVM, keccak('clawback-v2-live-1'), OWNER_EVM, GRANTEE_EVM, MSG_TYPE, 1, 0)))],
});
const badRaw = await ethCall(PQC_VERIFY, badData);
const badOnChainOk = viem.decodeFunctionResult({ abi: VERIFY_ABI, functionName: 'pqcVerify', data: badRaw });
console.log('bad-anchor signature (wrong message):', JSON.stringify({ sigBytes: badSig.length, onChainVerifyVsAnchor1: badOnChainOk }));
if (badOnChainOk) throw new Error('bad signature verified on chain — gate broken');
out.signatures['bad-anchor-sig'] = {
  decisionHash: keccak('clawback-v2-live-1'), decision: 1, nonce: 0,
  signedForHash: keccak('clawback-v2-live-BAD'),
  canonicalMessage: decisionMessage(contract, AGENT_EVM, keccak('clawback-v2-live-1'), OWNER_EVM, GRANTEE_EVM, MSG_TYPE, 1, 0),
  signature: hex(badSig), pubkey: derivedPubkeyHex,
};

if (liveMode) {
  writeFileSync(new URL('./v2-signatures.json', import.meta.url), JSON.stringify(out, null, 2));
  console.log('wrote scripts/v2-signatures.json (signatures only — no secrets)');
} else {
  writeFileSync(
    new URL('./v2-precompile-proof.json', import.meta.url),
    JSON.stringify({ contract, agent: AGENT_EVM, onChainKeyStatus: { registered, algorithmId, possessionProven, pubkeyMatchesDerived: true }, probe: out.signatures.probe, badAnchorOnChainVerify: badOnChainOk }, null, 2),
  );
  console.log('wrote scripts/v2-precompile-proof.json');
  console.log('NOTE: signatures above are for the PLACEHOLDER contract — re-run with the real deployed address for live signatures.');
}
