import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { Count, Rise, Tag } from './primitives';
import { Lattice } from './canvas';
import { EXPLORER_TX, SNAPSHOT, formatCaptured, formatClockSeconds, type AiStats } from '../lib/data';

import { ClawStrokes } from './claw-strokes';

/**
 * CutHero — the spine of the page. Not a left/right split: one centred
 * column, and below it a grant slip being CUT in front of the visitor.
 * The claw sweeps a tear line across the slip, the two halves part
 * slightly on jagged torn edges, and a REVOKED stamp lands on the seam.
 *
 * ONE story, not two states: the slip shows a grant that WAS live and is
 * now revoked — the bottom half reads "status: REVOKED", never LIVE under
 * a REVOKED stamp. The halves part only a little (8px each way) so they
 * still read as ONE slip with a tear seam, not two separate cards.
 *
 * The claw marks are pure vector (ClawStrokes): the old generated raster
 * backdrop pixelated and yellowed the whole hero, so it was deleted.
 * The strokes live on the far right edge only — the left 80% is empty
 * paper, so no stroke can ever cross the headline, the subheading, or
 * the status line. The status sentence is still capped at 560px as a
 * second guard.
 */
export function CutHero({ stats }: { stats: { data: AiStats; source: 'live' | 'snapshot'; fetchedAt: number | null } }) {
  const s = stats.data;
  return (
    <header
      className="cb-hero-bg relative overflow-hidden"
    >
      <ClawStrokes />
      <Lattice variant="paper" />
      <div className="relative mx-auto max-w-[1160px] px-[var(--cb-gut)] pb-12 pt-10 text-center">
        <Rise
          as="h1"
          className="font-display text-[clamp(48px,8vw,96px)] font-black leading-[0.95] tracking-tight"
          text="Take a permission back."
        />
        <p className="mx-auto mt-6 max-w-[560px] text-[18px] leading-relaxed text-inksoft">
          Clawback is a revoke-only agent for QoreChain testnet. The install grants it exactly one
          authorisation — revoke — and it watches your grants and takes back the ones you
          did not mean to give.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link className="cb-btn cb-btn--primary" to="/app">
            <span>Open the app</span>
            <span className="cb-btn__arrow" aria-hidden>→</span>
          </Link>
          <Link className="cb-btn cb-btn--ghost" to="/app">
            <span>Watch my grants</span>
          </Link>
        </div>
        <p className="mt-6 flex flex-wrap items-center justify-center gap-2 text-[14px] text-inksoft" data-testid="hero-status">
          {/* Fixed-width slot: the tag swaps LIVE <-> Recorded snapshot
              when the live fetch lands; without the slot the sentence
              after it would shift and count toward CLS. */}
          <span className="inline-flex w-[144px] shrink-0">
            {/* ONE label only, matching the data's real state: LIVE when
                this visit fetched live numbers, Recorded snapshot when
                it is showing the snapshot. Never both in one block. */}
            {stats.source === 'live' ? <Tag kind="LIVE" title={`Fetched from the chain API on this visit${stats.fetchedAt ? `, live as of ${formatClockSeconds(stats.fetchedAt)}` : ''}`} /> : <Tag kind="SNAPSHOT" title={`Recorded snapshot captured ${formatCaptured(SNAPSHOT.captured)}`} />}
          </span>
          {/* The sentence is capped at 560px so it wraps inside the quiet
              centre of the backdrop — the claw strokes arc down the right
              edge, and text must never sit on them. */}
          <span className="cb-num max-w-[560px]">
            {' '}Chain AI: <strong>{s.txs_routed.toLocaleString('en-US')}</strong> transactions routed,{' '}
            <strong>{s.txs_flagged.toLocaleString('en-US')}</strong> flagged,{' '}
            <strong>{s.txs_rejected}</strong> rejected — the chain reports flags; it does not act on them.
            {stats.source === 'live' && stats.fetchedAt ? ` Live as of ${formatClockSeconds(stats.fetchedAt)}.` : ''}
          </span>
        </p>

        {/* The cut: a grant slip torn in two, stamp on the seam.
            `animate`, not `whileInView`: this is the hero — the sequence
            plays on load, so the finished cut is visible whenever the
            visitor reaches the slip (whileInView never fired at 800px
            height because the slip sat below the fold). */}
        <div className="relative mx-auto mt-8 max-w-[760px] text-left" data-testid="cut-hero">
          <motion.div
            className="rounded-t-[20px] border border-b-0 border-hairline bg-surface px-6 py-5"
            data-testid="cut-top"
            style={{ clipPath: 'polygon(0 0, 100% 0, 100% 100%, 87.5% 92%, 75% 100%, 62.5% 92%, 50% 100%, 37.5% 92%, 25% 100%, 12.5% 92%, 0 100%)' }}
            initial={{ y: 0, rotate: 0 }}
            animate={{ y: -8, rotate: -1.2 }}
            transition={{ delay: 0.5, duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="cb-mono text-[12px] font-bold uppercase tracking-wide text-inksoft">Grant · SendAuthorization</p>
              <Tag kind="RECORDED" title="Recorded probe run, 29 Nov 2026 — a sample grant, not your live grants" />
            </div>
            <p className="cb-mono mt-3 whitespace-pre-wrap text-[15px] leading-relaxed">{`granter:  you
grantee:  qore1unknown…`}</p>
            <p className="cb-mono mt-1 text-[15px] leading-relaxed">
              limit: <strong className="text-claw">0.1 QOR</strong>
            </p>
          </motion.div>
          <motion.div
            className="rounded-b-[20px] border border-t-0 border-hairline bg-surface px-6 pb-5 pt-10"
            data-testid="cut-bottom"
            style={{ clipPath: 'polygon(0 8%, 12.5% 0, 25% 8%, 37.5% 0, 50% 8%, 62.5% 0, 75% 8%, 87.5% 0, 100% 8%, 100% 100%, 0 100%)' }}
            initial={{ y: 0, rotate: 0 }}
            animate={{ y: 8, rotate: 1 }}
            transition={{ delay: 0.5, duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
          >
            <p className="cb-mono whitespace-pre-wrap text-[15px] leading-relaxed">{`msg:     /cosmos.bank.v1beta1.MsgSend
expires: 2026-12-06`}</p>
            <p className="cb-mono mt-1 text-[15px] leading-relaxed">
              status: <strong className="text-claw">REVOKED</strong>
            </p>
          </motion.div>
          {/* The claw's tear line, drawn across the seam. */}
          <svg viewBox="0 0 760 24" className="pointer-events-none absolute left-0 top-1/2 z-10 w-full -translate-y-1/2" aria-hidden>
            <motion.path
              d="M4 12 C 200 2, 420 22, 756 10"
              fill="none"
              stroke="#b3271e"
              strokeWidth="4"
              strokeLinecap="round"
              pathLength={1}
              strokeDasharray="1 1"
              initial={{ strokeDashoffset: 1 }}
              animate={{ strokeDashoffset: 0 }}
              transition={{ duration: 0.6, ease: 'easeOut' }}
            />
          </svg>
          {/* The stamp lands on the seam once the halves part. Centring lives
              in the motion props, not Tailwind translate classes: framer
              writes its own transform and would overwrite the classes. */}
          <motion.div
            className="absolute left-1/2 top-1/2 z-20 rounded-md border-4 border-claw bg-surface/90 px-5 py-2 font-display text-[28px] font-black tracking-[0.08em] text-claw"
            data-testid="revoked-stamp"
            initial={{ opacity: 0, scale: 1.6, rotate: -8, x: '-50%', y: '-50%' }}
            animate={{ opacity: 1, scale: 1, rotate: -8, x: '-50%', y: '-50%' }}
            transition={{ delay: 1.1, duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
          >
            REVOKED
          </motion.div>
        </div>
        <p className="mx-auto mt-5 max-w-[560px] text-[14px] leading-relaxed text-inksoft">
          That grant was live — a SendAuthorization capped at 0.1 QOR to an unknown grantee,
          expiring 6 Dec 2026. The agent revoked it on testnet (P0.1, probe run, 29 Nov 2026).
        </p>

        {/* Live preview: the real product inside the hero — the reference
            lesson (Tillmark's dark "live on the page" panel; the dashboard
            previews framed over the art). Not a mock: the agent's two
            real revocations on testnet, each linked to the explorer, and
            the agent's status with a link to the live app. Dark panel, the
            same centred column as the slip, in the quiet centre of the
            backdrop — the claw strokes never reach it. No new numbers:
            the live counters live only in the status line above, from the
            same shared state. */}
        <div className="relative mx-auto mt-8 max-w-[760px] rounded-[20px] bg-dark p-5 text-left text-white sm:p-6" data-testid="hero-preview" data-dark>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="cb-mono text-[12px] font-bold uppercase tracking-wide text-white/60">The agent, at work — a recorded run</p>
            <Tag kind="RECORDED" title="Real revoke transactions on qorechain-diana testnet, 29 Nov 2026" />
          </div>
          <ul className="mt-4 space-y-3">
            <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-white/10 pb-3">
              <p className="text-[15px]"><strong className="cb-mono">P0.1 (probe run)</strong> · Revoked a SendAuthorization — grant gone, 1 → 0</p>
              <a className="cb-mono inline-flex min-h-[44px] items-center text-[13px] text-white underline" href={EXPLORER_TX('ED4B77B7F454607BB8C2C9E256F85CCE8A115A239A874165C49E9C44F4B016BE')} target="_blank" rel="noreferrer">ED4B77B7… · height 10941003 ↗</a>
            </li>
            <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <p className="text-[15px]"><strong className="cb-mono">P0.2</strong> · Revoked a feegrant allowance — allowance gone · watcher revokes feegrants live since W-1, 29 Nov 2026 (C184A33E… height 10986637, code 0)</p>
              <a className="cb-mono inline-flex min-h-[44px] items-center text-[13px] text-white underline" href={EXPLORER_TX('DACEE91BE147BB210CD15AA41977817068CAA18C69314EFF8F74C471172DAEC4')} target="_blank" rel="noreferrer">DACEE91B… · height 10941007 ↗</a>
            </li>
          </ul>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/15 pt-4">
            <p className="flex items-center gap-2 text-[14px]">
              Agent: revoke-only · proven on chain (P0.1) · qorechain-diana testnet
            </p>
            <Link to="/app" className="inline-flex min-h-[44px] items-center text-[14px] font-bold text-white underline">Open the app →</Link>
          </div>
        </div>
      </div>
    </header>
  );
}
