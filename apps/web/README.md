# Clawback — web app (landing + dashboard)

Revoke-only agent for QoreChain testnet (qorechain-diana, EVM 9800). Testnet only.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # tsc + vite build -> dist/
npm test           # vitest unit tests
npm run test:e2e   # Playwright (needs the production build; starts vite preview)
```

## What it is

- `/` — landing page. Paper ground, huge headline, one verb-first action.
  Built from the project's own identity (see `design/IDENTITY_BRIEF.md`):
  the hero is the 31 bytes of `/cosmos.authz.v1beta1.MsgRevoke`, and the
  proof wall is real chain transactions from `public/snapshot.json`.
- `/app` — owner dashboard: live grant lookup by public address, decisions,
  decision log, pause-agent control. No key or mnemonic is ever entered.

## Data honesty

Every number is tagged `LIVE`, `RECORDED` (snapshot), or `ILLUSTRATION`
(walkthrough). `public/snapshot.json` is the recorded fallback: AI stats
captured 29 Nov 2026 (87,379 routed / 846 flagged / 0 rejected) plus 8 real
recent testnet transactions. The page upgrades to `LIVE` when the chain API
answers; the chain API sends no CORS headers, so the browser goes through
the same-origin `/api/qore/*` proxy (Vite middleware locally, Vercel
rewrites in `vercel.json` when deployed).

## Scope (stated in the UI, not buried)

Revokes Cosmos authz grants and feegrant allowances only. Cannot close an
EVM window or remove an EIP-7702 delegation. Cannot stop a same-block spend.
A compromised agent key can cause griefing (revoking grants you wanted),
not theft — the agent can never spend.
