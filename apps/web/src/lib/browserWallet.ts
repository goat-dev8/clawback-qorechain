/**
 * Browser identity — READ-ONLY, and labelled so everywhere it appears.
 *
 * Per the project plan (CLAWBACK_PLAN.md): "No owner key or mnemonic
 * ever enters the web app" and "Do not ask anyone for a mnemonic or a
 * key. Owners sign their own grants in their own wallet." This module
 * never asks for an existing mnemonic or key, and it never signs or
 * sends anything. It generates a fresh seed phrase locally, derives
 * two public addresses from it (EVM coin-60, native coin-118), and
 * stores the phrase encrypted with the user's password — never as
 * plaintext. The identity exists for one purpose: reading the live
 * grants of its own address from the chain, exactly like pasting an
 * address into the lookup. It cannot grant, it cannot pause or revoke
 * anything on chain, and it is NOT the agent's wallet: pausing a real
 * PQ-registered owner needs that owner's hybrid signature in QoreX,
 * which no page-side key can produce.
 *
 * The honest bridge: the same seed phrase can later be imported into
 * QoreX, where it becomes a real wallet with the same addresses — and
 * only there, with the hybrid signature, can it grant or pause.
 *
 * Derivation is first principles from standard libraries: BIP-39
 * (@scure/bip39), BIP-32 (@scure/bip32), secp256k1 (@noble/curves),
 * keccak-256 / sha-256 / ripemd-160 (@noble/hashes), bech32
 * (@scure/base). EVM address = keccak256(uncompressed pubkey)[-20:];
 * native address = bech32("qor", ripemd160(sha256(compressed pubkey))).
 */

import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { HDKey } from '@scure/bip32';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { bech32 } from '@scure/base';

export interface ReadOnlyIdentity {
  evmAddress: string;
  nativeAddress: string;
}

export interface GeneratedIdentity extends ReadOnlyIdentity {
  /** Shown once, for backup. Kept in memory only while displayed. */
  mnemonic: string;
}

const EVM_PATH = "m/44'/60'/0'/0/0";
const NATIVE_PATH = "m/44'/118'/0'/0/0";

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Derive both public addresses from one seed phrase. */
export function deriveAddresses(mnemonic: string): ReadOnlyIdentity {
  const phrase = mnemonic.trim().split(/\s+/).join(' ');
  if (!validateMnemonic(phrase, wordlist)) throw new Error('Not a valid seed phrase.');
  const seed = mnemonicToSeedSync(phrase);
  const hd = HDKey.fromMasterSeed(seed);

  const evmKey = hd.derive(EVM_PATH);
  if (!evmKey.privateKey) throw new Error('Could not derive the EVM key.');
  const pubUncompressed = secp256k1.getPublicKey(evmKey.privateKey, false);
  const evmAddress = `0x${toHex(keccak_256(pubUncompressed.slice(1)).slice(-20))}`;

  const nativeKey = hd.derive(NATIVE_PATH);
  if (!nativeKey.privateKey) throw new Error('Could not derive the native key.');
  const pubCompressed = secp256k1.getPublicKey(nativeKey.privateKey, true);
  const nativeAddress = bech32.encode('qor', bech32.toWords(ripemd160(sha256(pubCompressed))));

  return { evmAddress, nativeAddress };
}

/** Generate a fresh 12-word identity locally. Nothing leaves the page. */
export function generateReadOnlyIdentity(): GeneratedIdentity {
  const mnemonic = generateMnemonic(wordlist);
  return { mnemonic, ...deriveAddresses(mnemonic) };
}

/* ------------------------------------------------------------------ */
/* Encrypted storage: AES-GCM via WebCrypto, key from PBKDF2-SHA-256.  */
/* Only the encrypted blob is ever stored. No plaintext anywhere.      */
/* ------------------------------------------------------------------ */

export interface EncryptedIdentityBlob {
  version: 1;
  kdf: 'PBKDF2-SHA-256';
  iterations: number;
  salt: string;
  iv: string;
  data: string;
}

export const PBKDF2_ITERATIONS = 210_000;
export const MIN_PASSWORD_LENGTH = 8;
const STORAGE_KEY = 'clawback.browser-identity.v1';

function bytesToB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function b64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function subtle(): SubtleCrypto {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.subtle) throw new Error('This browser does not provide WebCrypto, so no identity can be stored.');
  return cryptoObj.subtle;
}

async function keyFromPassword(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptMnemonic(mnemonic: string, password: string): Promise<EncryptedIdentityBlob> {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFromPassword(password, salt);
  const ciphertext = await subtle().encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    new TextEncoder().encode(mnemonic),
  );
  return {
    version: 1,
    kdf: 'PBKDF2-SHA-256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToB64(salt),
    iv: bytesToB64(iv),
    data: bytesToB64(new Uint8Array(ciphertext)),
  };
}

export async function decryptMnemonic(blob: EncryptedIdentityBlob, password: string): Promise<string> {
  if (!isEncryptedIdentityBlob(blob)) throw new Error('Not a Clawback browser-identity backup.');
  const key = await keyFromPassword(password, b64ToBytes(blob.salt));
  try {
    const plaintext = await subtle().decrypt(
      { name: 'AES-GCM', iv: b64ToBytes(blob.iv) as unknown as BufferSource },
      key,
      b64ToBytes(blob.data) as unknown as BufferSource,
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    throw new Error('Wrong password, or this file is not a Clawback browser-identity backup.');
  }
}

export function isEncryptedIdentityBlob(value: unknown): value is EncryptedIdentityBlob {
  if (!value || typeof value !== 'object') return false;
  const b = value as Record<string, unknown>;
  return (
    b.version === 1 &&
    b.kdf === 'PBKDF2-SHA-256' &&
    typeof b.iterations === 'number' &&
    typeof b.salt === 'string' &&
    typeof b.iv === 'string' &&
    typeof b.data === 'string'
  );
}

/** Parse an exported backup file. Accepts only this app's own format. */
export function parseIdentityBackupFile(text: string): EncryptedIdentityBlob {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('That file is not a Clawback browser-identity backup.');
  }
  if (!isEncryptedIdentityBlob(parsed)) {
    throw new Error('That file is not a Clawback browser-identity backup.');
  }
  return parsed;
}

export function saveEncryptedIdentity(blob: EncryptedIdentityBlob): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(blob));
  } catch {
    // Private mode or blocked storage: the identity lives in memory only.
  }
}

export function loadStoredIdentity(): EncryptedIdentityBlob | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isEncryptedIdentityBlob(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function hasStoredIdentity(): boolean {
  return loadStoredIdentity() !== null;
}

export function clearStoredIdentity(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear.
  }
}
