import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { EXPLORER_TX, SNAPSHOT, fetchGrants, fetchLiveStats, type AiStats, type AuthzGrantRow } from '../lib/data';
import { decideGrant, explainDecision, DEFAULT_POLICY, type GrantInput } from '../lib/rules';
import { Count, Tag } from '../components/primitives';
import { ClawMark } from '../components/sections';

/** Walkthrough grants — clearly labelled ILLUSTRATION, not live chain data. */
const SAMPLE_GRANTS: { grantee: string; type: string; limit: string; status: 'kept' | 'revoked' }[] = [
  { grantee: 'qore1legit…7x2m', type: 'SendAuthorization · MsgSend', limit: '0.1 QOR', status: 'kept' },
  { grantee: 'qore1unknown…9f4k', type: 'SendAuthorization · MsgSend', limit: 'no limit', status: 'revoked' },
];

const SAMPLE_DECISIONS: GrantInput[] = [
  { kind: 'authz', grantee: 'qore1legit…7x2m', msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend', limitUqor: 100_000 },
  { kind: 'authz', grantee: 'qore1unknown…9f4k', msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend', limitUqor: null },
];

export default function Dashboard() {
  const [stats, setStats] = useState<{ data: AiStats; source: 'live' | 'snapshot' }>({
    data: SNAPSHOT.stats,
    source: 'snapshot',
  });
  const [address, setAddress] = useState('');
  const [lookup, setLookup] = useState<{ state: 'idle' | 'loading' | 'done' | 'error'; grants: AuthzGrantRow[]; error?: string }>({
    state: 'idle',
    grants: [],
  });
  const [pauseOpen, setPauseOpen] = useState(false);
  const [paused, setPaused] = useState(false);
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
      if (alive && next) setStats({ data: next, source: 'live' });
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
          <p className="mt-4 rounded-[12px] border border-kept bg-[#e7f2ea] p-4 text-[15px]" role="status">
            The agent is now paused (recorded in this session). In production this is an owner-signed revoke
            of the agent’s own grant — see the pause sheet for the exact message.
          </p>
        )}

        {/* Live strip: four chain counters, one source tag for the whole strip
            (not one per card — the repetition was clutter, not information). */}
        <section className="mt-8 grid grid-cols-2 gap-4 md:grid-cols-4" aria-label="Chain AI statistics">
          {[
            { label: 'Transactions routed', value: s.txs_routed },
            { label: 'Transactions flagged', value: s.txs_flagged },
            { label: 'Transactions rejected', value: s.txs_rejected },
            { label: 'Contracts scored', value: s.contracts_scored },
          ].map((c) => (
            <div key={c.label} className="rounded-[16px] border border-hairline bg-surface p-5">
              <p className="cb-num font-display text-[32px] font-black leading-none">
                <Count to={c.value} />
              </p>
              <p className="mt-2 text-[14px] font-semibold">{c.label}</p>
            </div>
          ))}
        </section>
        <p className="mt-3 text-[14px] text-inksoft">
          <span className="mr-2 inline-block w-[144px] shrink-0 align-middle">
            {stats.source === 'live' ? <Tag kind="LIVE" /> : <Tag kind="SNAPSHOT" title={`Recorded snapshot captured ${SNAPSHOT.captured}`} />}
          </span>{' '}
          Chain-reported counters only. The chain flags transactions but takes no action on them
          (rejected is 0 by design). The flag count is not protection.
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
                        {g.expiration && <p className="cb-mono text-[14px]"><strong>expires:</strong> {g.expiration}</p>}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}

          <h3 className="mt-8 text-[18px] font-bold">
            Walkthrough: two grants <Tag kind="ILLUSTRATION" title="Walkthrough example, not live chain data" />
          </h3>
          <ul className="mt-3 space-y-3">
            {SAMPLE_GRANTS.map((g) => (
              <li key={g.grantee} className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-hairline bg-surface p-4">
                <div>
                  <p className="cb-mono text-[15px] font-bold">{g.grantee}</p>
                  <p className="cb-mono text-[14px] text-inksoft">{g.type} · limit {g.limit}</p>
                </div>
                <span className={`rounded-full px-3 py-1 text-[13px] font-bold ${g.status === 'kept' ? 'bg-[#e7f2ea] text-kept' : 'bg-[#fbeae8] text-claw'}`}>
                  {g.status === 'kept' ? 'Kept' : 'Revoked'}
                </span>
              </li>
            ))}
          </ul>
        </section>

        {/* Decisions */}
        <section className="mt-10" aria-label="Decisions">
          <h2 className="text-[24px] font-black">Decisions</h2>
          <p className="mt-1 text-inksoft">
            Rules run first; the plain-English summary is written for you. Walkthrough examples —{' '}
            <Tag kind="ILLUSTRATION" title="Walkthrough decisions computed by the rules engine in src/lib/rules.ts" />
          </p>
          <ul className="mt-4 space-y-3">
            {SAMPLE_DECISIONS.map((g) => {
              const outcome = decideGrant(g, DEFAULT_POLICY);
              return (
                <li key={g.grantee} className="rounded-[12px] border border-hairline bg-surface p-4">
                  <p className="font-bold">{outcome.decision === 'revoke' ? 'Revoke' : 'Keep'} — <span className="cb-mono text-[15px]">{g.grantee}</span></p>
                  <p className="mt-1 text-inksoft">{explainDecision(g, outcome)}</p>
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
            No live revoke transaction exists yet — the agent probes are still running. When the
            first real revoke lands, its hash will appear here, linked to the explorer.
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
              you grant it again. This is an <strong>owner-signed</strong> action: it is signed in
              your own wallet, never in this browser tab. No key or mnemonic is entered here.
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
            <div className="mt-6 flex flex-wrap gap-3">
              <button
                ref={confirmRef}
                type="button"
                className="cb-btn cb-btn--primary"
                data-testid="confirm-pause"
                onClick={() => {
                  setPaused(true);
                  setPauseOpen(false);
                }}
              >
                Pause the agent
              </button>
              <button type="button" className="cb-btn cb-btn--ghost" onClick={() => setPauseOpen(false)}>
                Cancel
              </button>
            </div>
            <p className="mt-3 text-[13px] text-inksoft">
              This build records the pause in this session only. Wallet signing is wired by the
              agent executor, not by this page.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
