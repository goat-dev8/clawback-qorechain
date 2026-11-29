import { afterEach, describe, expect, it } from 'vitest';
import {
  clearStoredIdentity,
  decryptMnemonic,
  deriveAddresses,
  encryptMnemonic,
  generateReadOnlyIdentity,
  hasStoredIdentity,
  isEncryptedIdentityBlob,
  loadStoredIdentity,
  parseIdentityBackupFile,
  saveEncryptedIdentity,
} from './browserWallet';

/** The standard BIP-39 test phrase. Its coin-60 address is the
 * well-known 0x9858EfFD232B4033E47d90003D41EC34EcaEda94. */
const TEST_PHRASE = `${'abandon '.repeat(11)}about`;

afterEach(() => {
  clearStoredIdentity();
});

describe('deriveAddresses', () => {
  it('derives the known coin-60 address for the test phrase', () => {
    const { evmAddress } = deriveAddresses(TEST_PHRASE);
    expect(evmAddress.toLowerCase()).toBe('0x9858effd232b4033e47d90003d41ec34ecaeda94');
  });

  it('derives a deterministic qor1 address on coin-118 from the same seed', () => {
    const a = deriveAddresses(TEST_PHRASE);
    const b = deriveAddresses(TEST_PHRASE);
    expect(a.nativeAddress).toBe('qor19rl4cm2hmr8afy4kldpxz3fka4jguq0agt672h');
    expect(b).toEqual(a);
  });

  it('gives different addresses on the two coin types', () => {
    const { evmAddress, nativeAddress } = deriveAddresses(TEST_PHRASE);
    expect(evmAddress).not.toBe(nativeAddress);
    expect(nativeAddress).toMatch(/^qor1[0-9a-z]{38}$/);
  });

  it('rejects an invalid phrase', () => {
    expect(() => deriveAddresses('not a real seed phrase at all')).toThrow(/valid seed phrase/);
  });
});

describe('generateReadOnlyIdentity', () => {
  it('generates a valid 12-word phrase with matching addresses', () => {
    const id = generateReadOnlyIdentity();
    expect(id.mnemonic.trim().split(/\s+/)).toHaveLength(12);
    expect(deriveAddresses(id.mnemonic)).toEqual({ evmAddress: id.evmAddress, nativeAddress: id.nativeAddress });
  });
});

describe('encrypted storage', () => {
  it('round-trips through encrypt/decrypt with the right password', async () => {
    const blob = await encryptMnemonic(TEST_PHRASE, 'correct horse battery staple');
    expect(await decryptMnemonic(blob, 'correct horse battery staple')).toBe(TEST_PHRASE);
  });

  it('fails with the wrong password', async () => {
    const blob = await encryptMnemonic(TEST_PHRASE, 'correct horse battery staple');
    await expect(decryptMnemonic(blob, 'wrong password')).rejects.toThrow(/Wrong password/);
  });

  it('never stores the phrase as plaintext', async () => {
    const blob = await encryptMnemonic(TEST_PHRASE, 'correct horse battery staple');
    const stored = JSON.stringify(blob);
    expect(stored).not.toContain('abandon');
    expect(stored).not.toContain('about');
    saveEncryptedIdentity(blob);
    expect(hasStoredIdentity()).toBe(true);
    expect(loadStoredIdentity()).toEqual(blob);
  });

  it('rejects foreign files on import', () => {
    expect(() => parseIdentityBackupFile('{"version":2}')).toThrow(/not a Clawback browser-identity backup/);
    expect(() => parseIdentityBackupFile('not json')).toThrow(/not a Clawback browser-identity backup/);
    expect(isEncryptedIdentityBlob({ version: 1 })).toBe(false);
  });
});
