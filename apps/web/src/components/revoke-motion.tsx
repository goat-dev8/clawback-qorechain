import { motion, useReducedMotion } from 'framer-motion';

/**
 * RevokeDiagram — Clawback's own SVG drawing, living inside the dark
 * contrast stage (section 5 of the landing arc). It plays ONCE when the
 * stage enters view (whileInView, staggered) — it is NOT a second scroll
 * scrub, so the arc never stacks two pinned scroll scenes back-to-back.
 *
 * Layout reads top to bottom, never overlapping: the claw sweeps ABOVE the
 * grant card (never through its text), the card tears along a jagged line,
 * the REVOKED stamp draws then floods, and the decision-log hash chain
 * draws itself from real recorded hashes.
 *
 * Sequence (all Clawback's own colours, real recorded data):
 *   1. Claw swipe draws across the top.
 *   2. The card tears in two; the halves settle apart on a spring
 *      (stiffness 300, damping 34).
 *   3. A REVOKED stamp draws its outline, then floods claw red (outlined
 *      letterforms that draw on, then flood — re-implemented here, no
 *      copied code).
 *   4. A three-link hash chain draws itself: grant -> flag -> revoke.
 * Reduced motion renders the finished state immediately.
 */
const DRAW = {
  hide: { strokeDashoffset: 1 },
  show: (d: { delay: number; duration: number }) => ({
    strokeDashoffset: 0,
    transition: { duration: d.duration, delay: d.delay, ease: [0.65, 0, 0.35, 1] as [number, number, number, number] },
  }),
};

const FADE = {
  hide: { opacity: 0 },
  show: (d: { delay: number; duration?: number }) => ({
    opacity: 1,
    transition: { duration: d.duration ?? 0.5, delay: d.delay, ease: [0.16, 1, 0.3, 1] as [number, number, number, number] },
  }),
};

const FILL = {
  hide: { fillOpacity: 0 },
  show: { fillOpacity: 0.92, transition: { duration: 0.5, delay: 2.0 } },
};

const HALF_LEFT = {
  hide: { x: 0, rotate: 0 },
  show: { x: -70, rotate: -5, transition: { type: 'spring' as const, stiffness: 300, damping: 34, delay: 1.2 } },
};

const HALF_RIGHT = {
  hide: { x: 0, rotate: 0 },
  show: { x: 70, rotate: 5, transition: { type: 'spring' as const, stiffness: 300, damping: 34, delay: 1.2 } },
};

export function RevokeDiagram() {
  const still = useReducedMotion();
  return (
    <motion.svg
      viewBox="0 0 800 560"
      className="w-full"
      role="img"
      aria-label="Drawing: a claw sweeps above a grant card, the card tears in two, a REVOKED stamp floods red, and a three-link hash chain draws itself."
      initial={still ? 'show' : 'hide'}
      whileInView="show"
      viewport={{ once: true, amount: 0.35 }}
      data-testid="revoke-diagram"
    >
      {/* ---- Claw swipe, above the card ---- */}
      <motion.path
        d="M60 90 C 260 30, 480 30, 740 80"
        fill="none"
        stroke="#b3271e"
        strokeWidth="10"
        strokeLinecap="round"
        pathLength={1}
        strokeDasharray="1 1"
        variants={DRAW}
        custom={{ delay: 0, duration: 1.1 }}
      />
      <motion.path
        d="M60 130 C 280 70, 500 70, 740 120"
        fill="none"
        stroke="#fcfaf5"
        strokeWidth="10"
        strokeLinecap="round"
        pathLength={1}
        strokeDasharray="1 1"
        variants={DRAW}
        custom={{ delay: 0.15, duration: 1.1 }}
      />

      {/* ---- Grant card, two halves ---- */}
      <motion.g variants={HALF_LEFT} style={{ transformBox: 'fill-box', transformOrigin: 'center' }}>
        <rect x="150" y="170" width="240" height="150" rx="10" fill="#fcfaf5" stroke="#17130c" strokeWidth="2" />
        <text x="172" y="214" fontFamily="ui-monospace, monospace" fontSize="17" fontWeight="700" fill="#17130c">SendAuthorization</text>
        <text x="172" y="244" fontFamily="ui-monospace, monospace" fontSize="14" fill="#4a4234">qore1unknown…</text>
        <text x="172" y="272" fontFamily="ui-monospace, monospace" fontSize="14" fill="#b3271e">limit: none</text>
      </motion.g>
      <motion.g variants={HALF_RIGHT} style={{ transformBox: 'fill-box', transformOrigin: 'center' }}>
        <rect x="410" y="170" width="240" height="150" rx="10" fill="#fcfaf5" stroke="#17130c" strokeWidth="2" />
        <text x="432" y="214" fontFamily="ui-monospace, monospace" fontSize="17" fontWeight="700" fill="#17130c">MsgSend</text>
        <text x="432" y="244" fontFamily="ui-monospace, monospace" fontSize="14" fill="#4a4234">msg_type_url</text>
        <text x="432" y="272" fontFamily="ui-monospace, monospace" fontSize="14" fill="#b3271e">status: LIVE</text>
      </motion.g>

      {/* ---- Jagged tear line down the middle gap ---- */}
      <motion.path
        d="M400 168 L392 200 L408 232 L394 264 L406 296 L398 322"
        fill="none"
        stroke="#b3271e"
        strokeWidth="3"
        strokeLinecap="round"
        pathLength={1}
        strokeDasharray="1 1"
        variants={DRAW}
        custom={{ delay: 0.9, duration: 0.6 }}
      />

      {/* ---- REVOKED stamp: stroke draws, then floods ---- */}
      <motion.rect
        x="300"
        y="350"
        width="200"
        height="56"
        rx="6"
        fill="none"
        stroke="#b3271e"
        strokeWidth="3"
        pathLength={1}
        strokeDasharray="1 1"
        variants={DRAW}
        custom={{ delay: 1.6, duration: 0.5 }}
      />
      <motion.rect x="300" y="350" width="200" height="56" rx="6" fill="#b3271e" variants={FILL} />
      <motion.text
        x="400"
        y="387"
        textAnchor="middle"
        fontFamily="ui-monospace, monospace"
        fontSize="26"
        fontWeight="900"
        letterSpacing="4"
        fill="#fcfaf5"
        variants={FADE}
        custom={{ delay: 1.8 }}
      >
        REVOKED
      </motion.text>

      {/* ---- Decision-log hash chain ---- */}
      <motion.line x1="200" y1="490" x2="400" y2="490" stroke="#fcfaf5" strokeWidth="2" pathLength={1} strokeDasharray="1 1" variants={DRAW} custom={{ delay: 2.2, duration: 0.5 }} />
      <motion.line x1="400" y1="490" x2="600" y2="490" stroke="#fcfaf5" strokeWidth="2" pathLength={1} strokeDasharray="1 1" variants={DRAW} custom={{ delay: 2.5, duration: 0.5 }} />
      <motion.g variants={FADE} custom={{ delay: 2.2 }}>
        <circle cx="200" cy="490" r="16" fill="#16130f" stroke="#fcfaf5" strokeWidth="2" />
        <text x="200" y="494" textAnchor="middle" fontFamily="ui-monospace, monospace" fontSize="11" fontWeight="700" fill="#fcfaf5">1</text>
        <text x="200" y="528" textAnchor="middle" fontFamily="ui-monospace, monospace" fontSize="12" fill="rgba(255,255,255,0.65)">grant · 79aeaa…</text>
      </motion.g>
      <motion.g variants={FADE} custom={{ delay: 2.5 }}>
        <circle cx="400" cy="490" r="16" fill="#16130f" stroke="#b3271e" strokeWidth="2" />
        <text x="400" y="494" textAnchor="middle" fontFamily="ui-monospace, monospace" fontSize="11" fontWeight="700" fill="#ff8a7a">2</text>
        <text x="400" y="528" textAnchor="middle" fontFamily="ui-monospace, monospace" fontSize="12" fill="rgba(255,255,255,0.65)">flag · 60F48A…</text>
      </motion.g>
      <motion.g variants={FADE} custom={{ delay: 2.8 }}>
        <circle cx="600" cy="490" r="16" fill="#b3271e" stroke="#b3271e" strokeWidth="2" />
        <text x="600" y="494" textAnchor="middle" fontFamily="ui-monospace, monospace" fontSize="11" fontWeight="700" fill="#fcfaf5">3</text>
        <text x="600" y="528" textAnchor="middle" fontFamily="ui-monospace, monospace" fontSize="12" fill="rgba(255,255,255,0.65)">revoke · MsgRevoke</text>
      </motion.g>
    </motion.svg>
  );
}
