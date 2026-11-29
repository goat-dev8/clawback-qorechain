import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EXPLORER_TX, MSG_REVOKE_BYTES, SNAPSHOT, fetchLiveStats, type AiStats } from '../lib/data';
import { Count, Rise, SvgCheck, Tag } from '../components/primitives';
import { ByteField, Lattice } from '../components/canvas';
import { RevokeDiagram } from '../components/revoke-motion';
import { useLazyBackground } from '../components/lazy-bg';
import { ExpandingCta, Nav, Shatter, Story } from '../components/sections';

const STORY_STEPS = [
  {
    title: 'A grant appears',
    body: 'You granted a dApp permission to spend from your account — or someone else did, with your signature. The watcher reads new blocks and lists every grant where you are the granter.',
    panel: 'grants(granter: you)\n→ SendAuthorization · 0.1 QOR\n  grantee: qore1legit…\n→ SendAuthorization · no limit\n  grantee: qore1unknown…',
  },
  {
    title: 'The watcher flags it',
    body: 'Rules run first: unknown grantee, large limit. The chain AI flag count is shown for context — the chain reports flags but takes no action on them.',
    panel: 'rule hit: unknown-grantee\nrule hit: large-limit\nsummary: “This grant lets an\naddress you never listed\nspend without a limit.”',
  },
  {
    title: 'The agent revokes it',
    body: 'The agent submits MsgExec{MsgRevoke} with its own hybrid-signed transaction. It holds exactly one authorisation, so it can do nothing else.',
    panel: 'MsgExec {\n  grantee: agent\n  msgs: [MsgRevoke {\n    granter: you\n    grantee: qore1unknown…\n    msg_type_url: MsgSend\n  }]\n}',
  },
  {
    title: 'The next spend is refused',
    body: 'Refresh the grants list: the unknown grant is gone. The next spend from that grantee is refused with the authz error.',
    panel: 'grants(granter: you)\n→ SendAuthorization · 0.1 QOR\n  grantee: qore1legit…\n\nspend(qore1unknown…) →\nERROR: unauthorized (authz)',
  },
];

const CHECKS = [
  {
    title: 'Read the scope table first',
    body: 'Authz grants and feegrants: revocable. EVM windows and EIP-7702 delegations: not revocable through authz. The limit is on this page, not buried in a doc.',
  },
  {
    title: 'Check the chain numbers yourself',
    body: 'Every counter below is either live from the chain API or a recorded snapshot with its capture date. The flag count is chain-reported, not acted on.',
  },
  {
    title: 'Verify the decision-log hash',
    body: 'Every decision is hashed and logged. The sample entry hash is on this page; recompute it from the JSON in public/snapshot.json.',
  },
  {
    title: 'Try the dashboard without a key',
    body: 'Open /app. Paste a public address (never a key) to read that account’s live grants. Nothing here asks you to sign.',
  },
];

/**
 * Clawback's arc — deliberately NOT the shared template order:
 *   1. Artefact hero (claw + 31 real bytes)
 *   2. Proof first (one static list of real tx hashes — evidence before story)
 *   3. Threat shatter (before/after)
 *   4. Dark contrast stage (decision log + revoke diagram)
 *   5. Chain context, one quiet sentence (was a 4-number grid)
 *   6. Pinned scroll story (how it works, late in the page)
 *   7. Checklist + CLI receipt
 *   8. Expanding CTA + minimal footer
 * The skeleton itself is Clawback-only: proof leads, the story comes late,
 * and the stats are a sentence, not a number grid.
 */
export default function Landing() {
  const darkBg = useLazyBackground('/stage-bg.webp');
  const [stats, setStats] = useState<{ data: AiStats; source: 'live' | 'snapshot' }>({
    data: SNAPSHOT.stats,
    source: 'snapshot',
  });

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      const next = await fetchLiveStats();
      if (alive && next) setStats({ data: next, source: 'live' });
    };
    poll();
    const id = setInterval(poll, 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const s = stats.data;
  return (
    <div id="top" className="bg-paper text-ink" data-testid="landing">
      <Nav
        links={[
          ['Proof', '#proof'],
          ['Scope', '#scope'],
          ['How it works', '#story'],
          ['Verify', '#verify'],
        ]}
        appHref="/app"
      />

      {/* 1 — Artefact hero */}
      <header className="relative overflow-hidden pt-[130px]">
        <Lattice variant="paper" />
        <div className="relative mx-auto grid max-w-[1200px] gap-10 px-[var(--cb-gut)] pb-16 md:grid-cols-[1.15fr_0.85fr]">
          <div>
            <Rise
              as="h1"
              className="font-display text-[clamp(52px,9vw,110px)] font-black leading-[0.95] tracking-tight"
              text="Take a permission back."
            />
            <p className="mt-6 max-w-[520px] text-[18px] leading-relaxed text-inksoft">
              Clawback is a revoke-only agent for QoreChain testnet. You grant it exactly one
              authorisation — revoke — and it watches your grants and takes back the ones you
              did not mean to give.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link className="cb-btn cb-btn--primary" to="/app">
                <span>Open the app</span>
                <span className="cb-btn__arrow" aria-hidden>→</span>
              </Link>
              <Link className="cb-btn cb-btn--ghost" to="/app">
                <span>Watch my grants</span>
              </Link>
            </div>
            <p className="mt-6 flex flex-wrap items-center gap-2 text-[14px] text-inksoft" data-testid="hero-status">
              {/* Fixed-width slot: the tag swaps LIVE <-> Recorded snapshot
                  when the live fetch lands; without the slot the sentence
                  after it would shift and count toward CLS. */}
              <span className="inline-flex w-[144px] shrink-0">
                {stats.source === 'live' ? <Tag kind="LIVE" title="Fetched from the chain API on this visit" /> : <Tag kind="SNAPSHOT" title={`Recorded snapshot captured ${SNAPSHOT.captured}`} />}
              </span>
              <span className="cb-num">
                {' '}Chain AI: <strong>{s.txs_routed.toLocaleString('en-US')}</strong> transactions routed,{' '}
                <strong>{s.txs_flagged.toLocaleString('en-US')}</strong> flagged,{' '}
                <strong>{s.txs_rejected}</strong> rejected — the chain reports flags; it does not act on them.
              </span>
            </p>
          </div>
          <div className="flex flex-col items-center justify-center rounded-[20px] border border-hairline bg-surface p-8">
            <ByteField bytes={MSG_REVOKE_BYTES} />
            <p className="mt-2 max-w-[380px] text-center text-[14px] text-inksoft">
              The hero is built from the real thing: the 31 bytes of the message type the agent
              is allowed to revoke. <Tag kind="RECORDED" title="Bytes of /cosmos.authz.v1beta1.MsgRevoke" />
            </p>
          </div>
        </div>
      </header>

      {/* 2 — Proof first: one static list, each real hash exactly once */}
      <section id="proof" className="cb-cv scroll-mt-[96px] py-24">
        <div className="mx-auto max-w-[1200px] px-[var(--cb-gut)]">
          <h2 className="font-display text-[clamp(32px,4.5vw,52px)] font-black leading-[1.05] tracking-tight">
            The chain is live. Here are its records.
          </h2>
          <p className="mt-4 max-w-[640px] text-[17px] text-inksoft">
            Real recent transactions from qorechain-diana testnet, captured 29 Nov 2026. These are
            ordinary chain transactions — not Clawback revocations. No revoke transaction exists yet:
            the agent probes are still running, and this page will say so until one lands.
          </p>
          <ul className="mt-10 grid gap-3 md:grid-cols-2" aria-label="Recent chain transactions">
            {SNAPSHOT.recent_txs.map((t) => (
              <li key={t.hash}>
                <a
                  href={EXPLORER_TX(t.hash)}
                  target="_blank"
                  rel="noreferrer"
                  title={t.hash}
                  className="cb-mono flex min-h-[44px] items-center gap-3 rounded-[12px] border border-hairline bg-surface px-4 py-3 text-[13px] text-ink no-underline"
                >
                  <span className="shrink-0 text-claw">#{t.height}</span>
                  <span className="min-w-0 flex-1 truncate">{t.hash.slice(0, 24)}…</span>
                  <span className="shrink-0 text-kept">code {t.code}</span>
                </a>
              </li>
            ))}
          </ul>
          <p className="pt-6 text-[14px] text-inksoft">
            <Tag kind="RECORDED" title="Read from GET /cosmos/tx/v1beta1/txs on 29 Nov 2026; full list in public/snapshot.json" />{' '}
            Click any hash to open it in the explorer.
          </p>
        </div>
      </section>

      {/* 3 — Threat shatter / scope */}
      <Shatter />

      {/* 4 — Dark contrast stage: decision log */}
      <section ref={darkBg.ref} className="scroll-mt-[96px] bg-dark py-24 text-white" data-dark id="log" style={darkBg.style}>
        <div className="mx-auto max-w-[1200px] px-[var(--cb-gut)]">
          <div className="grid gap-10 md:grid-cols-2">
            <div>
              <h2 className="font-display text-[clamp(32px,4.5vw,52px)] font-black leading-[1.05] tracking-tight">
                Every decision leaves a record.
              </h2>
              <p className="mt-5 max-w-[480px] text-[17px] text-white/80">
                Input data, rule hit, plain-English summary, and tx hash — hashed and written to
                a signed log. Anyone can recompute the hash and check the entry.
              </p>
            </div>
            <div className="rounded-[16px] border border-white/15 bg-darksoft p-5">
              <p className="cb-mono text-[12px] font-bold uppercase tracking-wide text-white/60">Decision log · sample entry</p>
              <pre className="cb-mono mt-4 whitespace-pre-wrap text-[13px] leading-relaxed text-white/90">{`{
  "decision": "revoke",
  "granter": "qore1owner",
  "grantee": "qore1unknown",
  "msg_type_url": "/cosmos.authz.v1beta1.MsgRevoke",
  "rule": "unknown-grantee"
}`}</pre>
              <p className="cb-mono mt-4 text-[13px] text-white/80">
                sha256{' '}
                <span className="text-white">79aeaae323e7e488732979986ac2a14500f511269f6818a4ef2fd7d7b5505935</span>
              </p>
              <div className="mt-4">
                <Tag kind="RECORDED" title="Sample entry in public/snapshot.json; hash computed locally with SHA-256" />
                <p className="mt-2 text-[14px] leading-relaxed text-white/70">
                  Sample entry — recompute it from the JSON in <span className="cb-mono">public/snapshot.json</span>.
                </p>
              </div>
            </div>
          </div>
          <div className="mt-14">
            <RevokeDiagram />
            <p className="cb-mono mt-2 text-[13px] text-white/60">claw swipe → torn grant → REVOKED stamp → hash chain · drawn from real recorded hashes</p>
          </div>
        </div>
      </section>

      {/* 5 — Chain context, one quiet sentence (was a 4-number grid).
          Same single live/snapshot state as the hero line — the numbers
          always agree, because there is only one source. */}
      <section className="border-y border-hairline bg-surface" aria-label="Chain AI statistics">
        <p className="cb-num mx-auto max-w-[1200px] px-[var(--cb-gut)] py-6 text-[15px] leading-relaxed text-inksoft">
          <span className="mr-2 inline-block w-[144px] shrink-0 align-middle">
            {stats.source === 'live' ? <Tag kind="LIVE" title="Fetched from the chain API on this visit" /> : <Tag kind="SNAPSHOT" title={`Recorded snapshot captured ${SNAPSHOT.captured}`} />}
          </span>{' '}
          {stats.source === 'live'
            ? 'Live from the QoreChain AI module.'
            : `Recorded snapshot captured ${SNAPSHOT.captured}. The page retries the live API every minute.`}{' '}
          Chain AI: <strong className="text-ink"><Count to={s.txs_routed} /></strong> transactions routed ·{' '}
          <strong className="text-ink"><Count to={s.txs_flagged} /></strong> flagged ·{' '}
          <strong className="text-ink"><Count to={s.txs_rejected} /></strong> rejected ·{' '}
          <strong className="text-ink"><Count to={s.contracts_scored} /></strong> contracts scored — the
          chain reports flags; it does not act on them. Rejected stays at 0 by design — that gap
          is why Clawback exists. Source:{' '}
          <a className="text-claw underline" href={SNAPSHOT.source} target="_blank" rel="noreferrer">api-testnet.qore.host/qorechain/ai/v1/stats</a>.
        </p>
      </section>

      {/* 6 — Pinned scroll story (late in the arc, not second) */}
      <Story steps={STORY_STEPS} />

      {/* 7 — Checklist & receipt */}
      <section id="verify" className="cb-cv mx-auto grid max-w-[1200px] scroll-mt-[96px] gap-10 px-[var(--cb-gut)] pb-24 pt-24 md:grid-cols-2">
        <div>
          <h2 className="font-display text-[clamp(32px,4.5vw,52px)] font-black leading-[1.05] tracking-tight">
            Verify it yourself.
          </h2>
          <div className="mt-8 space-y-6">
            {CHECKS.map((c) => (
              <div key={c.title} className="flex gap-4">
                <SvgCheck on />
                <div>
                  <h3 className="text-[18px] font-bold">{c.title}</h3>
                  <p className="mt-1 text-inksoft">{c.body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-[16px] bg-dark p-5 text-white" data-dark>
          <p className="cb-mono text-[12px] font-bold uppercase tracking-wide text-white/60">CLI receipt · run these yourself</p>
          <pre className="cb-mono mt-4 whitespace-pre-wrap text-[13px] leading-relaxed text-white/90">{`# AI stats (chain-reported)
curl -s https://api-testnet.qore.host/qorechain/ai/v1/stats

# Grants for an owner address
curl -s https://api-testnet.qore.host/cosmos/authz/v1beta1/grants/granter/<ADDRESS>

# AI config: note anomaly_action is empty
curl -s https://api-testnet.qore.host/qorechain/ai/v1/config

# Decision-log sample hash
sha256sum apps/web/public/snapshot.json`}</pre>
          <p className="mt-4 text-[14px] text-white/70">
            Pass total: 4 checks, 0 hidden steps. The app never asks for a key or a mnemonic.
          </p>
        </div>
      </section>

      {/* 8 — Expanding CTA + footer */}
      <ExpandingCta appHref="/app" />
    </div>
  );
}
