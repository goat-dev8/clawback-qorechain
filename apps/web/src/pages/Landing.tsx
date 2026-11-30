import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { DECISION_LOG_ADDRESS, DECISION_LOG_ANCHORS_RECORDED_COUNT, DECISION_LOG_DEPLOY_BLOCK, EXPLORER_ADDRESS, EXPLORER_TX, MSG_REVOKE_BYTES, SNAPSHOT, fetchDecisionLogAnchors, fetchLiveStats, formatCaptured, formatClockSeconds, getLiveFetchedAt, type AiStats, type DecisionLogAnchorStatus } from '../lib/data';
import { Count, SvgCheck, Tag } from '../components/primitives';
import { ByteField } from '../components/canvas';
import { CutHero } from '../components/cut-hero';
import { useLazyBackground } from '../components/lazy-bg';
import { ExpandingCta, Flow, Nav, Shatter, type FlowStep } from '../components/sections';
import { AdversarialProof, RunItYourself, ScopeTable, ThreatModel } from '../components/rich-sections';

const FLOW_STEPS: FlowStep[] = [
  {
    title: 'A grant appears',
    body: 'You granted a dApp permission to spend from your account — or someone else did, with your signature. The watcher reads new blocks and lists every grant where you are the granter.',
    panel: 'grants(granter: you)\n→ SendAuthorization · 0.05 QOR\n  grantee: qor1h3y6a…k9prn\n→ SendAuthorization · 0.1 QOR\n  grantee: qor1xstz3…kzh2s',
  },
  {
    title: 'The watcher flags it',
    body: 'Rules run first: unknown grantee, send to an address you never listed. The chain AI flag count is shown for context only.',
    panel: 'rule hit: unknown-grantee\nrule hit: send-to-unknown\nsummary: “This grant lets an\naddress you never listed\nspend up to 0.1 QOR.”',
  },
  {
    title: 'The agent revokes it',
    body: 'The agent submits MsgExec{MsgRevoke} with its own hybrid-signed transaction. The install grants it exactly one authorisation — revoke — so it can do nothing else.',
    panel: 'MsgExec {\n  grantee: agent\n  msgs: [MsgRevoke {\n    granter: you\n    grantee: qor1xstz3…kzh2s\n    msg_type_url: MsgSend\n  }]\n}',
  },
  {
    title: 'The next spend is refused',
    body: 'Refresh the grants list: the unknown grant is gone. The next spend from that grantee is refused with the authz error.',
    panel: 'grants(granter: you)\n→ SendAuthorization · 0.05 QOR\n  grantee: qor1h3y6a…k9prn\n\nspend(qor1xstz3…) →\nERROR: unauthorized (authz)',
  },
];

const CHECKS = [
  {
    title: 'Read the scope table first',
    body: 'Authz grants: revocable. Feegrants: revocable by the watcher — proven live 29 Nov 2026 (C184A33E… height 10986637, code 0). EVM windows and EIP-7702 delegations: not revocable through authz. The limit is on this page, not buried in a doc.',
  },
  {
    title: 'Check the chain numbers yourself',
    body: 'Every counter below is either live from the chain API or a recorded snapshot with its capture date. The flag count is chain-reported, not acted on.',
  },
  {
    title: 'Verify the decision-log hash',
    body: 'Every decision is hashed and logged. The sample entry hash is on this page; recompute it from the JSON in public/snapshot.json.',
  },
  {
    title: 'Try the dashboard without a key',
    body: 'Open /app. Paste a public address (never a key) to read that account’s live grants. Nothing here asks you to sign.',
  },
];

const LOG_LINES = [
  '{',
  '  "decision": "revoke",',
  '  "granter": "qore1owner",',
  '  "grantee": "qore1unknown",',
  '  "msg_type_url": "/cosmos.authz.v1beta1.MsgRevoke",',
  '  "rule": "unknown-grantee",',
  '  "captured": "2026-11-29"',
  '}',
];

/**
 * Clawback's arc — rebuilt from the root, deliberately NOT the shared
 * template (no hero-left/card-right, no stats grid, no pinned vertical
 * steps, no sticky header at all):
 *   1. Normal top bar (scrolls away — nothing sticky on this page)
 *   2. The cut: a grant slip torn in front of the visitor (centred hero)
 *   3. Four steps in a 2×2 grid: watch → detect → revoke → refused
 *      (was a horizontal carousel; replaced 29 Nov 2026 — the carousel
 *      clipped panels at the viewport edges and cut words mid-word.
 *      The grid shows every step whole, with a quiet scroll rise.)
 *   4. Scope table: what Clawback can and cannot revoke (a real table)
 *   5. Threat model: attack → defence pairs joined by an arrow
 *   6. Dark stage: the decision log revealed line by line + the 31-byte
 *      artefact card
 *   7. Chain context, one quiet sentence (single source of truth)
 *   8. Ledger proof: one ruled column of real tx hashes (not a card grid)
 *   9. Adversarial proof: a dense mono test report, 9 of 9 passed
 *  10. Before/after shatter (a grant that stays live vs the steady rule)
 *  11. Run it yourself: a numbered timeline with real commands
 *  12. Checklist + CLI receipt
 *  13. Expanding CTA + minimal footer
 * Every section has a different composition from its neighbours, and
 * every number comes from one shared live/snapshot state.
 */
export default function Landing() {
  const darkBg = useLazyBackground('/stage-bg.webp', '/stage-bg-large.webp');
  const [stats, setStats] = useState<{ data: AiStats; source: 'live' | 'snapshot'; fetchedAt: number | null }>({
    data: SNAPSHOT.stats,
    source: 'snapshot',
    fetchedAt: null,
  });

  // Deep links from elsewhere (e.g. the dashboard's "How to grant the
  // agent" link to /#run): jump to the anchored section on arrival.
  // Lenis owns smooth scrolling for in-page anchors; this is the
  // cross-page case, where the browser has nothing to jump to yet.
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash) return;
    const t = setTimeout(() => {
      document.querySelector(hash)?.scrollIntoView();
    }, 100);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      const next = await fetchLiveStats();
      if (alive && next) setStats({ data: next, source: 'live', fetchedAt: getLiveFetchedAt() });
    };
    poll();
    const id = setInterval(poll, 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  // DecisionLogV2 anchors, read live on this visit (30 Nov 2026):
  // anchored(hash) + anchoredBy(hash) + anchorStatus(hash) +
  // challengeDeadline(hash) via eth_call to the Diana EVM
  // contract, plus reputation(agent) and agentNonce(agent) as the
  // live on-chain anchor count, plus the live tail from
  // DecisionAnchored events (eth_getLogs); recorded fallback
  // (contracts/deployment-v2.json) when the read fails, tagged
  // RECORDED — same read as the dashboard.
  const [anchors, setAnchors] = useState<DecisionLogAnchorStatus[] | null>(null);
  const [liveAnchorTotal, setLiveAnchorTotal] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    fetchDecisionLogAnchors()
      .then((res) => {
        if (alive) {
          setAnchors(res.rows);
          setLiveAnchorTotal(res.liveTotal);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const s = stats.data;
  return (
    <main id="main" tabIndex={-1} className="bg-paper text-ink" data-testid="landing">
      <a href="#main" className="cb-skip">Skip to content</a>
      <Nav
        links={[
          ['How it works', '#story'],
          ['Scope', '#scope'],
          ['Proof', '#proof'],
          ['Run it', '#run'],
          ['Verify', '#verify'],
        ]}
        appHref="/app"
      />

      {/* 2 — The cut: a grant torn in front of the visitor */}
      <CutHero stats={stats} />

      {/* 3 — Four steps in a 2×2 grid: watch → detect → revoke → refused */}
      <Flow steps={FLOW_STEPS} />

      {/* 4 — Scope table: what it can and cannot revoke */}
      <ScopeTable />

      {/* 5 — Threat model: attack → defence */}
      <ThreatModel />

      {/* 6 — Dark stage: the decision log, revealed line by line */}
      <section ref={darkBg.ref} className="scroll-mt-6 bg-dark py-24 text-white" data-dark id="log" style={darkBg.style}>
        <div className="mx-auto max-w-[1200px] px-[var(--cb-gut)]">
          <div className="grid gap-10 md:grid-cols-2">
            <div>
              <h2 className="text-balance font-display text-[clamp(32px,4.5vw,52px)] font-black leading-[1.05] tracking-tight">
                Every decision leaves a record.
              </h2>
              <p className="mt-5 max-w-[480px] text-[17px] text-white/80">
                Input data, rule hit, plain-English summary, and tx hash — hashed and written to
                a signed log. Anyone can recompute the hash and check the entry. The log is
                revealed line by line, the way it is written: one decision at a time.
              </p>
            </div>
            <div className="rounded-[16px] border border-white/15 bg-darksoft p-5">
              <p className="cb-mono text-[12px] font-bold uppercase tracking-wide text-white/60">Decision log · sample entry</p>
              <motion.div
                className="cb-mono mt-4 whitespace-pre-wrap text-[13px] leading-relaxed text-white/90"
                data-testid="log-lines"
                initial="hidden"
                whileInView="show"
                viewport={{ once: true, margin: '-80px' }}
                variants={{ show: { transition: { staggerChildren: 0.12 } } }}
              >
                {LOG_LINES.map((line, i) => (
                  <motion.p
                    key={i}
                    data-testid={`log-line-${i}`}
                    variants={{ hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0 } }}
                  >
                    {line === '' ? ' ' : line}
                  </motion.p>
                ))}
                <motion.p
                  data-testid="log-line-hash"
                  variants={{ hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0 } }}
                  className="mt-4 text-white/80"
                >
                  sha256{' '}
                  <span className="text-white">79aeaae323e7e488732979986ac2a14500f511269f6818a4ef2fd7d7b5505935</span>
                </motion.p>
              </motion.div>
              <div className="mt-4">
                <Tag kind="RECORDED" title="Sample entry in public/snapshot.json; hash computed locally with SHA-256" />
                <p className="mt-2 text-[14px] leading-relaxed text-white/70">
                  Sample entry — recompute it: minify these six fields to one line, in this
                  order, and SHA-256 it. The same entry is in <span className="cb-mono">public/snapshot.json</span>{' '}
                  (<span className="cb-mono">decision_log_sample</span>) — hash that object minus
                  its <span className="cb-mono">sha256</span> field and you get the same hash.
                  The exact command is in the CLI receipt below.
                </p>
              </div>
              {/* DecisionLogV2 contract — the recorded anchors + the live-discovered tail, read live. */}
              <div className="mt-6 border-t border-white/15 pt-4" data-testid="decision-log-contract">
                <p className="cb-mono text-[12px] font-bold uppercase tracking-wide text-white/60">DecisionLog · on-chain anchors</p>
                <p className="cb-mono mt-2 break-all text-[13px] leading-relaxed">
                  <a className="text-white underline" href={EXPLORER_ADDRESS(DECISION_LOG_ADDRESS)} target="_blank" rel="noreferrer" title={DECISION_LOG_ADDRESS}>
                    {DECISION_LOG_ADDRESS}
                  </a>
                </p>
                <p className="mt-1 text-[13px] text-white/60">
                  Diana EVM · chain 9800 · deployed block {DECISION_LOG_DEPLOY_BLOCK} ·{' '}
                  {liveAnchorTotal != null ? `${liveAnchorTotal} anchors on chain (agentNonce, live)` : `${DECISION_LOG_ANCHORS_RECORDED_COUNT} anchors recorded`} ·{' '}
                  <Tag
                    kind={anchors && anchors.every((a) => a.source === 'live') ? 'LIVE' : 'RECORDED'}
                    title={
                      anchors && anchors.every((a) => a.source === 'live')
                        ? `anchored() + anchoredBy() + anchorStatus() + reputation() + agentNonce() read live via eth_call on this visit, plus the live tail from DecisionAnchored events (eth_getLogs)${anchors[0]?.fetchedAt ? `, as of ${formatClockSeconds(anchors[0].fetchedAt)}` : ''}`
                        : 'Recorded 30 Nov 2026 (contracts/deployment-v2.json) — the live eth_call did not land on this visit'
                    }
                  />
                </p>
                <ul className="mt-3 space-y-2">
                  {(anchors ?? []).map((a) => (
                    <li key={a.label} className="cb-mono text-[13px] leading-relaxed text-white/90" data-testid={`decision-log-anchor-${a.label}`}>
                      <span className="text-white">{a.label}</span>{' '}
                      <span title={a.hash}>{a.hash.slice(0, 10)}…{a.hash.slice(-6)}</span>{' '}
                      anchored()={a.anchored ? 'true' : 'false'} · {a.statusLabel} · rep {a.reputationLive} · challenge by block {a.challengeDeadlineLive} · by{' '}
                      <span title={a.anchoredByLive}>{a.anchoredByLive.slice(0, 10)}…{a.anchoredByLive.slice(-4)}</span>{' '}
                      ·{' '}
                      <a className="text-white underline" href={EXPLORER_TX(a.anchorTx)} target="_blank" rel="noreferrer" title={a.anchorTx}>
                        anchor tx · block {a.anchorBlock}
                      </a>{' '}
                      <Tag kind={a.source === 'live' ? 'LIVE' : 'RECORDED'} title={a.source === 'live' ? (a.liveDiscovered ? `Discovered live from DecisionAnchored events on this visit (label derived from the event nonce)${a.fetchedAt ? `, as of ${formatClockSeconds(a.fetchedAt)}` : ''}` : `Read live on this visit${a.fetchedAt ? `, as of ${formatClockSeconds(a.fetchedAt)}` : ''}`) : 'Recorded 29 Nov 2026 — the live eth_call did not land on this visit'} />
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-[14px] leading-relaxed text-white/70">
                  anchor-1 was challenged by owner veto and anchor-3 by self-contradiction
                  (reputation 100 → 80); anchor-2 settled unchallenged (+1 → 81); watcher-v2 is
                  the first anchor the watcher submitted itself through the v2 path. The six v1
                  anchors remain valid history on the v1 contract. The list shows the recorded
                  anchors plus the most recent anchors discovered live from DecisionAnchored
                  events; the watcher anchors a heartbeat every ~1200 blocks, so the live total
                  above keeps growing past the recorded rows.
                </p>
              </div>
            </div>
          </div>
          {/* The artefact: the 31 real bytes of the message being revoked. */}
          <div className="mt-14 rounded-[20px] border border-hairline bg-surface p-8 text-ink">
            <div className="grid gap-10 md:grid-cols-2">
              <div>
                <h3 className="font-display text-[26px] font-black leading-tight">
                  The artefact: 31 real bytes.
                </h3>
                <div className="mt-3">
                  <Tag kind="RECORDED" title="Bytes of /cosmos.authz.v1beta1.MsgRevoke" />
                </div>
                <p className="mt-3 max-w-[440px] text-[16px] leading-relaxed text-inksoft">
                  The artefact is built from the real thing: the 31 bytes of the message type the agent
                  is allowed to revoke. Tap or hover a cell to inspect one byte — the strip above is the
                  claw, the grid below is the type URL, one byte per cell.
                </p>
                <p className="cb-mono mt-6 text-[13px] leading-relaxed text-inksoft">
                  /cosmos.authz.v1beta1.MsgRevoke
                </p>
              </div>
              <ByteField bytes={MSG_REVOKE_BYTES} />
            </div>
          </div>
        </div>
      </section>

      {/* 7 — Chain context, one quiet sentence (was a 4-number grid).
          Same single live/snapshot state as the hero line — the numbers
          always agree, because there is only one source. */}
      <section className="border-y border-hairline bg-surface" aria-label="Chain AI statistics">
        <p className="cb-num mx-auto max-w-[1200px] px-[var(--cb-gut)] py-6 text-[15px] leading-relaxed text-inksoft">
          <span className="mr-2 inline-block w-[144px] shrink-0 align-middle">
            {stats.source === 'live' ? <Tag kind="LIVE" title={`Fetched from the chain API on this visit${stats.fetchedAt ? `, live as of ${formatClockSeconds(stats.fetchedAt)}` : ''}`} /> : <Tag kind="SNAPSHOT" title={`Recorded snapshot captured ${formatCaptured(SNAPSHOT.captured)}`} />}
          </span>{' '}
          {stats.source === 'live'
            ? `Live from the QoreChain AI module${stats.fetchedAt ? `, as of ${formatClockSeconds(stats.fetchedAt)}` : ''}.`
            : `Recorded snapshot captured ${formatCaptured(SNAPSHOT.captured)}. The page retries the live API every minute.`}{' '}
          Chain AI: <strong className="text-ink"><Count to={s.txs_routed} /></strong> transactions routed ·{' '}
          <strong className="text-ink"><Count to={s.txs_flagged} /></strong> flagged ·{' '}
          <strong className="text-ink"><Count to={s.txs_rejected} /></strong> rejected ·{' '}
          <strong className="text-ink"><Count to={s.contracts_scored} /></strong> contracts scored — the
          chain reports flags; it does not act on them. Rejected stays at 0 by design — that gap
          is why Clawback exists. Source:{' '}
          <a className="text-claw underline" href={SNAPSHOT.source} target="_blank" rel="noreferrer">api-testnet.qore.host/qorechain/ai/v1/stats</a>.
        </p>
      </section>

      {/* 8 — Ledger proof: one ruled column of real tx hashes */}
      <section id="proof" className="cb-cv mx-auto max-w-[1200px] scroll-mt-6 px-[var(--cb-gut)] py-24">
        <h2 className="text-balance font-display text-[clamp(32px,4.5vw,52px)] font-black leading-[1.05] tracking-tight">
          The chain is live. Here are its records.
        </h2>
        <p className="mt-4 max-w-[640px] text-[17px] text-inksoft">
          Real recent transactions from qorechain-diana testnet, captured 29 Nov 2026. These are
          ordinary chain transactions — not Clawback revocations. The first probe revocations
          are real and linked in the adversarial report below (P0.1, P0.2). The full live
          end-to-end (fresh accounts, grant → detect → revoke → verify) was run live on
          29 Nov 2026 with a fresh agent identity — the watcher itself revoked a dangerous
          grant (tx 8EB60B65…, height 10978102); see docs/EVIDENCE.md §8.
        </p>
        <ul className="mt-10 border-t border-hairline" aria-label="Recent chain transactions">
          {SNAPSHOT.recent_txs.map((t) => (
            <li key={t.hash} className="border-b border-hairline">
              <a
                href={EXPLORER_TX(t.hash)}
                target="_blank"
                rel="noreferrer"
                title={t.hash}
                aria-label={`Transaction ${t.hash} at height ${t.height}, code ${t.code}`}
                className="cb-mono flex min-h-[44px] items-center gap-3 px-1 py-3 text-[13px] text-ink no-underline"
              >
                <span className="shrink-0 text-claw">#{t.height}</span>
                <span className="min-w-0 flex-1 truncate">{t.hash.slice(0, 24)}…</span>
                <span className="shrink-0 text-kept">code {t.code}</span>
                <span className="shrink-0 text-inksoft" aria-hidden>↗</span>
              </a>
            </li>
          ))}
        </ul>
        <p className="pt-6 text-[14px] text-inksoft">
          <Tag kind="RECORDED" title="Read from GET /cosmos/tx/v1beta1/txs on 29 Nov 2026; full list in public/snapshot.json" />{' '}
          Click any hash to open it in the explorer.
        </p>
      </section>

      {/* 9 — Adversarial proof: the campaign that tried to break it */}
      <AdversarialProof />

      {/* 10 — Threat shatter / before-after */}
      <Shatter />

      {/* 11 — Run it yourself: three steps, real commands */}
      <RunItYourself />

      {/* 12 — Checklist & receipt */}
      <section id="verify" className="cb-cv mx-auto grid max-w-[1200px] grid-cols-[minmax(0,1fr)] scroll-mt-6 gap-10 px-[var(--cb-gut)] pb-24 pt-24 md:grid-cols-2">
        <div className="min-w-0">
          <h2 className="text-balance font-display text-[clamp(32px,4.5vw,52px)] font-black leading-[1.05] tracking-tight">
            Verify it yourself.
          </h2>
          <div className="mt-8 space-y-6">
            {CHECKS.map((c) => (
              <div key={c.title} className="flex gap-4">
                <SvgCheck on />
                <div>
                  <h3 className="text-[18px] font-bold">{c.title}</h3>
                  <p className="mt-1 text-inksoft">{c.body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="min-w-0 rounded-[16px] bg-dark p-5 text-white" data-dark>
          <p className="cb-mono text-[12px] font-bold uppercase tracking-wide text-white/60">CLI receipt · run these yourself</p>
          <pre className="cb-mono mt-4 overflow-x-auto whitespace-pre text-[13px] leading-relaxed text-white/90">{`# AI stats (chain-reported)
curl -s https://api-testnet.qore.host/qorechain/ai/v1/stats

# Grants for an owner address
curl -s https://api-testnet.qore.host/cosmos/authz/v1beta1/grants/granter/<ADDRESS>

# AI config: note anomaly_action is empty
curl -s https://api-testnet.qore.host/qorechain/ai/v1/config

# Decision-log sample hash: hash decision_log_sample minus sha256
node -e "const {sha256,...e}=require('./apps/web/public/snapshot.json').decision_log_sample;console.log(require('crypto').createHash('sha256').update(JSON.stringify(e)).digest('hex'))"`}</pre>
          <p className="mt-4 text-[14px] text-white/70">
            Pass total: 4 checks, 0 hidden steps. The app never asks for a key or a mnemonic.
          </p>
        </div>
      </section>

      {/* 13 — Expanding CTA + footer */}
      <ExpandingCta appHref="/app" />
    </main>
  );
}
