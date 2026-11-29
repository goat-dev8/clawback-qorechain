import { describe, expect, it } from 'vitest';
import {
  buildPauseMessage,
  encodeMsgRevoke,
  MSG_REVOKE_TYPE_URL,
  PauseError,
  requestPauseInQorex,
} from './pause';

/** Tiny independent protobuf reader, only for the test: parse the three
 * length-delimited string fields back out of the encoded bytes. */
function decodeMsgRevoke(bytes: Uint8Array): Record<number, string> {
  const out: Record<number, string> = {};
  let i = 0;
  while (i < bytes.length) {
    const tag = bytes[i++];
    const field = tag >> 3;
    // Single-byte varint length (all three fields are short here).
    const len = bytes[i++];
    out[field] = new TextDecoder().decode(bytes.slice(i, i + len));
    i += len;
  }
  return out;
}

describe('encodeMsgRevoke', () => {
  it('round-trips granter, grantee and msg type URL', () => {
    const granter = 'qor1f5yzt3au8nkgmswey6cszhfyre573duqy60x2m';
    const grantee = 'qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9';
    const bytes = encodeMsgRevoke(granter, grantee, MSG_REVOKE_TYPE_URL);
    const fields = decodeMsgRevoke(bytes);
    expect(fields[1]).toBe(granter);
    expect(fields[2]).toBe(grantee);
    expect(fields[3]).toBe('/cosmos.authz.v1beta1.MsgRevoke');
  });

  it('buildPauseMessage revokes the agent grant itself (MsgRevoke of MsgRevoke)', () => {
    const msg = buildPauseMessage(
      'qor1f5yzt3au8nkgmswey6cszhfyre573duqy60x2m',
      'qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9',
    );
    expect(msg.typeUrl).toBe('/cosmos.authz.v1beta1.MsgRevoke');
    expect(decodeMsgRevoke(msg.value)[3]).toBe('/cosmos.authz.v1beta1.MsgRevoke');
  });

  it('rejects non-qor1 addresses with a plain message', () => {
    expect(() => buildPauseMessage('0xabc', 'qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9')).toThrow(PauseError);
  });
});

describe('requestPauseInQorex', () => {
  const owner = 'qor1f5yzt3au8nkgmswey6cszhfyre573duqy60x2m';
  const agent = 'qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9';

  it('sends MsgRevoke on qorechain-diana and returns the tx hash', async () => {
    const calls: unknown[] = [];
    const native = {
      signAndBroadcast: async (req: unknown) => {
        calls.push(req);
        return { txHash: 'AB12CD', code: 0, height: 10941003 };
      },
    };
    const res = await requestPauseInQorex(native, owner, agent);
    expect(res.txHash).toBe('AB12CD');
    expect(res.height).toBe(10941003);
    const req = calls[0] as { chainId: string; messages: { typeUrl: string; value: Uint8Array }[]; memo: string };
    expect(req.chainId).toBe('qorechain-diana');
    expect(req.messages).toHaveLength(1);
    expect(req.messages[0].typeUrl).toBe('/cosmos.authz.v1beta1.MsgRevoke');
    expect(decodeMsgRevoke(req.messages[0].value)[2]).toBe(agent);
  });

  it('reports a user refusal in plain words', async () => {
    const native = {
      signAndBroadcast: async () => {
        throw Object.assign(new Error('rejected'), { code: 4001 });
      },
    };
    await expect(requestPauseInQorex(native, owner, agent)).rejects.toMatchObject({
      kind: 'rejected',
      message: 'You closed the wallet without pausing. Nothing changed.',
    });
  });

  it('reports a chain refusal with its code', async () => {
    const native = { signAndBroadcast: async () => ({ txHash: 'AB12CD', code: 4 }) };
    await expect(requestPauseInQorex(native, owner, agent)).rejects.toMatchObject({ kind: 'failed' });
    await expect(requestPauseInQorex(native, owner, agent)).rejects.toThrow(/code 4/);
  });

  it('says plainly when there is no wallet or no signAndBroadcast', async () => {
    await expect(requestPauseInQorex(undefined, owner, agent)).rejects.toMatchObject({ kind: 'no-wallet' });
    await expect(requestPauseInQorex({}, owner, agent)).rejects.toMatchObject({ kind: 'not-supported' });
  });
});
