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
 * The stranger signs HYBRID (connectKey, signer.ts): connectKey
 * registers its canonical PQC key first when missing (the classical
 * registration bootstrap — the one classical message the chain allows)
 * and hybrid-signs every spend after that. Classical signing was the
 * original design, but the chain refused a classical stranger spend
 * live 30 Nov 2026 ("account has no PQC key and classical fallback is
 * disabled", hybrid_signature_mode: required,
 * allow_classical_fallback: false). Its only costs are the one-time
 * 60,000 uqor PQC registration plus the two 40,000 uqor tx fees per
 * lab run (the 1,000 uqor spend goes to itself). The stranger key file
 * is loaded only when CLAWBACK_LAB_STRANGER_KEY points at an existing
 * file; without it the probe is disabled and the lab page falls back
 * to its paste-a-hash verification (the pre-existing flow).
 */

import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { msg, type TxClient } from "@qorechain/sdk";
import { MSG_SEND, REST_DEFAULT } from "./config.js";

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
  try {
    const res = await strangerTx.signAndBroadcast([exec], "auto", `clawback-lab:${phase}`);
    return {
      phase,
      txHash: res.transactionHash,
      code: res.code,
      height: res.height,
      rawLog: res.rawLog,
    };
  } catch (err) {
    // A REFUSED spend throws instead of returning: the SDK's
    // signAndBroadcast throws on a non-zero DeliverTx code. That is
    // the EXPECTED outcome for spend-after — the tx DOES land in a
    // block (verified live 30 Nov 2026: spend-after 741D4663…
    // h11020564 code 2), so extract the broadcast hash from the error
    // and re-read the tx from the LCD instead of losing the probe
    // result. Without this the watcher logs "spend-after error" and
    // records nothing, and only the page's chain re-read proves the
    // refusal. If the hash cannot be recovered or the tx is not on
    // chain, the original error propagates.
    const message = err instanceof Error ? err.message : String(err);
    const match = message.match(/([0-9A-Fa-f]{64})/);
    if (!match) throw err;
    const res = await fetch(`${REST_DEFAULT}/cosmos/tx/v1beta1/txs/${match[1]}`);
    if (!res.ok) throw err;
    const body = (await res.json()) as {
      tx_response?: { code?: number; height?: string; raw_log?: string };
    };
    const txr = body.tx_response;
    if (txr === undefined || Number(txr.code) === 0) throw err;
    return {
      phase,
      txHash: match[1].toUpperCase(),
      code: Number(txr.code),
      height: Number(txr.height),
      rawLog: txr.raw_log ?? "",
    };
  }
}
