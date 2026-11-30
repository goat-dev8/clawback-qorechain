// Verify the fresh R2 signArbitrary signature:
// 1. off-chain pqcVerify vs NEW (post-rotation) pubkey and OLD pubkey
//    over the prefixed record bytes;
// 2. on-chain verifyRecord(account, hash, sig) via eth_call.
// Inputs: /tmp/r2-pqc.json (old), /tmp/r2-pqc2.json (new),
// outside-sim/r2-resign2.json (signature). Prints booleans + lengths only.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pqcVerify } from '@qorechain/sdk';
const require = createRequire('/home/hatch/workspace/qorechain-friend/rekey/web/package.json');
const { ethers } = require('ethers');

const RPC = 'https://evm-testnet.qore.host';
const REGISTRY = '0xbe6ee0e5d274498f57b4673ad27a9e0bf3b940dd';
const ACCOUNT = '0xee04dc7986480217cbe5a1ada3003c4c9f763a49';
const HASH = '0xdbce66ab655d64119c1b30a44cf8aed18855fc263cde05d4713bfc84fb663ea0';
const RECORD_TEXT = 'rekey:record|0xee04dc7986480217cbe5a1ada3003c4c9f763a49|0xdbce66ab655d64119c1b30a44cf8aed18855fc263cde05d4713bfc84fb663ea0';

const oldKey = Buffer.from(JSON.parse(readFileSync('/tmp/r2-pqc.json', 'utf8')).account.public_key, 'base64');
const newKey = Buffer.from(JSON.parse(readFileSync('/tmp/r2-pqc2.json', 'utf8')).account.public_key, 'base64');
const sigB64 = JSON.parse(readFileSync('/home/hatch/workspace/qorechain-friend/outside-sim/r2-resign2.json', 'utf8')).sign.pqSigB64;
const sig = Buffer.from(sigB64, 'base64');
const msg = new TextEncoder().encode('qorechain-msg-v1|qorechain-diana|' + RECORD_TEXT);
console.log('sig bytes:', sig.length, '| old key bytes:', oldKey.length, '| new key bytes:', newKey.length, '| msg bytes:', msg.length);
console.log('keccak256(newKey) == HASH:', ethers.keccak256(newKey) === HASH);
console.log('pqcVerify vs NEW key:', pqcVerify(newKey, msg, sig));
console.log('pqcVerify vs OLD key:', pqcVerify(oldKey, msg, sig));

// On-chain verifyRecord(account, newKeyHash, signature)
const iface = new ethers.Interface(['function verifyRecord(address account, bytes32 newKeyHash, bytes calldata signature) external view returns (bool)']);
const data = iface.encodeFunctionData('verifyRecord', [ACCOUNT, HASH, sig]);
const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ from: '0x0000000000000000000000000000000000000000', to: REGISTRY, data }, 'latest'] }) });
const j = await res.json();
if (j.error) { console.log('verifyRecord eth_call error:', JSON.stringify(j.error)); }
else { const [ok] = iface.decodeFunctionResult('verifyRecord', j.result); console.log('on-chain verifyRecord:', ok); }
// Also statusOf for the account (registered/algo/proven/len)
const iface2 = new ethers.Interface(['function statusOf(address account) external view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)']);
const data2 = iface2.encodeFunctionData('statusOf', [ACCOUNT]);
const res2 = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ from: '0x0000000000000000000000000000000000000000', to: REGISTRY, data: data2 }, 'latest'] }) });
const j2 = await res2.json();
const [reg, algo, pk, proven] = iface2.decodeFunctionResult('statusOf', j2.result);
console.log('statusOf:', { registered: reg, algorithmId: Number(algo), pubkeyLen: pk.length, possessionProven: proven, keyMatchesNew: ethers.keccak256(pk) === HASH });
process.exit(0);
