import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { EXPLORER_TX, SNAPSHOT, fetchConnectedGrants, fetchGrants, fetchLiveStats, formatCaptured, formatClock, getLiveFetchedAt, grantRowToInput, type AiStats, type AuthzGrantRow, type ConnectedGrants, type FeegrantRow } from '../lib/data';
import { decideGrant, explainDecision, DEFAULT_POLICY, type GrantInput, type OwnerPolicy } from '../lib/rules';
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
        Each verdict is computed by the rules engine from the live grant — no
        allow-list is set on this page, so every grantee reads as unknown until
        you list it. The agent only proposes revokes; it never signs from this page.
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
              <p className="mt-2 text-[15px]"><strong>Verdict: {outcome.decision === 'keep' ? 'Keep' : 'Revoke'}</strong>{outcome.hits.length > 0 && <span className="text-inksoft"> — rules hit: {outcome.hits.map((h) => h.rule).join(', ')}</span>}</p>
            </li>
          );
        })}
        {data.feegrants.map((g: FeegrantRow, i: number) => {
          const outcome = decideGrant(grantRowToInput(g, 'feegrant'), DEFAULT_POLICY);
          return (
            <li key={`f-${i}`} className="rounded-[12px] border border-hairline bg-surface p-4">
              <p className="cb-mono text-[14px]"><strong>feegrant · grantee:</strong> {g.grantee}</p>
              <p className="cb-mono text-[14px]"><strong>type:</strong> {g.authorizationType}</p>
              {g.spendLimitText && <p className="cb-mono text-[14px]"><strong>limit:</strong> {g.spendLimitText}</p>}
              {g.expiration && <p className="cb-mono text-[14px]"><strong>expires:</strong> {g.expiration}</p>}
              <p className="mt-2 text-[15px]"><strong>Verdict: {outcome.decision === 'keep' ? 'Keep' : 'Revoke'}</strong>{outcome.hits.length > 0 && <span className="text-inksoft"> — rules hit: {outcome.hits.map((h) => h.rule).join(', ')}</span>}</p>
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
  const [agentAddress, setAgentAddress] = useState('');
  const [pauseTx, setPauseTx] = useState<string | null>(null);
  const [pauseVerified, setPauseVerified] = useState<boolean | null>(null);
  const [pauseError, setPauseError] = useState<string | null>(null);
  const [pauseBusy, setPauseBusy] = useState(false);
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
              Scope: revokes authz grants and feegrants only. It cannot close EVM windows or
              remove EIP-7702 delegations — those need your own signature.{' '}
              <Link to="/#run" className="text-claw underline">How to grant the agent</Link>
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
              <li>Read the keep / revoke verdicts, computed by the rules engine.</li>
            </ol>
            <p className="mt-2 text-[14px] text-inksoft">
              No wallet is needed for the product itself: the watcher and the signed log below
              work without one. Connecting only reads your own live grants.
            </p>
          </div>
          <p className="mt-4 text-inksoft">
            Connect QoreX to read the live grants of the address you connected — authz grants
            and feegrants, straight from the chain through the same proxy the watcher uses.
            Connecting shares only your public address. Nothing here asks you to sign.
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

          {/* The grant itself can never happen from this site. */}
          <div className="mt-6 rounded-[12px] border border-hairline bg-paper p-4" data-testid="grant-from-qorex">
            <h3 className="text-[17px] font-bold">Granting the agent cannot happen from this site</h3>
            <p className="mt-2 text-[15px] leading-relaxed text-inksoft">
              The agent holds one authorisation only: a{' '}
              <span className="cb-mono">GenericAuthorization</span> for{' '}
              <span className="cb-mono">/cosmos.authz.v1beta1.MsgRevoke</span>, granted by you
              with an expiry (7 days in the probe run). The agent then submits{' '}
              <span className="cb-mono">MsgExec{'{MsgRevoke}'}</span> itself, hybrid-signed by
              its own key — and it can never spend. QoreX refuses a{' '}
              <span className="cb-mono">MsgGrant</span> of <span className="cb-mono">MsgGrant</span> or{' '}
              <span className="cb-mono">MsgExec</span> from any website, because such a grant would
              let the grantee act as your account. If this page asked, QoreX would answer:{' '}
              <span className="cb-mono">QoreX: MsgGrant is managed by the wallet itself, not by a website</span>.
              So this page never asks — the grant is made on QoreX&rsquo;s own screens:
            </p>
            <ol className="mt-3 list-decimal space-y-1 pl-5 text-[15px] leading-relaxed text-inksoft">
              <li>Open QoreX and switch to the Diana testnet (Settings → Use testnet, in the app).</li>
              <li>Open your account&rsquo;s authorisations / grants screen in QoreX.</li>
              <li>Create a grant for the agent&rsquo;s address: <span className="cb-mono">GenericAuthorization</span> for <span className="cb-mono">MsgRevoke</span> only, with an expiry (7 days in the probe run).</li>
              <li>Confirm in QoreX. The grant transaction is then on chain, and this dashboard reads it live.</li>
            </ol>
            <p className="mt-3 text-[14px] text-inksoft">
              The same rule covers pausing: pausing revokes the agent&rsquo;s own grant, and that
              revoke is also owner-signed in QoreX, never in this tab. The agent proposes
              revokes only — it never signs anything by itself.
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
            {stats.source === 'live' ? <Tag kind="LIVE" title={`Fetched from the chain API on this visit${stats.fetchedAt ? `, live as of ${formatClock(stats.fetchedAt)}` : ''}`} /> : <Tag kind="SNAPSHOT" title={`Recorded snapshot captured ${formatCaptured(SNAPSHOT.captured)}`} />}
          </span>{' '}
          Chain-reported counters only. The chain flags transactions but takes no action on them
          (rejected is 0 by design). The flag count is not protection.
          {stats.source === 'live' && stats.fetchedAt ? ` Live as of ${formatClock(stats.fetchedAt)}.` : ''}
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
                  </p>
                  <ul className="mt-3 space-y-3">
                    {lookup.grants.map((g, i) => (
                      <li key={i} className="rounded-[12px] border border-hairline bg-surface p-4">
                        <p className="cb-mono text-[14px]"><strong>grantee:</strong> {g.grantee}</p>
                        <p className="cb-mono text-[14px]"><strong>type:</strong> {g.authorizationType}</p>
                        {g.msgTypeUrl && <p className="cb-mono text-[14px]"><strong>msg:</strong> {g.msgTypeUrl}</p>}
                        {g.spendLimitText && <p className="cb-mono text-[14px]"><strong>limit:</strong> {g.spendLimitText}</p>}
                        {g.expiration && <p className="cb-mono text-[14px]"><strong>expires:</strong> {g.expiration}</p>}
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
            (height 10941003) — the grant is gone, 1 → 0. The feegrant revoke (P0.2) is linked in
            the adversarial report on the landing page.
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
