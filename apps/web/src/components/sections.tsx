import { AnimatePresence, motion, useScroll, useTransform } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLazyBackground } from './lazy-bg';
import { Rise } from './primitives';
import { Lattice } from './canvas';

export function ClawMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden>
      <path d="M10 34 C6 24 12 12 22 8" fill="none" stroke="#b3271e" strokeWidth="4.5" strokeLinecap="round" />
      <path d="M21 35 C19 25 24 14 33 11" fill="none" stroke="#17130c" strokeWidth="4.5" strokeLinecap="round" />
    </svg>
  );
}

export function Nav({ links, appHref }: { links: readonly [string, string][]; appHref: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* NORMAL top bar: it scrolls away with the page. There is NO sticky
          header anywhere on this site — no fixed element can ever cover a
          heading, a caption or a button again. That kills the whole class
          of nav-cutting defects from the root, instead of patching each
          one with a scroll offset. */}
      <header className="cb-nav">
        <Link to="/" className="flex shrink-0 items-center gap-2 font-display text-[20px] font-black tracking-tight text-ink no-underline" data-testid="brand-home">
          <ClawMark />
          {/* Below 480px the wordmark hides (screen-reader text kept) so the
              bar fits a 390px viewport with the CTA and menu button. */}
          <span className="max-[479px]:sr-only">Clawback</span>
        </Link>
        <nav className="cb-nav__links" aria-label="Sections">
          {links.map(([label, href]) => (
            <a key={href} href={href}>
              {label}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-3">
          <span className="cb-nav__net hidden items-center gap-2 text-[13px] font-semibold text-inksoft md:flex">
            <i className="cb-dot" aria-hidden /> qorechain-diana testnet
          </span>
          <Link className="cb-btn cb-btn--primary shrink-0 whitespace-nowrap !min-h-[44px] !px-5 !py-2.5 !text-[15px]" to={appHref}>
            <span>Open the app</span>
            <span className="cb-btn__arrow" aria-hidden>→</span>
          </Link>
          <button
            className="flex h-11 w-11 items-center justify-center rounded-full border border-hairline bg-surface md:hidden"
            aria-expanded={open}
            aria-label="Menu"
            onClick={() => setOpen(!open)}
          >
            <span aria-hidden className="text-[20px] leading-none">{open ? '×' : '≡'}</span>
          </button>
        </div>
      </header>
      <AnimatePresence>
        {open && (
          <motion.div
            className="fixed inset-0 z-[60] flex flex-col justify-center gap-2 bg-dark px-8"
            initial={{ clipPath: 'circle(0% at 92% 4%)' }}
            animate={{ clipPath: 'circle(150% at 92% 4%)' }}
            exit={{ clipPath: 'circle(0% at 92% 4%)', transition: { duration: 0.35, ease: [0.65, 0, 0.35, 1] } }}
            transition={{ duration: 0.55, ease: [0.65, 0, 0.35, 1] }}
          >
            <button className="absolute right-6 rounded-full border border-white/40 px-4 text-[15px] font-bold text-white" style={{ top: 'max(24px, env(safe-area-inset-top, 0px))', height: 44, minWidth: 44 }} onClick={() => setOpen(false)}>
              Close
            </button>
            {links.map(([label, href], i) => (
              <motion.a
                key={href}
                href={href}
                onClick={() => setOpen(false)}
                className="py-3 text-[32px] font-black text-white no-underline"
                initial={{ y: 40, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                transition={{ delay: 0.15 + i * 0.06 }}
              >
                {label}
              </motion.a>
            ))}
            <Link to={appHref} className="cb-btn cb-btn--light mt-4 self-start" onClick={() => setOpen(false)}>
              Open the app
            </Link>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

export type FlowStep = { title: string; body: string; panel: string };

/**
 * Flow: the spine's second act — watch → detect → revoke → refused.
 *
 * REPLACED 29 Nov 2026: the horizontal scroll carousel is gone. It cut
 * panels at the viewport edges (panel 01 clipped left, panel 03 right),
 * cut words mid-word ("The next spe…"), and let code spill outside its
 * card ("SendAuthorization", "qore1leg…") — and no padding tweak fixes a
 * layout whose whole idea is sliding content past a viewport edge. Now
 * it is a 2×2 grid on desktop and a plain vertical stack on mobile:
 * every panel fully visible, every word and code line inside its own
 * card (grid items carry min-w-0 so a long code line can never blow the
 * card out, the same trap fixed on RunItYourself). The scroll motion is
 * a quiet whileInView rise per panel (staggered), not travel. Panel 4
 * keeps the green border: the refused spend is the outcome.
 *
 * Each step is written ONCE: body above the code, nothing repeated
 * below it (the old `note` field duplicated the body text).
 */
export function Flow({ steps }: { steps: FlowStep[] }) {
  return (
    <section className="scroll-mt-6 py-24" id="story" aria-label="How Clawback works">
      <div className="mx-auto max-w-[1200px] px-[var(--cb-gut)]">
        <h2 className="text-balance font-display text-[clamp(32px,4.5vw,52px)] font-black leading-[1.05] tracking-tight">
          Watch. Detect. Revoke. Refused.
        </h2>
        <div className="mt-10 grid min-w-0 gap-6 md:grid-cols-2">
          {steps.map((s, i) => (
            <motion.article
              key={s.title}
              data-testid={`flow-panel-${i}`}
              className={`min-w-0 rounded-[20px] border p-8 shadow-[0_2px_24px_rgba(23,19,12,0.06)] ${i === steps.length - 1 ? 'border-2 border-kept bg-surface' : 'border-hairline bg-surface'}`}
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-80px' }}
              transition={{ duration: 0.6, delay: i * 0.08, ease: [0.16, 1, 0.3, 1] }}
            >
              <p className="cb-mono text-[13px] font-bold text-claw">{String(i + 1).padStart(2, '0')}</p>
              <h3 className="mt-2 font-display text-[26px] font-black leading-tight">{s.title}</h3>
              <p className="mt-3 text-inksoft">{s.body}</p>
              {/* Inline word-break: .cb-mono sets break-all and beats the
                  Tailwind break-words utility on equal specificity (custom
                  CSS comes after utilities). Words must break at spaces
                  only — "no limit" was splitting as "no limi / t". */}
              <p className="cb-mono mt-6 min-w-0 overflow-x-auto whitespace-pre-wrap rounded-[12px] bg-paper px-4 py-3 text-[14px] leading-relaxed" data-testid="flow-code" style={{ wordBreak: 'normal', overflowWrap: 'break-word' }}>{s.panel}</p>
            </motion.article>
          ))}
        </div>
      </div>
    </section>
  );
}

function ShatterWord({ word, i, scatter }: { word: string; i: number; scatter: ReturnType<typeof useTransform<number, number>> }) {
  const x = useTransform(scatter, (v) => Math.sin(i * 3.1) * v * 60);
  // Small vertical travel: the chips must never reach the label row above.
  const y = useTransform(scatter, (v) => (i % 2 ? 1 : -1) * v * 28);
  const opacity = useTransform(scatter, [0, 0.9], [1, 0.25]);
  const rotate = useTransform(scatter, (v) => v * (i % 2 ? 18 : -18));
  return (
    <motion.span style={{ x, y, opacity, rotate }} className="cb-mono rounded-md border border-white/25 px-3 py-2 text-[14px]">
      {word}
    </motion.span>
  );
}
export function Shatter() {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'center center'] });
  const scatter = useTransform(scrollYProgress, [0, 1], [0, 1]);
  // Split on the " · " separators, not on every space: the old split(' ')
  // made lone "·" separators render as their own chips (round-3 live check).
  const words = 'SendAuthorization · 0.1 QOR · unknown grantee · still live'.split(' · ');
  return (
    <section ref={ref} className="mx-auto max-w-[1200px] scroll-mt-6 px-[var(--cb-gut)] py-24">
      <h2 className="text-balance font-display text-[clamp(32px,4.5vw,52px)] font-black leading-[1.05] tracking-tight">
        Before: a grant that stays live. After: taken back.
      </h2>
      <div className="mt-10 grid gap-6 md:grid-cols-2">
        <div className="rounded-[20px] bg-dark p-8 text-white" data-dark>
          {/* Solid pill, full contrast, above the scatter field: the label
              must never be covered by a faded tile or sit on weak contrast. */}
          <p className="cb-mono relative z-10 inline-flex rounded-full bg-paper px-3 py-1 text-[12px] font-bold uppercase tracking-wide text-ink">Before · what you gave away</p>
          <div className="mt-8 flex flex-wrap gap-2" aria-hidden>
            {words.map((w, i) => (
              <ShatterWord key={w} word={w} i={i} scatter={scatter} />
            ))}
          </div>
          <p className="mt-6 text-white/80">
            A grant you forgot about keeps working until someone uses it — or until you notice it.
          </p>
        </div>
        <div className="rounded-[20px] border-2 border-claw bg-surface p-8">
          <p className="cb-mono text-[12px] font-bold uppercase tracking-wide text-claw">After · the steady rule</p>
          <p className="mt-6 font-display text-[26px] font-black leading-tight">
            The agent can only revoke. It can never spend.
          </p>
          <p className="mt-4 text-inksoft">
            One authorisation from the install: <span className="cb-mono text-[14px] text-ink">GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke)</span>, expiring in 7 days. A compromised agent key can cause griefing — revoking a grant you wanted — not theft.
          </p>
        </div>
      </div>
    </section>
  );
}

export function ExpandingCta({ appHref }: { appHref: string }) {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'start start'] });
  // Transform-only expansion (scaleX). Border-radius is NOT animated:
  // only transform/opacity animate per frame.
  const scaleX = useTransform(scrollYProgress, [0, 0.85], [0.9, 1]);
  const ctaBg = useLazyBackground('/stage-bg.webp', '/stage-bg-large.webp');
  return (
    <section ref={ref} className="pb-0 pt-10">
      <motion.div
        ref={ctaBg.ref as never}
        className="relative overflow-hidden bg-dark text-white"
        style={{ scaleX, backgroundImage: ctaBg.style.backgroundImage, backgroundSize: 'cover', backgroundPosition: 'center' }}
        data-dark
      >
        <Lattice variant="dark" spacing={30} intensity={0.9} scrollFollow={false} />
        <div className="relative mx-auto max-w-[900px] px-[var(--cb-gut)] py-24 text-center">
          <Rise as="h2" className="font-display text-[clamp(36px,6vw,64px)] font-black leading-[1.02] tracking-tight" text="Watch your grants." />
          <p className="mx-auto mt-4 max-w-[560px] text-[17px] text-white/80">
            Open the dashboard. See your grants, the decisions, and the signed log. No key or mnemonic ever enters this app.
          </p>
          <Link className="cb-btn cb-btn--light mt-8" to={appHref}>
            <span>Open the app</span>
            <span className="cb-btn__arrow" aria-hidden>→</span>
          </Link>
        </div>
      </motion.div>
      <footer className="mx-auto grid max-w-[1200px] gap-8 px-[var(--cb-gut)] py-14 text-[15px] md:grid-cols-3">
        <div>
          <p className="font-display text-[18px] font-black">Clawback</p>
          <p className="mt-2 text-inksoft">A revoke-only agent for QoreChain testnet (qorechain-diana, EVM 9800). Testnet only — no mainnet claim.</p>
        </div>
        <div>
          <p className="font-bold">Scope</p>
          <p className="mt-2 text-inksoft">Revokes Cosmos authz grants and feegrant allowances that break your rules — proven live 29 Nov 2026 (C184A33E… height 10986637, code 0). Cannot close EVM windows or remove EIP-7702 delegations.</p>
        </div>
        <div>
          <p className="font-bold">Links</p>
          <p className="mt-2 space-y-2">
            <Link className="flex min-h-[44px] items-center text-claw underline" to="/app">Dashboard</Link>
            <a className="flex min-h-[44px] items-center text-claw underline" href="https://explore.qore.network" target="_blank" rel="noreferrer">QoreChain explorer</a>
            <a className="flex min-h-[44px] items-center text-claw underline" href="https://api-testnet.qore.host/qorechain/ai/v1/stats" target="_blank" rel="noreferrer">AI stats (chain API)</a>
          </p>
        </div>
      </footer>
    </section>
  );
}
