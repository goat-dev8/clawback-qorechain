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
- **One signature interaction:** The cut hero tears a grant slip in two on
  load (jagged clip-path edges, a claw tear line drawn with `pathLength=1`,
  a REVOKED stamp landing on the seam) over a generated paper backdrop
  (`public/hero-bg.webp`, text-free, 51 KB; large screens get
  `public/hero-bg-large.webp`, 2736×912 native, 93 KB — see the 4K rule
  below). The four steps sit in a 2×2
  grid — the horizontal carousel is gone (29 Nov 2026: it clipped panels
  and cut words mid-word). Hovering the
  ByteField in the dark stage inspects one byte of the `MsgRevoke` type URL
  (`byte # · 0xHEX`); the grid is always legible — the scatter effect was
  removed 29 Nov 2026 because it made the artefact unreadable.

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
  locking for backdrops only. Two generated textures, both text-free and
  inspected by eye (zero text, zero garbled artefacts): `public/stage-bg.webp`
  (1600×1067, 148 KB, palette locked to #16130f/#221d16/#b3271e), used as the
  dark-stage and closing CTA backdrop; `public/hero-bg.webp` (1600×1067,
  51 KB, light warm paper with dark-red claw strokes confined to the far
  right edge and an empty left 80%, torn bottom edge), used behind the
  CutHero content only, with the Lattice canvas on top.
- **4K image rule (29 Nov 2026): every raster asset has two sizes.**
  Large screens (≥1024px) get the large asset, small screens the small one
  (hero: `.cb-hero-bg` media query; stage: `useLazyBackground(url,
  largeUrl)`). Large files: `hero-bg-large.webp` 2736×912, 93 KB;
  `stage-bg-large.webp` 2736×912, 80 KB. HONEST LIMIT: the generator's
  real maximum is 2736px wide (two attempts at explicit 4K/3840 returned
  1920×1280 and 2736×912 — it caps at ~2.5M pixels total), so true 3840px
  sources are not producible here, and upscaling is banned — 2736px is
  the highest REAL resolution available, covering a 1920px viewport at
  1.42x with no visible pixelation (verified by 1920px screenshots). The
  large hero file is panoramic (3:1), so it is anchored `right top` — with
  `center` the cover crop would cut the claw strokes off the right edge.
  Never an AI UI screenshot, never garbled text.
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
- **ui-ux-pro-max (MIT, rules adapted — read in full 29 Nov 2026):**
  priority table 1–10 applied as a checklist: accessibility first (contrast
  ≥4.5:1, skip links on both pages, focus-visible outlines, dialog focus
  management on the pause sheet — focus in, Tab trap, Escape closes, focus
  returns to the opener; focus moves to `main` on route change); touch
  targets ≥44px with 8px+ spacing; performance (WebP backdrops, lazy
  backgrounds, route-split dashboard, content-visibility on heavy sections);
  one primary CTA per view; line-length control; no horizontal scroll;
  number formatting with tabular nums; fetch timeout (20 s) on every chain
  call so a dead API falls back to the snapshot instead of hanging. Where it
  contradicted an earlier binding rule, the earlier rule won: no cursor
  animation, no 3D, no copied raw code, no rival names.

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
  as tappable cells in normal flow under a claw strip, in the dark stage.
  Hover/focus inspects one byte's hex (`byte # · 0xHEX`). The grid is always
  a clean legible grid — the scatter effect was removed because it made the
  artefact unreadable exactly when a visitor inspects it. The caption can
  never be covered: strip, grid and caption are stacked in flow.
- **The proof wall:** one static list of the 8 real testnet transaction
  hashes, each linking to the explorer exactly once — not a marquee, no
  duplication.
- **The threat shatter:** on scroll, the old grant's words
  ("SendAuthorization · no limit · unknown grantee · still live") disperse
  and fade while the revoke-only rule card holds steady.
- **The decision-log hash chain:** the dark stage draws the path
  owner grants → watcher flags → agent revokes → log hash, and shows a real
  SHA-256 of a decision-log entry that anyone can recompute.
- **The horizontal Flow — REPLACED 29 Nov 2026 (harsh-check fix):** the
  carousel is gone. It clipped panels at the viewport edges, cut words
  mid-word, and let code spill outside its card. Now a 2×2 grid on
  desktop, a plain vertical stack on mobile: every step whole, every code
  line inside its own card, with a quiet whileInView rise per panel.
  Panel 4 keeps the green border. Each step is written once (the old
  `note` field duplicated the body text above and below the code).
- **The rich arc (29 Nov 2026):** the landing is 13 sections, each a
  different composition — scope table (the only table on the page, 5 rows:
  P0.4 is one probe covering both the 7702 delegation and the
  authenticator), threat model (attack → defence pairs), adversarial proof
  (a dense mono test report, 9 of 9 passed, every row linked to its real
  tx), run-it-yourself (numbered timeline with the real CLI commands from
  the watcher README). No two sections share a layout.
- **The dashboard (/app):** agent status visible at first glance
  (Watching/Paused), live grant state from the chain (lookup summary:
  "N live grants found — each is active until revoked or expired"), the
  decision log with real tx hashes, scope limits stated honestly, and the
  one action that matters (pause the agent — owner-signed, explained in a
  focus-managed sheet). No decorative numbers: the four chain counters are
  one strip with one tag, the two zero cards carry their explanation
  ("0 by design — the chain reports flags but takes no action"; "0 — the
  chain reports none scored"), and the walkthrough is RECORDED — the two
  real probe-run grants (good allow-listed grantee Kept, unknown grantee
  Revoked), each status computed by the rules engine under one policy, so
  the walkthrough and Decisions can never disagree again.
## The landing arc (13 sections, never the same composition twice)

1. **Normal top bar** — plain in-flow bar, no sticky header anywhere.
2. **The cut (hero)** — centred headline over a generated paper backdrop
   (regenerated 29 Nov 2026: claw strokes confined to the far right edge
   only, left 80% empty paper, so no stroke can ever cross the copy); a
   grant slip torn on load with ONE story — was live, now revoked
   (bottom half reads "status: REVOKED", halves part only 8px so they
   still read as one slip), REVOKED stamp on the seam. Below the slip, a
   dark live-preview panel ("The agent, at work — live on the page"):
   the two real revoke transactions (P0.1, P0.2) linked to the explorer,
   agent status, link to the app — the real product inside the hero, not
   a mock (reference lesson, 29 Nov 2026: Tillmark's dark mechanism panel
   + the dashboard previews framed over the art).
3. **Four steps in a 2×2 grid** — watch → detect → revoke → refused;
   every step whole, code inside its card; vertical stack on mobile.
4. **Scope table** — a real table: what Clawback can and cannot revoke,
   each row proved by its probe transaction (5 rows; P0.4 is one probe).
5. **Threat model** — attack → defence pairs joined by an arrow (a grant
   you forgot; the agent's key stolen; the same-block race).
6. **Dark stage** — decision log revealed line by line + the 31-byte
   artefact card on a basalt backdrop.
7. **Chain context, one quiet sentence** — the four AI counters as a single
   sourced sentence with a link, not a number grid.
8. **Ledger proof** — one ruled column of the 8 real recorded tx hashes.
9. **Adversarial proof** — dense mono test report, 9 of 9 passed, every
   row linked to its real tx (P0.1–P0.6, A1–A3).
10. **Before/after shatter** — 50/50 contrast: dark brittle legacy card
    whose words disperse on scroll vs the steady revoke-only rule card.
11. **Run it yourself** — numbered timeline (01/02/03) with the real CLI
    commands: test, grant the agent, watch.
12. **Checklist + CLI receipt** — self-drawing SVG checkmarks left,
    monospace verification receipt right.
13. **Expanding inset CTA → minimal footer** — accent card that scales in
    from an inset on scroll, then a 3-column footer with the scope disclaimer.

No two centred-heading grids, no two dark bands, no two heavy tables in a
row. The arc order itself is Clawback-only: the cut leads, the scope table
and threat model come before the log, the proof campaign sits between the
ledger and the shatter, and the run-it-yourself section comes before the
verify checklist.

## Card system (one system, three tiers — 29 Nov 2026)

- **Tier A, feature panels:** `rounded-[20px] p-8` — shatter cards, hero
  ByteField card, story preview panel.
- **Tier B, standard cards:** `rounded-[16px] p-5` — decision-log panels,
  CLI receipt, dashboard stat cards.
- **Tier C, list rows:** `rounded-[12px] p-4` — grant/decision rows, notices.
- Buttons: one primary per view (claw red), secondary ghost, agent-danger
  actions solid ink (`cb-btn--dark`); every interactive element has a
  visible `:focus-visible` outline. No ghost-everywhere buttons.

- **The cut (`src/components/cut-hero.tsx`):** the grant slip torn
  (jagged clip-path edges, claw tear line drawn with `pathLength=1`,
  REVOKED stamp that draws then floods) over the generated paper backdrop
  (strokes on the far right edge only — regenerated 29 Nov 2026 after the
  old backdrop's strokes crossed the subheading). Plays on mount — not on
  scroll-into-view, so the stamp is visible at first paint; reduced motion
  shows the finished state. The slip tells one story: was live, now
  revoked — never LIVE under a REVOKED stamp. Below it, the dark
  live-preview panel with the two real revoke txs (P0.1/P0.2, explorer
  links) and the agent status — the dashboard, previewed inside the hero.
- **Numbers:** `Count` renders the exact value instantly — no count-up.
  The old 1.6s count-up (restarted from 0 on every live poll) showed a
  different number in the strip from the hero line; one number, one source,
  one shared live fetch per session (module cache in `src/lib/data.ts`,
  60 s TTL, every page renders the same numbers with the same "live as of"
  time). The snapshot is re-captured from a live read with the true time
  (29 Nov 2026 05:41 EET, 88,711/848/0) and the UI formats its timestamp
  human-readably, never showing a future time ("just now" if the recorded
  time is ahead of the visitor's clock). One state label per block: LIVE
  or Recorded snapshot, never both.
  agreeing at every instant.

## Scope honesty (shown on the landing page, first screen of the app)

- AI stats are chain-reported counters. The chain flags transactions but
  takes no action on them (`txs_rejected` is 0 by design). The flag count
  is not protection.
- A grant and its spend can land in the same block (~1.43 s). Clawback
  cannot stop a same-block spend; a revoke lands in the next block.
- A compromised agent key can cause griefing (revoking legitimate grants),
  not theft — the agent can never spend.
