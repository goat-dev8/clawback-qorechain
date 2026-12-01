/**
 * Owner-signed pause, via QoreX.
 *
 * Per the project plan (CLAWBACK_PLAN.md §2): pausing is the owner
 * revoking the agent's own grant with their own signature — a normal
 * MsgRevoke from the owner account: granter = owner, grantee = agent,
 * msg_type_url = /cosmos.authz.v1beta1.MsgRevoke. The agent's authority
 * is GenericAuthorization(MsgRevoke); revoking that grant stops it.
 *
 * The pause is signed in QoreX, never in this tab: QoreX's
 * signAndBroadcast shows the message, adds the hybrid secp256k1 +
 * ML-DSA-87 signature the chain requires for PQ-registered accounts,
 * and broadcasts. This page only builds the message bytes and hands
 * them to the wallet. A browser wallet (or any page-side key) cannot
 * pause for a real PQ owner — it has no hybrid key.
 *
 * The MsgRevoke bytes are encoded by hand from the Cosmos authz proto
 * (three length-delimited string fields: granter = 1, grantee = 2,
 * msg_type_url = 3). No protobuf library is needed for three strings.
 */

import { DIANA_CHAIN_ID, type QorexNative } from './wallet';

export const MSG_REVOKE_TYPE_URL = '/cosmos.authz.v1beta1.MsgRevoke';

export type PauseFailureKind = 'no-wallet' | 'not-supported' | 'rejected' | 'failed' | 'timeout';

export class PauseError extends Error {
  kind: PauseFailureKind;
  constructor(kind: PauseFailureKind, message: string) {
    super(message);
    this.name = 'PauseError';
    this.kind = kind;
  }
}

/** Varint encoding, shared with install.ts (MsgGrant encoding). */
export function varint(n: number): number[] {
  const out: number[] = [];
  let v = n;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    out.push(b);
  } while (v !== 0);
  return out;
}

/** Length-delimited protobuf field, shared with install.ts. */
export function lengthDelimitedField(fieldNumber: number, text: string): number[] {
  const bytes = new TextEncoder().encode(text);
  return [(fieldNumber << 3) | 2, ...varint(bytes.length), ...bytes];
}

/** Protobuf encoding of cosmos.authz.v1beta1.MsgRevoke. */
export function encodeMsgRevoke(granter: string, grantee: string, msgTypeUrl: string): Uint8Array {
  return new Uint8Array([
    ...lengthDelimitedField(1, granter),
    ...lengthDelimitedField(2, grantee),
    ...lengthDelimitedField(3, msgTypeUrl),
  ]);
}

/** The one message that pauses the agent: revoke the agent's own grant. */
export function buildPauseMessage(
  ownerAddress: string,
  agentAddress: string,
): { typeUrl: string; value: Uint8Array } {
  if (!ownerAddress.startsWith('qor1') || !agentAddress.startsWith('qor1')) {
    throw new PauseError('failed', 'Pausing needs two public addresses (owner and agent), both starting qor1…');
  }
  return {
    typeUrl: MSG_REVOKE_TYPE_URL,
    value: encodeMsgRevoke(ownerAddress, agentAddress, MSG_REVOKE_TYPE_URL),
  };
}

export interface PauseResult {
  txHash: string;
  code: number;
  height?: number;
}

function isUserRejection(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const err = e as { code?: unknown; message?: string };
  return err.code === 4001 || /rejected|denied|user closed/i.test(err.message ?? '');
}

/**
 * Ask QoreX to sign and broadcast the pause. The owner approves the
 * decoded MsgRevoke in the wallet; this page never sees a key.
 * Throws PauseError with a plain message on every failure path.
 */
export async function requestPauseInQorex(
  native: QorexNative | undefined,
  ownerAddress: string,
  agentAddress: string,
): Promise<PauseResult> {
  if (!native) {
    throw new PauseError(
      'no-wallet',
      'Connect QoreX first — pausing is signed in your own wallet, never in this browser tab.',
    );
  }
  if (typeof native.signAndBroadcast !== 'function') {
    throw new PauseError(
      'not-supported',
      'This QoreX build cannot send from a page (signAndBroadcast is missing). Pause from QoreX itself: on the grants screen, revoke the agent grant (GenericAuthorization for MsgRevoke) for the agent address.',
    );
  }
  const message = buildPauseMessage(ownerAddress, agentAddress);
  try {
    const res = await native.signAndBroadcast({
      chainId: DIANA_CHAIN_ID,
      messages: [message],
      memo: 'Clawback: pause agent',
    });
    if (!res || typeof res.txHash !== 'string' || !res.txHash) {
      throw new PauseError('failed', 'QoreX answered without a transaction hash. Nothing was paused.');
    }
    if (res.code !== 0) {
      throw new PauseError('failed', `The chain refused the pause (code ${res.code}). Nothing was paused.`);
    }
    return { txHash: res.txHash, code: res.code, height: res.height };
  } catch (e) {
    if (e instanceof PauseError) throw e;
    if (isUserRejection(e)) {
      throw new PauseError('rejected', 'You closed the wallet without pausing. Nothing changed.');
    }
    throw new PauseError(
      'failed',
      `Pausing failed: ${e instanceof Error ? e.message : 'the wallet did not answer.'}`,
    );
  }
}
