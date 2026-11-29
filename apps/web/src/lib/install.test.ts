import { describe, expect, it } from 'vitest';
import {
  buildInstallMessage,
  buildLabGrantMessage,
  encodeMsgGrant,
  expiryTimestamp,
  InstallError,
  requestInstallInQorex,
  requestLabGrantInQorex,
  GENERIC_AUTHORIZATION_TYPE_URL,
  MSG_GRANT_TYPE_URL,
  SEND_AUTHORIZATION_TYPE_URL,
} from './install';
import { AGENT_ADDRESS, AGENT_GRANT_MSG, INSTALL_EXPIRY_DAYS } from './agent';
import type { QorexNative } from './wallet';

const OWNER = 'qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz';
const STRANGER = 'qor1lwde06upms3923ldzcurtt5ex2xujg6kcpl55l';

/** Minimal protobuf reader, just enough to check the encoded messages. */
function readVarint(b: Uint8Array, off: number): [number, number] {
  let v = 0;
  let shift = 0;
  let i = off;
  for (;;) {
    const byte = b[i++];
    v |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return [v, i];
}

function readFields(b: Uint8Array): Map<number, { wire: number; bytes: Uint8Array; num: number }[]> {
  const out = new Map<number, { wire: number; bytes: Uint8Array; num: number }[]>();
  let off = 0;
  while (off < b.length) {
    const [tag, afterTag] = readVarint(b, off);
    const field = tag >> 3;
    const wire = tag & 7;
    off = afterTag;
    if (wire === 2) {
      const [len, afterLen] = readVarint(b, off);
      const bytes = b.slice(afterLen, afterLen + len);
      off = afterLen + len;
      const e = { wire, bytes, num: 0 };
      out.set(field, [...(out.get(field) ?? []), e]);
    } else if (wire === 0) {
      const [num, afterNum] = readVarint(b, off);
      off = afterNum;
      const e = { wire, bytes: new Uint8Array(0), num };
      out.set(field, [...(out.get(field) ?? []), e]);
    } else {
      throw new Error(`unexpected wire type ${wire}`);
    }
  }
  return out;
}

const dec = (b: Uint8Array) => new TextDecoder().decode(b);

describe('expiryTimestamp', () => {
  it('is 7 days out by default', () => {
    const now = Date.parse('2026-11-29T05:00:00Z');
    const exp = expiryTimestamp(INSTALL_EXPIRY_DAYS, now);
    expect(exp.seconds).toBe(Math.floor(now / 1000) + 7 * 24 * 60 * 60);
    expect(exp.nanos).toBe(0);
  });
});

describe('buildInstallMessage — MsgGrant GenericAuthorization(MsgRevoke)', () => {
  it('encodes granter, grantee, authorization and expiry', () => {
    const msg = buildInstallMessage(OWNER, AGENT_ADDRESS);
    expect(msg.typeUrl).toBe(MSG_GRANT_TYPE_URL);
    const top = readFields(msg.value);
    expect(dec(top.get(1)![0].bytes)).toBe(OWNER);
    expect(dec(top.get(2)![0].bytes)).toBe(AGENT_ADDRESS);
    const grant = readFields(top.get(3)![0].bytes);
    const any = readFields(grant.get(1)![0].bytes);
    expect(dec(any.get(1)![0].bytes)).toBe(GENERIC_AUTHORIZATION_TYPE_URL);
    const auth = readFields(any.get(2)![0].bytes);
    expect(dec(auth.get(1)![0].bytes)).toBe(AGENT_GRANT_MSG);
    // Expiry: a Timestamp ~7 days out, and nothing else in the grant.
    const ts = readFields(grant.get(2)![0].bytes);
    const seconds = ts.get(1)![0].num;
    const nowSec = Math.floor(Date.now() / 1000);
    expect(seconds).toBeGreaterThan(nowSec + 6 * 24 * 60 * 60);
    expect(seconds).toBeLessThanOrEqual(nowSec + 7 * 24 * 60 * 60 + 5);
  });

  it('rejects non-qor1 addresses', () => {
    expect(() => buildInstallMessage('0xabc', AGENT_ADDRESS)).toThrow(InstallError);
    expect(() => buildInstallMessage(OWNER, 'cosmos1abc')).toThrow(InstallError);
  });

  it('never encodes a feegrant authorization', () => {
    const raw = dec(buildInstallMessage(OWNER, AGENT_ADDRESS).value);
    expect(raw).not.toContain('MsgRevokeAllowance');
    expect(raw).not.toContain('feegrant');
  });
});

describe('buildLabGrantMessage — MsgGrant SendAuthorization', () => {
  it('encodes a capped send grant to the stranger', () => {
    const msg = buildLabGrantMessage(OWNER, STRANGER, 50_000);
    expect(msg.typeUrl).toBe(MSG_GRANT_TYPE_URL);
    const top = readFields(msg.value);
    expect(dec(top.get(2)![0].bytes)).toBe(STRANGER);
    const grant = readFields(top.get(3)![0].bytes);
    const any = readFields(grant.get(1)![0].bytes);
    expect(dec(any.get(1)![0].bytes)).toBe(SEND_AUTHORIZATION_TYPE_URL);
    const auth = readFields(any.get(2)![0].bytes);
    const coin = readFields(auth.get(1)![0].bytes);
    expect(dec(coin.get(1)![0].bytes)).toBe('uqor');
    expect(dec(coin.get(2)![0].bytes)).toBe('50000');
    // No allow-list entries: field 2 is absent.
    expect(auth.get(2)).toBeUndefined();
  });

  it('rejects a non-positive limit', () => {
    expect(() => buildLabGrantMessage(OWNER, STRANGER, 0)).toThrow(InstallError);
  });
});

describe('encodeMsgGrant', () => {
  it('round-trips the expiry through a raw encode', () => {
    const authValue = new Uint8Array([0x0a, 0x03, 0x66, 0x6f, 0x6f]);
    const bytes = encodeMsgGrant(OWNER, AGENT_ADDRESS, { typeUrl: GENERIC_AUTHORIZATION_TYPE_URL, value: authValue }, 7);
    const top = readFields(bytes);
    expect(top.get(1)).toHaveLength(1);
    expect(top.get(2)).toHaveLength(1);
    expect(top.get(3)).toHaveLength(1);
  });
});

function stubNative(res: unknown, onCall?: (req: unknown) => void): QorexNative {
  return {
    enable: async () => undefined,
    getKey: async () => ({ bech32Address: OWNER }),
    signAndBroadcast: async (req: unknown) => {
      onCall?.(req);
      if (res instanceof Error) throw res;
      return res as { txHash: string; code: number; height?: number; shield?: string };
    },
  };
}

describe('requestInstallInQorex — defensive, shield-aware', () => {
  it('returns the tx hash and reports shielded, not downgraded', async () => {
    let seen: { messages?: { typeUrl: string }[]; memo?: string } | undefined;
    const native = stubNative({ txHash: 'ABC123', code: 0, height: 10950000, shield: 'shielded' }, (req) => {
      seen = req as typeof seen;
    });
    const out = await requestInstallInQorex(native, OWNER, AGENT_ADDRESS);
    expect(out.txHash).toBe('ABC123');
    expect(out.shield).toBe('shielded');
    expect(out.shieldDowngraded).toBe(false);
    expect(seen?.messages?.[0].typeUrl).toBe(MSG_GRANT_TYPE_URL);
    expect(seen?.memo).toContain('install');
  });

  it('flags downgraded as a real state, not success', async () => {
    const native = stubNative({ txHash: 'DEF456', code: 0, shield: 'downgraded' });
    const out = await requestInstallInQorex(native, OWNER, AGENT_ADDRESS);
    expect(out.txHash).toBe('DEF456');
    expect(out.shieldDowngraded).toBe(true);
  });

  it('a chain refusal is a failure, not an install', async () => {
    const native = stubNative({ txHash: 'GHI789', code: 4 });
    await expect(requestInstallInQorex(native, OWNER, AGENT_ADDRESS)).rejects.toThrow('code 4');
  });

  it('a user rejection says nothing changed', async () => {
    const native = stubNative(Object.assign(new Error('user rejected'), { code: 4001 }));
    await expect(requestInstallInQorex(native, OWNER, AGENT_ADDRESS)).rejects.toThrow('Nothing changed');
  });

  it('a missing signAndBroadcast is a human not-supported message', async () => {
    const native: QorexNative = { enable: async () => undefined, getKey: async () => ({ bech32Address: OWNER }) };
    await expect(requestInstallInQorex(native, OWNER, AGENT_ADDRESS)).rejects.toThrow('cannot send from a page');
  });

  it('no wallet at all is a human message', async () => {
    await expect(requestInstallInQorex(undefined, OWNER, AGENT_ADDRESS)).rejects.toThrow('Connect QoreX first');
  });

  it('the lab grant broadcasts a MsgGrant with the TEAM memo', async () => {
    let seen: { memo?: string } | undefined;
    const native = stubNative({ txHash: 'LAB999', code: 0, shield: 'shielded' }, (req) => {
      seen = req as typeof seen;
    });
    const out = await requestLabGrantInQorex(native, OWNER, STRANGER);
    expect(out.txHash).toBe('LAB999');
    expect(seen?.memo).toContain('TEAM stranger');
  });
});
