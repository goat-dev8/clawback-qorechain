/**
 * Public Attack Lab — /lab.
 *
 * Any visitor can attack the agent's watch, live, with their own
 * wallet: connect QoreX → install the agent (revoke-only) → plant a
 * real 0.05 QOR SendAuthorization to the TEAM stranger → watch the
 * agent detect it, prove it live with a 0.001 QOR spend, revoke it,
 * and get refused on the second spend — every step shown with its tx
 * hash, height, and the chain's own words, decoded literally.
 *
 * Honesty rules for this page (the same rules as the dashboard lab):
 * - LIVE means "read from the chain on this visit". RECORDED means
 *   "this ran on the date shown; the hashes below are re-read live".
 *   Nothing is ever shown as live when it was only recorded.
 * - If the watcher is not watching this owner, the page says so
 *   plainly after the 2-minute wait ("not-revoked") instead of
 *   faking a revoke. The watcher discovers owners from the grants TO
 *   the agent (the install step IS the registration), so installing
 *   the agent is what gets an owner watched.
 * - The stranger is TEAM-played and labelled so everywhere. The
 *   probe moves 1,000 uqor (0.001 QOR) from the visitor's account to
 *   the stranger while the grant is live — the page says so before
 *   the visitor plants anything.
 * - The spend attempts are executed by the watcher (labSpend.ts),
 *   not by this page: a spend is signed by the grantee, and the
 *   stranger key never ships in a web page. This page FINDS the two
 *   spend txs via tx_search and decodes them; a pasted-hash fallback
 *   (verifySpendRefusal) covers the case where the search misses one.
 */

import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AGENT_ADDRESS, AGENT_GRANT_MSG, LAB_GRANT_LIMIT_UQOR } from '../lib/agent';
import {
  ATTACK_LAB_STRANGER,
  LAB_SPEND_UQOR,
  RECORDED_LAB_RUN,
  decodeRevert,
  findLabSpendTxs,
  type LabSpendAttempt,
} from '../lib/attackLab';
import {
  DECISION_LOG_ADDRESS,
  DECISION_LOG_V1_ANCHORS,
  EXPLORER_ADDRESS,
  EXPLORER_TX,
  fetchDecisionLogAnchors,
  fetchGrants,
  fetchLatestHeight,
  fetchTxByHash,
  findAgentRevokeTx,
  verifySpendRefusal,
  type AuthzGrantRow,
  type DecisionLogAnchorStatus,
} from '../lib/data';
import {
  InstallError,
  requestInstallInQorex,
  requestLabGrantInQorex,
  verifyAgentGrantLive,
} from '../lib/install';
import { DEFAULT_POLICY, decideGrant, explainDecision, type GrantInput } from '../lib/rules';
import {
  WalletError,
  clearReconnectPreference,
  connectWallet,
  getNativeLane,
  silentReconnect,
  type QorexWindow,
  type WalletConnection,
} from '../lib/wallet';

type LabPhase =
  | 'idle'
  | 'installing'
  | 'planting'
  | 'waiting'
  | 'spends'
  | 'done'
  | 'not-revoked'
  | 'error';

const MSG_SEND = '/cosmos.bank.v1beta1.MsgSend';
const WAIT_MS = 120_000;

function shortHash(h: string): string {
  return h.length > 16 ? `${h.slice(0, 8)}…${h.slice(-6)}` : h;
}

function TxLink({ hash, label }: { hash: string; label?: string }) {
  return (
    <a className="cb-mono text-claw underline" href={EXPLORER_TX(hash)} target="_blank" rel="noreferrer" title={hash}>
      {label ?? shortHash(hash)}
    </a>
  );
}

export default function AttackLab() {
  const [wallet, setWallet] = useState<{
    state: 'idle' | 'connecting' | 'connected' | 'error';
    connection?: WalletConnection;
    error?: string;
  }>({ state: 'idle' });
  const walletRef = useRef(wallet);
  walletRef.current = wallet;

  const [phase, setPhase] = useState<LabPhase>('idle');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [installTx, setInstallTx] = useState<string | null>(null);
  const [installVerified, setInstallVerified] = useState<boolean | null>(null);
  const [plantTx, setPlantTx] = useState<string | null>(null);
  const [plantHeight, setPlantHeight] = useState<number | null>(null);
  const [revokeTx, setRevokeTx] = useState<string | null>(null);
  const [revokeHeight, setRevokeHeight] = useState<number | null>(null);
  const [revokeMemo, setRevokeMemo] = useState<string | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [spendBefore, setSpendBefore] = useState<LabSpendAttempt | null>(null);
  const [spendAfter, setSpendAfter] = useState<LabSpendAttempt | null>(null);
  const [spendScanNote, setSpendScanNote] = useState<string | null>(null);

  const [pasteTx, setPasteTx] = useState('');
  const [pasteResult, setPasteResult] = useState<{
    refused: boolean;
    code: number;
    height: number;
    rawLog: string;
    mismatch?: string;
  } | null>(null);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [pasteBusy, setPasteBusy] = useState(false);

  const [latestHeight, setLatestHeight] = useState<number | null>(null);
  const [anchors, setAnchors] = useState<DecisionLogAnchorStatus[] | null>(null);
  const cancelled = useRef(false);

  // Silent auto-reconnect on arrival (same as the dashboard).
  useEffect(() => {
    let alive = true;
    silentReconnect(window as unknown as QorexWindow).then((connection) => {
      if (alive && connection) setWallet({ state: 'connected', connection });
    });
    return () => {
      alive = false;
    };
  }, []);

  // Chain head + DecisionLog anchors, read live on every visit.
  useEffect(() => {
    let alive = true;
    fetchLatestHeight()
      .then((h) => {
        if (alive) setLatestHeight(h);
      })
      .catch(() => {});
    fetchDecisionLogAnchors()
      .then((res) => {
        if (alive) setAnchors(res.rows);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => () => {
    cancelled.current = true;
  }, []);

  // Heartbeats live on v1 so far (heartbeat-1, block 11018779); the v2
  // list carries no heartbeat label yet, so read both lists. V1 rows
  // are recorded history (source 'recorded'); v2 rows carry their
  // live/read source from fetchDecisionLogAnchors.
  const heartbeatAnchors = [
    ...DECISION_LOG_V1_ANCHORS.filter((a) => a.label.startsWith('heartbeat')).map((a) => ({
      label: a.label,
      anchorBlock: a.anchorBlock,
      source: 'recorded' as const,
    })),
    ...(anchors ?? []).filter((a) => a.label.startsWith('heartbeat')),
  ];

  const runConnect = async () => {
    setWallet({ state: 'connecting' });
    try {
      const connection = await connectWallet(window as unknown as QorexWindow);
      setWallet({ state: 'connected', connection });
    } catch (e) {
      setWallet({
        state: 'error',
        error: e instanceof WalletError ? e.message : e instanceof Error ? e.message : 'Wallet connection failed.',
      });
    }
  };

  const runDisconnect = () => {
    clearReconnectPreference();
    setWallet({ state: 'idle' });
  };

  /** Full lab run: install (if needed) → plant → wait for the revoke → find the spends. */
  const runLab = async () => {
    const owner = wallet.connection?.nativeAddress;
    if (!owner) {
      setError('Connect QoreX first — the test grant is signed in your own wallet, never in this browser tab.');
      return;
    }
    setError(null);
    setBusy(true);
    setInstallTx(null);
    setInstallVerified(null);
    setPlantTx(null);
    setPlantHeight(null);
    setRevokeTx(null);
    setRevokeHeight(null);
    setRevokeMemo(null);
    setReason(null);
    setSpendBefore(null);
    setSpendAfter(null);
    setSpendScanNote(null);
    cancelled.current = false;
    try {
      // Step 1 — install the agent. Installing IS the registration:
      // the watcher discovers owners from the grants TO the agent.
      setPhase('installing');
      const already = await verifyAgentGrantLive(owner, AGENT_ADDRESS);
      if (already.installed) {
        setInstallVerified(true);
      } else {
        const native = getNativeLane(window as unknown as QorexWindow);
        const res = await requestInstallInQorex(native, owner, AGENT_ADDRESS);
        setInstallTx(res.txHash);
        const check = await verifyAgentGrantLive(owner, AGENT_ADDRESS);
        setInstallVerified(check.installed);
        if (!check.installed) {
          throw new InstallError('failed', 'The install grant was broadcast but is not on chain yet — wait a few seconds and run the lab again.');
        }
      }
      // Step 2 — plant the dangerous grant to the TEAM stranger.
      setPhase('planting');
      const native = getNativeLane(window as unknown as QorexWindow);
      const planted = await requestLabGrantInQorex(native, owner, ATTACK_LAB_STRANGER);
      setPlantTx(planted.txHash);
      let height = 0;
      try {
        height = (await fetchTxByHash(planted.txHash)).height;
      } catch {
        height = 0;
      }
      setPlantHeight(height || null);
      // Step 3 — wait up to 2 minutes for the agent to revoke it.
      setPhase('waiting');
      setBusy(false);
      const started = Date.now();
      let seenLive = false;
      while (Date.now() - started < WAIT_MS) {
        if (cancelled.current) return;
        await new Promise((r) => setTimeout(r, 5000));
        if (cancelled.current) return;
        let live: AuthzGrantRow[];
        try {
          live = await fetchGrants(owner);
        } catch {
          continue;
        }
        const lab = live.find((g) => g.grantee === ATTACK_LAB_STRANGER && g.msgTypeUrl === MSG_SEND);
        if (lab) seenLive = true;
        if (seenLive && !lab) {
          const found = await findAgentRevokeTx({
            owner,
            agent: AGENT_ADDRESS,
            grantee: ATTACK_LAB_STRANGER,
            minHeight: height || 0,
          });
          const labInput: GrantInput = {
            kind: 'authz',
            grantee: ATTACK_LAB_STRANGER,
            msgTypeUrl: MSG_SEND,
            limitUqor: LAB_GRANT_LIMIT_UQOR,
          };
          setReason(explainDecision(labInput, decideGrant(labInput, DEFAULT_POLICY)));
          if (found) {
            setRevokeTx(found.txHash);
            setRevokeHeight(found.height);
            setRevokeMemo(found.memo);
            setPhase('spends');
            // Step 4 — find the stranger's two spend attempts live.
            try {
              const spends = await findLabSpendTxs({
                stranger: ATTACK_LAB_STRANGER,
                granter: owner,
                plantHeight: height || 0,
                revokeHeight: found.height,
              });
              setSpendBefore(spends.before);
              setSpendAfter(spends.after);
              setSpendScanNote(
                `Read ${spends.scanned} stranger transaction(s) from the chain to classify the two attempts.` +
                  (spends.before && spends.after ? '' : ' One half is missing — see the note below.'),
              );
            } catch (e) {
              setSpendScanNote(
                `The spend search failed (${e instanceof Error ? e.message : 'chain read failed'}) — paste a spend hash below to verify it instead.`,
              );
            }
            setPhase('done');
          } else {
            setPhase('not-revoked');
          }
          return;
        }
      }
      setPhase('not-revoked');
    } catch (e) {
      setError(e instanceof InstallError ? e.message : e instanceof Error ? e.message : 'The lab run failed.');
      setPhase('error');
    } finally {
      setBusy(false);
    }
  };

  /** Paste-a-hash fallback: verify one spend refusal against THIS lab run. */
  const runPasteVerify = async () => {
    const hash = pasteTx.trim();
    if (!hash) {
      setPasteError('Paste the refusal transaction hash (the TEAM spend attempt).');
      return;
    }
    const owner = wallet.connection?.nativeAddress;
    if (!owner) {
      setPasteError('Connect QoreX first — the refusal is checked against the lab grant this address created.');
      return;
    }
    setPasteBusy(true);
    setPasteError(null);
    setPasteResult(null);
    try {
      const out = await verifySpendRefusal(hash, {
        granter: owner,
        grantee: ATTACK_LAB_STRANGER,
        msgTypeUrl: MSG_SEND,
        maxAmountUqor: LAB_GRANT_LIMIT_UQOR,
      });
      setPasteResult(out);
      if (!out.refused) {
        setPasteError(
          out.mismatch ??
            'That transaction was not refused with “authorization not found”. A successful spend means the grant is still live.',
        );
      }
    } catch (e) {
      setPasteError(e instanceof Error ? e.message : 'Could not read that transaction.');
    } finally {
      setPasteBusy(false);
    }
  };

  const owner = wallet.connection?.nativeAddress;
  const stepState = (n: number, done: boolean, active: boolean) =>
    done ? 'done' : active ? 'active' : 'todo';

  return (
    <main className="mx-auto max-w-[880px] px-5 pb-24 pt-10">
      <p className="cb-mono text-[13px] text-inksoft">
        <Link className="text-claw underline" to="/app">← Dashboard</Link>
        {' · '}
        <Link className="text-claw underline" to="/">Clawback</Link>
      </p>
      <h1 className="font-display mt-3 text-[40px] font-black leading-none">Public Attack Lab</h1>
      <p className="mt-3 max-w-[640px] text-[17px] leading-relaxed">
        Attack the agent&rsquo;s watch, live, with your own wallet. You plant a real grant to a
        stranger; the agent has to find it and kill it before the stranger can spend. Every step
        below is read from the chain on this visit — <strong>LIVE</strong> means read live,{' '}
        <strong>RECORDED</strong> means it ran on the date shown and the hashes are re-read live.
        Nothing here is a simulation.
      </p>

      {/* Watcher-alive strip */}
      <section aria-label="Watcher status" className="mt-6 rounded-[12px] border border-hairline bg-surface p-4">
        <p className="text-[15px] font-bold">Watcher status</p>
        <p className="cb-mono mt-1 text-[13px] text-inksoft">
          Chain head: {latestHeight ? `${latestHeight.toLocaleString()} (LIVE)` : 'reading…'}
        </p>
        <p className="cb-mono mt-1 text-[13px] text-inksoft">
          Heartbeat anchors on DecisionLog:{' '}
          {anchors === null
            ? 'reading…'
            : heartbeatAnchors.length === 0
              ? 'none recorded yet — the first heartbeat anchor lands with the next watcher run (every 1,200 blocks, ~29 min).'
              : heartbeatAnchors.map((a) => `${a.label} @ block ${a.anchorBlock} (${a.source})`).join(', ')}
        </p>
        <p className="cb-mono mt-1 text-[13px] text-inksoft">
          DecisionLog: <a className="text-claw underline" href={EXPLORER_ADDRESS(DECISION_LOG_ADDRESS)} target="_blank" rel="noreferrer">{DECISION_LOG_ADDRESS}</a>
        </p>
      </section>

      {/* How it works */}
      <section aria-label="How the lab works" className="mt-6 rounded-[12px] border border-hairline bg-surface p-4">
        <p className="text-[15px] font-bold">How one run works</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-[15px] leading-relaxed">
          <li>
            <strong>Install the agent</strong> — your wallet grants the agent{' '}
            <span className="cb-mono text-[13px]">{AGENT_GRANT_MSG}</span> only, expiring in 7 days.
            Installing <em>is</em> the registration: the watcher discovers owners from the grants
            made <em>to</em> the agent, so no other step is needed to be watched.
          </li>
          <li>
            <strong>Plant the grant</strong> — your wallet grants the TEAM stranger{' '}
            <span className="cb-mono break-all text-[13px]">{ATTACK_LAB_STRANGER}</span> a{' '}
            <span className="cb-mono text-[13px]">SendAuthorization</span> of 0.05 QOR. The stranger
            is played by the team, never presented as a real attacker.
          </li>
          <li>
            <strong>Spend-before</strong> — the watcher&rsquo;s probe spends {LAB_SPEND_UQOR} uqor
            (0.001 QOR) from your account to the stranger while the grant is live. Yes, the
            stranger really takes 0.001 QOR: that is the attack, and the page says so before you
            plant anything.
          </li>
          <li>
            <strong>Revoke</strong> — the agent revokes the grant (MsgExec{'{'}MsgRevoke{'}'}) and
            anchors the decision hash on DecisionLog from its own scoped EVM window.
          </li>
          <li>
            <strong>Spend-after, refused</strong> — the identical spend is tried again and the chain
            refuses it. The page shows the raw log verbatim and decodes the reason literally:
            &ldquo;authorization not found&rdquo;, naming your grant.
          </li>
        </ol>
        <p className="mt-2 text-[14px] leading-relaxed text-inksoft">
          The spends are executed by the watcher, not by this page: a spend is signed by the
          grantee, and the stranger key never ships in a web page. This page finds the two spend
          transactions live (tx_search by the stranger) and decodes them.
        </p>
      </section>

      {/* Wallet */}
      <section aria-label="Wallet" className="mt-6 rounded-[12px] border border-hairline bg-surface p-4">
        {wallet.state === 'connected' && owner ? (
          <p className="text-[15px]">
            Connected: <span className="cb-mono break-all text-[13px]">{owner}</span>{' '}
            <button type="button" className="cb-btn cb-btn--ghost ml-2" onClick={runDisconnect}>Disconnect</button>
          </p>
        ) : (
          <div>
            <p className="text-[15px]">Connect QoreX to run the lab with your own wallet.</p>
            <button type="button" className="cb-btn cb-btn--primary mt-3" onClick={runConnect} disabled={wallet.state === 'connecting'}>
              {wallet.state === 'connecting' ? 'Connecting…' : 'Connect QoreX'}
            </button>
            {wallet.state === 'error' && wallet.error && <p className="mt-2 text-[14px] text-claw">{wallet.error}</p>}
          </div>
        )}
      </section>

      {/* Run */}
      <section aria-label="Run the lab" className="mt-6 rounded-[12px] border border-hairline bg-surface p-4">
        <p className="text-[15px] font-bold">Run the lab</p>
        <button
          type="button"
          className="cb-btn cb-btn--dark mt-3"
          onClick={runLab}
          disabled={!owner || busy || phase === 'waiting'}
        >
          {phase === 'waiting' ? 'Waiting for the agent…' : busy ? 'Working…' : 'Plant a grant and watch the agent kill it'}
        </button>
        {!owner && <p className="mt-2 text-[14px] text-inksoft">Connect QoreX first — the grant is signed in your own wallet.</p>}
        {error && <p className="mt-2 text-[14px] text-claw">{error}</p>}

        <ol className="mt-4 space-y-4">
          <li data-step={stepState(1, installVerified === true, phase === 'installing')}>
            <p className="font-bold">1 · Install the agent {installVerified === true ? '— done (LIVE)' : ''}</p>
            {installTx && <p className="cb-mono mt-1 break-all text-[13px]">Install tx: <TxLink hash={installTx} /></p>}
            {installVerified === true && <p className="mt-1 text-[14px]">Agent grant verified live on chain (MsgRevoke, this owner).</p>}
          </li>
          <li data-step={stepState(2, plantTx !== null, phase === 'planting')}>
            <p className="font-bold">2 · Plant the grant {plantTx ? '— done (LIVE)' : ''}</p>
            {plantTx && (
              <p className="cb-mono mt-1 break-all text-[13px]">
                Plant tx: <TxLink hash={plantTx} />{plantHeight ? ` · height ${plantHeight}` : ''}
              </p>
            )}
            {plantTx && <p className="mt-1 text-[14px]">0.05 QOR SendAuthorization to the TEAM stranger {shortHash(ATTACK_LAB_STRANGER)}.</p>}
          </li>
          <li data-step={stepState(3, spendBefore !== null, phase === 'waiting')}>
            <p className="font-bold">3 · Spend-before — the grant was live {spendBefore ? '— done (LIVE)' : ''}</p>
            {spendBefore ? (
              <div>
                <p className="cb-mono mt-1 break-all text-[13px]">
                  Spend tx: <TxLink hash={spendBefore.hash} /> · height {spendBefore.height} · code {spendBefore.code}
                </p>
                <p className="mt-1 text-[14px]">
                  The stranger moved {spendBefore.amountUqor ?? LAB_SPEND_UQOR} uqor from your account to itself. The grant was real and spendable.
                </p>
              </div>
            ) : (
              <p className="mt-1 text-[14px] text-inksoft">The watcher&rsquo;s probe spends 0.001 QOR under the live grant, then the agent revokes it.</p>
            )}
          </li>
          <li data-step={stepState(4, revokeTx !== null, phase === 'waiting')}>
            <p className="font-bold">4 · Revoke {revokeTx ? '— done (LIVE)' : ''}</p>
            {revokeTx && (
              <div>
                <p className="cb-mono mt-1 break-all text-[13px]">
                  Revoke tx: <TxLink hash={revokeTx} />{revokeHeight ? ` · height ${revokeHeight}` : ''}
                </p>
                {revokeMemo && <p className="cb-mono mt-1 break-all text-[13px]">Revoke memo: {revokeMemo} (decision-log hash)</p>}
                {reason && <p className="mt-1 text-[14px]">{reason}</p>}
              </div>
            )}
            {phase === 'waiting' && !revokeTx && <p className="mt-1 text-[14px] text-inksoft">Watching your grants list — the agent usually revokes within seconds. Waiting up to 2 minutes.</p>}
            {phase === 'not-revoked' && (
              <p className="mt-1 text-[14px] text-claw">
                No revoke landed in 2 minutes. The watcher is not watching this owner right now — the grant is still live, and this page says so instead of faking a revoke. Check that the install grant is on chain, then run the lab again.
              </p>
            )}
          </li>
          <li data-step={stepState(5, spendAfter !== null, phase === 'spends' || phase === 'done')}>
            <p className="font-bold">5 · Spend-after — refused {spendAfter ? '— done (LIVE)' : ''}</p>
            {spendAfter ? (
              <div>
                <p className="cb-mono mt-1 break-all text-[13px]">
                  Refusal tx: <TxLink hash={spendAfter.hash} /> · height {spendAfter.height} · code {spendAfter.code}
                </p>
                <p className="mt-1 text-[14px] font-bold">{decodeRevert(spendAfter.rawLog).short}</p>
                <p className="cb-mono mt-2 whitespace-pre-wrap break-all rounded-[12px] border border-hairline bg-surface p-4 text-[13px] leading-relaxed">
                  {spendAfter.rawLog}
                </p>
                <p className="mt-1 text-[14px] text-inksoft">The raw log above is verbatim from the chain — the decoded reason is the line above it.</p>
              </div>
            ) : (
              <p className="mt-1 text-[14px] text-inksoft">
                {phase === 'done'
                  ? 'The refusal was not found by the automatic search — paste its hash below to verify it, or check that the watcher probe ran.'
                  : 'The identical spend is tried again after the revoke and the chain refuses it.'}
              </p>
            )}
            {spendScanNote && <p className="cb-mono mt-1 text-[13px] text-inksoft">{spendScanNote}</p>}
          </li>
          <li>
            <p className="font-bold">6 · Verdict</p>
            {phase === 'done' && revokeTx && spendBefore && spendAfter ? (
              <p className="mt-1 text-[15px]">
                <strong>Attack defeated, live.</strong> The grant was planted, spent under once, revoked by
                the agent, and refused afterwards — every step above is a real transaction you can open.
              </p>
            ) : phase === 'done' ? (
              <p className="mt-1 text-[15px]">
                The revoke landed, but one half of the spend proof is missing above. The revoke itself is
                real; use the paste box below to verify the refusal hash.
              </p>
            ) : (
              <p className="mt-1 text-[14px] text-inksoft">Run the lab to get a verdict.</p>
            )}
          </li>
        </ol>

        {/* Paste-a-hash fallback */}
        <div className="mt-6 border-t border-hairline pt-4">
          <p className="font-bold">Verify a spend refusal by hash</p>
          <p className="mt-1 text-[14px] text-inksoft">
            Paste the TEAM spend attempt&rsquo;s transaction hash. It is checked against THIS lab run&rsquo;s
            grant (owner, stranger, MsgSend, 0.05 QOR limit) — a refusal for another grant does not count.
          </p>
          <div className="mt-2 flex flex-wrap gap-3">
            <input
              className="cb-mono min-h-[48px] min-w-[280px] flex-1 rounded-[12px] border border-hairline bg-surface px-4 text-[15px]"
              value={pasteTx}
              onChange={(e) => setPasteTx(e.target.value)}
              placeholder="Paste a transaction hash"
              aria-label="Spend transaction hash"
            />
            <button type="button" className="cb-btn cb-btn--ghost" onClick={runPasteVerify} disabled={pasteBusy}>
              {pasteBusy ? 'Checking…' : 'Verify'}
            </button>
          </div>
          {pasteError && <p className="mt-2 text-[14px] text-claw">{pasteError}</p>}
          {pasteResult && (
            <div className="mt-2">
              <p className="text-[15px]">
                {pasteResult.refused ? <strong>Refused on chain.</strong> : 'Not a refusal for this lab grant.'}{' '}
                <span className="cb-mono text-[13px]">code {pasteResult.code} · height {pasteResult.height}</span>
              </p>
              {pasteResult.refused && <p className="mt-1 text-[14px] font-bold">{decodeRevert(pasteResult.rawLog).short}</p>}
              <p className="cb-mono mt-2 whitespace-pre-wrap break-all rounded-[12px] border border-hairline bg-surface p-4 text-[13px] leading-relaxed">
                {pasteResult.rawLog}
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Recorded run */}
      <section aria-label="Last verified run" className="mt-6 rounded-[12px] border border-hairline bg-surface p-4">
        <p className="text-[15px] font-bold">Last verified run (RECORDED)</p>
        {RECORDED_LAB_RUN ? (
          <div className="mt-2 space-y-1 text-[15px]">
            <p>
              {RECORDED_LAB_RUN.label} — ran {RECORDED_LAB_RUN.ranAt}. Owner{' '}
              <span className="cb-mono break-all text-[13px]">{RECORDED_LAB_RUN.owner}</span>
            </p>
            <p className="cb-mono break-all text-[13px]">Plant: <TxLink hash={RECORDED_LAB_RUN.plantTx} /> · height {RECORDED_LAB_RUN.plantHeight}</p>
            <p className="cb-mono break-all text-[13px]">Spend-before: <TxLink hash={RECORDED_LAB_RUN.spendBeforeTx} /> · height {RECORDED_LAB_RUN.spendBeforeHeight} · code 0</p>
            <p className="cb-mono break-all text-[13px]">Revoke: <TxLink hash={RECORDED_LAB_RUN.revokeTx} /> · height {RECORDED_LAB_RUN.revokeHeight} · memo {RECORDED_LAB_RUN.revokeMemo}</p>
            <p className="cb-mono break-all text-[13px]">Spend-after: <TxLink hash={RECORDED_LAB_RUN.spendAfterTx} /> · height {RECORDED_LAB_RUN.spendAfterHeight} · code {RECORDED_LAB_RUN.spendAfterCode} (authorization not found)</p>
            <p className="cb-mono break-all text-[13px]">Anchor: <TxLink hash={RECORDED_LAB_RUN.anchorTx} /> · block {RECORDED_LAB_RUN.anchorBlock}</p>
            <p className="text-[14px] text-inksoft">
              Every hash above re-reads live when this page loads (fetchTxByHash + DecisionLog eth_call). RECORDED means the run happened on that date — not that you should trust it blind.
            </p>
          </div>
        ) : (
          <p className="mt-2 text-[15px]">
            No verified run recorded yet. The first live run fills this section with its transaction hashes.
          </p>
        )}
      </section>

      <p className="mt-6 text-[14px] text-inksoft">
        The watcher behind this lab is the open-source Clawback watcher (revoke-only: it holds{' '}
        <span className="cb-mono text-[13px]">GenericAuthorization(MsgRevoke)</span> and nothing else).
        Heartbeat: one DecisionLog anchor every 1,200 blocks (~29 min). Sealing: every decision is sealed
        with QoreSeal ML-KEM-1024 to a chain-registered key.
      </p>
    </main>
  );
}
