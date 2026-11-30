/**
 * Local key files. The agent's own key lives in a local JSON file, chmod 600,
 * gitignored. Owner keys are NEVER stored by the watcher: the owner signs
 * their own grants in their own wallet (or, for the local demo/E2E only, an
 * ephemeral throwaway key file the operator creates explicitly).
 *
 * This module never prints a mnemonic or private key. It logs addresses only.
 */

import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { deriveNativeAccount, deriveUnifiedAccount, generateMnemonic } from "@qorechain/sdk";

export interface KeyFile {
  /** Human label, e.g. "agent", "owner-demo", "stranger-demo". */
  label: string;
  /** Bech32 address (qor1...). Public. */
  address: string;
  /** BIP-39 mnemonic. SECRET — never log, never commit, never print. */
  mnemonic: string;
  createdAt: string;
  /**
   * Key derivation: "native" (coin-118, the default — the production
   * agent's derivation) or "unified" (coin-60 eth_secp256k1, one 20-byte
   * identity on every lane). A unified key's address IS its EVM address,
   * so it can sign EVM txs for its own account (see evmAnchor.ts
   * canSignForAccount); a native key cannot. Absent = "native".
   */
  derivation?: "native" | "unified";
}

export async function generateKeyFile(
  filePath: string,
  label: string,
): Promise<KeyFile> {
  const mnemonic = generateMnemonic();
  const account = await deriveNativeAccount(mnemonic);
  const kf: KeyFile = {
    label,
    address: account.address,
    mnemonic,
    createdAt: new Date().toISOString(),
    derivation: "native",
  };
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(kf, null, 2), { mode: 0o600 });
  await chmod(filePath, 0o600);
  return kf;
}

/**
 * Generate a UNIFIED (coin-60) key file: one eth_secp256k1 key whose
 * qor1 address, 0x address and key-recovery address coincide. This is
 * the rotation target for the agent (30 Nov 2026): the legacy coin-118
 * agent key cannot sign EVM txs for its own account, so no anchor can
 * land from it. Same file shape as generateKeyFile, plus
 * `derivation: "unified"` so connectKey derives it the same way.
 * Fresh random mnemonic — never the deployer seed, never printed.
 */
export async function generateUnifiedKeyFile(
  filePath: string,
  label: string,
): Promise<KeyFile> {
  const mnemonic = generateMnemonic();
  const account = await deriveUnifiedAccount(mnemonic);
  const kf: KeyFile = {
    label,
    address: account.cosmos,
    mnemonic,
    createdAt: new Date().toISOString(),
    derivation: "unified",
  };
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(kf, null, 2), { mode: 0o600 });
  await chmod(filePath, 0o600);
  return kf;
}

export async function loadKeyFile(filePath: string): Promise<KeyFile> {
  const raw = await readFile(filePath, "utf8");
  const kf = JSON.parse(raw) as KeyFile;
  if (!kf.mnemonic || !kf.address) {
    throw new Error(`Key file ${filePath} is missing mnemonic or address.`);
  }
  return kf;
}

export async function loadOrGenerateKeyFile(
  filePath: string,
  label: string,
): Promise<{ key: KeyFile; created: boolean }> {
  if (existsSync(filePath)) {
    return { key: await loadKeyFile(filePath), created: false };
  }
  const key = await generateKeyFile(filePath, label);
  return { key, created: true };
}

/** Unified (coin-60) variant of loadOrGenerateKeyFile. */
export async function loadOrGenerateUnifiedKeyFile(
  filePath: string,
  label: string,
): Promise<{ key: KeyFile; created: boolean }> {
  if (existsSync(filePath)) {
    const key = await loadKeyFile(filePath);
    if (key.derivation && key.derivation !== "unified") {
      throw new Error(`Key file ${filePath} exists with derivation ${key.derivation}, not unified.`);
    }
    return { key, created: false };
  }
  const key = await generateUnifiedKeyFile(filePath, label);
  return { key, created: true };
}

/** Address only — the only thing callers should ever print about a key. */
export function describeKey(kf: KeyFile): string {
  return `${kf.label} (${kf.address})`;
}
