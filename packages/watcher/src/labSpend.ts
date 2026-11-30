/**
 * Attack Lab spend probe: the LAB STRANGER (a team-held throwaway key,
 * data/keys/attack-lab-stranger.json — never a real user) executes a
 * real spend under the lab grant, so the lab page can show the grant
 * was live BEFORE the revoke and refused AFTER it, with the chain's
 * own verdicts.
 *
 * Why the watcher (not the page) runs the probe: the spend is a
 * MsgExec{MsgSend} signed BY THE GRANTEE (the stranger). The visitor's
 * wallet cannot sign it (they are the granter, not the grantee), and
 * the stranger key must never ship in a web page. The watcher holds
 * the stranger key the same way it holds the agent key (local file,
 * chmod 600, gitignored) and runs the probe automatically around a
 * lab-grant revoke:
 *
 *   1. spend-before (BEFORE the revoke): MsgExec{MsgSend{from: owner,
 *      to: stranger, 1,000 uqor}} — expect code 0. Moves 0.001 QOR
 *      from the lab owner's account to the stranger: the honest
 *      "attack" — a stranger that CAN take money until the agent
 *      stops it. The lab page discloses the 1,000 uqor move.
 *   2. the watcher revokes the grant (the normal revoke path).
 *   3. spend-after (AFTER the revoke): the identical spend — expect
 *      code 2, raw log "authorization not found", naming the exact
 *      granter/grantee/msgType triple. The lab page finds both txs
 *      live via tx_search (message.sender = stranger) and shows the
 *      raw logs verbatim — nothing is asserted, everything is read.
 *
 * The probe is best-effort and NEVER blocks the revoke: a failed
 * spend-before is logged loudly (a grant that cannot be spent is
 * suspicious in itself) and the revoke still runs; a failed
 * spend-after is logged and the page's own verification (which
 * re-reads the tx) is the source of truth. Probe results are written
 * to data/lab-spend.jsonl (one line per attempt) and returned in the
 * pass report — they are NOT stored on the decision entry, because
 * the entry's hash is anchored before the spend-after exists.
 *
 * The stranger signs CLASSICALLY (connectClassicalKey, signer.ts): it
 * holds no PQC key and needs none — classical signing is what fresh
 * accounts use before PQC registration. Its only costs are the two
 * 40,000 uqor tx fees per lab run (the 1,000 uqor spend goes to
 * itself). The stranger key file is loaded only when
 * CLAWBACK_LAB_STRANGER_KEY points at an existing file; without it
 * the probe is disabled and the lab page falls back to its paste-a-hash
 * verification (the pre-existing flow).
 */

import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { msg, type TxClient } from "@qorechain/sdk";
import { MSG_SEND } from "./config.js";

export const LAB_SPEND_UQOR = "1000";
/** The Attack Lab's stranger: a team-held throwaway. The lab page
 * plants grants to THIS address; the watcher revokes them and the
 * probe spends under them. (The old lab tab's stranger qor1lwde06…
 * has no key file on disk, so the Attack Lab uses a fresh stranger
 * whose key the watcher holds.) */
export const ATTACK_LAB_STRANGER = "qor16vsrv28l7ysj9py6q3mumacavz0lqecp339qhg";

/** A lab grant: authz SendAuthorization to the Attack Lab stranger. */
export function isLabGrant(kind: string, grantee: string, msgTypeUrl: string): boolean {
  return (
    kind === "authz" &&
    msgTypeUrl === MSG_SEND &&
    grantee.toLowerCase() === ATTACK_LAB_STRANGER.toLowerCase()
  );
}

export interface LabSpendResult {
  phase: "spend-before" | "spend-after";
  txHash: string;
  code: number;
  height?: number;
  rawLog?: string;
}

/** One spend attempt under the lab grant, signed by the stranger. */
export async function attemptLabSpend(
  strangerTx: TxClient,
  strangerAddress: string,
  granter: string,
  phase: LabSpendResult["phase"],
): Promise<LabSpendResult> {
  const innerValue = MsgSend.encode({
    fromAddress: granter,
    toAddress: strangerAddress,
    amount: [{ denom: "uqor", amount: LAB_SPEND_UQOR }],
  }).finish();
  const exec = msg.authz.exec({
    grantee: strangerAddress,
    msgs: [{ typeUrl: MSG_SEND, value: innerValue }],
  });
  const res = await strangerTx.signAndBroadcast([exec], "auto", `clawback-lab:${phase}`);
  return {
    phase,
    txHash: res.transactionHash,
    code: res.code,
    height: res.height,
    rawLog: res.rawLog,
  };
}
