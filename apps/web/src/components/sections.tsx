import { AnimatePresence, motion, useMotionValueEvent, useScroll, useTransform } from 'framer-motion';
import { useRef, useState } from 'react';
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
  const { scrollY } = useScroll();
  const [pill, setPill] = useState(false);
  const [open, setOpen] = useState(false);
  useMotionValueEvent(scrollY, 'change', (y) => setPill(y > 40));
  return (
    <>
      {/* Plain header: the pill morph is a CSS transition. Do NOT use
          framer-motion `layout` here — it writes its own transform and
          breaks the translateX(-50%) centring of the pill. */}
      <header className={`cb-nav ${pill ? 'is-pill' : ''}`}>
        <Link to="/" className="flex items-center gap-2 font-display text-[20px] font-black tracking-tight text-ink no-underline" data-testid="brand-home">
          <ClawMark />
          Clawback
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
          <Link className="cb-btn cb-btn--primary whitespace-nowrap !min-h-[44px] !px-5 !py-2.5 !text-[15px]" to={appHref}>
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
            exit={{ clipPath: 'circle(0% at 92% 4%)' }}
            transition={{ duration: 0.55, ease: [0.65, 0, 0.35, 1] }}
          >
            <button className="absolute right-6 top-6 h-11 min-w-11 rounded-full border border-white/40 px-4 text-[15px] font-bold text-white" onClick={() => setOpen(false)}>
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

export type StoryStep = { title: string; body: string; panel: string };

export function Story({ steps }: { steps: StoryStep[] }) {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] });
  const [step, setStep] = useState(0);
  useMotionValueEvent(scrollYProgress, 'change', (p) =>
    setStep(Math.min(steps.length - 1, Math.floor(p * (steps.length + 0.0001)))),
  );
  const bar = useTransform(scrollYProgress, [0, 1], [0, 1]);
  return (
    <section ref={ref} className="cb-story scroll-mt-[96px]" id="story" aria-label="How Clawback works">
      <div className="cb-story__pin">
        <div className="mx-auto grid w-full max-w-[1200px] gap-10 px-[var(--cb-gut)] md:grid-cols-2">
          <div>
            <h2 className="font-display text-[clamp(32px,4.5vw,52px)] font-black leading-[1.05] tracking-tight">
              Grant appears. Flagged. Revoked. Spend refused.
            </h2>
            <div className="relative mt-8 border-l-2 border-hairline pl-6">
              <motion.div className="absolute left-[-2px] top-0 w-[2px] origin-top bg-claw" style={{ scaleY: bar, height: '100%' }} />
              {steps.map((s, i) => (
                <motion.div
                  key={s.title}
                  className="py-4"
                  animate={{ opacity: i === step ? 1 : 0.3 }}
                  data-testid={`story-step-${i}`}
                  data-active={i === step}
                >
                  <span className="cb-mono text-[13px] font-bold text-claw">{String(i + 1).padStart(2, '0')}</span>
                  <h3 className="mt-1 text-[20px] font-bold">{s.title}</h3>
                  <motion.p
                    initial={false}
                    animate={{ opacity: i === step ? 1 : 0 }}
                    transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                    className="h-[118px] overflow-hidden text-inksoft md:h-[88px]"
                    aria-hidden={i !== step}
                  >
                    {s.body}
                  </motion.p>
                </motion.div>
              ))}
            </div>
          </div>
          <div className="flex items-center">
            <div className="w-full rounded-[20px] border border-hairline bg-surface p-6 shadow-[0_2px_24px_rgba(23,19,12,0.06)]" data-testid="story-panel">
              <p className="cb-mono text-[12px] font-bold uppercase tracking-wide text-inksoft">Live preview · step {step + 1} of {steps.length}</p>
              <p className="cb-mono mt-4 whitespace-pre-wrap break-all text-[15px] leading-relaxed">{steps[step].panel}</p>
              <p className="mt-4 text-[14px] text-inksoft">
                {step === 3
                  ? 'The spend is refused with the authz error. The grant is gone; the grantee cannot use it again.'
                  : step === 2
                    ? 'The agent submits MsgExec{MsgRevoke}. The decision, the rule hit and the tx hash go into the signed log.'
                    : step === 1
                      ? 'Rules run first: unknown grantee, large limit. The plain-English summary is written for the owner.'
                      : 'The watcher reads new blocks and lists every grant where you are the granter.'}
              </p>
            </div>
          </div>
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
  const words = 'SendAuthorization · no limit · unknown grantee · still live'.split(' ');
  return (
    <section ref={ref} id="scope" className="mx-auto max-w-[1200px] scroll-mt-[96px] px-[var(--cb-gut)] py-24">
      <h2 className="font-display text-[clamp(32px,4.5vw,52px)] font-black leading-[1.05] tracking-tight">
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
            One authorisation: <span className="cb-mono text-[14px] text-ink">GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke)</span>, expiring in 7 days. A compromised agent key can cause griefing — revoking a grant you wanted — not theft.
          </p>
        </div>
      </div>
      <div className="mt-8 rounded-[16px] border border-hairline bg-surface p-6">
        <h3 className="text-[18px] font-bold">What Clawback cannot do — stated plainly</h3>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-inksoft">
          <li>It cannot close an open EVM window or remove an EIP-7702 delegation. Those need your own signature.</li>
          <li>It cannot stop a spend that lands in the same block as the grant (block time ~1.43 s). A revoke lands in the next block.</li>
          <li>It cannot use the AI precompiles 0x0B01 / 0x0B02 — they are not active on testnet.</li>
        </ul>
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
  const ctaBg = useLazyBackground('/stage-bg.webp');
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
          <p className="mt-2 text-inksoft">Revokes Cosmos authz grants and feegrant allowances. Cannot close EVM windows or remove EIP-7702 delegations.</p>
        </div>
        <div>
          <p className="font-bold">Links</p>
          <p className="mt-2 space-y-1">
            <Link className="block text-claw underline" to="/app">Dashboard</Link>
            <a className="block text-claw underline" href="https://explore.qore.network" target="_blank" rel="noreferrer">QoreChain explorer</a>
            <a className="block text-claw underline" href="https://api-testnet.qore.host/qorechain/ai/v1/stats" target="_blank" rel="noreferrer">AI stats (chain API)</a>
          </p>
        </div>
      </footer>
    </section>
  );
}
