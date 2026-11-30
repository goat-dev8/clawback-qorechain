/**
 * Public Attack Lab — the chain-reading half.
 *
 * The lab's deal, stated plainly on the page: the visitor connects
 * their own QoreX wallet, installs the agent (revoke-only), plants a
 * real grant to the TEAM stranger, and watches the agent revoke it —
 * with the stranger's spend attempts before and after shown with the
 * chain's own verdicts, decoded literally. Nothing here is asserted:
 * every step is re-read from the chain (REST + CometBFT tx_search +
 * EVM eth_call), and anything that is only recorded is labelled
 * RECORDED with the date it ran.
 *
 * The spend attempts cannot be signed by the page: a spend is a
 * MsgExec{MsgSend} signed BY THE GRANTEE (the stranger), and the
 * stranger key must never ship in a web page. The watcher runs the
 * probe itself (labSpend.ts): spend-before under the live grant
 * (expect code 0), revoke, spend-after (expect code 2, "authorization
 * not found"). This module FINDS those two txs live via tx_search
 * (message.sender = stranger, height window around the lab run) and
 * decodes them — so the page never trusts a pasted hash or a log
 * line; it reads the chain and shows the raw logs verbatim.
 */

import {
  fetchTxByHash,
  type ChainTx,
} from './data';
import { LAB_GRANT_LIMIT_UQOR } from './agent';

export { LAB_GRANT_LIMIT_UQOR };

/** The Attack Lab's stranger: a TEAM-held throwaway (watcher/src/labSpend.ts
 * ATTACK_LAB_STRANGER — the same address, kept in sync by the lab test).
 * The lab plants grants to THIS address; the watcher revokes them and
 * the probe spends under them. Labelled TEAM everywhere it appears —
 * the stranger is played by the team, never presented as a real attacker.
 * (The old lab tab's stranger qor1lwde06… has no key file on disk, so
 * the Attack Lab uses this fresh stranger whose key the watcher holds.) */
export const ATTACK_LAB_STRANGER = 'qor16vsrv28l7ysj9py6q3mumacavz0lqecp339qhg';

/** The Attack Lab's stranger, same address (short alias used by the page). */
export const LAB_STRANGER = ATTACK_LAB_STRANGER;

/** The lab grant's spend limit: 0.05 QOR — small, real, and revocable.
 * (Same value as LAB_GRANT_LIMIT_UQOR in lib/agent.ts, re-exported above.) */

/** The probe spend: 0.001 QOR — the stranger takes 1,000 uqor from the
 * lab owner's account while the grant is live, then is refused after
 * the revoke. The page discloses the move; it is the honest attack. */
export const LAB_SPEND_UQOR = 1_000;

/** A stranger spend attempt, classified against one lab run. */
export interface LabSpendAttempt {
  hash: string;
  height: number;
  code: number;
  rawLog: string;
  /** spend-before: the grant was live (code 0). spend-after: the chain
   * refused it (code != 0, "authorization not found"). */
  kind: 'spend-before' | 'spend-after';
  amountUqor: number | null;
  fromAddress: string;
  toAddress?: string;
}

export interface LabSpendSearch {
  before: LabSpendAttempt | null;
  after: LabSpendAttempt | null;
  /** How many of the stranger's txs were read to classify these. */
  scanned: number;
}

/** The chain's refusal, decoded literally: the short reason plus the
 * granter/grantee/msgType triple the raw log itself names (when it
 * names one), and the verbatim raw log. Pure — unit-tested. */
export function decodeRevert(rawLog: string): {
  short: string;
  triple?: { granter: string; grantee: string; msgType: string };
  verbatim: string;
} {
  const verbatim = rawLog;
  const tripleMatch = rawLog.match(
    /granter:\s*(\S+),\s*grantee:\s*(\S+)\s*& msgType:\s*([/\w.]+)/i,
  );
  const triple = tripleMatch
    ? { granter: tripleMatch[1], grantee: tripleMatch[2], msgType: tripleMatch[3] }
    : undefined;
  if (/authorization not found/i.test(rawLog)) {
    return {
      short: triple
        ? `authorization not found — no grant for granter ${triple.granter}, grantee ${triple.grantee}, ${triple.msgType}`
        : 'authorization not found — the grant is gone',
      triple,
      verbatim,
    };
  }
  const firstLine = rawLog.split('\n')[0]?.trim() ?? '';
  return {
    short: firstLine ? firstLine.slice(0, 200) : `chain code refused the spend (raw log below)`,
    triple,
    verbatim,
  };
}

/**
 * Classify one stranger tx against a lab run. Pure — unit-tested.
 * A spend-before is a SUCCEEDED spend (code 0, MsgSend from the lab
 * owner) at or after the plant height and at or before the revoke
 * height. The `<=` on the revoke height is deliberate, not sloppy: a
 * code-0 spend in the revoke block itself still counts, because it
 * could only have succeeded if it executed BEFORE the revoke in block
 * order — had the revoke executed first, the grant would already be
 * gone and the spend would fail. Verified live 30 Nov 2026: the
 * recorded run's spend-before and revoke share block 11020415.
 * A spend-after is a REFUSED spend (code != 0, "authorization not
 * found") at or after the revoke height. Anything else is not a lab
 * spend for this run (null).
 */
export function classifyLabSpendTx(
  tx: ChainTx,
  opts: { granter: string; plantHeight: number; revokeHeight: number },
): LabSpendAttempt | null {
  const spend = tx.innerSpend;
  if (!spend) return null;
  if (spend.fromAddress !== opts.granter) return null;
  if (spend.msgTypeUrl !== '/cosmos.bank.v1beta1.MsgSend') return null;
  if (tx.code === 0 && tx.height >= opts.plantHeight && tx.height <= opts.revokeHeight) {
    return {
      hash: tx.hash,
      height: tx.height,
      code: tx.code,
      rawLog: tx.rawLog,
      kind: 'spend-before',
      amountUqor: spend.amountUqor,
      fromAddress: spend.fromAddress,
      toAddress: spend.toAddress,
    };
  }
  if (
    tx.code !== 0 &&
    /authorization not found/i.test(tx.rawLog) &&
    tx.height >= opts.revokeHeight
  ) {
    return {
      hash: tx.hash,
      height: tx.height,
      code: tx.code,
      rawLog: tx.rawLog,
      kind: 'spend-after',
      amountUqor: spend.amountUqor,
      fromAddress: spend.fromAddress,
      toAddress: spend.toAddress,
    };
  }
  return null;
}

/**
 * The stranger's recent transactions, via the CometBFT RPC tx_search
 * (same pattern as searchAgentTxs in data.ts — the LCD tx search
 * returns "query cannot be empty" on this chain). Newest first.
 */
export async function searchStrangerTxs(
  strangerAddress: string,
  perPage = 50,
  signal?: AbortSignal,
  page = 1,
): Promise<{ hash: string; height: number }[]> {
  const query = encodeURIComponent(`"message.sender='${strangerAddress}'"`);
  const res = await fetch(
    `/api/qore-rpc/tx_search?query=${query}&prove=false&page=${page}&per_page=${perPage}&order_by=%22desc%22`,
    { signal },
  );
  if (!res.ok) throw new Error(`Chain RPC returned HTTP ${res.status}`);
  const json = await res.json();
  const txs = Array.isArray(json?.result?.txs) ? json.result.txs : [];
  return txs
    .map((t: Record<string, unknown>) => ({
      hash: String(t.hash ?? ''),
      height: parseInt(String(t.height ?? '0'), 10) || 0,
    }))
    .filter((t: { hash: string }) => t.hash.length > 0);
}

/**
 * Find the lab run's two spend attempts live: the stranger's MsgExec
 * txs in [plantHeight, revokeHeight + 200], classified by
 * classifyLabSpendTx. Pages newest-first (up to 5 pages) and stops
 * once a page's oldest tx is below the plant height. Returns nulls
 * (not errors) when an attempt is not found — the page says plainly
 * which half is missing instead of faking it.
 */
export async function findLabSpendTxs(
  opts: {
    stranger: string;
    granter: string;
    plantHeight: number;
    revokeHeight: number;
    maxPages?: number;
  },
  signal?: AbortSignal,
): Promise<LabSpendSearch> {
  const maxPages = opts.maxPages ?? 5;
  let before: LabSpendAttempt | null = null;
  let after: LabSpendAttempt | null = null;
  let scanned = 0;
  for (let page = 1; page <= maxPages; page++) {
    const candidates = await searchStrangerTxs(opts.stranger, 50, signal, page);
    if (candidates.length === 0) break;
    for (const c of candidates) {
      if (c.height < opts.plantHeight) continue;
      if (c.height > opts.revokeHeight + 200) continue;
      let tx: ChainTx;
      try {
        tx = await fetchTxByHash(c.hash, signal);
      } catch {
        continue;
      }
      scanned++;
      const found = classifyLabSpendTx(tx, {
        granter: opts.granter,
        plantHeight: opts.plantHeight,
        revokeHeight: opts.revokeHeight,
      });
      if (found?.kind === 'spend-before' && !before) before = found;
      if (found?.kind === 'spend-after' && !after) after = found;
      if (before && after) return { before, after, scanned };
    }
    const oldest = candidates[candidates.length - 1];
    if (oldest.height < opts.plantHeight) break;
    if (candidates.length < 50) break;
  }
  return { before, after, scanned };
}

/**
 * The last fully verified Attack Lab run, recorded so a visitor can
 * check every step without running the lab themselves. Each hash is
 * re-read live by the page (fetchTxByHash + DecisionLog eth_call) —
 * RECORDED means "this ran on this date", never "trust us".
 * Filled in by the live test run; null until the first run lands.
 */
export interface RecordedLabRun {
  label: string;
  ranAt: string;
  owner: string;
  plantTx: string;
  plantHeight: number;
  spendBeforeTx: string;
  spendBeforeHeight: number;
  revokeTx: string;
  revokeHeight: number;
  revokeMemo: string;
  spendAfterTx: string;
  spendAfterHeight: number;
  spendAfterCode: number;
  anchorTx: string;
  anchorBlock: number;
  decisionHash: string;
}

export const RECORDED_LAB_RUN: RecordedLabRun | null = {
  label: 'Recorded run — 30 Nov 2026 (verify2 owner)',
  ranAt: '2026-11-30T09:22:50Z',
  owner: 'qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6',
  plantTx: '800822F180FA355DB659B490ED71228E9198DE77B315D5466F7DD5C7C6670117',
  plantHeight: 11020413,
  spendBeforeTx: '4A1BF6B2C75E1CF41E1E411022A42F7561627F4B1B304A07CA61EE39F6DF9A84',
  spendBeforeHeight: 11020415,
  revokeTx: 'D95E4140C64AB4A7485FB1FD092F38ADCD6351FDCEA81B98FE6C75CEAC339FEA',
  revokeHeight: 11020415,
  revokeMemo: 'clawback:8c836d13373c6041',
  spendAfterTx: '741D4663D0BA9D772BA7CEC382CACF62A36F24B424555280FE3DED5A227CA779',
  spendAfterHeight: 11020564,
  spendAfterCode: 2,
  anchorTx: '0x703289d37bb4fb2c4c4009209f43f6e85a024f887b1cb5fae45b0818619d38ca',
  anchorBlock: 11020417,
  decisionHash: '0x5f9fec8b72591ed94682dcfc8caa76d698be1ddf43909c3cbcd0721231157e71',
};
