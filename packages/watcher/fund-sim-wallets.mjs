// Fund Rekey/Clawback outside-user sim wallets from the Clawback TEAM TEST
// throwaway pass2-granter (faucet-origin test funds, NOT a user wallet).
// Uses the watcher signing pattern: deriveNativeAccount +
// derivePqcCanonical + directSignerFromPrivateKey + connectTx +
// ensurePqcRegistered + bankSend. Mnemonic read transiently, NEVER printed.
// Run from clawback/packages/watcher (its node_modules has @qorechain/sdk).
// Usage: node fund-sim-wallets.mjs <targetQor1> <amountUqor>
// BACKUP COPY: ~/workspace/qorechain-friend/outside-sim/fund-sim-wallets.mjs
import { readFileSync } from 'node:fs';
import {
  createClient,
  deriveNativeAccount,
  derivePqcCanonical,
  directSignerFromPrivateKey,
  ensurePqcRegistered,
} from '@qorechain/sdk';
const KEY = '/home/hatch/workspace/qorechain-friend/clawback/packages/watcher/data/keys/pass2-granter.json';
const REST = 'https://api-testnet.qore.host';
const RPC = 'https://rpc-testnet.qore.host';
const EVM_RPC = 'https://evm-testnet.qore.host';
const EXPECTED = 'qor1vmu9c42a0a5fsdfjpxqgvtjfml6cf5cvwhmzjm';
const [target, amountUqor] = process.argv.slice(2);
if (!target || !amountUqor) { console.error('usage: fund-sim-wallets.mjs <target> <uqor>'); process.exit(2); }
const key = JSON.parse(readFileSync(KEY, 'utf8'));
const account = await deriveNativeAccount(key.mnemonic);
if (account.address !== EXPECTED) { console.error('derived address mismatch, aborting'); process.exit(1); }
const pqcKeypair = derivePqcCanonical(account.address, key.mnemonic);
const signer = await directSignerFromPrivateKey(account.privateKey, 'qor');
const client = createClient({ network: 'testnet', endpoints: { rest: REST, rpc: RPC, evmRpc: EVM_RPC } });
const tx = await client.connectTx(signer, { pqcKeypair });
await ensurePqcRegistered(tx, { pqcKeypair, rest: REST });
console.log('funder (team test pass2-granter):', account.address, '-> target:', target, 'amount uqor:', amountUqor);
const res = await tx.bankSend(target, [{ denom: 'uqor', amount: amountUqor }], { memo: 'outside-user sim funding (team test funds)' });
console.log('funding tx code:', res.code, 'hash:', res.transactionHash, 'height:', res.height);
const after = await client.rest.get(`/cosmos/bank/v1beta1/balances/${target}`);
console.log('target balance after:', JSON.stringify(after.balances));
process.exit(res.code === 0 ? 0 : 1);
