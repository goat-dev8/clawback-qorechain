// Unified-account + PQC-status check for the seed owner (memory only, no secrets printed).
import { readFileSync } from "node:fs";
import { deriveUnifiedAccount, fetchPqcStatus, pqcStatusPublicKey, isRegisteredPqcKey } from "@qorechain/sdk";
const env = readFileSync(process.env.HOME + "/workspace/user/files/env.txt", "utf8");
const seed = env.split(/\r?\n/).find((l) => l.startsWith("seed=")).slice(5).trim();
const REST = "https://api-testnet.qore.host";
const u = await deriveUnifiedAccount(seed);
console.log("unified keys:", Object.keys(u));
console.log("cosmos:", u.cosmos, "evm:", u.evm, "svm:", u.svm);
console.log("privkey prefix:", u.privateKey.slice(0, 6), "len:", u.privateKey.length);
const st = await fetchPqcStatus({ rest: REST, address: u.cosmos });
console.log("pqc status:", JSON.stringify(st).slice(0, 400));
const regPub = pqcStatusPublicKey(st);
console.log("registered pubkey present:", !!regPub, "len:", regPub?.length);
console.log("matches unified pqc key:", regPub ? isRegisteredPqcKey(st, u.pqc.publicKey) : "(no key registered)");
console.log("unified pqc pubkey len:", u.pqc.publicKey.length);
