// DecisionLogV2 CLEAN bad-signature test: a FRESH decisionHash + a signature
// made for a DIFFERENT message, at the current agent nonce (4). The contract
// must refuse it with BadAgentSignature — not AlreadyAnchored (the old
// anchor-bad test reused anchor1's hash, so its revert reason was confounded).
// Writes scripts/v2-bad-fresh.json (signatures only — no secrets).
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
const require = createRequire(new URL('../packages/watcher/package.json', import.meta.url));
const sdk = require('@qorechain/sdk');
const viem = require('viem');
const EVM_RPC = 'https://evm-testnet.qore.host';
const CHAIN_ID = 9800;
const PREFIX = 'qorechain-msg-v1|qorechain-diana|';
const PQC_VERIFY = '0x0000000000000000000000000000000000000a01';
const AGENT_QOR = 'qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l';
const AGENT_EVM = '0x7a69502382a0288041e1c1584faefb4ce2a1cc3d';
const OWNER_EVM = '0xb9c49f02fbcfad4390a255f5647410e2e38d0d48';
const GRANTEE_EVM = '0x1111111111111111111111111111111111111111';
const MSG_TYPE = '/cosmos.authz.v1beta1.MsgRevoke';
const CONTRACT = '0x53ebdee08096d256ce37c62442fc35c976f68691';
const VERIFY_ABI = [{ name: 'pqcVerify', type: 'function', stateMutability: 'view', inputs: [{ name: 'pubkey', type: 'bytes' }, { name: 'signature', type: 'bytes' }, { name: 'message', type: 'bytes' }], outputs: [{ name: '', type: 'bool' }] }];
async function ethCall(to, data) {
  const res = await fetch(EVM_RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }) });
  const j = await res.json();
  if (j.error) throw new Error(`eth_call failed: ${JSON.stringify(j.error)}`);
  return j.result;
}
const hex = (b) => `0x${Buffer.from(b).toString('hex')}`;
const toBytes = (s) => new TextEncoder().encode(s);
function decisionMessage(contract, agent, hash, owner, grantee, msgType, decision, nonce) {
  return `clawback:decision-v2|${CHAIN_ID}|${contract.toLowerCase()}|${agent.toLowerCase()}|${hash.toLowerCase()}|${owner.toLowerCase()}|${grantee.toLowerCase()}|${msgType}|${decision}|${nonce}`;
}
const keyFile = JSON.parse(readFileSync(new URL('../packages/watcher/data/keys/agent-unified.json', import.meta.url), 'utf8'));
if (keyFile.address !== AGENT_QOR) throw new Error('agent key file address mismatch');
const kp = sdk.derivePqcCanonical(keyFile.address, keyFile.mnemonic);
// Current on-chain nonce (must be 4 after the contradiction challenge).
const client = viem.createPublicClient({ transport: viem.http(EVM_RPC) });
const nonce = await client.readContract({ address: CONTRACT, abi: [{ name: 'agentNonce', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] }], functionName: 'agentNonce', args: [AGENT_EVM] });
console.log('current agentNonce:', nonce.toString());
if (nonce !== 3n) throw new Error(`expected agentNonce 3, got ${nonce}`);
const freshHash = viem.keccak256(toBytes('clawback-v2-live-bad-fresh'));
const wrongHash = viem.keccak256(toBytes('clawback-v2-live-BAD2'));
const freshCanonical = decisionMessage(CONTRACT, AGENT_EVM, freshHash, OWNER_EVM, GRANTEE_EVM, MSG_TYPE, 1, 3);
const wrongCanonical = decisionMessage(CONTRACT, AGENT_EVM, wrongHash, OWNER_EVM, GRANTEE_EVM, MSG_TYPE, 1, 3);
const sig = sdk.pqcSign(kp.secretKey, toBytes(PREFIX + wrongCanonical));
console.log('sigBytes:', sig.length);
const localVsFresh = sdk.pqcVerify(kp.publicKey, toBytes(PREFIX + freshCanonical), sig);
const localVsWrong = sdk.pqcVerify(kp.publicKey, toBytes(PREFIX + wrongCanonical), sig);
console.log('local verify vs FRESH message (expect false):', localVsFresh, '| vs WRONG message (expect true):', localVsWrong);
if (localVsFresh || !localVsWrong) throw new Error('signature sanity check failed');
const pubkeyHex = hex(kp.publicKey);
async function onChainVerify(msg) {
  const data = viem.encodeFunctionData({ abi: VERIFY_ABI, functionName: 'pqcVerify', args: [pubkeyHex, hex(sig), hex(toBytes(msg))] });
  return viem.decodeFunctionResult({ abi: VERIFY_ABI, functionName: 'pqcVerify', data: await ethCall(PQC_VERIFY, data) });
}
console.log('on-chain verify vs FRESH (expect false):', await onChainVerify(PREFIX + freshCanonical));
console.log('on-chain verify vs WRONG (expect true):', await onChainVerify(PREFIX + wrongCanonical));
const out = { contract: CONTRACT, agent: AGENT_EVM, owner: OWNER_EVM, grantee: GRANTEE_EVM, chainId: CHAIN_ID, decisionHash: freshHash, decision: 1, nonce: 3, canonicalMessage: freshCanonical, signedForHash: wrongHash, signature: hex(sig), pubkey: pubkeyHex };
writeFileSync(new URL('./v2-bad-fresh.json', import.meta.url), JSON.stringify(out, null, 2));
console.log('wrote scripts/v2-bad-fresh.json');
