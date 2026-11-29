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
  as tappable cells over three hand-drawn claw strokes. Hover/focus
  inspects one byte's hex (`byte # · 0xHEX`); scrolling scatters the cells
  like a grant being torn apart.
- **The threat shatter:** on scroll, the old grant's words
  ("SendAuthorization · no limit · unknown grantee · still live") disperse
  and fade while the revoke-only rule card holds steady.
- **The decision-log hash chain:** the dark stage draws the path
  owner grants → watcher flags → agent revokes → log hash, and shows a real
  SHA-256 of a decision-log entry that anyone can recompute.
- **The pinned story:** four steps (grant appears → flagged → revoked →
  spend refused) with a live grant-list preview keyed to the scroll step.
- **The proof wall:** dual marquees of real testnet transaction hashes,
  each linking to the explorer — not decorative, clickable records.

## Scope honesty (shown on the landing page, first screen of the app)

- AI stats are chain-reported counters. The chain flags transactions but
  takes no action on them (`txs_rejected` is 0 by design). The flag count
  is not protection.
- A grant and its spend can land in the same block (~1.43 s). Clawback
  cannot stop a same-block spend; a revoke lands in the next block.
- A compromised agent key can cause griefing (revoking legitimate grants),
  not theft — the agent can never spend.
