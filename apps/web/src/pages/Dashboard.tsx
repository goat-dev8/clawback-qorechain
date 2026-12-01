import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { DECISION_LOG_ADDRESS, DECISION_LOG_ANCHORS_RECORDED_COUNT, DECISION_LOG_DEPLOY_BLOCK, DECISION_LOG_DEPLOY_TX, DECISION_LOG_REPUTATION_RECORDED, EXPLORER_ADDRESS, EXPLORER_TX, SNAPSHOT, fetchConnectedGrants, fetchDecisionLogAnchors, fetchGrants, fetchLiveStats, fetchTxByHash, findAgentRevokeTx, formatUqor, formatCaptured, formatClockSeconds, getLiveFetchedAt, grantRowToInput, verifySpendRefusal, type AiStats, type AuthzGrantRow, type ConnectedGrants, type DecisionLogAnchorStatus, type FeegrantRow } from '../lib/data';
import { decideGrant, explainDecision, DEFAULT_POLICY, type GrantInput, type OwnerPolicy, type RuleOutcome } from '../lib/rules';
import { AGENT_ADDRESS, AGENT_ALLOWANCE_GRANT_EXPIRY, AGENT_GRANT_EXPIRY, AGENT_GRANT_GRANTER, AGENT_GRANT_MSG, AGENT_PROOF_HEIGHT, AGENT_PROOF_HEIGHT_2, AGENT_PROOF_HEIGHT_ROTATION, AGENT_PROOF_TX, AGENT_PROOF_TX_2, AGENT_PROOF_TX_ROTATION, INSTALL_EXPIRY_DAYS, LAB_GRANT_LIMIT_UQOR, LAB_STRANGER_ADDRESS, PROBE_D_GRANT_TX, PROBE_D_REVOKE_TX } from '../lib/agent';
import { InstallError, requestInstallInQorex, requestLabGrantInQorex, verifyAgentGrantLive } from '../lib/install';
import { clearReconnectPreference, collectEip6963Providers, connectWallet, getNativeLane, pickWalletSource, refreshNativeAddress, silentReconnect, WalletError, type QorexWindow, type WalletConnection, type WalletSource } from '../lib/wallet';
import { PauseError, requestPauseInQorex } from '../lib/pause';
import { clearStoredIdentity, decryptMnemonic, deriveAddresses, encryptMnemonic, generateReadOnlyIdentity, hasStoredIdentity, loadStoredIdentity, MIN_PASSWORD_LENGTH, parseIdentityBackupFile, saveEncryptedIdentity, type ReadOnlyIdentity } from '../lib/browserWallet';
import { Card, Count, FactRow, StatusChip, Tag } from '../components/primitives';
import { FlowStepper, TxChip, computeFlowSteps } from '../components/flow';
import { DASHBOARD_TABS, tabIdFromHash, type TabId } from '../lib/tabs';
import { ClawMark } from '../components/sections';

/** The two REAL grants from the probe run (29 Nov 2026, heights
    10940996–10940998) — one list read by BOTH the walkthrough and the
    Decisions section below, decided by ONE rule under ONE policy.
    The good grantee is on the owner's allow-list (that is what "legit"
    means) → Kept. The bad grantee is not on the allow-list → Revoke
    (unknown-grantee, send-to-unknown). The walkthrough status is
    COMPUTED by decideGrant, never hardcoded, so the two sections can
    never disagree again.
    Root cause of the old contradiction: the sample used truncated
    fake-prefix addresses (qore1legit… / qore1unknown…) that matched
    nothing in the allow-list (which was empty), so the engine revoked
    the "legit" grant while the walkthrough hardcoded Kept. */
const GOOD_GRANTEE = 'qor1h3y6anqt9ptsft95xeuvluqvdy7909f4lk9prn';
const BAD_GRANTEE = 'qor1xstz3mw6nrk9ttwu5z2gj7qnj5agckgw8kzh2s';
const WALKTHROUGH_POLICY: OwnerPolicy = { ...DEFAULT_POLICY, allowList: [GOOD_GRANTEE] };

const SAMPLE_GRANTS: (GrantInput & { limit: string; grantTx: string; grantHeight: number })[] = [
  { kind: 'authz', grantee: GOOD_GRANTEE, msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend', limitUqor: 50_000, limit: '0.05 QOR', grantTx: '42458AB762AABA74E7EE12D4425E1819718DE3FA7ED0B1974C698F672356E0A5', grantHeight: 10940998 },
  { kind: 'authz', grantee: BAD_GRANTEE, msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend', limitUqor: 100_000, limit: '0.1 QOR', grantTx: '5071778141468BC0A84D5C8A2497FA5F4D4EC36B2E402973A4356B0CE0EA2E94', grantHeight: 10940996 },
];

const truncAddr = (a: string) => `${a.slice(0, 9)}…${a.slice(-5)}`;

/** Plain label for how the wallet was found — never claim QoreX when it was another wallet. */
const SOURCE_LABEL: Record<Exclude<WalletSource, 'none'>, string> = {
  'eip6963': 'QoreX via EIP-6963',
  'qorex-evm': 'QoreX (window.qorex.evm)',
  'qorex-native': 'QoreX native lane only',
  'ethereum-fallback': 'Browser wallet (window.ethereum — not QoreX)',
};

/** One verdict line for a live grant row. The agent's own install
 * grant gets its own wording (C-1, real-wallet test loop 1): it must
 * never read "Revoke" — it is pre-allow-listed so the agent can keep
 * revoking for the owner, and Pause is the deliberate way to remove it. */
function GrantVerdictLine({ outcome }: { outcome: RuleOutcome }) {
  const isAgentGrant = outcome.hits.some((h) => h.rule === 'agent-own-grant');
  if (isAgentGrant) {
    return (
      <FactRow
        label="Verdict"
        status={<StatusChip tone="kept">Keep</StatusChip>}
        detail="The agent’s own install grant — pre-allow-listed so the agent can keep revoking for you; use Pause to remove it deliberately. Rules hit: agent-own-grant."
      />
    );
  }
  return (
    <FactRow
      label="Verdict"
      status={
        <StatusChip tone={outcome.decision === 'keep' ? 'kept' : 'revoke'}>
          {outcome.decision === 'keep' ? 'Keep' : 'Revoke'}
        </StatusChip>
      }
      detail={
        outcome.hits.length > 0
          ? `rules hit: ${outcome.hits.map((h) => h.rule).join(', ')}`
          : undefined
      }
    />
  );
}

/** Live grants + rules verdicts, shared by the QoreX panel and the
 * read-only browser identity panel: one rendering, one rule. */
function GrantsVerdictList({ data }: { data: ConnectedGrants }) {
  if (data.authz.length === 0 && data.feegrants.length === 0) {
    return (
      <p className="mt-2 rounded-[12px] border border-hairline bg-surface p-4" role="status">
        No live authz grants or feegrants for this address. That is a clean result — nothing to revoke.
      </p>
    );
  }
  return (
    <>
      <div className="mt-2 text-[15px]">
        <FactRow
          label="Live grants"
          value={`${data.authz.length} live authz grant${data.authz.length === 1 ? '' : 's'} · ${data.feegrants.length} live feegrant${data.feegrants.length === 1 ? '' : 's'}`}
          status={<Tag kind="LIVE" title="Read from the chain on this visit, through /api/qore" />}
        />
        <FactRow label="Agent grant" value="Keep while live — pre-allow-listed; Pause removes it" />
        <FactRow label="Other grantees" value="Unknown until allow-listed — no allow-list is set on this page" />
        <FactRow label="Feegrants" value="Revocable by the watcher — proven live 29 Nov 2026 (C184A33E… height 10986637, code 0); allow-listed grantees go to human review" />
        <FactRow label="Agent signs" value="Never from this page" />
      </div>
      <ul className="mt-3 space-y-3">
        {data.authz.map((g: AuthzGrantRow, i: number) => {
          const outcome = decideGrant(grantRowToInput(g, 'authz'), DEFAULT_POLICY);
          return (
            <li key={`a-${i}`} className="rounded-[12px] border border-hairline bg-surface p-4">
              <div className="text-[15px]">
                <FactRow label="Grant" value="authz" />
                <FactRow label="Grantee" value={g.grantee} mono />
                <FactRow label="Type" value={g.authorizationType} mono />
                {g.msgTypeUrl && <FactRow label="Msg" value={g.msgTypeUrl} mono />}
                {g.spendLimitText && <FactRow label="Limit" value={g.spendLimitText} />}
                {g.expiration && <FactRow label="Expires" value={g.expiration} mono />}
              </div>
              <GrantVerdictLine outcome={outcome} />
            </li>
          );
        })}
        {data.feegrants.map((g: FeegrantRow, i: number) => {
          // Feegrants are revocable by the watcher since W-1 (29 Nov
          // 2026 evening): the rules mirror returns `revoke` for
          // rule-breaking allowances, proven live by C184A33E…
          // (height 10986637, code 0). Allow-listed grantees still go
          // to human review, never auto-revoke. No per-row verdict is
          // computed here — the chip states the live capability.
          return (
            <li key={`f-${i}`} className="rounded-[12px] border border-hairline bg-surface p-4">
              <div className="text-[15px]">
                <FactRow label="Grant" value="feegrant" />
                <FactRow label="Grantee" value={g.grantee} mono />
                <FactRow label="Type" value={g.authorizationType} mono />
                {g.spendLimitText && <FactRow label="Limit" value={g.spendLimitText} />}
                {g.expiration && <FactRow label="Expires" value={g.expiration} mono />}
              </div>
              <FactRow
                label="Verdict"
                status={<StatusChip tone="revoke">Revocable</StatusChip>}
                detail="The watcher revokes feegrant allowances that break the rules — proven live 29 Nov 2026: C184A33E… height 10986637, code 0 (post-revoke spend refused, code 38). Allow-listed grantees go to human review, never auto-revoke."
              />
            </li>
          );
        })}
      </ul>
    </>
  );
}

type GrantsLoadState = { state: 'idle' | 'loading' | 'done' | 'error'; data?: ConnectedGrants; error?: string };

type IdentityState =
  | { status: 'none'; error?: string }
  | { status: 'locked'; error?: string }
  | { status: 'created'; addresses: ReadOnlyIdentity; mnemonic: string; error?: string }
  | { status: 'unlocked'; addresses: ReadOnlyIdentity; error?: string };

export default function Dashboard() {
  const [wallet, setWallet] = useState<{ state: 'idle' | 'connecting' | 'connected' | 'error'; connection?: WalletConnection; error?: string }>({ state: 'idle' });
  const [detected, setDetected] = useState<WalletSource | null>(null);
  const [connectedGrants, setConnectedGrants] = useState<GrantsLoadState>({ state: 'idle' });
  const [identity, setIdentity] = useState<IdentityState>(() => ({ status: hasStoredIdentity() ? 'locked' : 'none' }));
  const [identityGrants, setIdentityGrants] = useState<GrantsLoadState>({ state: 'idle' });
  const [identityPw, setIdentityPw] = useState('');
  const [identityPw2, setIdentityPw2] = useState('');
  const [identityBusy, setIdentityBusy] = useState(false);
  const [copiedSeed, setCopiedSeed] = useState(false);
  const walletRef = useRef(wallet);
  walletRef.current = wallet;
  const [stats, setStats] = useState<{ data: AiStats; source: 'live' | 'snapshot'; fetchedAt: number | null }>({
    data: SNAPSHOT.stats,
    source: 'snapshot',
    fetchedAt: null,
  });
  const [address, setAddress] = useState('');
  const [lookup, setLookup] = useState<{ state: 'idle' | 'loading' | 'done' | 'error'; grants: AuthzGrantRow[]; error?: string }>({
    state: 'idle',
    grants: [],
  });
  const [pauseOpen, setPauseOpen] = useState(false);
  const [paused, setPaused] = useState(false);
  // Prefilled with the verified agent address (lib/agent.ts) — the
  // pause revokes that agent's grant and nothing else. Editable, in
  // case the owner runs their own agent under another address.
  const [agentAddress, setAgentAddress] = useState(AGENT_ADDRESS);
  const [pauseTx, setPauseTx] = useState<string | null>(null);
  const [pauseVerified, setPauseVerified] = useState<boolean | null>(null);
  const [pauseError, setPauseError] = useState<string | null>(null);
  const [pauseBusy, setPauseBusy] = useState(false);
  // Install ("Protect me") — Pattern B, verified live 29 Nov 2026 (probe C passed:
  // QoreX MsgGrant from the page, grant on chain; the CURRENT agent's live grant
  // from the deployer expires 2026-12-07T06:49:08Z — see
  // AGENT_GRANT_EXPIRY in lib/agent.ts. The old 2026-12-06T16:05:28Z expiry
  // belonged to the retired agent's grant from the live-unblock owner.)
  const [installAgent, setInstallAgent] = useState(AGENT_ADDRESS);
  const [installed, setInstalled] = useState(false);
  const [installTx, setInstallTx] = useState<string | null>(null);
  // F13 (1 Dec 2026): the wallet sometimes broadcasts and never answers
  // — when the grant is then verified live on chain but no tx hash was
  // reported, this flag renders the no-hash variant of the install-done
  // line instead of leaving the user with no result.
  const [installTxUnknown, setInstallTxUnknown] = useState(false);
  const [installShield, setInstallShield] = useState<string | undefined>(undefined);
  const [installVerified, setInstallVerified] = useState<boolean | null>(null);
  const [installExpiry, setInstallExpiry] = useState<string | undefined>(undefined);
  const [installError, setInstallError] = useState<string | null>(null);
  const [installBusy, setInstallBusy] = useState(false);
  // Proof-owner grants, re-read live on every visit (D4): the install
  // card used to show hardcoded expiries labelled "read live" that
  // went stale when a newer install superseded them. Now the card
  // reads the deployer's grants itself; the recorded
  // 30 Nov 2026 values (lib/agent.ts) are shown only when the live
  // read fails, labelled as recorded.
  const [proofGrants, setProofGrants] = useState<{ revoke?: string; allowance?: string; fetchedAt: number | null } | null>(null);
  useEffect(() => {
    let alive = true;
    fetchGrants(AGENT_GRANT_GRANTER)
      .then((rows) => {
        if (!alive) return;
        const revoke = rows.find((g) => g.grantee === AGENT_ADDRESS && g.msgTypeUrl === AGENT_GRANT_MSG)?.expiration;
        const allowance = rows.find(
          (g) => g.grantee === AGENT_ADDRESS && g.msgTypeUrl === '/cosmos.feegrant.v1beta1.MsgRevokeAllowance',
        )?.expiration;
        setProofGrants({ revoke, allowance, fetchedAt: Date.now() });
      })
      .catch(() => {
        // Recorded fallback below — the card says so instead of
        // claiming a live read that never happened.
      });
    return () => {
      alive = false;
    };
  }, []);
  const liveRevokeExpiry = proofGrants?.revoke ?? AGENT_GRANT_EXPIRY;
  const liveAllowanceExpiry = proofGrants?.allowance ?? AGENT_ALLOWANCE_GRANT_EXPIRY;
  const proofLiveNote = proofGrants
    ? `Read live from the authz grants endpoint on this visit${proofGrants.fetchedAt ? `, as of ${formatClockSeconds(proofGrants.fetchedAt)}` : ''}.`
    : 'Recorded 29 Nov 2026 — the live read did not land on this visit.';
  // DecisionLogV2 anchors, read live on every visit (30 Nov 2026):
  // anchored(hash) + anchoredBy(hash) + anchorStatus(hash) +
  // challengeDeadline(hash) via eth_call to the Diana EVM
  // contract, plus reputation(agent) and agentNonce(agent) as the
  // live on-chain anchor count, plus the live tail from
  // DecisionAnchored events (eth_getLogs, most recent 9,000
  // blocks). When the read fails, fetchDecisionLogAnchors falls
  // back to the recorded values (contracts/deployment-v2.json)
  // tagged RECORDED, and the live total is null.
  const [anchors, setAnchors] = useState<DecisionLogAnchorStatus[] | null>(null);
  const [liveAnchorTotal, setLiveAnchorTotal] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    fetchDecisionLogAnchors()
      .then((res) => {
        if (alive) {
          setAnchors(res.rows);
          setLiveAnchorTotal(res.liveTotal);
        }
      })
      .catch(() => {
        // Recorded fallback is inside fetchDecisionLogAnchors; a
        // failure here leaves the section on its recorded rows below.
      });
    return () => {
      alive = false;
    };
  }, []);
  // Live lab: risky test grant → watcher revoke → TEAM spend refusal.
  const [labPhase, setLabPhase] = useState<'idle' | 'granting' | 'waiting' | 'revoked' | 'not-revoked' | 'error'>('idle');
  const [labGrantTx, setLabGrantTx] = useState<string | null>(null);
  const [labGrantHeight, setLabGrantHeight] = useState<number | null>(null);
  const [labRevokeTx, setLabRevokeTx] = useState<string | null>(null);
  const [labRevokeHeight, setLabRevokeHeight] = useState<number | null>(null);
  const [labRevokeMemo, setLabRevokeMemo] = useState<string | null>(null);
  const [labReason, setLabReason] = useState<string | null>(null);
  const [labError, setLabError] = useState<string | null>(null);
  const [labBusy, setLabBusy] = useState(false);
  const [labSpendTx, setLabSpendTx] = useState('');
  const [labSpendResult, setLabSpendResult] = useState<{ refused: boolean; code: number; height: number; rawLog: string; mismatch?: string } | null>(null);
  const [labSpendError, setLabSpendError] = useState<string | null>(null);
  const [labSpendBusy, setLabSpendBusy] = useState(false);
  const labCancelled = useRef(false);
  useEffect(() => () => {
    labCancelled.current = true;
  }, []);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const pauseBtnRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const prevPauseOpen = useRef(false);

  // Pro-max dialog-focus: when the pause sheet closes, focus returns to
  // the button that opened it.
  useEffect(() => {
    if (prevPauseOpen.current && !pauseOpen) pauseBtnRef.current?.focus();
    prevPauseOpen.current = pauseOpen;
  }, [pauseOpen]);

  // Pro-max dialog-focus: trap Tab inside the pause sheet while it is open.
  const onSheetKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return;
    const els = sheetRef.current?.querySelectorAll<HTMLElement>(
      'button, a[href], summary, [tabindex]:not([tabindex="-1"])',
    );
    if (!els || els.length === 0) return;
    const first = els[0];
    const last = els[els.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  useEffect(() => {
    let alive = true;
    fetchLiveStats().then((next) => {
      if (alive && next) setStats({ data: next, source: 'live', fetchedAt: getLiveFetchedAt() });
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (pauseOpen) confirmRef.current?.focus();
  }, [pauseOpen]);

  useEffect(() => {
    if (!pauseOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPauseOpen(false);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [pauseOpen]);

  // Wallet detection on arrival: EIP-6963 announcements plus what the
  // window already injects. QoreX never sets window.ethereum, so a bare
  // window.ethereum here means some other wallet, not QoreX.
  useEffect(() => {
    let alive = true;
    collectEip6963Providers(window as unknown as QorexWindow).then((details) => {
      if (alive) setDetected(pickWalletSource(details, window as unknown as QorexWindow).source);
    });
    return () => {
      alive = false;
    };
  }, []);

  const loadGrantsInto = async (
    nativeAddress: string,
    setState: React.Dispatch<React.SetStateAction<GrantsLoadState>>,
  ) => {
    setState({ state: 'loading' });
    try {
      const data = await fetchConnectedGrants(nativeAddress);
      setState({ state: 'done', data });
    } catch (e) {
      setState({ state: 'error', error: e instanceof Error ? e.message : 'Grants lookup failed' });
    }
  };

  const loadConnectedGrants = async (nativeAddress: string) => {
    await loadGrantsInto(nativeAddress, setConnectedGrants);
    // Best-effort: is the agent already installed for this owner?
    try {
      const v = await verifyAgentGrantLive(nativeAddress, installAgent);
      // F11 (1 Dec 2026): the provider can report a different account
      // mid-flow. Never let a stale read for another address overwrite
      // this owner's install state — only apply when the wallet still
      // shows the address this load was for.
      if (walletRef.current?.connection?.nativeAddress !== nativeAddress) return;
      setInstalled(v.installed);
      setInstallExpiry(v.expiration);
      if (v.installed) setInstallVerified(true);
    } catch {
      // Verification is best-effort; the grants list above still stands.
    }
  };

  const loadIdentityGrants = async (nativeAddress: string) => {
    await loadGrantsInto(nativeAddress, setIdentityGrants);
  };

  // F11 (1 Dec 2026): never silently switch the connected account while
  // an install/lab/pause flow is in flight — the provider can report a
  // different account after an approve popup closes, and the page then
  // verifies the wrong owner's grants. The focus-refresh below reads
  // this ref (updated every render).
  const flowBusyRef = useRef(false);
  flowBusyRef.current = installBusy || labBusy || pauseBusy;

  // F13 (1 Dec 2026): QoreX sometimes broadcasts and never answers —
  // the pause tx landed on chain while the page waited forever. Race
  // every wallet call against 45s; on timeout the caller re-checks the
  // chain instead of leaving the user with no result.
  const WALLET_TIMEOUT_MS = 45_000;
  const raceWallet = <T,>(p: Promise<T>, makeTimeoutError: () => Error): Promise<T> =>
    Promise.race([
      p,
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(makeTimeoutError()), WALLET_TIMEOUT_MS);
      }),
    ]);

  // Silent auto-reconnect on arrival: resumes a previous QoreX
  // connection without a prompt (eth_accounts only). Never throws.
  useEffect(() => {
    let alive = true;
    silentReconnect(window as unknown as QorexWindow).then((connection) => {
      if (alive && connection) {
        setWallet({ state: 'connected', connection });
        if (connection.nativeAddress) void loadConnectedGrants(connection.nativeAddress);
      }
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-read the native key when the tab regains focus or becomes
  // visible — the owner may have switched accounts in QoreX.
  useEffect(() => {
    const refresh = async () => {
      // F11: never switch accounts mid-flow (see flowBusyRef above).
      if (flowBusyRef.current) return;
      const current = walletRef.current;
      if (current.state !== 'connected' || !current.connection) return;
      const addr = await refreshNativeAddress(window as unknown as QorexWindow);
      if (!addr || addr === current.connection.nativeAddress) return;
      setWallet({ state: 'connected', connection: { ...current.connection, nativeAddress: addr } });
      void loadConnectedGrants(addr);
    };
    const onFocus = () => void refresh();
    const onVisibility = () => {
      if (!document.hidden) void refresh();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runConnect = async () => {
    setWallet({ state: 'connecting' });
    try {
      const connection = await connectWallet(window as unknown as QorexWindow);
      setWallet({ state: 'connected', connection });
      if (connection.nativeAddress) void loadConnectedGrants(connection.nativeAddress);
      else setConnectedGrants({ state: 'idle' });
    } catch (e) {
      const message =
        e instanceof WalletError
          ? e.message
          : e instanceof Error
            ? e.message
            : 'Wallet connection failed.';
      setWallet({ state: 'error', error: message });
    }
  };

  const runDisconnect = () => {
    clearReconnectPreference();
    setWallet({ state: 'idle' });
    setConnectedGrants({ state: 'idle' });
  };

  /** Pause, owner-signed in QoreX: revoke the agent's own grant
   * (GenericAuthorization for MsgRevoke) with the owner's hybrid
   * signature, then verify live that the grant is gone. */
  const runPause = async () => {
    const owner = wallet.connection?.nativeAddress;
    const agent = agentAddress.trim();
    if (!owner) {
      setPauseError('Connect QoreX first to pause.');
      return;
    }
    if (!agent.startsWith('qor1')) {
      setPauseError('Paste the agent’s public address (qor1…) — a public address, never a key.');
      return;
    }
    setPauseBusy(true);
    setPauseError(null);
    try {
      const native = getNativeLane(window as unknown as QorexWindow);
      const res = await raceWallet(
        requestPauseInQorex(native, owner, agent),
        () => new PauseError('timeout', 'QoreX did not answer in 45 seconds.'),
      );
      setPauseTx(res.txHash);
      try {
        const live = await fetchGrants(owner);
        const stillThere = live.some((g) => g.grantee === agent && g.msgTypeUrl === '/cosmos.authz.v1beta1.MsgRevoke');
        setPauseVerified(!stillThere);
      } catch {
        setPauseVerified(null);
      }
      setPaused(true);
      setPauseOpen(false);
      // The grant is gone: clear the install card's "verified live"
      // line (F13) — it was gated on installTx alone and stayed after
      // a pause, claiming a grant that no longer exists.
      setInstalled(false);
      setInstallTx(null);
      setInstallVerified(null);
      setInstallExpiry(undefined);
      setInstallTxUnknown(false);
    } catch (e) {
      if (e instanceof PauseError && e.kind === 'timeout') {
        // F13 (1 Dec 2026): QoreX sometimes broadcasts and never
        // answers — the pause tx landed on chain while the page waited
        // forever. Re-check the chain instead of leaving no result.
        try {
          const live = await fetchGrants(owner);
          const stillThere = live.some((g) => g.grantee === agent && g.msgTypeUrl === '/cosmos.authz.v1beta1.MsgRevoke');
          if (!stillThere) {
            setPauseVerified(true);
            setPaused(true);
            setPauseOpen(false);
            setInstalled(false);
            setInstallTx(null);
            setInstallVerified(null);
            setInstallExpiry(undefined);
            setInstallTxUnknown(false);
            return;
          }
        } catch {
          // Fall through to the timeout message below.
        }
        setPauseError(
          'QoreX did not answer in 45 seconds and the agent grant is still live — open the QoreX popup, make sure it is unlocked, then try again.',
        );
      } else {
        setPauseError(
          e instanceof PauseError ? e.message : e instanceof Error ? e.message : 'Pausing failed.',
        );
      }
    } finally {
      setPauseBusy(false);
    }
  };

  /** Install ("Protect me"), owner-signed in QoreX: grant the agent
   * GenericAuthorization(MsgRevoke) only, 7-day expiry — then verify
   * live that the grant is on chain. VERIFIED LIVE 29 Nov 2026 (probe C
   * passed): MsgGrant from a page via QoreX was signed in the browser
   * and the grant read back on chain — the current agent's live grant
   * expires 2026-12-07T06:49:08Z (AGENT_GRANT_EXPIRY, from the
   * deployer) — so a refusal is a human message and the dashboard keeps
   * working. */
  const runInstall = async () => {
    const owner = wallet.connection?.nativeAddress;
    const agent = installAgent.trim();
    if (!owner) {
      setInstallError('Connect QoreX first — installing is signed in your own wallet, never in this browser tab.');
      return;
    }
    if (!agent.startsWith('qor1')) {
      setInstallError('Paste the agent’s public address (qor1…) — a public address, never a key.');
      return;
    }
    setInstallBusy(true);
    setInstallError(null);
    setInstallTxUnknown(false);
    try {
      const native = getNativeLane(window as unknown as QorexWindow);
      const res = await raceWallet(
        requestInstallInQorex(native, owner, agent),
        () => new InstallError('timeout', 'QoreX did not answer in 45 seconds.'),
      );
      setInstallTx(res.txHash);
      setInstallShield(res.shield);
      try {
        const v = await verifyAgentGrantLive(owner, agent);
        // F11 backstop: if the wallet switched accounts mid-install,
        // do not show this owner's verification under the new account.
        const currentAddr = await refreshNativeAddress(window as unknown as QorexWindow);
        if (currentAddr && currentAddr !== owner) {
          setInstallError(
            `The wallet switched accounts during the install (now showing ${currentAddr.slice(0, 9)}…). The grant was signed by ${owner.slice(0, 9)}… — reconnect as that account to see it verified.`,
          );
          setInstallVerified(null);
          return;
        }
        setInstallVerified(v.installed);
        setInstallExpiry(v.expiration);
        setInstalled(v.installed);
      } catch {
        setInstallVerified(null);
      }
    } catch (e) {
      if (e instanceof InstallError && e.kind === 'timeout') {
        // F13: QoreX may have broadcast and never answered — the grant
        // can still be on chain. Verify live instead of leaving no result.
        try {
          const v = await verifyAgentGrantLive(owner, agent);
          if (v.installed) {
            setInstallVerified(true);
            setInstallExpiry(v.expiration);
            setInstalled(true);
            setInstallTxUnknown(true);
            return;
          }
        } catch {
          // Fall through to the timeout message below.
        }
        setInstallError(
          'QoreX did not answer in 45 seconds and no grant for this address is on chain yet — open the QoreX popup, make sure it is unlocked, then try again.',
        );
      } else {
        setInstallError(
          e instanceof InstallError ? e.message : e instanceof Error ? e.message : 'Installing failed.',
        );
      }
    } finally {
      setInstallBusy(false);
    }
  };

  /** Live lab: create a risky test grant, then watch the agent revoke
   * it. The grant goes to the TEAM stranger (labelled everywhere). The
   * lab waits up to 2 minutes for the agent to act; if no agent is
   * watching this owner, it says so plainly instead of faking a revoke.
   * The revoke tx is found on chain afterwards (CometBFT tx_search),
   * with the decision-log hash from its memo. */
  const runLab = async () => {
    const owner = wallet.connection?.nativeAddress;
    if (!owner) {
      setLabError('Connect QoreX first — the test grant is signed in your own wallet, never in this browser tab.');
      return;
    }
    setLabBusy(true);
    setLabError(null);
    setLabPhase('granting');
    setLabRevokeTx(null);
    setLabRevokeHeight(null);
    setLabRevokeMemo(null);
    setLabReason(null);
    labCancelled.current = false;
    try {
      const native = getNativeLane(window as unknown as QorexWindow);
      const res = await requestLabGrantInQorex(native, owner, LAB_STRANGER_ADDRESS);
      setLabGrantTx(res.txHash);
      let grantHeight = 0;
      try {
        grantHeight = (await fetchTxByHash(res.txHash)).height;
      } catch {
        grantHeight = 0;
      }
      setLabGrantHeight(grantHeight || null);
      setLabPhase('waiting');
      setLabBusy(false);
      const started = Date.now();
      let seenLive = false;
      while (Date.now() - started < 120_000) {
        if (labCancelled.current) return;
        await new Promise((r) => setTimeout(r, 5000));
        if (labCancelled.current) return;
        let live: AuthzGrantRow[];
        try {
          live = await fetchGrants(owner);
        } catch {
          continue;
        }
        const lab = live.find((g) => g.grantee === LAB_STRANGER_ADDRESS && g.msgTypeUrl === '/cosmos.bank.v1beta1.MsgSend');
        if (lab) seenLive = true;
        if (seenLive && !lab) {
          const found = await findAgentRevokeTx({ owner, agent: AGENT_ADDRESS, grantee: LAB_STRANGER_ADDRESS, minHeight: grantHeight || 0 });
          const labInput: GrantInput = { kind: 'authz', grantee: LAB_STRANGER_ADDRESS, msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend', limitUqor: LAB_GRANT_LIMIT_UQOR };
          setLabReason(explainDecision(labInput, decideGrant(labInput, DEFAULT_POLICY)));
          if (found) {
            setLabRevokeTx(found.txHash);
            setLabRevokeHeight(found.height);
            setLabRevokeMemo(found.memo);
            setLabPhase('revoked');
          } else {
            setLabPhase('not-revoked');
          }
          return;
        }
      }
      setLabPhase('not-revoked');
    } catch (e) {
      setLabError(e instanceof InstallError ? e.message : e instanceof Error ? e.message : 'The lab grant failed.');
      setLabPhase('error');
    } finally {
      setLabBusy(false);
    }
  };

  /** TEAM step: verify the stranger's spend attempt was refused on
   * chain. The team runs the attempt from the stranger key and pastes
   * its tx hash here; this page only reads the chain's verdict — and
   * binds it to THIS lab grant (owner → TEAM stranger, MsgSend, at
   * most the lab limit). A historical refusal from another owner
   * does not count: verifySpendRefusal rejects it with a mismatch
   * reason instead of a green "Refused". (The binding API landed in
   * lib/data.ts with the lab chain-check fix, so this call is wired
   * to it — see eca7df9, which unwired it while the lib was still
   * uncommitted.) */
  const runLabSpendVerify = async () => {
    const hash = labSpendTx.trim();
    if (!hash) {
      setLabSpendError('Paste the refusal transaction hash (the TEAM spend attempt).');
      return;
    }
    const owner = wallet.connection?.nativeAddress;
    if (!owner) {
      setLabSpendError('Connect QoreX first — the refusal is checked against the lab grant this address created, so the owner must be known.');
      return;
    }
    setLabSpendBusy(true);
    setLabSpendError(null);
    setLabSpendResult(null);
    try {
      const out = await verifySpendRefusal(hash, {
        granter: owner,
        grantee: LAB_STRANGER_ADDRESS,
        msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
        maxAmountUqor: LAB_GRANT_LIMIT_UQOR,
      });
      setLabSpendResult(out);
      if (!out.refused) {
        setLabSpendError(
          out.mismatch ??
            'That transaction was not refused with “authorization not found”. Check the hash — a successful spend means the grant is still live.',
        );
      }
    } catch (e) {
      setLabSpendError(e instanceof Error ? e.message : 'Could not read that transaction.');
    } finally {
      setLabSpendBusy(false);
    }
  };

  /* ---- Read-only browser identity (never signs, never sends) ---- */

  const runCreateIdentity = async () => {
    if (identityPw.length < MIN_PASSWORD_LENGTH) {
      setIdentity({ status: 'none', error: `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.` });
      return;
    }
    if (identityPw !== identityPw2) {
      setIdentity({ status: 'none', error: 'The two passwords do not match.' });
      return;
    }
    setIdentityBusy(true);
    try {
      const generated = generateReadOnlyIdentity();
      const blob = await encryptMnemonic(generated.mnemonic, identityPw);
      saveEncryptedIdentity(blob);
      setIdentity({
        status: 'created',
        addresses: { evmAddress: generated.evmAddress, nativeAddress: generated.nativeAddress },
        mnemonic: generated.mnemonic,
      });
      setIdentityPw('');
      setIdentityPw2('');
      void loadIdentityGrants(generated.nativeAddress);
    } catch (e) {
      setIdentity({ status: 'none', error: e instanceof Error ? e.message : 'Could not create the identity.' });
    } finally {
      setIdentityBusy(false);
    }
  };

  const runUnlockIdentity = async () => {
    const blob = loadStoredIdentity();
    if (!blob) return;
    setIdentityBusy(true);
    try {
      const mnemonic = await decryptMnemonic(blob, identityPw);
      const addresses = deriveAddresses(mnemonic);
      setIdentity({ status: 'unlocked', addresses });
      setIdentityPw('');
      void loadIdentityGrants(addresses.nativeAddress);
    } catch (e) {
      setIdentity({ status: 'locked', error: e instanceof Error ? e.message : 'Could not unlock.' });
    } finally {
      setIdentityBusy(false);
    }
  };

  const runExportIdentity = () => {
    const blob = loadStoredIdentity();
    if (!blob) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(blob, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'clawback-browser-identity.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const runImportIdentityFile = async (file: File) => {
    try {
      const blob = parseIdentityBackupFile(await file.text());
      saveEncryptedIdentity(blob);
      setIdentityGrants({ state: 'idle' });
      setIdentity({ status: 'locked' });
    } catch (e) {
      setIdentity((prev) => ({ ...prev, error: e instanceof Error ? e.message : 'Import failed.' }));
    }
  };

  const runForgetIdentity = () => {
    clearStoredIdentity();
    setIdentityGrants({ state: 'idle' });
    setIdentity({ status: 'none' });
  };

  const copySeed = async () => {
    if (identity.status !== 'created') return;
    try {
      await navigator.clipboard.writeText(identity.mnemonic);
      setCopiedSeed(true);
      setTimeout(() => setCopiedSeed(false), 2000);
    } catch {
      // Clipboard blocked: the phrase is still visible to copy by hand.
    }
  };

  const runLookup = async () => {
    const addr = address.trim();
    if (!addr) return;
    setLookup({ state: 'loading', grants: [] });
    try {
      const grants = await fetchGrants(addr);
      setLookup({ state: 'done', grants });
    } catch (e) {
      setLookup({ state: 'error', grants: [], error: e instanceof Error ? e.message : 'Lookup failed' });
    }
  };

  const s = stats.data;

  // ---- Tabs: one flow per tab, deep-linkable by #hash (Nov 2026). ----
  // The dashboard used to be one long scrolling page; reaching a flow
  // meant scrolling. The hash IS the tab, so #install-agent opens the
  // install flow exactly — never the top of the page, never another tab.
  const [activeTab, setActiveTab] = useState<TabId>(() => tabIdFromHash(window.location.hash));
  const tabBarRef = useRef<HTMLDivElement>(null);

  /** Switch tabs and push the hash, so back/forward moves between tabs. */
  const selectTab = (id: TabId) => {
    setActiveTab(id);
    if (window.location.hash !== `#${id}`) {
      window.history.pushState(null, '', `#${id}`);
    }
  };

  /** Arrow keys move between tabs (automatic activation); Home/End jump. */
  const onTabListKeyDown = (e: React.KeyboardEvent) => {
    const idx = DASHBOARD_TABS.findIndex((t) => t.id === activeTab);
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = (idx + 1) % DASHBOARD_TABS.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + DASHBOARD_TABS.length) % DASHBOARD_TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = DASHBOARD_TABS.length - 1;
    if (next === null) return;
    e.preventDefault();
    const id = DASHBOARD_TABS[next].id;
    selectTab(id);
    document.getElementById(`tab-${id}`)?.focus();
  };

  // Keep the selected tab visible in the scrollable tab bar: on a
  // narrow screen the bar scrolls horizontally, and switching tabs
  // (tap, deep link, back/forward) must never leave the active tab
  // scrolled out of sight. block:'nearest' never moves the page.
  useEffect(() => {
    document.getElementById(`tab-${activeTab}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTab]);

  // Sync the tab with the URL hash: deep links, flow-stepper links, and
  // browser back/forward all land on the right tab. The panel only
  // exists once the tab renders, so scroll after paint — a deep link
  // must land on the tab bar, not wherever the browser's anchor scroll
  // stopped. '#main' (the skip link) never switches tabs.
  useEffect(() => {
    const applyHash = (scroll: boolean) => {
      if (window.location.hash === '#main') return;
      setActiveTab(tabIdFromHash(window.location.hash));
      if (scroll && window.location.hash && window.location.hash !== '#main') {
        requestAnimationFrame(() => {
          tabBarRef.current?.scrollIntoView({ block: 'start' });
        });
      }
    };
    applyHash(true);
    const onHash = () => applyHash(true);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  /** The visible flow's real states — computed from live page state,
   * never hardcoded (see components/flow.tsx). */
  const flowSteps = computeFlowSteps({
    connected: wallet.state === 'connected',
    installed: installed || installTx !== null,
    labRevoked: labPhase === 'revoked',
  });

  /** The agent status this page can honestly claim. It NEVER shows a
   * green "Watching" dot to a visitor with no watcher: this page
   * cannot see whether a watcher process is running for anyone — the
   * demo watcher does discover every owner who installs the agent
   * (indexer.ts discoverOwners: the install grant IS the registration),
   * but this page still cannot confirm a watcher process is actually
   * running right now. The only live fact it can check is whether the
   * agent's grant is on chain for the connected address — "Installed"
   * means exactly that, and says the watcher is not confirmed. No state
   * here ever renders a green dot: "watching" is not verifiable from
   * this page. */
  const agentStatus: { label: string; dot: string } = paused
    ? { label: 'Paused', dot: 'bg-claw' }
    : wallet.state !== 'connected'
      ? { label: 'Not watching this address', dot: 'bg-inksoft' }
      : connectedGrants.state === 'loading'
        ? { label: 'Checking whether the agent is installed…', dot: 'bg-inksoft' }
        : connectedGrants.state === 'error'
          ? { label: 'Unknown — live grants lookup failed', dot: 'bg-inksoft' }
          : installed
            ? { label: 'Installed for this address — watcher not confirmed', dot: 'bg-inksoft' }
            : { label: 'Not installed for this address', dot: 'bg-inksoft' };
  return (
    <div className="min-h-screen bg-paper text-ink" data-testid="dashboard">
      <a href="#main" className="cb-skip">Skip to content</a>
      <header className="border-b border-hairline bg-surface/95">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-[var(--cb-gut)] py-3">
          <Link to="/" className="flex items-center gap-2 font-display text-[20px] font-black tracking-tight text-ink no-underline" data-testid="brand-home">
            <ClawMark /> <span className="max-[479px]:sr-only">Clawback</span>
          </Link>
          <nav className="flex items-center gap-4 text-[15px] font-semibold" aria-label="App">
            <span className="hidden items-center gap-2 md:flex" aria-current="page">Dashboard</span>
            <Link to="/" className="text-inksoft no-underline">← Landing</Link>
          </nav>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="mx-auto max-w-[1200px] px-[var(--cb-gut)] py-10">
        {/* Tab bar: one flow per tab — reaching a flow is one tap, never
            a long scroll. Sticky, so it stays visible from every tab;
            the hash is the tab, so #install-agent opens the install flow. */}
        <div
          ref={tabBarRef}
          role="tablist"
          aria-label="Dashboard sections"
          data-testid="dashboard-tabs"
          onKeyDown={onTabListKeyDown}
          className="sticky top-0 z-40 -mx-[var(--cb-gut)] overflow-x-auto border-b border-hairline bg-paper/95 px-[var(--cb-gut)] backdrop-blur"
        >
          <div className="flex gap-1 py-2">
            {DASHBOARD_TABS.map((t) => {
              const selected = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  id={`tab-${t.id}`}
                  aria-selected={selected}
                  aria-controls={`panel-${t.id}`}
                  tabIndex={selected ? 0 : -1}
                  data-testid={`tab-${t.id}`}
                  onClick={() => selectTab(t.id)}
                  className={`min-h-[44px] shrink-0 whitespace-nowrap rounded-full px-4 text-[15px] font-bold ${
                    selected ? 'bg-claw text-white' : 'text-inksoft hover:bg-surface hover:text-ink'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        {activeTab === 'overview' && (
          <div role="tabpanel" id="panel-overview" aria-labelledby="tab-overview" data-testid="panel-overview">
        {/* Hero: one claim, one line, the live status. The two dense
            paragraphs that used to live here are gone — what they said
            now lives where it is acted on: the install card (one grant,
            revoke only, never spends) and the proof band below. */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-[clamp(34px,5vw,56px)] font-black leading-[1.02] tracking-tight">Your grants, checked live.</h1>
            <p className="mt-3 max-w-[620px] text-[17px] text-inksoft">
              The agent takes permissions away — never gives them. One grant: revoke. It can never spend.
            </p>
            <p className="mt-3 flex items-center gap-2 text-[15px] font-semibold" role="status" data-testid="agent-status">
              <span className={`inline-block h-2.5 w-2.5 rounded-full ${agentStatus.dot}`} aria-hidden />
              Agent status: {agentStatus.label}
            </p>
            <p className="mt-2 text-[15px]">
              <a href="#install-agent" className="font-semibold text-claw underline">Protect me — install the agent</a>
            </p>
          </div>
          <button
            type="button"
            ref={pauseBtnRef}
            onClick={() => setPauseOpen(true)}
            className="cb-btn cb-btn--dark"
            data-testid="pause-agent"
            disabled={paused}
          >
            {paused ? 'Agent paused' : 'Pause the agent'}
          </button>
        </div>
        {paused && (
          <p className="mt-4 rounded-[12px] border border-kept bg-[#e7f2ea] p-4 text-[15px]" role="status" data-testid="paused-banner">
            The agent is now paused — the owner-signed revoke is on chain
            {pauseTx && (
              <>
                {' '}
                (<a className="cb-mono text-claw underline" href={EXPLORER_TX(pauseTx)} target="_blank" rel="noreferrer">{pauseTx.slice(0, 8)}…</a>)
              </>
            )}
            {pauseVerified === true && ' Verified live: the agent’s grant is gone from your grants list.'}
            {pauseVerified === false && ' The grant still shows in the live list — re-check in a block or two.'}
          </p>
        )}

        <FlowStepper steps={flowSteps} />

        {/* Proof band: the dark slab. Live chain counters on top, the
            three revokes the watcher did itself below — each a copyable
            chip with its explorer link. Nothing here is typed in: the
            counters are read live on this visit (or labelled snapshot),
            the hashes were verified live from the chain 29 Nov 2026. */}
        <section id="proof-band" data-testid="proof-band" className="mt-8 scroll-mt-6 rounded-[20px] bg-dark p-6 text-white" aria-label="Proof on chain">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2 className="text-[24px] font-black">Proof on chain — not a promise.</h2>
            <span className="w-[144px] shrink-0 pt-1 text-right">
              {stats.source === 'live' ? <Tag kind="LIVE" title={`Fetched from the chain API on this visit${stats.fetchedAt ? `, live as of ${formatClockSeconds(stats.fetchedAt)}` : ''}`} /> : <Tag kind="SNAPSHOT" title={`Recorded snapshot captured ${formatCaptured(SNAPSHOT.captured)}`} />}
            </span>
          </div>
          <p className="mt-1 max-w-[680px] text-[15px] text-white/70">
            The chain reports flags but takes no action — 0 rejected by design. Clawback is the action.
            {stats.source === 'live' && stats.fetchedAt ? ` Live as of ${formatClockSeconds(stats.fetchedAt)}.` : ` Snapshot captured ${formatCaptured(SNAPSHOT.captured)}.`}
          </p>
          <div className="mt-5 grid grid-cols-2 gap-4 md:grid-cols-4" aria-label="Chain AI statistics">
            {(
              [
                { label: 'Transactions routed', value: s.txs_routed },
                { label: 'Transactions flagged', value: s.txs_flagged },
                { label: 'Transactions rejected', value: s.txs_rejected, note: '0 by design — flags, no action' },
                { label: 'Contracts scored', value: s.contracts_scored, note: '0 — the chain reports none scored' },
              ] as { label: string; value: number; note?: string }[]
            ).map((c) => (
              <div key={c.label} className="rounded-[12px] border border-white/15 bg-white/5 p-4">
                <p className="cb-proof-num font-display text-[32px] font-black leading-none">
                  <Count to={c.value} />
                </p>
                <p className="mt-2 text-[14px] font-semibold text-white/90">{c.label}</p>
                {c.note && <p className="mt-1 text-[12px] leading-snug text-white/60">{c.note}</p>}
              </div>
            ))}
          </div>
          <h3 className="mt-6 text-[17px] font-bold">Four revokes the watcher did itself</h3>
          <div className="mt-3 space-y-2">
            <TxChip label="Watcher revoke · 10-QOR allowance" hash="C184A33EA70867B828DCD3856261FF56D6EF2D74AF25E8F92599F06DF24130CB" height={10986637} />
            <TxChip label="Watcher revoke · run 1" hash={AGENT_PROOF_TX} height={AGENT_PROOF_HEIGHT} />
            <TxChip label="Watcher revoke · run 2" hash={AGENT_PROOF_TX_2} height={AGENT_PROOF_HEIGHT_2} />
            <TxChip label="Watcher revoke · rotation (new agent)" hash={AGENT_PROOF_TX_ROTATION} height={AGENT_PROOF_HEIGHT_ROTATION} />
          </div>
          <p className="mt-4 text-[14px] text-white/70">
            Every decision is hashed and anchored in{' '}
            <a className="cb-mono text-white underline" href={EXPLORER_ADDRESS(DECISION_LOG_ADDRESS)} target="_blank" rel="noreferrer" title={DECISION_LOG_ADDRESS}>
              DecisionLog
            </a>{' '}
            (block {DECISION_LOG_DEPLOY_BLOCK}) — the Proof log tab lists the v2 anchors
            with the live on-chain count ({liveAnchorTotal != null ? `${liveAnchorTotal} anchors` : 'count read live on this visit'}), read live on this visit.
          </p>
        </section>
          </div>
        )}

        {activeTab === 'install-agent' && (
          <div role="tabpanel" id="panel-install-agent" aria-labelledby="tab-install-agent" data-testid="panel-install-agent">
        {/* Action row: connect on the left, install on the right. One
            card each — the wallet section no longer swallows the install
            card and the browser identity as nested sub-cards. */}
        <div className="mt-10 grid items-start gap-6 lg:grid-cols-2">
          {/* Wallet: connect QoreX, read YOUR live grants from the chain. */}
          <section className="min-w-0 rounded-[16px] border border-hairline bg-surface p-5" aria-label="Wallet" data-testid="wallet-section">
            <h2 className="text-[24px] font-black">Connect wallet</h2>
            <div className="mt-3 rounded-[12px] border border-hairline bg-paper p-4" data-testid="judge-fast-path">
              <h3 className="text-[17px] font-bold">About a minute to connect and install</h3>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-[15px] leading-relaxed text-inksoft">
                <li>Connect QoreX — or create a read-only browser identity below.</li>
                <li>Your live grants load from the chain (authz grants and feegrants).</li>
                <li>Read the keep / revoke verdicts, computed by the rules engine (feegrants included — the watcher revokes rule-breaking allowances live).</li>
              </ol>
              <p className="mt-2 text-[14px] text-inksoft">
                Protect me itself takes seconds once you are connected. The live lab is separate — it
                waits up to 2 minutes for the agent to revoke, and running the watcher is your own
                step (see the lab runbook in the repo, docs/LAB.md).
              </p>
              <p className="mt-2 text-[14px] text-inksoft">
                No wallet is needed for the product itself: the watcher and the signed log (Proof log tab)
                work without one. Connecting only reads your own live grants.
              </p>
            </div>
            <div className="mt-4 text-[15px]">
              <FactRow label="Reads" value="Your live grants from the chain — authz grants and feegrants" />
              <FactRow label="Shares" value="Only your public address" />
              <FactRow label="Signing" value="Only when you press Protect me or run the live lab — QoreX shows each message first" />
            </div>
            {detected === 'none' && wallet.state === 'idle' && (
              <p className="mt-3 text-[14px] text-inksoft" role="status">
                No wallet detected in this browser yet. Install QoreX (extension or app) and open
                this page from it. QoreX never sets <span className="cb-mono">window.ethereum</span>,
                so this page looks for it by EIP-6963 first.
              </p>
            )}
            {detected !== null && detected !== 'none' && wallet.state === 'idle' && (
              <p className="mt-3 text-[14px] text-inksoft" role="status">
                Detected: {detected === 'ethereum-fallback' ? 'a browser wallet (not QoreX)' : 'QoreX'}.
              </p>
            )}
            {wallet.state !== 'connected' && (
              <button
                type="button"
                className="cb-btn cb-btn--primary mt-4"
                data-testid="connect-wallet"
                disabled={wallet.state === 'connecting'}
                onClick={() => void runConnect()}
              >
                {wallet.state === 'connecting' ? 'Waiting for the wallet…' : 'Connect wallet'}
              </button>
            )}
            {wallet.state === 'error' && (
              <p className="mt-4 rounded-[12px] border border-claw bg-[#fbeae8] p-4 text-[15px]" role="alert" data-testid="wallet-error">
                {wallet.error}
              </p>
            )}
            {wallet.state === 'connected' && wallet.connection && (
              <div className="mt-4" data-testid="wallet-connected">
                <div className="mt-4 text-[15px]">
                  <FactRow label="Wallet" value={`${wallet.connection.walletName} · ${SOURCE_LABEL[wallet.connection.source]}`} />
                  {wallet.connection.evmAddress && (
                    <FactRow label="EVM address" value={wallet.connection.evmAddress} mono />
                  )}
                  {wallet.connection.nativeAddress && (
                    <FactRow label="Native address" value={wallet.connection.nativeAddress} mono />
                  )}
                  {!wallet.connection.nativeAddress && (
                    <FactRow label="Native address" value="Not shared by this account — use the manual lookup in the Grants tab for live grants" />
                  )}
                  <FactRow
                    label="Chain"
                    value={wallet.connection.chainLabel}
                    detail={!wallet.connection.chainOk ? 'Switch to Diana testnet in QoreX; this page cannot switch it for you.' : undefined}
                  />
                </div>
                <button type="button" className="cb-btn cb-btn--ghost mt-4" data-testid="disconnect-wallet" onClick={runDisconnect}>
                  Disconnect
                </button>
                <p className="mt-3 text-[13px] text-inksoft">
                  Disconnect clears this page only. To stop this site seeing your address, remove it
                  under QoreX → Connected sites.
                </p>

                {/* Live grants for the connected address. */}
                <div className="mt-6" data-testid="connected-grants">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-[18px] font-bold">Your live grants</h3>
                    <span className="w-[144px] shrink-0 pt-1 text-right"><Tag kind="LIVE" title="Read from the chain on this visit, through /api/qore" /></span>
                  </div>
                  {connectedGrants.state === 'loading' && <p className="mt-2 text-inksoft" role="status">Reading live grants…</p>}
                  {connectedGrants.state === 'error' && (
                    <p className="mt-2 rounded-[12px] border border-claw bg-[#fbeae8] p-4 text-[15px]" role="alert">
                      Live grants lookup failed: {connectedGrants.error}. The chain API may be
                      unreachable from this browser. The manual lookup in the Grants tab uses the same path.
                    </p>
                  )}
                  {connectedGrants.state === 'done' && connectedGrants.data && (
                    <GrantsVerdictList data={connectedGrants.data} />
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Install ("Protect me"): grant the agent revoke-only authority, via QoreX (Pattern B). */}
          <div id="install-agent" className="min-w-0 scroll-mt-6 rounded-[16px] border border-hairline bg-surface p-5" data-testid="install-agent">
            <h2 className="text-[24px] font-black">Protect me — install the agent</h2>
            <Card size="inner" className="mt-3" role="status" data-testid="install-live-verified">
              <div className="text-[14px]">
                <FactRow label="Status" value="Verified 29 Nov 2026 — the install works from this page" status={<StatusChip tone="live">LIVE</StatusChip>} />
                <FactRow label="Install grants" value="GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke)" mono detail="The install grants MsgRevoke only — never MsgRevokeAllowance." />
                <FactRow label="Granted by" value={AGENT_GRANT_GRANTER} mono detail="Deployer owner — the expiries below are re-read live from the chain on this visit when the API answers." />
                <FactRow label="Expires" value={liveRevokeExpiry} mono detail={proofLiveNote} />
                <FactRow label="Second grant held" value="GenericAuthorization(/cosmos.feegrant.v1beta1.MsgRevokeAllowance)" mono detail={`Also from the deployer — granted separately, not by the install flow — expiring ${liveAllowanceExpiry}. The watcher uses it to revoke feegrant allowances that break the rules — the mechanism was proven live 29 Nov 2026 by the previous agent (C184A33E… height 10986637, code 0); the current agent holds the identical authority from the deployer. ${proofLiveNote}`} />
                <FactRow label="Check" value="A fresh install is verified the same way right after you sign it. If QoreX refuses, nothing changes." />
              </div>
            </Card>
            <div className="mt-3 text-[15px]">
              <FactRow label="Agent can" value={<>Revoke authz grants and feegrant allowances that break the rules (<span className="cb-mono">MsgExec{'{MsgRevoke}'}</span> / <span className="cb-mono">MsgExec{'{MsgRevokeAllowance}'}</span>)</>} />
              <FactRow label="Agent cannot" value="Spend (the agent can never spend), move tokens, grant anything, or close EVM windows" />
              <FactRow label="QoreX refuses" value="A MsgGrant of MsgGrant or MsgExec from any website — such a grant would let the grantee act as your account, so this page never asks for one" />
              <FactRow label="Expiry" value={`${INSTALL_EXPIRY_DAYS} days — then the agent stops until you grant it again`} />
              <FactRow label="Who watches you" value="The hosted watcher discovers every owner who installs the agent — the install grant is the registration (it reads the grants to the agent each pass). Verified live 1 Dec 2026: a fresh owner's lab grant was revoked 19 seconds after creation (C239D373… height 11101235). You don't need to run your own watcher to be watched; run one only if you want your own copy." />
              <FactRow label="First install cost" value="The grant fee is 0.06 QOR. A brand-new account also registers its post-quantum key the first time it sends anything (~0.09 QOR one-time) — so a first install costs ~0.15 QOR in total." />
              <FactRow
                label="Proof the agent works"
                value={<>Live-unblock run 1, 29 Nov 2026 — the watcher revoked a real 10-QOR grant: <a className="cb-mono text-claw underline" href={EXPLORER_TX(AGENT_PROOF_TX)} target="_blank" rel="noreferrer">{AGENT_PROOF_TX.slice(0, 8)}…</a> · code 0 · height {AGENT_PROOF_HEIGHT}; run 2: <a className="cb-mono text-claw underline" href={EXPLORER_TX(AGENT_PROOF_TX_2)} target="_blank" rel="noreferrer">{AGENT_PROOF_TX_2.slice(0, 8)}…</a> · code 0 · height {AGENT_PROOF_HEIGHT_2}</>}
              />
            </div>
            <div className="mt-4">
              <label className="font-semibold" htmlFor="install-agent-address">Agent’s public address</label>
              <input
                id="install-agent-address"
                value={installAgent}
                onChange={(e) => setInstallAgent(e.target.value)}
                placeholder="qor1… (public address only)"
                className="cb-mono mt-2 min-h-[48px] w-full rounded-[12px] border border-hairline bg-surface px-4 text-[15px]"
                autoComplete="off"
                data-testid="install-agent-address"
              />
              <p className="mt-1 text-[13px] text-inksoft">
                Prefilled with the verified agent ({AGENT_ADDRESS.slice(0, 9)}…{AGENT_ADDRESS.slice(-5)}),
                proven on chain in the live-unblock runs ({AGENT_PROOF_TX.slice(0, 8)}… / {AGENT_PROOF_TX_2.slice(0, 8)}…).
                Change it only if you run your own agent under another address.
              </p>
            </div>
            <details className="mt-4 rounded-[12px] border border-hairline p-3">
              <summary className="cursor-pointer font-semibold">Exact message (raw)</summary>
              <pre className="cb-mono mt-2 whitespace-pre-wrap text-[13px]">{`MsgGrant {
  granter: <your address>
  grantee: <agent address>
  grant: {
    authorization: GenericAuthorization {
      msg: "${AGENT_GRANT_MSG}"
    }
    expiration: <now + ${INSTALL_EXPIRY_DAYS} days>
  }
}`}</pre>
            </details>
            {installError && (
              <p className="mt-4 rounded-[12px] border border-claw bg-[#fbeae8] p-4 text-[15px]" role="alert" data-testid="install-error">
                {installError}
              </p>
            )}
            {installTx && (
              <p className="mt-4 rounded-[12px] border border-kept bg-[#e7f2ea] p-4 text-[15px]" role="status" data-testid="install-done">
                Grant transaction on chain:{' '}
                <a className="cb-mono text-claw underline" href={EXPLORER_TX(installTx)} target="_blank" rel="noreferrer">{installTx.slice(0, 8)}…</a>
                {installShield && (
                  <>
                    {' '}· shield: <span className="cb-mono">{installShield}</span>
                    {installShield === 'downgraded' && (
                      <span className="mt-2 block font-semibold text-claw">
                        Downgraded — the grant is live, but QoreX reports the signature was not
                        PQ-shielded. This is a real state, not a success: re-install from QoreX
                        to get a shielded grant.
                      </span>
                    )}
                    {installShield === 'shielded' && ' — PQ-shielded.'}
                  </>
                )}
                {installVerified === true && (
                  <> Verified live: the agent’s grant is in your grants list{installExpiry ? `, expiring ${installExpiry}` : ''}.</>
                )}
                {installVerified === false && ' The grant does not show in the live list yet — re-check in a block or two.'}
              </p>
            )}
            {!installTx && installTxUnknown && installVerified === true && (
              <p className="mt-4 rounded-[12px] border border-kept bg-[#e7f2ea] p-4 text-[15px]" role="status" data-testid="install-done-no-tx">
                Verified live: the agent’s grant is in your grants list{installExpiry ? `, expiring ${installExpiry}` : ''}. The wallet did not report the transaction hash — the grant itself is confirmed on chain.
              </p>
            )}
            {installed && !installTx && !installTxUnknown && (
              <p className="mt-4 rounded-[12px] border border-kept bg-[#e7f2ea] p-4 text-[15px]" role="status" data-testid="install-already">
                The agent is already installed for this address — its MsgRevoke grant is live
                {installExpiry ? `, expiring ${installExpiry}` : ''}. Press Protect me again to renew it for another {INSTALL_EXPIRY_DAYS} days.
              </p>
            )}
            <div className="mt-4 flex flex-wrap gap-3">
              {wallet.state !== 'connected' ? (
                <button
                  type="button"
                  className="cb-btn cb-btn--primary"
                  data-testid="install-connect-wallet"
                  onClick={() => void runConnect()}
                >
                  Connect QoreX to install
                </button>
              ) : (
                <button
                  type="button"
                  className="cb-btn cb-btn--primary"
                  data-testid="protect-me"
                  disabled={installBusy}
                  onClick={() => void runInstall()}
                >
                  {installBusy ? 'Waiting for QoreX…' : 'Protect me — sign the grant in QoreX'}
                </button>
              )}
              <button type="button" className="cb-btn cb-btn--ghost" data-testid="install-uninstall" onClick={() => setPauseOpen(true)} disabled={paused}>
                Uninstall — pause the agent
              </button>
            </div>
            <p className="mt-3 text-[13px] text-inksoft">
              Uninstall is the same owner-signed flow as Pause: it revokes the agent’s own grant
              in QoreX. No feegrant is granted here — the install grants MsgRevoke only. Feegrant
              revokes need a separate MsgRevokeAllowance grant (the deployer granted
              one separately; the watcher revoked a stranger’s 10-QOR allowance live 29 Nov 2026,
              C184A33E… height 10986637, code 0).
            </p>
          </div>
        </div>

        {/* Read-only browser identity: an address to read grants for, not a wallet. */}
        <section className="mt-10 rounded-[16px] border border-hairline bg-surface p-5" data-testid="browser-identity">
          <h3 className="text-[20px] font-black">Or use a browser identity (read-only)</h3>
          <div className="mt-2 text-[15px]">
            <FactRow label="What it is" value="A fresh seed phrase generated here; two public addresses derived from it (EVM and qor1…); the phrase is stored encrypted with your password — never as plaintext" />
            <FactRow label="What it cannot do" value="Grant, pause, revoke or send anything on chain. It is not the agent’s wallet, and it cannot pause for a real owner — pausing needs the owner’s hybrid signature in QoreX" />
            <FactRow label="Your keys" value="No owner key or seed phrase ever enters this page — we never ask for yours" />
          </div>
          {identity.error && (
            <p className="mt-3 rounded-[12px] border border-claw bg-[#fbeae8] p-3 text-[15px]" role="alert">
              {identity.error}
            </p>
          )}
          {identity.status === 'none' && (
            <form
              className="mt-4 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void runCreateIdentity();
              }}
            >
              <div className="flex flex-wrap gap-3">
                <label className="sr-only" htmlFor="identity-password">Password for the browser identity</label>
                <input
                  id="identity-password"
                  type="password"
                  value={identityPw}
                  onChange={(e) => setIdentityPw(e.target.value)}
                  placeholder={`Password (at least ${MIN_PASSWORD_LENGTH} characters)`}
                  className="min-h-[48px] min-w-[240px] flex-1 rounded-[12px] border border-hairline bg-surface px-4 text-[15px]"
                  autoComplete="new-password"
                  data-testid="identity-password"
                />
                <label className="sr-only" htmlFor="identity-password-confirm">Repeat the password</label>
                <input
                  id="identity-password-confirm"
                  type="password"
                  value={identityPw2}
                  onChange={(e) => setIdentityPw2(e.target.value)}
                  placeholder="Repeat the password"
                  className="min-h-[48px] min-w-[240px] flex-1 rounded-[12px] border border-hairline bg-surface px-4 text-[15px]"
                  autoComplete="new-password"
                  data-testid="identity-password-confirm"
                />
              </div>
              <button type="submit" className="cb-btn cb-btn--primary" disabled={identityBusy} data-testid="create-identity">
                {identityBusy ? 'Creating…' : 'Create a read-only identity in this browser'}
              </button>
            </form>
          )}
          {identity.status === 'locked' && (
            <form
              className="mt-4 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void runUnlockIdentity();
              }}
            >
              <p className="text-[15px] text-inksoft">This browser holds an encrypted identity. Unlock it with its password to read its live grants.</p>
              <div className="flex flex-wrap gap-3">
                <label className="sr-only" htmlFor="identity-unlock-password">Identity password</label>
                <input
                  id="identity-unlock-password"
                  type="password"
                  value={identityPw}
                  onChange={(e) => setIdentityPw(e.target.value)}
                  placeholder="Identity password"
                  className="min-h-[48px] min-w-[240px] flex-1 rounded-[12px] border border-hairline bg-surface px-4 text-[15px]"
                  autoComplete="current-password"
                  data-testid="identity-unlock-password"
                />
                <button type="submit" className="cb-btn cb-btn--primary" disabled={identityBusy} data-testid="unlock-identity">
                  {identityBusy ? 'Unlocking…' : 'Unlock identity'}
                </button>
              </div>
              <div className="flex flex-wrap gap-3">
                <label className="cb-btn cb-btn--ghost mt-1 inline-flex min-h-[44px] cursor-pointer items-center px-4" htmlFor="identity-import-file">
                  Import a backup file
                </label>
                <input
                  id="identity-import-file"
                  type="file"
                  accept="application/json,.json"
                  className="sr-only"
                  data-testid="import-identity-file"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void runImportIdentityFile(file);
                    e.target.value = '';
                  }}
                />
                <button type="button" className="cb-btn cb-btn--ghost mt-1" data-testid="forget-identity" onClick={runForgetIdentity}>
                  Forget this identity
                </button>
              </div>
            </form>
          )}
          {identity.status === 'created' && (
            <div className="mt-4" data-testid="identity-created">
              <p className="rounded-[12px] border border-claw bg-[#fbeae8] p-4 text-[15px]" role="alert">
                <strong>Write these 12 words down now.</strong> They are shown once, here only.
                Anyone with them can take over this identity — and if you lose them, this
                identity cannot be recovered. Never paste them into any site.
              </p>
              <p className="cb-mono mt-3 break-words rounded-[12px] border border-hairline bg-surface p-4 text-[15px] leading-relaxed" data-testid="identity-seed">
                {identity.mnemonic}
              </p>
              <div className="mt-3 flex flex-wrap gap-3">
                <button type="button" className="cb-btn cb-btn--ghost" data-testid="copy-seed" onClick={() => void copySeed()}>
                  {copiedSeed ? 'Copied' : 'Copy seed phrase'}
                </button>
                <button
                  type="button"
                  className="cb-btn cb-btn--primary"
                  data-testid="hide-seed"
                  onClick={() => setIdentity({ status: 'unlocked', addresses: identity.addresses })}
                >
                  I saved my seed phrase — hide it
                </button>
              </div>
            </div>
          )}
          {(identity.status === 'created' || identity.status === 'unlocked') && (
            <div className="mt-4" data-testid="identity-connected">
              <div className="text-[15px]">
                <FactRow label="EVM address" value={identity.addresses.evmAddress} mono />
                <FactRow label="Native address" value={identity.addresses.nativeAddress} mono />
              </div>
              <div className="mt-3 flex flex-wrap gap-3">
                <button type="button" className="cb-btn cb-btn--ghost" data-testid="export-identity" onClick={runExportIdentity}>
                  Export encrypted backup
                </button>
                <button type="button" className="cb-btn cb-btn--ghost" data-testid="forget-identity" onClick={runForgetIdentity}>
                  Forget this identity
                </button>
              </div>
              <div className="mt-4" data-testid="identity-grants">
                <div className="flex items-start justify-between gap-3">
                  <h4 className="text-[16px] font-bold">This identity&rsquo;s live grants</h4>
                  <span className="w-[144px] shrink-0 pt-0.5 text-right"><Tag kind="LIVE" title="Read from the chain on this visit, through /api/qore" /></span>
                </div>
                {identityGrants.state === 'loading' && <p className="mt-2 text-inksoft" role="status">Reading live grants…</p>}
                {identityGrants.state === 'error' && (
                  <p className="mt-2 rounded-[12px] border border-claw bg-[#fbeae8] p-4 text-[15px]" role="alert">
                    Live grants lookup failed: {identityGrants.error}.
                  </p>
                )}
                {identityGrants.state === 'done' && identityGrants.data && (
                  <GrantsVerdictList data={identityGrants.data} />
                )}
              </div>
            </div>
          )}
        </section>
          </div>
        )}

        {activeTab === 'live-lab' && (
          <div role="tabpanel" id="panel-live-lab" aria-labelledby="tab-live-lab" data-testid="panel-live-lab">
        {/* Live lab: make a risky grant, watch the agent revoke it, prove the refusal.
            Same three steps as before, now as a visible mini-flow — each step
            carries its live state (Next / Signing… / Waiting… / Done) and its
            transaction hash the moment it exists. */}
        <section className="mt-10 rounded-[16px] border border-hairline bg-surface p-5" aria-label="Live lab" data-testid="live-lab">
          <h2 className="text-[24px] font-black">Live lab: make a risky grant, watch it get revoked</h2>
          <Card size="inner" className="mt-3" role="status" data-testid="lab-live-verified">
            <div className="text-[14px]">
              <FactRow label="Status" value="Proven — the MsgGrant-from-this-page mechanism works" status={<StatusChip tone="live">LIVE</StatusChip>} />
              <FactRow label="Verified" value="29 Nov 2026 — QoreX MsgGrant from the page, grant on chain" />
              <FactRow label="Recorded proof" value={<>The loop ran live twice end to end — the watcher revoked a real 10-QOR grant: <a className="cb-mono text-claw underline" href={EXPLORER_TX(AGENT_PROOF_TX)} target="_blank" rel="noreferrer">{AGENT_PROOF_TX.slice(0, 8)}…</a> · height {AGENT_PROOF_HEIGHT} and <a className="cb-mono text-claw underline" href={EXPLORER_TX(AGENT_PROOF_TX_2)} target="_blank" rel="noreferrer">{AGENT_PROOF_TX_2.slice(0, 8)}…</a> · height {AGENT_PROOF_HEIGHT_2} (29 Nov 2026; docs/EVIDENCE.md §8/§8b)</>} />
              <FactRow label="Agent grant expires" value={`${liveRevokeExpiry} — the current agent’s live MsgRevoke grant (owner ${AGENT_GRANT_GRANTER})`} mono detail={proofLiveNote} />
              <FactRow label="If QoreX refuses" value="Nothing changes" />
            </div>
          </Card>
          <div className="mt-3 text-[15px]">
            <FactRow label="Grantee" value={<>TEAM stranger — <span className="cb-mono break-all">{LAB_STRANGER_ADDRESS}</span></>} />
            <FactRow label="Grant" value={`SendAuthorization, capped at ${formatUqor(LAB_GRANT_LIMIT_UQOR)}`} />
            <FactRow label="Watcher" value={<>The hosted watcher discovers every owner who installs the agent — the install grant IS the registration (it reads the grants to the agent each pass) — so a lab grant from this page is watched with no other step. Run <span className="cb-mono">clawback watch --owner &lt;your address&gt;</span> with the agent key only if you want your own watcher copy (see the lab runbook in the repo, docs/LAB.md). The two recorded runs in the card above are the proof the loop works end to end.</>} />
            <FactRow label="Wait" value="Up to 2 minutes. If nothing revokes the grant, it says so and the grant stays live — remove it yourself from QoreX (MsgRevoke)." />
          </div>
          <ol className="mt-4 space-y-3">
            <li className="rounded-[12px] border border-hairline bg-paper p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold">1. Create the risky test grant</p>
                <StatusChip tone={labGrantTx ? 'kept' : labPhase === 'granting' ? 'hold' : 'muted'}>
                  {labGrantTx ? 'Done' : labPhase === 'granting' ? 'Signing…' : 'Next'}
                </StatusChip>
              </div>
              <p className="mt-1 text-[14px] text-inksoft">
                QoreX signs the MsgGrant above — SendAuthorization, limit {formatUqor(LAB_GRANT_LIMIT_UQOR)}, to the TEAM stranger.
              </p>
              {labGrantTx && (
                <p className="mt-2 text-[15px]" role="status">
                  Grant transaction:{' '}
                  <a className="cb-mono text-claw underline" href={EXPLORER_TX(labGrantTx)} target="_blank" rel="noreferrer">{labGrantTx.slice(0, 8)}…</a>
                  {labGrantHeight ? ` · height ${labGrantHeight}` : ''}
                </p>
              )}
              {labPhase === 'waiting' && (
                <p className="mt-2 text-[15px]" role="status">
                  Grant is live on chain — waiting for the agent to see it and revoke it…
                </p>
              )}
            </li>
            <li className="rounded-[12px] border border-hairline bg-paper p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold">2. The agent revokes it</p>
                <StatusChip tone={labPhase === 'revoked' ? 'kept' : labPhase === 'waiting' ? 'hold' : 'muted'}>
                  {labPhase === 'revoked' ? 'Done' : labPhase === 'waiting' ? 'Waiting…' : 'Next'}
                </StatusChip>
              </div>
              {labPhase === 'revoked' && labRevokeTx && (
                <div role="status">
                  <p className="mt-1 text-[15px] font-bold text-kept">Revoked.</p>
                  {labReason && <p className="mt-1 text-[15px] text-inksoft">{labReason}</p>}
                  <p className="mt-2 text-[15px]">
                    Revoke transaction:{' '}
                    <a className="cb-mono text-claw underline" href={EXPLORER_TX(labRevokeTx)} target="_blank" rel="noreferrer">{labRevokeTx.slice(0, 8)}…</a>
                    {labRevokeHeight ? ` · height ${labRevokeHeight}` : ''}
                  </p>
                  {labRevokeMemo && (
                    <p className="cb-mono mt-1 text-[13px] text-inksoft">memo: {labRevokeMemo} — the decision-log hash, anchored on chain.</p>
                  )}
                </div>
              )}
              {labPhase === 'not-revoked' && (
                <p className="mt-1 text-[15px]" role="status">
                  {labGrantTx
                    ? 'No revoke happened within 2 minutes, or the agent’s revoke transaction was not found in the last 250 agent transactions. The test grant may still be live — check your live grants in the Install the agent tab and remove it from QoreX if the agent is not watching this address.'
                    : 'The test grant never appeared in the live list. It may still be propagating — re-check your live grants in the Install the agent tab.'}
                </p>
              )}
              {labPhase !== 'revoked' && labPhase !== 'not-revoked' && (
                <p className="mt-1 text-[14px] text-inksoft">Waiting for step 1.</p>
              )}
            </li>
            <li className="rounded-[12px] border border-hairline bg-paper p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold">3. The stranger tries to use it — and the chain refuses the spend</p>
                <StatusChip tone={labSpendResult?.refused ? 'kept' : 'muted'}>
                  {labSpendResult?.refused ? 'Done' : 'Next'}
                </StatusChip>
              </div>
              <p className="mt-1 text-[14px] text-inksoft">
                The team — playing the stranger — spends 0.01 QOR under the (now revoked) grant from the
                stranger key. Paste that attempt&rsquo;s transaction hash — this page only reads
                the chain&rsquo;s verdict, which must be &ldquo;authorization not found&rdquo;.
              </p>
              <div className="mt-3 flex flex-wrap gap-3">
                <label className="sr-only" htmlFor="lab-spend-tx">Refusal transaction hash</label>
                <input
                  id="lab-spend-tx"
                  value={labSpendTx}
                  onChange={(e) => setLabSpendTx(e.target.value)}
                  placeholder="Refusal tx hash (TEAM attempt)"
                  className="cb-mono min-h-[48px] min-w-[280px] flex-1 rounded-[12px] border border-hairline bg-surface px-4 text-[15px]"
                  autoComplete="off"
                  data-testid="lab-spend-tx"
                />
                <button
                  type="button"
                  className="cb-btn cb-btn--primary"
                  data-testid="lab-verify-refusal"
                  disabled={labSpendBusy}
                  onClick={() => void runLabSpendVerify()}
                >
                  {labSpendBusy ? 'Reading…' : 'Verify the refusal'}
                </button>
              </div>
              {labSpendError && (
                <p className="mt-3 rounded-[12px] border border-claw bg-[#fbeae8] p-3 text-[15px]" role="alert" data-testid="lab-spend-error">
                  {labSpendError}
                </p>
              )}
              {labSpendResult && labSpendResult.refused && (
                <p className="mt-3 rounded-[12px] border border-kept bg-[#e7f2ea] p-3 text-[15px]" role="status" data-testid="lab-spend-refused">
                  Refused on chain — code {labSpendResult.code}, height {labSpendResult.height}: “authorization not found”.
                  The revoked grant cannot be used — this refusal is bound to this lab grant (owner → TEAM stranger, MsgSend, within the lab limit).
                </p>
              )}
              {labSpendResult && !labSpendResult.refused && (
                <p className="mt-3 text-[15px]" role="status">
                  That transaction returned code {labSpendResult.code} — not the expected refusal
                  {labSpendResult.mismatch ? ` (${labSpendResult.mismatch})` : ''}.
                </p>
              )}
            </li>
          </ol>
          {labError && (
            <p className="mt-4 rounded-[12px] border border-claw bg-[#fbeae8] p-4 text-[15px]" role="alert" data-testid="lab-error">
              {labError}
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-3">
            {wallet.state !== 'connected' ? (
              <button type="button" className="cb-btn cb-btn--primary" data-testid="lab-connect-wallet" onClick={() => void runConnect()}>
                Connect QoreX to run the lab
              </button>
            ) : (
              <button
                type="button"
                className="cb-btn cb-btn--primary"
                data-testid="lab-create-grant"
                disabled={labBusy || labPhase === 'waiting'}
                onClick={() => void runLab()}
              >
                {labBusy ? 'Waiting for QoreX…' : labPhase === 'waiting' ? 'Waiting for the agent…' : 'Create a risky test grant'}
              </button>
            )}
          </div>
        </section>
          </div>
        )}

        {activeTab === 'grants' && (
          <div role="tabpanel" id="panel-grants" aria-labelledby="tab-grants" data-testid="panel-grants">
        {/* Grants lookup + walkthrough + decisions: check any address, then
            see how the rules read two real probe-run grants. */}
        <section className="mt-10" aria-label="Grants">
          <h2 className="text-[24px] font-black">Grants</h2>
          <p className="mt-1 text-inksoft">
            Paste a <strong>public address</strong> (never a key or mnemonic) to read that account’s
            live authz grants from the chain.
          </p>
          <form
            className="mt-4 flex flex-wrap gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void runLookup();
            }}
          >
            <label className="sr-only" htmlFor="granter">Granter address</label>
            <input
              id="granter"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="qor1… (public address only)"
              className="cb-mono min-h-[48px] min-w-[280px] flex-1 rounded-[12px] border border-hairline bg-surface px-4 text-[15px]"
              autoComplete="off"
              data-testid="granter-input"
            />
            <button type="submit" className="cb-btn cb-btn--primary" disabled={lookup.state === 'loading'} data-testid="lookup-grants">
              {lookup.state === 'loading' ? 'Reading…' : 'Read live grants'}
            </button>
            <button
              type="button"
              className="cb-btn cb-btn--ghost"
              data-testid="sample-address"
              onClick={() => {
                setAddress('qor1f5yzt3au8nkgmswey6cszhfyre573duqy60x2m');
              }}
            >
              Use a real testnet address
            </button>
          </form>
          <div className="mt-2 text-[13px] text-inksoft">
            <FactRow
              label="Sample address"
              value={<><span className="cb-mono">qor1f5yzt…60x2m</span> — poster of real testnet transaction <span className="cb-mono">60F48A26…</span>; it shows the live lookup path working against the chain, even when that account holds no grants.</>}
              status={<Tag kind="RECORDED" title="Address taken from a real transaction in public/snapshot.json" />}
            />
          </div>
          {lookup.state === 'error' && (
            <p className="mt-4 rounded-[12px] border border-claw bg-[#fbeae8] p-4 text-[15px]" role="alert">
              Live lookup failed: {lookup.error}. The chain API may be unreachable from this browser
              (it sends no CORS headers). The walkthrough below still shows how a grant list reads.
            </p>
          )}
          {lookup.state === 'done' && (
            <div className="mt-4" data-testid="live-grants">
              {lookup.grants.length === 0 ? (
                <div className="rounded-[12px] border border-hairline bg-surface p-4" role="status">
                  <FactRow
                    label="Live grants"
                    value="No authz grants found for this address. That is a clean result — nothing to revoke."
                    status={<Tag kind="LIVE" title="Read from the chain on this visit, through /api/qore" />}
                  />
                </div>
              ) : (
                <>
                  <div className="rounded-[12px] border border-hairline bg-surface p-4" role="status" data-testid="grants-summary">
                    <FactRow
                      label="Live grants"
                      value={`${lookup.grants.length} live grant${lookup.grants.length === 1 ? '' : 's'} found — each is active until revoked or expired.`}
                      status={<Tag kind="LIVE" title="Read from the chain on this visit, through /api/qore" />}
                      detail="A revoked grant disappears from this list. Each grant below carries the rules engine’s verdict — the agent’s own install grant reads Keep (pre-allow-listed), every other unknown grantee reads Revoke."
                    />
                  </div>
                  <ul className="mt-3 space-y-3">
                    {lookup.grants.map((g, i) => (
                      <li key={i} className="rounded-[12px] border border-hairline bg-surface p-4">
                        <div className="text-[15px]">
                          <FactRow label="Grantee" value={g.grantee} mono />
                          <FactRow label="Type" value={g.authorizationType} mono />
                          {g.msgTypeUrl && <FactRow label="Msg" value={g.msgTypeUrl} mono />}
                          {g.spendLimitText && <FactRow label="Limit" value={g.spendLimitText} />}
                          {g.expiration && <FactRow label="Expires" value={g.expiration} mono />}
                        </div>
                        <GrantVerdictLine outcome={decideGrant(grantRowToInput(g, 'authz'), DEFAULT_POLICY)} />
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}

          <div className="mt-8 grid gap-6 lg:grid-cols-2">
            <div aria-label="Walkthrough" className="min-w-0">
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-[18px] font-bold">Walkthrough: two grants</h3>
                <span className="w-[144px] shrink-0 pt-1 text-right"><Tag kind="RECORDED" title="Real grants from the probe run, 29 Nov 2026 (heights 10940996–10940998); each status is computed by the rules engine, not typed in" /></span>
              </div>
              <p className="mt-1 text-[14px] text-inksoft">
                The good grantee is on the owner's allow-list; the unknown one is not. One rule,
                applied the same way here and in Decisions.
              </p>
              <ul className="mt-3 space-y-3">
                {SAMPLE_GRANTS.map((g) => {
                  const outcome = decideGrant(g, WALKTHROUGH_POLICY);
                  return (
                    <li key={g.grantee} className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-hairline bg-surface p-4">
                      <div>
                        <p className="cb-mono text-[15px] font-bold" title={g.grantee}>{truncAddr(g.grantee)}</p>
                        <p className="cb-mono text-[14px] text-inksoft">SendAuthorization · MsgSend · limit {g.limit}</p>
                        <p className="mt-1 text-[13px] text-inksoft">
                          Grant tx{' '}
                          <a className="cb-mono text-claw underline" href={EXPLORER_TX(g.grantTx)} target="_blank" rel="noreferrer">
                            {g.grantTx.slice(0, 8)}…
                          </a>{' '}
                          · height {g.grantHeight}
                        </p>
                      </div>
                      <span className={`rounded-full px-3 py-1 text-[13px] font-bold ${outcome.decision === 'keep' ? 'bg-[#e7f2ea] text-kept' : 'bg-[#fbeae8] text-claw'}`}>
                        {outcome.decision === 'keep' ? 'Kept' : 'Revoked'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div aria-label="Decisions" className="min-w-0">
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-[18px] font-bold">Decisions</h3>
                <span className="w-[144px] shrink-0 pt-1 text-right"><Tag kind="RECORDED" title="Decisions computed by the rules engine in src/lib/rules.ts from the real probe-run grants" /></span>
              </div>
              <p className="mt-1 text-[14px] text-inksoft">Rules run first; the plain-English summary is written for you.</p>
              <ul className="mt-3 space-y-3">
                {SAMPLE_GRANTS.map((g) => {
                  const outcome = decideGrant(g, WALKTHROUGH_POLICY);
                  return (
                    <li key={g.grantee} className="rounded-[12px] border border-hairline bg-surface p-4">
                      <p className="font-bold">{outcome.decision === 'revoke' ? 'Revoke' : 'Keep'} — <span className="cb-mono text-[15px]" title={g.grantee}>{truncAddr(g.grantee)}</span></p>
                      <div className="mt-1 text-inksoft">
                        <FactRow label="Why" value={<span className="break-words">{explainDecision(g, outcome)}</span>} />
                        {outcome.hits.length > 0 && (
                          <FactRow label="rules hit" value={outcome.hits.map((h) => h.rule).join(', ')} mono />
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </section>
          </div>
        )}

        {activeTab === 'proof-log' && (
          <div role="tabpanel" id="panel-proof-log" aria-labelledby="tab-proof-log" data-testid="panel-proof-log">
        {/* Log */}
        <section className="mt-10" aria-label="Decision log">
          <h2 className="text-[24px] font-black">Decision log</h2>
          <div className="mt-1 flex items-start justify-between gap-3">
            <p className="text-inksoft">Every decision is hashed and logged.</p>
            <span className="w-[144px] shrink-0 text-right"><Tag kind="RECORDED" title="Sample entry in public/snapshot.json" /></span>
          </div>
          <div className="mt-4 overflow-x-auto rounded-[16px] bg-dark p-5 text-white" data-dark>
            <p className="cb-mono whitespace-pre text-[13px] leading-relaxed">{`decision: revoke
granter:  qore1owner
grantee:  qore1unknown
msg_type:  /cosmos.authz.v1beta1.MsgRevoke
rule:      unknown-grantee
captured:  2026-11-29
sha256:    79aeaae323e7e488732979986ac2a14500f511269f6818a4ef2fd7d7b5505935`}</p>
            <a className="cb-mono mt-3 inline-block min-h-[44px] py-2 text-[13px] text-white underline" href={EXPLORER_TX(SNAPSHOT.recent_txs[0].hash)} target="_blank" rel="noreferrer">
              Latest chain record: {SNAPSHOT.recent_txs[0].hash.slice(0, 24)}… (height {SNAPSHOT.recent_txs[0].height})
            </a>
          </div>
          <p className="mt-3 text-[14px] text-inksoft">
            Recompute it: minify the six fields above, in this order, and SHA-256 them — the
            landing page’s CLI receipt shows the exact command.
          </p>
          {/* DecisionLog contract — read live on this visit (T-2). */}
          <div className="mt-6 rounded-[16px] border border-hairline bg-surface p-5" data-testid="decision-log-contract">
            <div className="text-[15px]">
              <FactRow
                label="DecisionLog contract"
                value={
                  <a className="cb-mono text-claw underline" href={EXPLORER_ADDRESS(DECISION_LOG_ADDRESS)} target="_blank" rel="noreferrer" title={DECISION_LOG_ADDRESS}>
                    {DECISION_LOG_ADDRESS}
                  </a>
                }
                status={
                  <Tag
                    kind={anchors && anchors.every((a) => a.source === 'live') ? 'LIVE' : 'RECORDED'}
                    title={
                      anchors && anchors.every((a) => a.source === 'live')
                        ? `anchored() + anchoredBy() + anchorStatus() + reputation() + agentNonce() read live via eth_call on this visit, plus the live tail from DecisionAnchored events (eth_getLogs)${anchors[0]?.fetchedAt ? `, as of ${formatClockSeconds(anchors[0].fetchedAt)}` : ''}`
                        : 'Recorded 30 Nov 2026 (contracts/deployment-v2.json) — the live eth_call did not land on this visit'
                    }
                  />
                }
              />
              <FactRow
                label="Deployed"
                value={
                  <>
                    block {DECISION_LOG_DEPLOY_BLOCK} ·{' '}
                    <a className="cb-mono text-claw underline" href={EXPLORER_TX(DECISION_LOG_DEPLOY_TX)} target="_blank" rel="noreferrer" title={DECISION_LOG_DEPLOY_TX}>
                      {DECISION_LOG_DEPLOY_TX.slice(0, 10)}…
                    </a>
                  </>
                }
              />
              <FactRow label="Chain" value="qorechain-diana · EVM chain 9800 · DecisionLogV2 · 16,492 bytes, byte-identical to the audited source" />
              <FactRow
                label="Agent reputation"
                value={
                  <>
                    {anchors?.[0]?.reputationLive ?? DECISION_LOG_REPUTATION_RECORDED} (started at 100 · −10 per
                    upheld challenge, +1 per settle)
                  </>
                }
              />
              <FactRow
                label="Anchors on chain"
                value={
                  liveAnchorTotal != null
                    ? `${liveAnchorTotal} (agentNonce, read live on this visit)`
                    : `${DECISION_LOG_ANCHORS_RECORDED_COUNT} recorded (the live agentNonce read did not land on this visit)`
                }
              />
            </div>
            <ul className="mt-3 grid gap-3 md:grid-cols-3">
              {(anchors ?? []).map((a) => (
                <li key={a.label} className="rounded-[12px] border border-hairline bg-paper p-4" data-testid={`decision-log-anchor-${a.label}`}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold">{a.label}</p>
                    <Tag
                      kind={a.source === 'live' ? 'LIVE' : 'RECORDED'}
                      title={
                        a.source === 'live'
                          ? a.liveDiscovered
                            ? `Discovered live from DecisionAnchored events on this visit (label derived from the event nonce) — anchored() read live${a.fetchedAt ? `, as of ${formatClockSeconds(a.fetchedAt)}` : ''}`
                            : `anchored() read live on this visit${a.fetchedAt ? `, as of ${formatClockSeconds(a.fetchedAt)}` : ''}`
                          : 'Recorded 29 Nov 2026 — the live eth_call did not land on this visit'
                      }
                    />
                  </div>
                  <p className="cb-mono mt-2 break-all text-[13px]" title={a.hash}>
                    {a.hash.slice(0, 10)}…{a.hash.slice(-6)}
                  </p>
                  <p className="mt-1 text-[14px]">anchored(): <span className="cb-mono">{a.anchored ? 'true' : 'false'}</span></p>
                  <p className="mt-1 text-[14px]">
                    status: <span className="cb-mono">{a.statusLabel}</span> · rep{' '}
                    <span className="cb-mono">{a.reputationLive}</span>
                  </p>
                  <p className="mt-1 text-[14px] text-inksoft">
                    challengeable until block <span className="cb-mono">{a.challengeDeadlineLive}</span>
                  </p>
                  <p className="cb-mono mt-1 break-all text-[13px] text-inksoft" title={a.anchoredByLive}>{a.anchoredByLive}</p>
                  <p className="mt-1 text-[14px]">
                    <a className="cb-mono text-claw underline" href={EXPLORER_TX(a.anchorTx)} target="_blank" rel="noreferrer" title={a.anchorTx}>
                      {a.anchorTx.slice(0, 10)}…
                    </a>{' '}
                    (block {a.anchorBlock})
                  </p>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[14px] text-inksoft">
              anchor-1 was challenged by owner veto and anchor-3 by self-contradiction (reputation
              100 → 80); anchor-2 settled unchallenged (+1 → 81); watcher-v2 is the first anchor
              the watcher submitted itself through the v2 path (nonce 3, 30 Nov 2026). The six v1
              anchors remain valid history on the v1 contract. The list shows the recorded
              anchors plus the most recent anchors discovered live from DecisionAnchored events
              on this visit; the watcher anchors a heartbeat every ~1200 blocks, so the live
              total above keeps growing past the recorded rows — the count is live, the recorded
              rows are a snapshot.
            </p>
          </div>
          <p className="mt-3 text-[14px] text-inksoft">
            First real revoke on testnet (probe run, 29 Nov 2026):{' '}
            <a className="cb-mono text-claw underline" href={EXPLORER_TX('ED4B77B7F454607BB8C2C9E256F85CCE8A115A239A874165C49E9C44F4B016BE')} target="_blank" rel="noreferrer">
              P0.1 ED4B77B7…
            </a>{' '}
            (height 10941003) — the grant is gone, 1 → 0. Probe D passed 29 Nov 2026
            (grant <a className="cb-mono text-claw underline" href={EXPLORER_TX(PROBE_D_GRANT_TX)} target="_blank" rel="noreferrer">{PROBE_D_GRANT_TX.slice(0, 8)}…</a>
            {' '}· revoke <a className="cb-mono text-claw underline" href={EXPLORER_TX(PROBE_D_REVOKE_TX)} target="_blank" rel="noreferrer">{PROBE_D_REVOKE_TX.slice(0, 8)}…</a>)
            — and since W-1 the watcher submits feegrant revokes itself: it revoked a stranger’s 10-QOR
            allowance live (<a className="cb-mono text-claw underline" href={EXPLORER_TX('C184A33EA70867B828DCD3856261FF56D6EF2D74AF25E8F92599F06DF24130CB')} target="_blank" rel="noreferrer">C184A33E…</a> height 10986637, code 0).
          </p>
        </section>
          </div>
        )}
      </main>

      {/* Pause-agent confirm sheet */}
      {pauseOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:items-center"
          onClick={() => setPauseOpen(false)}
          role="presentation"
        >
          <div
            ref={sheetRef}
            className="w-full max-w-[560px] rounded-t-[20px] bg-surface p-6 sm:rounded-[20px]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pause-title"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={onSheetKeyDown}
          >
            <h2 id="pause-title" className="text-[22px] font-black">Pause the agent?</h2>
            <div className="mt-2 text-[15px]">
              <FactRow label="Signed" value="Owner-signed in QoreX — never in this browser tab" />
              <FactRow label="Keys" value="No key or mnemonic is entered here" />
            </div>
            <div className="mt-4 text-[15px]">
              <FactRow label="Action" value="MsgRevoke (agent grant)" mono />
              <FactRow label="Agent authority" value="GenericAuthorization(MsgRevoke)" mono />
              <FactRow label="Effect" value="Agent stops revoking" />
              <FactRow label="Your funds" value="Untouched — the agent can never spend" />
            </div>
            <details className="mt-4 rounded-[12px] border border-hairline p-3">
              <summary className="cursor-pointer font-semibold">Exact message (raw)</summary>
              <pre className="cb-mono mt-2 whitespace-pre-wrap text-[13px]">{`MsgRevoke {
  granter: <your address>
  grantee: <agent address>
  msg_type_url: "/cosmos.authz.v1beta1.MsgRevoke"
}`}</pre>
            </details>
            <div className="mt-4">
              <label className="font-semibold" htmlFor="pause-agent-address">Agent’s public address</label>
              <input
                id="pause-agent-address"
                value={agentAddress}
                onChange={(e) => setAgentAddress(e.target.value)}
                placeholder="qor1… (public address only)"
                className="cb-mono mt-2 min-h-[48px] w-full rounded-[12px] border border-hairline bg-surface px-4 text-[15px]"
                autoComplete="off"
                data-testid="pause-agent-address"
              />
              <p className="mt-1 text-[13px] text-inksoft">
                The address you granted the agent&rsquo;s authority to. The pause revokes that
                grant and nothing else.
              </p>
            </div>
            {pauseError && (
              <p className="mt-4 rounded-[12px] border border-claw bg-[#fbeae8] p-4 text-[15px]" role="alert" data-testid="pause-error">
                {pauseError}
              </p>
            )}
            {wallet.state !== 'connected' && (
              <p className="mt-4 rounded-[12px] border border-hairline bg-paper p-4 text-[15px]" role="status">
                QoreX is not connected — connect it from the Install the agent tab to sign the pause.
              </p>
            )}
            <div className="mt-6 flex flex-wrap gap-3">
              {wallet.state !== 'connected' ? (
                <button
                  ref={confirmRef}
                  type="button"
                  className="cb-btn cb-btn--primary"
                  data-testid="pause-connect-wallet"
                  onClick={() => {
                    setPauseOpen(false);
                    void runConnect();
                  }}
                >
                  Connect QoreX to pause
                </button>
              ) : (
                <button
                  ref={confirmRef}
                  type="button"
                  className="cb-btn cb-btn--primary"
                  data-testid="confirm-pause"
                  disabled={pauseBusy}
                  onClick={() => void runPause()}
                >
                  {pauseBusy ? 'Waiting for QoreX…' : 'Sign the pause in QoreX'}
                </button>
              )}
              <button type="button" className="cb-btn cb-btn--ghost" onClick={() => setPauseOpen(false)}>
                Cancel
              </button>
            </div>
            <p className="mt-3 text-[13px] text-inksoft">
              After QoreX broadcasts, this page re-reads your live grants to verify the
              agent&rsquo;s grant is gone.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
