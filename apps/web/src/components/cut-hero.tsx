import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { Count, Rise, Tag } from './primitives';
import { Lattice } from './canvas';
import { SNAPSHOT, type AiStats } from '../lib/data';

/**
 * CutHero — the spine of the page. Not a left/right split: one centred
 * column, and below it a grant slip being CUT in front of the visitor.
 * The claw sweeps a tear line across the slip, the two halves drift apart
 * on jagged torn edges, and a REVOKED stamp lands on the seam. The whole
 * page is that one act — taking a permission back — not a generic hero
 * with a product card beside it.
 *
 * The slip is two halves in normal flow with complementary zigzag
 * clip-paths: together they read as one perforated card; separated, the
 * torn edges show. Nothing is positioned over the caption; the caption
 * sits below the slip in flow.
 */
export function CutHero({ stats }: { stats: { data: AiStats; source: 'live' | 'snapshot' } }) {
  const s = stats.data;
  return (
    <header
      className="relative overflow-hidden"
      style={{
        backgroundImage: 'url(/hero-bg.webp)',
        backgroundSize: 'cover',
        backgroundPosition: 'center top',
        backgroundColor: '#f5f0e6',
      }}
    >
      <Lattice variant="paper" />
      <div className="relative mx-auto max-w-[1160px] px-[var(--cb-gut)] pb-12 pt-10 text-center">
        <Rise
          as="h1"
          className="font-display text-[clamp(48px,8vw,96px)] font-black leading-[0.95] tracking-tight"
          text="Take a permission back."
        />
        <p className="mx-auto mt-6 max-w-[560px] text-[18px] leading-relaxed text-inksoft">
          Clawback is a revoke-only agent for QoreChain testnet. You grant it exactly one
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
            {stats.source === 'live' ? <Tag kind="LIVE" title="Fetched from the chain API on this visit" /> : <Tag kind="SNAPSHOT" title={`Recorded snapshot captured ${SNAPSHOT.captured}`} />}
          </span>
          {/* The sentence is capped at 560px so it wraps inside the quiet
              centre of the backdrop — the claw strokes arc down the right
              edge, and text must never sit on them. */}
          <span className="cb-num max-w-[560px]">
            {' '}Chain AI: <strong>{s.txs_routed.toLocaleString('en-US')}</strong> transactions routed,{' '}
            <strong>{s.txs_flagged.toLocaleString('en-US')}</strong> flagged,{' '}
            <strong>{s.txs_rejected}</strong> rejected — the chain reports flags; it does not act on them.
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
            animate={{ y: -16, rotate: -1.2 }}
            transition={{ delay: 0.5, duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
          >
            <p className="cb-mono text-[12px] font-bold uppercase tracking-wide text-inksoft">Grant · SendAuthorization</p>
            <p className="cb-mono mt-3 whitespace-pre-wrap text-[15px] leading-relaxed">{`granter:  you
grantee:  qore1unknown…`}</p>
            <p className="cb-mono mt-1 text-[15px] leading-relaxed">
              limit: <strong className="text-claw">no limit</strong>
            </p>
          </motion.div>
          <motion.div
            className="rounded-b-[20px] border border-t-0 border-hairline bg-surface px-6 py-5"
            data-testid="cut-bottom"
            style={{ clipPath: 'polygon(0 8%, 12.5% 0, 25% 8%, 37.5% 0, 50% 8%, 62.5% 0, 75% 8%, 87.5% 0, 100% 8%, 100% 100%, 0 100%)' }}
            initial={{ y: 0, rotate: 0 }}
            animate={{ y: 16, rotate: 1 }}
            transition={{ delay: 0.5, duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
          >
            <p className="cb-mono whitespace-pre-wrap text-[15px] leading-relaxed">{`msg:     /cosmos.bank.v1beta1.MsgSend
expires: never`}</p>
            <p className="cb-mono mt-1 text-[15px] leading-relaxed">
              status: <strong className="text-claw">LIVE</strong>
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
          The cut, frame by frame: the claw sweeps, the grant tears, the stamp lands. The agent
          can only revoke — it can never spend.
        </p>
      </div>
    </header>
  );
}
