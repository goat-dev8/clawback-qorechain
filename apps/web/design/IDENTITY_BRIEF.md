# Identity Brief — Clawback

- **Core mechanism (2–8 words):** Take a permission back.
- **One true object:** A real authz grant being revoked — the bytes of the
  message type URL `/cosmos.authz.v1beta1.MsgRevoke` (31 bytes), rendered as
  the hero ByteField, plus the SHA-256 of a real decision-log entry:
  `79aeaae323e7e488732979986ac2a14500f511269f6818a4ef2fd7d7b5505935`
  (sample entry in `public/snapshot.json`, hash computed locally with
  SHA-256 over the entry JSON).
- **Audiences & jobs:**
  1. First-time visitor → understand in 5 seconds: a permission you gave
     can be taken back by an agent that can do nothing else.
  2. Evaluator / judge → verify claims with one command or one clickable
     record (checklist + CLI receipt; every tx hash links to the explorer).
  3. Returning owner → jump directly to `/app` to see grants, decisions,
     the log, and the pause-agent control.
- **Existing brand lock (extracted from this project's own tokens, never guessed):**
  - Ground / surface: `#f5f0e6` paper / `#fcfaf5` surface
  - Contrast dark stage: `#16130f`
  - Primary accent (< 5–10% viewport): claw red `#b3271e`
  - Kept/allowed green: `#1f6b3c` (used only for "kept" states)
  - Fonts: system display stack at weight 800–900 for headlines, system
    sans for body, `ui-monospace` for hashes, CLI commands, addresses.
- **One signature interaction:** Hovering the hero ByteField inspects one
  byte of the `MsgRevoke` type URL (`byte # · 0xHEX`); scrolling the pinned
  story pulls the grant apart — the grant appears, is flagged, is revoked,
  and the next spend is refused. The claw mark is drawn from the same bytes.

## What Clawback is not

- Not a general wallet protector. It revokes Cosmos authz grants and
  feegrant allowances only. It cannot close an EVM window or remove an
  EIP-7702 delegation — those need the owner's own signature.
- Not a manual revoker with a button. The agent watches and acts on its
  own, and can only revoke: the owner grants it exactly one authorization,
  `GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke)`, expiring in 7 days.
- No key or mnemonic ever enters this web app. The pause-agent control
  explains the owner-signed revoke; it does not sign anything in the browser.

## What each inspiration source contributed (read 29 Nov 2026, re-implemented — no raw code copied)

- **Hallmark (MIT, rules adapted):** the Floor gates run as the ship checklist —
  contrast ≥4.5:1, visible focus, reduced-motion clean, zero invented facts,
  phone layout at 390px verified in Playwright. Reflex gates: no tracked-caps
  eyebrow above any heading, no single accent-coloured word per headline, hero
  fills the first viewport. Brand-truth protocol: every number is LIVE /
  RECORDED / ILLUSTRATION with its source attached.
- **Taste Skill (MIT, rules adapted):** category posture `software` — one
  section per screen at desktop, equal left/right content edges (max-w 1200px
  + one gutter), real product UI in the Story preview instead of stock imagery,
  hero entrance + two dealt moments (threat shatter, revoke scene), verb+object
  CTAs only ("Open the app", "Watch my grants", "Read live grants"), copy lint
  run 29 Nov 2026: zero hype words, zero emoji in the UI.
- **Imagegen Skills (MIT, rules adapted):** composition variety + materiality
  locking for backdrops only. One generated texture, `public/stage-bg.webp`
  (1600×1067, 148 KB, palette locked to #16130f/#221d16/#b3271e, inspected by
  eye: zero text, zero garbled artefacts), used as the dark-stage and closing
  CTA backdrop only. Never an AI UI screenshot, never a hero image.
- **React Bits (MIT + Commons Clause — ideas only, re-implemented):** Split
  Text → the word-by-word `Rise` headline; Count Up → `Count` (now renders
  the exact value instantly — no count-up, so numbers never disagree);
  Scroll Reveal / Scroll Float → `whileInView` reveals and the linear
  scroll-scrubbed sections; Stroke Text → the REVOKED stamp that draws its
  outline, then floods with fill. Every pointer-dependent idea on the page
  (Tech Text, Warp Text, Depth Text, Variable Proximity, Text Cursor) was
  explicitly excluded by the no-cursor rule.
- **Pixel Perfect SVG (no licence found — technique only, re-implemented):**
  the page itself carried no usable detail; the normalised stroke-draw
  technique (`pathLength=1` + `strokeDashoffset`) is implemented from the
  skill's own spec in `SvgCheck`, the claw swipe, the tear line, the stamp
  outline and the hash-chain links.
- **Cursify (no licence found — springs only, cursors banned):** every
  cursor component on the page (follower, magnetic, trail, bubble, spotlight
  and the rest) is banned by rule and none is used. Taken only: the spring
  easing notion behind the scroll-scrubbed tear — the grant halves settle
  with the skill's own spring values (stiffness 300, damping 34) on the nav
  pill and the stamp flood. If a future Cursify idea follows the mouse, it
  stays out.

## Distinct identity (own colours, own motion, own drawings — 29 Nov 2026)

Clawback shares no animation or visual device with the other projects in
this workspace. What is deliberately NOT here, by binding rule:

- No custom cursor, no magnetic pull, no follower ring, no element that
  follows the mouse. The generic patterns-library `Magnetic` component was
  deleted outright (29 Nov 2026), its CTA wrappers unwrapped, and the
  lattice's pointer-parting/pointer-illumination removed — the lattice now
  only drifts with scroll and rings where you click. Plain CSS
  `cursor: pointer` on clickable elements is the native cursor and stays.
- No generic dot-grid hero, no glass cards, no glow orbs, no purple/blue
  gradients. The ground is warm paper `#f5f0e6`, the only saturated accent
  is claw red `#b3271e`, and the only green is the "kept" state `#1f6b3c`.

What is Clawback's own, built from its real data:

- **The claw ByteField:** the 31 bytes of `/cosmos.authz.v1beta1.MsgRevoke`
  as tappable cells in normal flow under a claw strip. Hover/focus
  inspects one byte's hex (`byte # · 0xHEX`); scrolling scatters the cells
  like a grant being torn apart. The caption can never be covered: strip,
  grid and caption are stacked in flow, caption paints above scattered cells.
- **The proof wall:** one static list of the 8 real testnet transaction
  hashes, each linking to the explorer exactly once — not a marquee, no
  duplication.
- **The threat shatter:** on scroll, the old grant's words
  ("SendAuthorization · no limit · unknown grantee · still live") disperse
  and fade while the revoke-only rule card holds steady.
- **The decision-log hash chain:** the dark stage draws the path
  owner grants → watcher flags → agent revokes → log hash, and shows a real
  SHA-256 of a decision-log entry that anyone can recompute.
- **The pinned story:** four steps (grant appears → flagged → revoked →
  spend refused) with a live grant-list preview keyed to the scroll step.
## The landing arc (8 sections, never the same composition twice)

1. **Artefact hero** — asymmetric editorial split (headline left, ByteField
   right), huge bold headline, 2 CTAs max.
2. **Proof first** — one static 2-column list of the 8 real recorded tx
   hashes, each linked to the explorer exactly once (evidence before story).
3. **Before/after shatter** — 50/50 contrast: dark brittle legacy card whose
   words disperse on scroll vs the steady revoke-only rule card.
4. **Full-bleed dark contrast stage** — dark basalt texture backdrop, the
   revoke SVG diagram (claw swipe → torn grant → REVOKED stamp → hash chain,
   drawn once on entry) full-width below the decision-log panel.
5. **Chain context, one quiet sentence** — the four AI counters as a single
   sourced sentence with a link, not a number grid.
6. **Pinned scroll story** — ~300vh sticky track, steps advance left, live
   grant preview right, scaleY progress bar. Late in the arc, not second.
7. **Checklist + CLI receipt** — self-drawing SVG checkmarks left, monospace
   verification receipt right.
8. **Expanding inset CTA → minimal footer** — accent card that scales in
   from an inset on scroll, then a 3-column footer with the scope disclaimer.

No two centred-heading grids, no two dark bands, no two heavy tables in a
row. The revoke drawing lives ONLY in section 4 — there is no second pinned
scroll scene anywhere on the page. The arc order itself is Clawback-only:
proof leads, the story comes late, the stats are a sentence.

## Card system (one system, three tiers — 29 Nov 2026)

- **Tier A, feature panels:** `rounded-[20px] p-8` — shatter cards, hero
  ByteField card, story preview panel.
- **Tier B, standard cards:** `rounded-[16px] p-5` — decision-log panels,
  CLI receipt, dashboard stat cards.
- **Tier C, list rows:** `rounded-[12px] p-4` — grant/decision rows, notices.
- Buttons: one primary per view (claw red), secondary ghost, agent-danger
  actions solid ink (`cb-btn--dark`); every interactive element has a
  visible `:focus-visible` outline. No ghost-everywhere buttons.

- **The revoke diagram (`src/components/revoke-motion.tsx`):** claw swipe,
  torn grant card, REVOKED stamp that draws then floods, three-link
  decision-log hash chain from real recorded hashes. Plays once on entry;
  reduced motion shows the finished state.
- **Numbers:** `Count` renders the exact value instantly — no count-up.
  The old 1.6s count-up (restarted from 0 on every live poll) showed a
  different number in the strip from the hero line; one number, one source,
  agreeing at every instant.

## Scope honesty (shown on the landing page, first screen of the app)

- AI stats are chain-reported counters. The chain flags transactions but
  takes no action on them (`txs_rejected` is 0 by design). The flag count
  is not protection.
- A grant and its spend can land in the same block (~1.43 s). Clawback
  cannot stop a same-block spend; a revoke lands in the next block.
- A compromised agent key can cause griefing (revoking legitimate grants),
  not theft — the agent can never spend.
