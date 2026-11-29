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
import { deriveNativeAccount, generateMnemonic } from "@qorechain/sdk";

export interface KeyFile {
  /** Human label, e.g. "agent", "owner-demo", "stranger-demo". */
  label: string;
  /** Bech32 address (qor1...). Public. */
  address: string;
  /** BIP-39 mnemonic. SECRET — never log, never commit, never print. */
  mnemonic: string;
  createdAt: string;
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

/** Address only — the only thing callers should ever print about a key. */
export function describeKey(kf: KeyFile): string {
  return `${kf.label} (${kf.address})`;
}
