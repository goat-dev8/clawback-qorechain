import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { EXPLORER_TX, SNAPSHOT, fetchConnectedGrants, fetchGrants, fetchLiveStats, fetchTxByHash, findAgentRevokeTx, formatUqor, formatCaptured, formatClockSeconds, getLiveFetchedAt, grantRowToInput, verifySpendRefusal, type AiStats, type AuthzGrantRow, type ConnectedGrants, type FeegrantRow } from '../lib/data';
import { decideGrant, explainDecision, DEFAULT_POLICY, type GrantInput, type OwnerPolicy, type RuleOutcome } from '../lib/rules';
import { AGENT_ADDRESS, AGENT_GRANT_MSG, AGENT_PROOF_HEIGHT, AGENT_PROOF_TX, INSTALL_EXPIRY_DAYS, LAB_GRANT_LIMIT_UQOR, LAB_STRANGER_ADDRESS } from '../lib/agent';
import { InstallError, requestInstallInQorex, requestLabGrantInQorex, verifyAgentGrantLive } from '../lib/install';
import { clearReconnectPreference, collectEip6963Providers, connectWallet, getNativeLane, pickWalletSource, refreshNativeAddress, silentReconnect, WalletError, type QorexWindow, type WalletConnection, type WalletSource } from '../lib/wallet';
import { PauseError, requestPauseInQorex } from '../lib/pause';
import { clearStoredIdentity, decryptMnemonic, deriveAddresses, encryptMnemonic, generateReadOnlyIdentity, hasStoredIdentity, loadStoredIdentity, MIN_PASSWORD_LENGTH, parseIdentityBackupFile, saveEncryptedIdentity, type ReadOnlyIdentity } from '../lib/browserWallet';
import { Count, Tag } from '../components/primitives';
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
      <p className="mt-2 text-[15px]">
        <strong>Verdict: Keep — the agent’s own install grant</strong>
        <span className="text-inksoft"> — pre-allow-listed so the agent can keep revoking for you; use Pause to remove it deliberately. Rules hit: agent-own-grant.</span>
      </p>
    );
  }
  return (
    <p className="mt-2 text-[15px]">
      <strong>Verdict: {outcome.decision === 'keep' ? 'Keep' : 'Revoke'}</strong>
      {outcome.hits.length > 0 && <span className="text-inksoft"> — rules hit: {outcome.hits.map((h) => h.rule).join(', ')}</span>}
    </p>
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
      <p className="mt-2 text-[14px] text-inksoft">
        {data.authz.length} live authz grant{data.authz.length === 1 ? '' : 's'} ·{' '}
        {data.feegrants.length} live feegrant{data.feegrants.length === 1 ? '' : 's'}.
        Each verdict is computed by the rules engine from the live grant. The
        agent’s own install grant — the GenericAuthorization for MsgRevoke you
        gave it so it can revoke for you — is pre-allow-listed and always reads
        Keep while it is live: revoking it would stop the agent, so Pause is
        the deliberate way to remove it. Every other grantee reads as unknown
        until you list it, because no allow-list is set on this page. The agent
        only proposes revokes for authz grants; feegrants are shown read-only,
        on hold until probe D passes. The agent never signs from this page.
      </p>
      <ul className="mt-3 space-y-3">
        {data.authz.map((g: AuthzGrantRow, i: number) => {
          const outcome = decideGrant(grantRowToInput(g, 'authz'), DEFAULT_POLICY);
          return (
            <li key={`a-${i}`} className="rounded-[12px] border border-hairline bg-surface p-4">
              <p className="cb-mono text-[14px]"><strong>authz · grantee:</strong> {g.grantee}</p>
              <p className="cb-mono text-[14px]"><strong>type:</strong> {g.authorizationType}</p>
              {g.msgTypeUrl && <p className="cb-mono text-[14px]"><strong>msg:</strong> {g.msgTypeUrl}</p>}
              {g.spendLimitText && <p className="cb-mono text-[14px]"><strong>limit:</strong> {g.spendLimitText}</p>}
              {g.expiration && <p className="cb-mono text-[14px]"><strong>expires:</strong> {g.expiration}</p>}
              <GrantVerdictLine outcome={outcome} />
            </li>
          );
        })}
        {data.feegrants.map((g: FeegrantRow, i: number) => {
          // Feegrants are SUSPENDED pending probe D: no verdict is
          // computed, no revoke is proposed — read-only, on hold.
          return (
            <li key={`f-${i}`} className="rounded-[12px] border border-hairline bg-surface p-4">
              <p className="cb-mono text-[14px]"><strong>feegrant · grantee:</strong> {g.grantee}</p>
              <p className="cb-mono text-[14px]"><strong>type:</strong> {g.authorizationType}</p>
              {g.spendLimitText && <p className="cb-mono text-[14px]"><strong>limit:</strong> {g.spendLimitText}</p>}
              {g.expiration && <p className="cb-mono text-[14px]"><strong>expires:</strong> {g.expiration}</p>}
              <p className="mt-2 text-[15px]"><strong>Verdict: On hold</strong><span className="text-inksoft"> — feegrant revokes are suspended until probe D passes; shown read-only, never revoked by Clawback.</span></p>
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
  // QoreX MsgGrant from the page, grant on chain, expiring 2026-12-06T09:21:16.476Z).
  const [installAgent, setInstallAgent] = useState(AGENT_ADDRESS);
  const [installed, setInstalled] = useState(false);
  const [installTx, setInstallTx] = useState<string | null>(null);
  const [installShield, setInstallShield] = useState<string | undefined>(undefined);
  const [installVerified, setInstallVerified] = useState<boolean | null>(null);
  const [installExpiry, setInstallExpiry] = useState<string | undefined>(undefined);
  const [installError, setInstallError] = useState<string | null>(null);
  const [installBusy, setInstallBusy] = useState(false);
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
  const [labSpendResult, setLabSpendResult] = useState<{ refused: boolean; code: number; height: number; rawLog: string } | null>(null);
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
      setPauseError('Connect QoreX first — pausing is signed in your own wallet, never in this browser tab.');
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
      const res = await requestPauseInQorex(native, owner, agent);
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
    } catch (e) {
      setPauseError(
        e instanceof PauseError ? e.message : e instanceof Error ? e.message : 'Pausing failed.',
      );
    } finally {
      setPauseBusy(false);
    }
  };

  /** Install ("Protect me"), owner-signed in QoreX: grant the agent
   * GenericAuthorization(MsgRevoke) only, 7-day expiry — then verify
   * live that the grant is on chain. VERIFIED LIVE 29 Nov 2026 (probe C
   * passed): MsgGrant from a page via QoreX was signed in the browser
   * and the grant read back on chain (expiring 2026-12-06T09:21:16.476Z),
   * so a refusal is a human message and the dashboard keeps working. */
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
    try {
      const native = getNativeLane(window as unknown as QorexWindow);
      const res = await requestInstallInQorex(native, owner, agent);
      setInstallTx(res.txHash);
      setInstallShield(res.shield);
      try {
        const v = await verifyAgentGrantLive(owner, agent);
        setInstallVerified(v.installed);
        setInstallExpiry(v.expiration);
        setInstalled(v.installed);
      } catch {
        setInstallVerified(null);
      }
    } catch (e) {
      setInstallError(
        e instanceof InstallError ? e.message : e instanceof Error ? e.message : 'Installing failed.',
      );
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
   * its tx hash here; this page only reads the chain's verdict. */
  const runLabSpendVerify = async () => {
    const hash = labSpendTx.trim();
    if (!hash) {
      setLabSpendError('Paste the refusal transaction hash (the TEAM spend attempt).');
      return;
    }
    setLabSpendBusy(true);
    setLabSpendError(null);
    setLabSpendResult(null);
    try {
      const out = await verifySpendRefusal(hash);
      setLabSpendResult(out);
      if (!out.refused) {
        setLabSpendError('That transaction was not refused with “authorization not found”. Check the hash — a successful spend means the grant is still live.');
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
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-[clamp(34px,5vw,56px)] font-black leading-[1.02] tracking-tight">Your grants, watched.</h1>
            {/* Agent status, visible at first glance — the one state that
                matters before anything else on this page. */}
            <p className="mt-3 flex items-center gap-2 text-[15px] font-semibold" role="status" data-testid="agent-status">
              <span className={`inline-block h-2.5 w-2.5 rounded-full ${paused ? 'bg-claw' : 'bg-kept'}`} aria-hidden />
              Agent status: {paused ? 'Paused' : 'Watching'}
            </p>
            <p className="mt-3 max-w-[620px] text-[17px] text-inksoft">
              The agent watches grants where you are the granter and revokes the ones that break
              your rules. It holds one authorisation only — revoke — and it can never spend.
            </p>
            <p className="mt-3 max-w-[620px] text-[14px] text-inksoft">
              Scope: revokes authz grants only. Feegrant revokes are suspended until probe D
              passes. It cannot close EVM windows or remove EIP-7702 delegations — those need
              your own signature.{' '}
              <a href="#install-agent" className="text-claw underline">Protect me — install the agent</a>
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

        {/* Wallet: connect QoreX, read YOUR live grants from the chain. */}
        <section className="mt-10 rounded-[16px] border border-hairline bg-surface p-5" aria-label="Wallet" data-testid="wallet-section">
          <h2 className="text-[24px] font-black">Connect wallet</h2>
          <div className="mt-3 rounded-[12px] border border-hairline bg-paper p-4" data-testid="judge-fast-path">
            <h3 className="text-[17px] font-bold">One minute, start to finish</h3>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-[15px] leading-relaxed text-inksoft">
              <li>Connect QoreX — or create a read-only browser identity below.</li>
              <li>Your live grants load from the chain (authz grants and feegrants).</li>
              <li>Read the keep / revoke verdicts, computed by the rules engine (feegrants are shown read-only, on hold).</li>
            </ol>
            <p className="mt-2 text-[14px] text-inksoft">
              No wallet is needed for the product itself: the watcher and the signed log below
              work without one. Connecting only reads your own live grants.
            </p>
          </div>
          <p className="mt-4 text-inksoft">
            Connect QoreX to read the live grants of the address you connected — authz grants
            and feegrants, straight from the chain through the same proxy the watcher uses.
            Connecting shares only your public address. Signing happens only when you press
            Protect me or run the live lab below — QoreX shows you each message first.
          </p>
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
              <dl className="space-y-2 text-[15px]">
                <div className="flex flex-wrap justify-between gap-4 border-b border-hairline pb-2"><dt className="font-semibold">Wallet</dt><dd>{wallet.connection.walletName} · {SOURCE_LABEL[wallet.connection.source]}</dd></div>
                {wallet.connection.evmAddress && (
                  <div className="flex flex-wrap justify-between gap-4 border-b border-hairline pb-2"><dt className="font-semibold">EVM address</dt><dd className="cb-mono break-all text-right" title={wallet.connection.evmAddress}>{wallet.connection.evmAddress}</dd></div>
                )}
                {wallet.connection.nativeAddress && (
                  <div className="flex flex-wrap justify-between gap-4 border-b border-hairline pb-2"><dt className="font-semibold">Native address</dt><dd className="cb-mono break-all text-right" title={wallet.connection.nativeAddress}>{wallet.connection.nativeAddress}</dd></div>
                )}
                {!wallet.connection.nativeAddress && (
                  <div className="flex flex-wrap justify-between gap-4 border-b border-hairline pb-2"><dt className="font-semibold">Native address</dt><dd className="text-right text-inksoft">Not shared by this account — live grants below need a qor1… address, so use the manual lookup further down.</dd></div>
                )}
                <div className="flex flex-wrap justify-between gap-4 border-b border-hairline pb-2"><dt className="font-semibold">Chain</dt><dd className="text-right">{wallet.connection.chainLabel}{wallet.connection.chainOk ? '' : ' — switch to Diana testnet in QoreX; this page cannot switch it for you.'}</dd></div>
              </dl>
              <button type="button" className="cb-btn cb-btn--ghost mt-4" data-testid="disconnect-wallet" onClick={runDisconnect}>
                Disconnect
              </button>
              <p className="mt-3 text-[13px] text-inksoft">
                Disconnect clears this page only. To stop this site seeing your address, remove it
                under QoreX → Connected sites.
              </p>

              {/* Live grants for the connected address. */}
              <div className="mt-6" data-testid="connected-grants">
                <h3 className="text-[18px] font-bold">Your live grants <Tag kind="LIVE" title="Read from the chain on this visit, through /api/qore" /></h3>
                {connectedGrants.state === 'loading' && <p className="mt-2 text-inksoft" role="status">Reading live grants…</p>}
                {connectedGrants.state === 'error' && (
                  <p className="mt-2 rounded-[12px] border border-claw bg-[#fbeae8] p-4 text-[15px]" role="alert">
                    Live grants lookup failed: {connectedGrants.error}. The chain API may be
                    unreachable from this browser. The manual lookup below uses the same path.
                  </p>
                )}
                {connectedGrants.state === 'done' && connectedGrants.data && (
                  <GrantsVerdictList data={connectedGrants.data} />
                )}
              </div>
            </div>
          )}

          {/* Install ("Protect me"): grant the agent revoke-only authority, via QoreX (Pattern B). */}
          <div id="install-agent" className="mt-6 scroll-mt-6 rounded-[12px] border border-hairline bg-paper p-4" data-testid="install-agent">
            <h3 className="text-[17px] font-bold">Protect me — install the agent</h3>
            <p className="mt-2 rounded-[12px] border border-hairline bg-surface p-3 text-[14px] font-semibold" role="status" data-testid="install-live-verified">
              LIVE — Verified 29 Nov 2026: the install works from this page. QoreX signed a
              MsgGrant in the browser and the agent&rsquo;s grant is on chain —{' '}
              <span className="cb-mono">GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke)</span>,
              expiring 2026-12-06T09:21:16.476Z (read live from the authz grants endpoint; the
              agent&rsquo;s MsgRevokeAllowance grant expires 2026-12-06T03:03:36Z). The
              dashboard&rsquo;s verdicts are checked against live grant data, and a fresh
              install is verified the same way right after you sign it. If QoreX refuses, nothing
              changes and the rest of this dashboard keeps working.
            </p>
            <p className="mt-3 text-[15px] leading-relaxed text-inksoft">
              One grant, and nothing else: a{' '}
              <span className="cb-mono">GenericAuthorization</span> for{' '}
              <span className="cb-mono">/cosmos.authz.v1beta1.MsgRevoke</span> to the agent
              below, expiring in {INSTALL_EXPIRY_DAYS} days. The agent then submits{' '}
              <span className="cb-mono">MsgExec{'{MsgRevoke}'}</span> itself, hybrid-signed by
              its own key — and it can never spend. QoreX refuses a{' '}
              <span className="cb-mono">MsgGrant</span> of <span className="cb-mono">MsgGrant</span> or{' '}
              <span className="cb-mono">MsgExec</span> from any website, because such a grant would
              let the grantee act as your account — so this page never asks for one.
            </p>
            <dl className="mt-3 space-y-2 text-[15px]">
              <div className="flex flex-wrap justify-between gap-4 border-b border-hairline pb-2"><dt className="font-semibold">Agent can</dt><dd className="text-right">Revoke authz grants only (MsgExec{'{MsgRevoke}'})</dd></div>
              <div className="flex flex-wrap justify-between gap-4 border-b border-hairline pb-2"><dt className="font-semibold">Agent cannot</dt><dd className="text-right">Spend, move tokens, grant anything, close EVM windows, or touch feegrants</dd></div>
              <div className="flex flex-wrap justify-between gap-4 border-b border-hairline pb-2"><dt className="font-semibold">Expiry</dt><dd className="text-right">{INSTALL_EXPIRY_DAYS} days — then the agent stops until you grant it again</dd></div>
              <div className="flex flex-wrap justify-between gap-4"><dt className="font-semibold">Proof the agent works</dt><dd className="text-right"><a className="cb-mono text-claw underline" href={EXPLORER_TX(AGENT_PROOF_TX)} target="_blank" rel="noreferrer">P0.1 {AGENT_PROOF_TX.slice(0, 8)}…</a> · code 0 · height {AGENT_PROOF_HEIGHT}</dd></div>
            </dl>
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
                proven on chain in P0.1. Change it only if you run your own agent under another address.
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
            {installed && !installTx && (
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
              in QoreX (the pause sheet above, prefilled with the agent’s address). No feegrant
              is granted here — feegrant grant/revoke is suspended until probe D passes.
            </p>
          </div>

          {/* Read-only browser identity: an address to read grants for, not a wallet. */}
          <div className="mt-6 rounded-[12px] border border-hairline bg-paper p-4" data-testid="browser-identity">
            <h3 className="text-[17px] font-bold">Or use a browser identity (read-only)</h3>
            <p className="mt-2 text-[15px] leading-relaxed text-inksoft">
              No QoreX yet? Create a local identity in this browser: a fresh seed phrase is
              generated here, two public addresses are derived from it (EVM and qor1…), and the
              phrase is stored encrypted with your password — never as plaintext. This identity
              only reads the live grants of its own address, exactly like pasting an address
              into the lookup below.
            </p>
            <p className="mt-2 text-[15px] leading-relaxed font-semibold">
              What it cannot do: grant, pause, revoke or send anything on chain. It is not the
              agent&rsquo;s wallet, and it cannot pause for a real owner — pausing needs the
              owner&rsquo;s hybrid signature in QoreX. No owner key or seed phrase ever enters
              this page: we never ask for yours. The same seed phrase can later be imported
              into QoreX, where it becomes a real wallet with the same addresses.
            </p>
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
                <dl className="space-y-2 text-[15px]">
                  <div className="flex flex-wrap justify-between gap-4 border-b border-hairline pb-2"><dt className="font-semibold">EVM address</dt><dd className="cb-mono break-all text-right" title={identity.addresses.evmAddress}>{identity.addresses.evmAddress}</dd></div>
                  <div className="flex flex-wrap justify-between gap-4 border-b border-hairline pb-2"><dt className="font-semibold">Native address</dt><dd className="cb-mono break-all text-right" title={identity.addresses.nativeAddress}>{identity.addresses.nativeAddress}</dd></div>
                </dl>
                <div className="mt-3 flex flex-wrap gap-3">
                  <button type="button" className="cb-btn cb-btn--ghost" data-testid="export-identity" onClick={runExportIdentity}>
                    Export encrypted backup
                  </button>
                  <button type="button" className="cb-btn cb-btn--ghost" data-testid="forget-identity" onClick={runForgetIdentity}>
                    Forget this identity
                  </button>
                </div>
                <div className="mt-4" data-testid="identity-grants">
                  <h4 className="text-[16px] font-bold">This identity&rsquo;s live grants <Tag kind="LIVE" title="Read from the chain on this visit, through /api/qore" /></h4>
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
          </div>
        </section>

        {/* Live lab: make a risky grant, watch the agent revoke it, prove the refusal. */}
        <section className="mt-10 rounded-[16px] border border-hairline bg-surface p-5" aria-label="Live lab" data-testid="live-lab">
          <h2 className="text-[24px] font-black">Live lab: make a risky grant, watch it get revoked</h2>
          <p className="mt-2 rounded-[12px] border border-hairline bg-paper p-3 text-[14px] font-semibold" role="status" data-testid="lab-live-verified">
            LIVE — the MsgGrant-from-this-page mechanism is proven: the install was verified
            live 29 Nov 2026 (QoreX MsgGrant from the page, grant on chain, expiring
            2026-12-06T09:21:16.476Z). If QoreX refuses, nothing changes.
          </p>
          <p className="mt-3 text-[15px] leading-relaxed text-inksoft">
            You grant a <strong>TEAM stranger</strong> —{' '}
            <span className="cb-mono">{LAB_STRANGER_ADDRESS}</span>, the probe run’s unknown
            grantee, held by the team — a SendAuthorization capped at{' '}
            {formatUqor(LAB_GRANT_LIMIT_UQOR)}. The watcher reads the new grant, explains why
            it is dangerous, and the agent revokes it with{' '}
            <span className="cb-mono">MsgExec{'{MsgRevoke}'}</span>. Every step shows its live
            transaction hash. Nothing here is a demo: if a step has no live hash, it says so.
          </p>
          <p className="mt-2 text-[14px] leading-relaxed text-inksoft">
            The agent must be watching your address for the revoke to happen. The demo watcher
            watches no owner by default — run{' '}
            <span className="cb-mono">clawback watch --owner &lt;your address&gt;</span> with the
            agent key (see the lab runbook in the repo, docs/LAB.md). The lab waits up to 2
            minutes; if nothing revokes the grant, it says so and the grant stays live — remove
            it yourself from QoreX (MsgRevoke) and try again once the agent is watching.
          </p>
          <ol className="mt-4 space-y-3">
            <li className="rounded-[12px] border border-hairline bg-paper p-4">
              <p className="font-bold">1. Create the risky test grant</p>
              <p className="mt-1 text-[14px] text-inksoft">
                QoreX signs a MsgGrant: SendAuthorization, limit {formatUqor(LAB_GRANT_LIMIT_UQOR)},
                to the TEAM stranger <span className="cb-mono">{LAB_STRANGER_ADDRESS.slice(0, 9)}…{LAB_STRANGER_ADDRESS.slice(-5)}</span>.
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
              <p className="font-bold">2. The agent revokes it</p>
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
                    ? 'No revoke happened within 2 minutes, or the agent’s revoke transaction was not found in the recent search. The test grant may still be live — check your live grants above and remove it from QoreX if the agent is not watching this address.'
                    : 'The test grant never appeared in the live list. It may still be propagating — re-check your live grants above.'}
                </p>
              )}
              {labPhase !== 'revoked' && labPhase !== 'not-revoked' && (
                <p className="mt-1 text-[14px] text-inksoft">Waiting for step 1.</p>
              )}
            </li>
            <li className="rounded-[12px] border border-hairline bg-paper p-4">
              <p className="font-bold">3. The stranger tries to use it — and the chain refuses <span className="rounded-full bg-[#e7f2ea] px-2 py-0.5 text-[12px] font-bold text-kept">TEAM</span></p>
              <p className="mt-1 text-[14px] text-inksoft">
                TEAM step: the team spends 0.01 QOR under the (now revoked) grant from the
                stranger key. Paste that attempt’s transaction hash here — this page only reads
                the chain’s verdict. It must be refused with “authorization not found”.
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
                  The revoked grant cannot be used.
                </p>
              )}
              {labSpendResult && !labSpendResult.refused && (
                <p className="mt-3 text-[15px]" role="status">
                  That transaction returned code {labSpendResult.code} — not the expected refusal.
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

        {/* Live strip: four chain counters, one source tag for the whole strip
            (not one per card — the repetition was clutter, not information). */}
        <section className="mt-8 grid grid-cols-2 gap-4 md:grid-cols-4" aria-label="Chain AI statistics">
          {(
            [
              { label: 'Transactions routed', value: s.txs_routed },
              { label: 'Transactions flagged', value: s.txs_flagged },
              { label: 'Transactions rejected', value: s.txs_rejected, note: '0 by design — the chain reports flags but takes no action' },
              { label: 'Contracts scored', value: s.contracts_scored, note: '0 — the chain reports none scored' },
            ] as { label: string; value: number; note?: string }[]
          ).map((c) => (
            <div key={c.label} className="rounded-[16px] border border-hairline bg-surface p-5">
              <p className="cb-num font-display text-[32px] font-black leading-none">
                <Count to={c.value} />
              </p>
              <p className="mt-2 text-[14px] font-semibold">{c.label}</p>
              {c.note && <p className="mt-1 text-[12px] leading-snug text-inksoft">{c.note}</p>}
            </div>
          ))}
        </section>
        <p className="mt-3 text-[14px] text-inksoft">
          <span className="mr-2 inline-block w-[144px] shrink-0 align-middle">
            {stats.source === 'live' ? <Tag kind="LIVE" title={`Fetched from the chain API on this visit${stats.fetchedAt ? `, live as of ${formatClockSeconds(stats.fetchedAt)}` : ''}`} /> : <Tag kind="SNAPSHOT" title={`Recorded snapshot captured ${formatCaptured(SNAPSHOT.captured)}`} />}
          </span>{' '}
          Chain-reported counters only. The chain flags transactions but takes no action on them
          (rejected is 0 by design). The flag count is not protection.
          {stats.source === 'live' && stats.fetchedAt ? ` Live as of ${formatClockSeconds(stats.fetchedAt)}.` : ''}
        </p>

        {/* Grants lookup */}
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
              placeholder="qore1… (public address only)"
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
          <p className="mt-2 text-[13px] text-inksoft">
            Sample address <span className="cb-mono">qor1f5yzt…60x2m</span> is the poster of real
            testnet transaction <span className="cb-mono">60F48A26…</span> —{' '}
            <Tag kind="RECORDED" title="Address taken from a real transaction in public/snapshot.json" />{' '}
            it shows the live lookup path working against the chain, even when that account holds no grants.
          </p>
          {lookup.state === 'error' && (
            <p className="mt-4 rounded-[12px] border border-claw bg-[#fbeae8] p-4 text-[15px]" role="alert">
              Live lookup failed: {lookup.error}. The chain API may be unreachable from this browser
              (it sends no CORS headers). The walkthrough below still shows how a grant list reads.
            </p>
          )}
          {lookup.state === 'done' && (
            <div className="mt-4" data-testid="live-grants">
              {lookup.grants.length === 0 ? (
                <p className="rounded-[12px] border border-hairline bg-surface p-4" role="status">
                  <Tag kind="LIVE" /> No authz grants found for this address. That is a clean result — nothing to revoke.
                </p>
              ) : (
                <>
                  {/* Grant state at a glance: grants present in the query
                      are live — a revoked grant disappears from the list. */}
                  <p className="rounded-[12px] border border-hairline bg-surface p-4" role="status" data-testid="grants-summary">
                    <Tag kind="LIVE" /> {lookup.grants.length} live grant{lookup.grants.length === 1 ? '' : 's'} found — each is
                    active until revoked or expired. A revoked grant disappears from this list.
                    Each grant below carries the rules engine’s verdict — the agent’s own install
                    grant reads Keep (pre-allow-listed), every other unknown grantee reads Revoke.
                  </p>
                  <ul className="mt-3 space-y-3">
                    {lookup.grants.map((g, i) => (
                      <li key={i} className="rounded-[12px] border border-hairline bg-surface p-4">
                        <p className="cb-mono text-[14px]"><strong>grantee:</strong> {g.grantee}</p>
                        <p className="cb-mono text-[14px]"><strong>type:</strong> {g.authorizationType}</p>
                        {g.msgTypeUrl && <p className="cb-mono text-[14px]"><strong>msg:</strong> {g.msgTypeUrl}</p>}
                        {g.spendLimitText && <p className="cb-mono text-[14px]"><strong>limit:</strong> {g.spendLimitText}</p>}
                        {g.expiration && <p className="cb-mono text-[14px]"><strong>expires:</strong> {g.expiration}</p>}
                        <GrantVerdictLine outcome={decideGrant(grantRowToInput(g, 'authz'), DEFAULT_POLICY)} />
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}

          <h3 className="mt-8 text-[18px] font-bold">
            Walkthrough: two grants <Tag kind="RECORDED" title="Real grants from the probe run, 29 Nov 2026 (heights 10940996–10940998); each status is computed by the rules engine, not typed in" />
          </h3>
          <p className="mt-1 text-[14px] text-inksoft">
            The good grantee is on the owner's allow-list; the unknown one is not. One rule,
            applied the same way here and in Decisions below.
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
        </section>

        {/* Decisions */}
        <section className="mt-10" aria-label="Decisions">
          <h2 className="text-[24px] font-black">Decisions</h2>
          <p className="mt-1 text-inksoft">
            Rules run first; the plain-English summary is written for you. Computed by the rules
            engine from the same two probe-run grants above —{' '}
            <Tag kind="RECORDED" title="Decisions computed by the rules engine in src/lib/rules.ts from the real probe-run grants" />
          </p>
          <ul className="mt-4 space-y-3">
            {SAMPLE_GRANTS.map((g) => {
              const outcome = decideGrant(g, WALKTHROUGH_POLICY);
              return (
                <li key={g.grantee} className="rounded-[12px] border border-hairline bg-surface p-4">
                  <p className="font-bold">{outcome.decision === 'revoke' ? 'Revoke' : 'Keep'} — <span className="cb-mono text-[15px]" title={g.grantee}>{truncAddr(g.grantee)}</span></p>
                  {/* break-words: the plain-English summary prints the full
                      44-char grantee address, one unbreakable token — at
                      390px it overflowed the card (and the viewport) by
                      17px. overflow-wrap breaks it only when it alone
                      exceeds the line. */}
                  <p className="mt-1 break-words text-inksoft">{explainDecision(g, outcome)}</p>
                  {outcome.hits.length > 0 && (
                    <p className="cb-mono mt-2 text-[13px] text-inksoft">rules hit: {outcome.hits.map((h) => h.rule).join(', ')}</p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        {/* Log */}
        <section className="mt-10" aria-label="Decision log">
          <h2 className="text-[24px] font-black">Decision log</h2>
          <p className="mt-1 text-inksoft">
            Every decision is hashed and logged. Sample entry —{' '}
            <Tag kind="RECORDED" title="Sample entry in public/snapshot.json" />
          </p>
          <div className="mt-4 overflow-x-auto rounded-[16px] bg-dark p-5 text-white" data-dark>
            <p className="cb-mono whitespace-pre-wrap text-[13px] leading-relaxed">{`decision: revoke
grantee:  qore1unknown
rule:      unknown-grantee
sha256:    79aeaae323e7e488732979986ac2a14500f511269f6818a4ef2fd7d7b5505935`}</p>
            <a className="cb-mono mt-3 inline-block min-h-[44px] py-2 text-[13px] text-white underline" href={EXPLORER_TX(SNAPSHOT.recent_txs[0].hash)} target="_blank" rel="noreferrer">
              Latest chain record: {SNAPSHOT.recent_txs[0].hash.slice(0, 24)}… (height {SNAPSHOT.recent_txs[0].height})
            </a>
          </div>
          <p className="mt-3 text-[14px] text-inksoft">
            First real revoke on testnet:{' '}
            <a className="cb-mono text-claw underline" href={EXPLORER_TX('ED4B77B7F454607BB8C2C9E256F85CCE8A115A239A874165C49E9C44F4B016BE')} target="_blank" rel="noreferrer">
              P0.1 ED4B77B7…
            </a>{' '}
            (height 10941003) — the grant is gone, 1 → 0. Feegrant revokes are suspended until
            probe D passes — the P0.2 revoke (linked in the adversarial report on the landing
            page) is the one historical agent-side proof, not a live feature.
          </p>
        </section>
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
            <p className="mt-2 text-inksoft">
              Pausing revokes the agent’s own grant. The agent then cannot revoke anything until
              you grant it again. This is an <strong>owner-signed</strong> action: QoreX shows
              you the revoke and adds your hybrid signature — it is signed in your own wallet,
              never in this browser tab. No key or mnemonic is entered here.
            </p>
            <dl className="mt-4 space-y-2 text-[15px]">
              <div className="flex justify-between gap-4 border-b border-hairline pb-2"><dt className="font-semibold">Action</dt><dd className="cb-mono text-right">MsgRevoke (agent grant)</dd></div>
              <div className="flex justify-between gap-4 border-b border-hairline pb-2"><dt className="font-semibold">Agent authority</dt><dd className="cb-mono text-right">GenericAuthorization(MsgRevoke)</dd></div>
              <div className="flex justify-between gap-4 border-b border-hairline pb-2"><dt className="font-semibold">Effect</dt><dd className="text-right">Agent stops revoking</dd></div>
              <div className="flex justify-between gap-4"><dt className="font-semibold">Your funds</dt><dd className="text-right">Untouched — the agent can never spend</dd></div>
            </dl>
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
                QoreX is not connected, so there is no wallet to sign the pause. Connect QoreX
                from the wallet section above — the pause is then signed there, not here.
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
              agent&rsquo;s grant is gone. A read-only browser identity cannot pause — pausing
              needs the owner&rsquo;s hybrid signature in QoreX.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
