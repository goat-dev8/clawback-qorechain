/**
 * Owner install ("Protect me") via QoreX — Pattern B.
 *
 * The install grants the agent exactly one authorization:
 * GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke), expiring in
 * 7 days. The agent can then only revoke, never spend. The live agent
 * also holds a MsgRevokeAllowance grant from the deployer owner,
 * granted by the owner directly OUTSIDE this flow — the watcher uses
 * it to revoke feegrant allowances that break the rules (watch.ts;
 * mechanism proven live 29 Nov 2026 by the previous agent, C184A33E…
 * height 10986637; the current agent holds the identical authority
 * from the deployer). See agent.ts and the dashboard install card,
 * which discloses both grants. The grant is
 * signed in QoreX (signAndBroadcast) — this page only builds the
 * message bytes and hands them to the wallet, exactly like the pause.
 *
 * VERIFIED LIVE 29 Nov 2026 (probe C passed): MsgGrant from a page
 * via QoreX was signed in the browser and the agent's grant read back
 * on chain — the CURRENT agent qor10f54… (rotated 30 Nov 2026,
 * EVIDENCE.md §13) holds GenericAuthorization (MsgRevoke), tx
 * BD109362A4A58C393C85EF7A7F7482DC845618BA1FA3C42A492BFF374E212A5E
 * (height 11014366), and MsgRevokeAllowance, tx
 * 8CB63E40C424D29F1AC0CFFE7DB998D55359BB203389B560E7D2AD9541C511CC
 * (height 11014373), both expiring 2026-12-07T06:49:08Z, from the
 * deployer qor1h8zf7… (read live 30 Nov 2026 ~06:52 UTC). The
 * previous agent qor12gcm3… held its grants from the live-unblock
 * owner qor1xcex7… (MsgRevoke exp 2026-12-06T16:05:28Z,
 * MsgRevokeAllowance exp 2026-12-06T16:05:32Z, read live 29 Nov
 * 2026 ~18:10 UTC). The old
 * 2026-12-06T09:21:16.476Z / 2026-12-06T03:03:36Z expiries belonged
 * to the superseded agent qor1rs0tn0…, whose key was lost — never
 * cite them as this agent's proof. This flow is therefore defensive
 * by design: a refusal is a human message, the rest of the dashboard
 * keeps working, and the install section is labelled LIVE with the
 * live grant expiry — the install works, proven by a live grant tx.
 *
 * NO feegrant: the install grants MsgRevoke ONLY. It never grants
 * MsgRevokeAllowance — the watcher revokes feegrants since W-1
 * (29 Nov 2026), but an owner adds the MsgRevokeAllowance authority
 * separately (see agent.ts / docs/EVIDENCE.md §4).
 *
 * Shield: QoreX reports a `shield` field on signAndBroadcast results
 * (shielded / downgraded / pending / classical). A `downgraded`
 * result is a REAL state, not success: the grant is on chain, but the
 * signature was not PQ-shielded. The caller must show it as a warning,
 * never as a green success.
 *
 * The MsgGrant bytes are encoded by hand from the Cosmos authz proto:
 * MsgGrant { granter=1, grantee=2, grant=3 } /
 * Grant { authorization=1 (Any), expiration=2 (Timestamp) } /
 * Any { type_url=1, value=2 } /
 * GenericAuthorization { msg=1 } /
 * SendAuthorization { spend_limit=1 (Coin { denom=1, amount=2 }) } /
 * Timestamp { seconds=1 (varint), nanos=2 (varint) }.
 */

import { DIANA_CHAIN_ID, type QorexNative } from './wallet';
import { lengthDelimitedField, varint } from './pause';
import { AGENT_GRANT_MSG, INSTALL_EXPIRY_DAYS, LAB_GRANT_LIMIT_UQOR } from './agent';
import { fetchGrants } from './data';

export const MSG_GRANT_TYPE_URL = '/cosmos.authz.v1beta1.MsgGrant';
export const GENERIC_AUTHORIZATION_TYPE_URL = '/cosmos.authz.v1beta1.GenericAuthorization';
export const SEND_AUTHORIZATION_TYPE_URL = '/cosmos.bank.v1beta1.SendAuthorization';

export type InstallFailureKind = 'no-wallet' | 'not-supported' | 'rejected' | 'failed' | 'timeout';

export class InstallError extends Error {
  kind: InstallFailureKind;
  constructor(kind: InstallFailureKind, message: string) {
    super(message);
    this.name = 'InstallError';
    this.kind = kind;
  }
}

export interface InstallResult {
  txHash: string;
  code: number;
  height?: number;
  /** QoreX shield state, when the wallet reports one. */
  shield?: string;
  /** True only when shield === 'downgraded': on chain, but NOT PQ-shielded. */
  shieldDowngraded: boolean;
}

function messageField(fieldNumber: number, bytes: Uint8Array): number[] {
  return [(fieldNumber << 3) | 2, ...varint(bytes.length), ...bytes];
}

function varintField(fieldNumber: number, n: number): number[] {
  return [(fieldNumber << 3) | 0, ...varint(n)];
}

function encodeTimestamp(seconds: number, nanos: number): Uint8Array {
  return new Uint8Array([...varintField(1, seconds), ...varintField(2, nanos)]);
}

/** Expiry N days from now, as protobuf Timestamp seconds/nanos. */
export function expiryTimestamp(daysFromNow: number, nowMs = Date.now()): { seconds: number; nanos: number } {
  const ms = nowMs + daysFromNow * 24 * 60 * 60 * 1000;
  return { seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 };
}

function encodeAny(typeUrl: string, value: Uint8Array): Uint8Array {
  return new Uint8Array([
    ...lengthDelimitedField(1, typeUrl),
    ...messageField(2, value),
  ]);
}

function encodeGrant(authorization: { typeUrl: string; value: Uint8Array }, expiryDays: number): Uint8Array {
  const any = encodeAny(authorization.typeUrl, authorization.value);
  const exp = expiryTimestamp(expiryDays);
  const ts = encodeTimestamp(exp.seconds, exp.nanos);
  return new Uint8Array([...messageField(1, any), ...messageField(2, ts)]);
}

/** Protobuf encoding of cosmos.authz.v1beta1.MsgGrant. */
export function encodeMsgGrant(
  granter: string,
  grantee: string,
  authorization: { typeUrl: string; value: Uint8Array },
  expiryDays: number,
): Uint8Array {
  const grant = encodeGrant(authorization, expiryDays);
  return new Uint8Array([
    ...lengthDelimitedField(1, granter),
    ...lengthDelimitedField(2, grantee),
    ...messageField(3, grant),
  ]);
}

/** The install message: grant the agent GenericAuthorization(MsgRevoke) only. */
export function buildInstallMessage(
  ownerAddress: string,
  agentAddress: string,
  expiryDays: number = INSTALL_EXPIRY_DAYS,
): { typeUrl: string; value: Uint8Array } {
  if (!ownerAddress.startsWith('qor1') || !agentAddress.startsWith('qor1')) {
    throw new InstallError('failed', 'Installing needs two public addresses (owner and agent), both starting qor1…');
  }
  const authValue = new Uint8Array([...lengthDelimitedField(1, AGENT_GRANT_MSG)]);
  return {
    typeUrl: MSG_GRANT_TYPE_URL,
    value: encodeMsgGrant(ownerAddress, agentAddress, { typeUrl: GENERIC_AUTHORIZATION_TYPE_URL, value: authValue }, expiryDays),
  };
}

/** The lab message: grant a labelled stranger a capped SendAuthorization. */
export function buildLabGrantMessage(
  ownerAddress: string,
  strangerAddress: string,
  limitUqor: number = LAB_GRANT_LIMIT_UQOR,
  expiryDays: number = INSTALL_EXPIRY_DAYS,
): { typeUrl: string; value: Uint8Array } {
  if (!ownerAddress.startsWith('qor1') || !strangerAddress.startsWith('qor1')) {
    throw new InstallError('failed', 'The lab grant needs two public addresses (owner and stranger), both starting qor1…');
  }
  if (!Number.isInteger(limitUqor) || limitUqor <= 0) {
    throw new InstallError('failed', 'The lab grant needs a positive spend limit in uqor.');
  }
  const coin = new Uint8Array([
    ...lengthDelimitedField(1, 'uqor'),
    ...lengthDelimitedField(2, String(limitUqor)),
  ]);
  const authValue = new Uint8Array([...messageField(1, coin)]);
  return {
    typeUrl: MSG_GRANT_TYPE_URL,
    value: encodeMsgGrant(ownerAddress, strangerAddress, { typeUrl: SEND_AUTHORIZATION_TYPE_URL, value: authValue }, expiryDays),
  };
}

function isUserRejection(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const err = e as { code?: unknown; message?: string };
  return err.code === 4001 || /rejected|denied|user closed/i.test(err.message ?? '');
}

function toResult(res: { txHash: string; code: number; height?: number; shield?: string }): InstallResult {
  return {
    txHash: res.txHash,
    code: res.code,
    height: res.height,
    shield: typeof res.shield === 'string' ? res.shield : undefined,
    shieldDowngraded: res.shield === 'downgraded',
  };
}

async function broadcastInQorex(
  native: QorexNative | undefined,
  message: { typeUrl: string; value: Uint8Array },
  memo: string,
  notSupportedHint: string,
): Promise<InstallResult> {
  if (!native) {
    throw new InstallError(
      'no-wallet',
      'Connect QoreX first — installing is signed in your own wallet, never in this browser tab.',
    );
  }
  if (typeof native.signAndBroadcast !== 'function') {
    throw new InstallError('not-supported', notSupportedHint);
  }
  try {
    const res = await native.signAndBroadcast({
      chainId: DIANA_CHAIN_ID,
      messages: [message],
      memo,
    });
    if (!res || typeof res.txHash !== 'string' || !res.txHash) {
      throw new InstallError('failed', 'QoreX answered without a transaction hash. Nothing was installed.');
    }
    if (res.code !== 0) {
      throw new InstallError('failed', `The chain refused the grant (code ${res.code}). Nothing was installed.`);
    }
    return toResult(res);
  } catch (e) {
    if (e instanceof InstallError) throw e;
    if (isUserRejection(e)) {
      throw new InstallError('rejected', 'You closed the wallet without signing. Nothing changed.');
    }
    throw new InstallError(
      'failed',
      `Signing failed: ${e instanceof Error ? e.message : 'the wallet did not answer.'}`,
    );
  }
}

/**
 * Ask QoreX to sign and broadcast the install grant. The owner approves
 * the decoded MsgGrant in the wallet; this page never sees a key.
 * VERIFIED LIVE 29 Nov 2026 (probe C passed) — a refusal here is a
 * real result, not a bug to hide.
 */
export async function requestInstallInQorex(
  native: QorexNative | undefined,
  ownerAddress: string,
  agentAddress: string,
  expiryDays: number = INSTALL_EXPIRY_DAYS,
): Promise<InstallResult> {
  const message = buildInstallMessage(ownerAddress, agentAddress, expiryDays);
  return broadcastInQorex(
    native,
    message,
    'Clawback: install agent (revoke-only)',
    'This QoreX build cannot send from a page (signAndBroadcast is missing). Install from QoreX itself: on the grants screen, grant the agent GenericAuthorization for MsgRevoke, expiring in 7 days.',
  );
}

/** Ask QoreX to sign and broadcast the lab's risky test grant. */
export async function requestLabGrantInQorex(
  native: QorexNative | undefined,
  ownerAddress: string,
  strangerAddress: string,
  limitUqor: number = LAB_GRANT_LIMIT_UQOR,
): Promise<InstallResult> {
  const message = buildLabGrantMessage(ownerAddress, strangerAddress, limitUqor);
  return broadcastInQorex(
    native,
    message,
    'Clawback lab: risky test grant (TEAM stranger)',
    'This QoreX build cannot send from a page (signAndBroadcast is missing). The lab needs QoreX signAndBroadcast — verified live 29 Nov 2026 (probe C passed: the install grant was signed and broadcast from this page).',
  );
}

/** Live verification: re-read the owner's grants and confirm the agent's
 * MsgRevoke grant is on chain. Returns the grant expiry when found. */
export async function verifyAgentGrantLive(
  ownerAddress: string,
  agentAddress: string,
): Promise<{ installed: boolean; expiration?: string }> {
  const live = await fetchGrants(ownerAddress);
  const found = live.find((g) => g.grantee === agentAddress && g.msgTypeUrl === AGENT_GRANT_MSG);
  return found ? { installed: true, expiration: found.expiration } : { installed: false };
}
