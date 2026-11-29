import { motion, useReducedMotion } from 'framer-motion';

export type TagKind = 'LIVE' | 'RECORDED' | 'ILLUSTRATION' | 'SNAPSHOT';

export function Tag({ kind, title }: { kind: TagKind; title?: string }) {
  return (
    <span className={`cb-tag cb-tag--${kind.toLowerCase()}`} title={title}>
      {kind === 'LIVE' && <i className="cb-dot" aria-hidden />}
      {kind === 'SNAPSHOT' ? 'Recorded snapshot' : kind[0] + kind.slice(1).toLowerCase()}
    </span>
  );
}

/**
 * Count renders the exact value, immediately — never a count-up.
 * The old version animated 0 → value over 1.6s (and restarted from 0 on
 * every live update), so the stats strip showed a different number from
 * the hero line, which reads the same value instantly. One number, one
 * source: every rendering of a value must agree at every instant.
 */
export function Count({
  to,
  className,
  format = (n: number) => Math.round(n).toLocaleString('en-US'),
}: {
  to: number;
  className?: string;
  format?: (n: number) => string;
}) {
  return <span className={className}>{format(to)}</span>;
}

/**
 * FactRow — the dashboard's one row pattern. Label, then value, then an
 * optional status chip in a fixed 144px right column. The label, colon
 * and value render as adjacent text nodes ("Label: value") so copy that
 * tests assert on (e.g. "Verdict: Revoke") stays one contiguous string.
 * Long values (addresses, hashes) wrap with break-all; the status column
 * never squeezes the value — at 390px the value still gets ~200px.
 */
export function FactRow({
  label,
  value,
  status,
  detail,
  mono,
}: {
  label: string;
  value?: React.ReactNode;
  status?: React.ReactNode;
  detail?: React.ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-hairline py-2 last:border-b-0">
      <div className="min-w-0 flex-1">
        <span className="font-semibold">{label}</span>
        {value !== undefined ? (
          <>
            {': '}
            <span className={mono ? 'cb-mono break-all' : undefined}>{value}</span>
          </>
        ) : (
          ': '
        )}
        {detail !== undefined && <span className="mt-1 block text-[14px] leading-snug text-inksoft">{detail}</span>}
      </div>
      {status !== undefined && <span className="w-[144px] shrink-0 text-right">{status}</span>}
    </div>
  );
}

/** Small status chip for the FactRow right column (text, never an icon). */
export function StatusChip({ tone, children }: { tone: 'live' | 'kept' | 'revoke' | 'hold' | 'muted'; children: React.ReactNode }) {
  const tones = {
    live: 'bg-[#e7f2ea] text-kept',
    kept: 'bg-[#e7f2ea] text-kept',
    revoke: 'bg-[#fbeae8] text-claw',
    hold: 'bg-[#f3ead9] text-[#7a5b12]',
    muted: 'bg-surface text-inksoft border border-hairline',
  } as const;
  return (
    <span className={`inline-block rounded-full px-3 py-1 text-[13px] font-bold ${tones[tone]}`}>{children}</span>
  );
}

/**
 * Card — the dashboard's one card pattern. Sections use p-5, inner cards
 * p-4. No other padding scale on /app.
 */
export function Card({
  size = 'section',
  className = '',
  children,
  ...rest
}: {
  size?: 'section' | 'inner';
  className?: string;
  children: React.ReactNode;
} & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={`rounded-[16px] border border-hairline bg-surface ${size === 'section' ? 'p-5' : 'p-4'} ${className}`} {...rest}>
      {children}
    </div>
  );
}

/** Word-by-word masked headline rise; full phrase stays in aria-label. */
export function Rise({
  text,
  as = 'h2',
  className,
  delay = 0,
}: {
  text: string;
  as?: 'h1' | 'h2' | 'h3';
  className?: string;
  delay?: number;
}) {
  const still = useReducedMotion();
  const TagEl = motion[as] as typeof motion.h2;
  const words = text.split(' ');
  return (
    <TagEl
      className={className}
      initial={still ? 'show' : 'hide'}
      whileInView="show"
      viewport={{ once: true, amount: 0.4 }}
      aria-label={text}
    >
      <span aria-hidden>
        {words.map((word, i) => (
          <span key={`${i}-${word}`} className="cb-rise-mask">
            <motion.span
              style={{ display: 'inline-block' }}
              variants={{
                hide: { y: '105%' },
                show: { y: '0%', transition: { duration: 0.8, ease: [0.16, 1, 0.3, 1], delay: delay + i * 0.045 } },
              }}
            >
              {word}
            </motion.span>
          </span>
        ))}
      </span>
    </TagEl>
  );
}

const DRAW = { off: { strokeDashoffset: 1 }, on: { strokeDashoffset: 0 } };

/** Self-drawing SVG checkmark (pathLength=1). */
export function SvgCheck({ on }: { on: boolean }) {
  const still = useReducedMotion();
  const v = on || still;
  return (
    <svg viewBox="0 0 40 40" className="cb-check" width="40" height="40" aria-hidden>
      <circle cx="20" cy="20" r="17" className="cb-check__track" />
      <motion.circle
        cx="20"
        cy="20"
        r="17"
        className="cb-check__ring"
        pathLength={1}
        strokeDasharray="1 1"
        variants={DRAW}
        initial={still ? 'on' : 'off'}
        animate={v ? 'on' : 'off'}
        transition={{ duration: 0.7, ease: [0.65, 0, 0.35, 1] }}
        style={{ rotate: -90, transformOrigin: '50% 50%' }}
      />
      <motion.path
        d="M12.5 20.5 18 26l10-11"
        className="cb-check__tick"
        pathLength={1}
        strokeDasharray="1 1"
        variants={DRAW}
        initial={still ? 'on' : 'off'}
        animate={v ? 'on' : 'off'}
        transition={{ duration: 0.4, delay: v && !still ? 0.55 : 0 }}
      />
    </svg>
  );
}
