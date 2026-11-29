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
