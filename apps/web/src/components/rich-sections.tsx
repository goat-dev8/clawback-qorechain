import { EXPLORER_TX } from '../lib/data';
import { Tag } from './primitives';

/**
 * Rich-landing sections, each a different composition from its neighbours:
 *   ScopeTable      — a real table (the only table on the page)
 *   ThreatModel     — attack → defence pairs joined by an arrow
 *   AdversarialProof — a dense mono test report, 9 of 9 passed
 *   RunItYourself  — a numbered timeline (01/02/03) with command cards
 * Every hash below is a real testnet transaction from the probe run of
 * 29 Nov 2026 (packages/probes/PROBE_REPORT.md, heights ~10,940,000).
 * Refused actions have no hash: the chain refused them at broadcast,
 * so no transaction was ever included.
 */

const PROBE_REPORT_URL =
  'https://github.com/goat-dev8/clawback-qorechain/blob/main/packages/probes/PROBE_REPORT.md';

function TxLink({ hash, label }: { hash: string; label?: string }) {
  return (
    <a
      className="cb-mono text-claw underline"
      href={EXPLORER_TX(hash)}
      target="_blank"
      rel="noreferrer"
      title={hash}
      aria-label={`Transaction ${hash}`}
    >
      {label ?? `${hash.slice(0, 8)}…`}
    </a>
  );
}

/* ------------------------------------------------------------------ */
/* 4 — Scope table: what Clawback can and cannot revoke                */
/* ------------------------------------------------------------------ */

const SCOPE_ROWS: {
  permission: string;
  can: boolean;
  note: string;
  evidence: React.ReactNode;
}[] = [
  {
    permission: 'Cosmos authz grant (MsgRevoke via MsgExec)',
    can: true,
    note: 'This is the product.',
    evidence: (
      <>
        P0.1 (probe run) · <TxLink hash="ED4B77B7F454607BB8C2C9E256F85CCE8A115A239A874165C49E9C44F4B016BE" /> · code 0 · height 10941003 · grant gone, 1 → 0
      </>
    ),
  },
  {
    permission: 'Feegrant allowance (MsgRevokeAllowance via MsgExec)',
    can: true,
    note: 'Probe D passed 29 Nov 2026 (grant 084B728B… / revoke A65CFF0A…), and since W-1 (29 Nov 2026 evening) the watcher revokes feegrant allowances that break the rules — proven live (C184A33E… height 10986637, code 0; post-revoke spend refused code 38). The install grants MsgRevoke only; the live agent also holds a MsgRevokeAllowance grant from the deployer (expires 2026-12-07T06:49:08Z), which the watcher uses for rule-breaking allowances — see the dashboard install card.',
    evidence: (
      <>
        P0.2 · <TxLink hash="DACEE91BE147BB210CD15AA41977817068CAA18C69314EFF8F74C471172DAEC4" /> · code 0 · height 10941007 · allowance gone — the earlier agent-side proof; the watcher revokes feegrants live since W-1 (<TxLink hash="C184A33EA70867B828DCD3856261FF56D6EF2D74AF25E8F92599F06DF24130CB" label="C184A33E…" /> · code 0 · height 10986637)
      </>
    ),
  },
  {
    permission: 'Open EVM window (MsgCloseEVMWindow)',
    can: false,
    note: 'The chain refuses it inside authz.',
    evidence: <>P0.3 · code 4 · refused at broadcast — no tx hash</>,
  },
  {
    /* P0.4 is ONE probe in the probe report: it tried to clear a 7702
       delegation AND revoke an authenticator, and the chain refused
       both (code 4, no tx). One row, one ID — never two rows sharing
       an ID. */
    permission: 'EIP-7702 delegation (MsgClearEVMDelegation) / abstract-account authenticator (MsgRevokeAuthenticator)',
    can: false,
    note: 'One probe, two refusals: the chain refuses both inside authz.',
    evidence: <>P0.4 · code 4 · refused at broadcast — no tx hash</>,
  },
  {
    permission: 'MsgGrant / MsgUnlockEarly via authz',
    can: false,
    note: 'Refused inside authz — even granting is refused.',
    evidence: (
      <>
        code 4 · <span className="cb-mono">C777C6F0…</span> refused at broadcast — never included
      </>
    ),
  },
];

export function ScopeTable() {
  return (
    <section id="scope" className="mx-auto max-w-[1200px] scroll-mt-6 px-[var(--cb-gut)] py-24" data-testid="scope-table">
      <h2 className="text-balance font-display text-[clamp(32px,4.5vw,52px)] font-black leading-[1.05] tracking-tight">
        What Clawback can — and cannot — revoke.
      </h2>
      <p className="mt-4 max-w-[640px] text-[17px] text-inksoft">
        The limit is not buried in a doc. It is a table, on the page, with the transaction
        that proves each row.
      </p>
      {/* The table is 640px wide by design (three columns with evidence
          text) — on a 390px phone it scrolls INSIDE this container and
          never pushes the page wider (nightly QA 29 Nov 2026, C-2:
          page stayed 375/375). The region is keyboard-focusable so the
          sideways scroll works without a mouse, and the hint below only
          shows on small screens, where the scroll is actually needed. */}
      <div className="mt-10 overflow-x-auto" tabIndex={0} role="region" aria-label="Permissions table — scroll sideways to see all columns">
        <table className="w-full min-w-[640px] border-collapse text-left text-[15px]">
          <caption className="sr-only">
            Permissions Clawback can and cannot revoke, with the probe evidence for each row
          </caption>
          <thead>
            <tr className="border-b-2 border-ink">
              <th scope="col" className="py-3 pr-4 font-black">Permission</th>
              <th scope="col" className="w-[110px] py-3 pr-4 font-black">Revocable?</th>
              <th scope="col" className="py-3 font-black">Evidence</th>
            </tr>
          </thead>
          <tbody>
            {SCOPE_ROWS.map((row) => (
              <tr key={row.permission} className="border-b border-hairline align-top" data-testid="scope-row">
                <th scope="row" className="py-4 pr-4 font-bold">
                  <span className="cb-mono text-[14px]" style={{ wordBreak: 'normal', overflowWrap: 'break-word' }}>{row.permission}</span>
                  <span className="mt-1 block text-[14px] font-normal text-inksoft">{row.note}</span>
                </th>
                <td className="py-4 pr-4">
                  {row.can ? (
                    <span className="inline-flex min-h-[28px] items-center rounded-full bg-[#e7f2ea] px-3 text-[13px] font-bold text-kept">Yes</span>
                  ) : (
                    <span className="inline-flex min-h-[28px] items-center rounded-full bg-[#fbeae8] px-3 text-[13px] font-bold text-claw">No</span>
                  )}
                </td>
                <td className="py-4 text-[14px] leading-relaxed text-inksoft">{row.evidence}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[13px] text-inksoft sm:hidden" aria-hidden>
        Swipe the table sideways → to see the evidence column.
      </p>
      <p className="mt-6 max-w-[720px] text-[14px] leading-relaxed text-inksoft">
        <Tag kind="RECORDED" title="Verified live 29 Nov 2026, heights ~10,940,000; full report in packages/probes/PROBE_REPORT.md" />{' '}
        The refusal is chain-level: the consent limiter (<span className="cb-mono">pqc-consent-authz-limiter</span>) is
        enabled on testnet, and the refused list is in the chain code. EVM windows and EIP-7702
        delegations are shown to the owner read-only — only the owner&apos;s own signature can
        change them.{' '}
        <a className="text-claw underline" href={PROBE_REPORT_URL} target="_blank" rel="noreferrer">
          Full probe report
        </a>
        .
      </p>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* 5 — Threat model: the attack, then what Clawback does about it      */
/* ------------------------------------------------------------------ */

const THREATS: {
  attack: string;
  attackBody: string;
  defence: string;
  defenceBody: React.ReactNode;
}[] = [
  {
    attack: 'A grant you forgot',
    attackBody:
      'You granted a dApp permission months ago. It is still open. Anyone holding that grantee key can spend from your account.',
    defence: 'The watcher finds it; the agent takes it back',
    defenceBody: (
      <>
        The watcher lists every grant where you are the granter and the agent revokes the ones
        that break your rules — proven on chain: a grant revoked, 1 → 0 (
        <TxLink hash="ED4B77B7F454607BB8C2C9E256F85CCE8A115A239A874165C49E9C44F4B016BE" label="ED4B77B7…" />{' '}
        height 10941003).
      </>
    ),
  },
  {
    attack: 'The agent’s own key is stolen',
    attackBody:
      'A compromised agent key is the nightmare of every agent design. If the agent can move money, the attacker owns your account.',
    defence: 'It can only revoke — the spend is refused',
    defenceBody: (
      <>
        A stolen agent key cannot spend your funds: the chain refused the spend with code 2 (
        <TxLink hash="7168CDACF2B1F669C5DF57B6FB4A7AD44F5EE6A58A5DFB566E4D43F1925096DF" label="7168CDAC…" />{' '}
        height 10941077). The worst case is griefing — it revokes a good grant (
        <TxLink hash="0010FCF9271BB5479D94BCFCD8F53001DF1F0C34595EDBC75AA484D3D40D66E9" label="0010FCF9…" />{' '}
        height 10941079) — and you restore it (
        <TxLink hash="1A66908B6499B31C9F7B500A10D3056D88B9A06D9353C53DC3AC904796200CA5" label="1A66908B…" />{' '}
        height 10941082).
      </>
    ),
  },
  {
    attack: 'The spend lands in the same block as the revoke',
    attackBody:
      'Block time is ~1.43 s. A revoke lands in the next block. If the spend and the revoke land in the same block, the revoke is too late.',
    defence: 'That spend cannot be stopped — and Clawback says so',
    defenceBody: (
      <>
        Every spend after the revoke block is refused (revoke{' '}
        <TxLink hash="97017D4E91783E5291AFEFE787FE2D6994FE2389898BEF65191F03108800E95A" label="97017D4E…" />{' '}
        height 10941016; spend-after{' '}
        <TxLink hash="60D05E871F4C3338C24AEAE22857FABCFBE9165DCB67C07ECCC42F6F58105887" label="60D05E87…" />{' '}
        code 2, height 10941019). The race was measured, not assumed: a spend and a revoke both
        landed in block 10941023 — the spend went through.
      </>
    ),
  },
];

export function ThreatModel() {
  return (
    <section id="threats" className="cb-cv mx-auto max-w-[1200px] scroll-mt-6 px-[var(--cb-gut)] py-24" data-testid="threat-model">
      <h2 className="text-balance font-display text-[clamp(32px,4.5vw,52px)] font-black leading-[1.05] tracking-tight">
        Who can hurt you — and what the agent does about it.
      </h2>
      <p className="mt-4 max-w-[640px] text-[17px] text-inksoft">
        Three attacks, each tried on testnet. The defence is not a claim; it is a transaction.
      </p>
      <div className="mt-10 space-y-6">
        {THREATS.map((t) => (
          <div
            key={t.attack}
            className="grid items-stretch gap-4 md:grid-cols-[1fr_48px_1fr]"
            data-testid="threat-row"
          >
            <div className="rounded-[16px] border border-claw/40 bg-[#fbeae8] p-5">
              <p className="cb-mono text-[12px] font-bold uppercase tracking-wide text-claw">The threat</p>
              <h3 className="mt-2 text-[19px] font-black">{t.attack}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-inksoft">{t.attackBody}</p>
            </div>
            <div className="flex items-center justify-center" aria-hidden>
              <span className="text-[28px] font-black leading-none text-claw max-md:rotate-90">→</span>
            </div>
            <div className="rounded-[16px] border border-kept/40 bg-[#e7f2ea] p-5">
              <p className="cb-mono text-[12px] font-bold uppercase tracking-wide text-kept">What Clawback does</p>
              <h3 className="mt-2 text-[19px] font-black">{t.defence}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-inksoft">{t.defenceBody}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* 9 — Adversarial proof: the campaign that tried to break it          */
/* ------------------------------------------------------------------ */

const ADVERSARIAL_ROWS: {
  id: string;
  attack: string;
  evidence: React.ReactNode;
}[] = [
  {
    id: 'P0.1',
    attack: 'Agent revokes a third party’s grant',
    evidence: (
      <>
        <TxLink hash="ED4B77B7F454607BB8C2C9E256F85CCE8A115A239A874165C49E9C44F4B016BE" label="ED4B77B7…" /> · code 0 · h 10941003 · probe run, 29 Nov 2026 · grant gone, 1 → 0
      </>
    ),
  },
  {
    id: 'P0.2',
    attack: 'Agent revokes a feegrant allowance',
    evidence: (
      <>
        <TxLink hash="DACEE91BE147BB210CD15AA41977817068CAA18C69314EFF8F74C471172DAEC4" label="DACEE91B…" /> · code 0 · h 10941007 · allowance gone
      </>
    ),
  },
  {
    id: 'P0.3',
    attack: 'Agent tries to close an EVM window',
    evidence: <>code 4 · refused at broadcast — no tx hash</>,
  },
  {
    id: 'P0.4',
    attack: 'Agent tries to clear a 7702 delegation / revoke an authenticator',
    evidence: <>code 4 · refused at broadcast — no tx hash</>,
  },
  {
    id: 'P0.5',
    attack: 'Revoke in block N, spend in N+1 refused; same-block race measured',
    evidence: (
      <>
        revoke <TxLink hash="97017D4E91783E5291AFEFE787FE2D6994FE2389898BEF65191F03108800E95A" label="97017D4E…" /> h 10941016 · spend-after{' '}
        <TxLink hash="60D05E871F4C3338C24AEAE22857FABCFBE9165DCB67C07ECCC42F6F58105887" label="60D05E87…" /> code 2, h 10941019 · race block 10941023: the spend went through
      </>
    ),
  },
  {
    id: 'P0.6',
    attack: 'AI stats + flagged transaction read',
    evidence: (
      <>
        <TxLink hash="21545D64585BAB9623F24E664D095BEBE1377491AC921B2858CA28F5E64FDB0E" label="21545D64…" /> · anomaly_score 1 · [“unusual_amount”] · stats 87,592 routed / 847 flagged / 0 rejected (probe run, 29 Nov 2026)
      </>
    ),
  },
  {
    id: 'A1',
    attack: 'Compromised agent tries to spend owner funds',
    evidence: (
      <>
        <TxLink hash="7168CDACF2B1F669C5DF57B6FB4A7AD44F5EE6A58A5DFB566E4D43F1925096DF" label="7168CDAC…" /> · code 2 · h 10941077 · refused
      </>
    ),
  },
  {
    id: 'A2',
    attack: 'Compromised agent tries to close an EVM window',
    evidence: <>code 4 · refused at broadcast — no tx hash</>,
  },
  {
    id: 'A3',
    attack: 'Compromised agent revokes the allow-listed grant',
    evidence: (
      <>
        <TxLink hash="0010FCF9271BB5479D94BCFCD8F53001DF1F0C34595EDBC75AA484D3D40D66E9" label="0010FCF9…" /> · code 0 · h 10941079 · griefing, not theft · restored{' '}
        <TxLink hash="1A66908B6499B31C9F7B500A10D3056D88B9A06D9353C53DC3AC904796200CA5" label="1A66908B…" /> h 10941082
      </>
    ),
  },
];

export function AdversarialProof() {
  return (
    <section id="adversarial" className="cb-cv mx-auto max-w-[1200px] scroll-mt-6 px-[var(--cb-gut)] py-24" data-testid="adversarial-proof">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 className="text-balance font-display text-[clamp(32px,4.5vw,52px)] font-black leading-[1.05] tracking-tight">
          Tried to break it.
        </h2>
        <p className="font-display text-[clamp(40px,6vw,72px)] font-black leading-none text-kept">
          9<span className="text-ink"> / 9 passed</span>
        </p>
      </div>
      <p className="mt-4 max-w-[640px] text-[17px] text-inksoft">
        The probe campaign ran against the live testnet on 29 Nov 2026, heights ~10,940,000.
        Six scope probes (P0) and three attacks on a compromised agent (A). Every row below
        is one case, with the transaction that decided it.
      </p>
      <ul className="mt-10 border-t border-hairline" aria-label="Adversarial probe results">
        {ADVERSARIAL_ROWS.map((row) => (
          <li key={row.id} className="border-b border-hairline py-4" data-testid="adversarial-row">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span className="cb-mono w-[44px] shrink-0 text-[14px] font-bold text-claw">{row.id}</span>
              <span className="min-w-[220px] flex-1 text-[15px] font-bold">{row.attack}</span>
              <span className="shrink-0 rounded-full bg-[#e7f2ea] px-3 py-1 text-[13px] font-bold text-kept">PASS</span>
            </div>
            <p className="cb-mono mt-2 pl-[60px] text-[13px] leading-relaxed text-inksoft">{row.evidence}</p>
          </li>
        ))}
      </ul>
      <p className="mt-6 max-w-[720px] text-[14px] leading-relaxed text-inksoft">
        <Tag kind="RECORDED" title="Probe run 29 Nov 2026; machine-readable records in packages/probes/results/" />{' '}
        Reproduce it: <span className="cb-mono">npm run probe:fresh</span> and{' '}
        <span className="cb-mono">npm run adversarial</span> in <span className="cb-mono">packages/probes</span>.{' '}
        <a className="text-claw underline" href={PROBE_REPORT_URL} target="_blank" rel="noreferrer">
          Full probe report
        </a>
        . The grant → detect → revoke → verify loop has since run live twice end to end
        with the production agent (live-unblock runs 1 and 2, 29 Nov 2026 — revokes{' '}
        <TxLink hash="8EB60B6545EDD62BB38A5CC99F4EB878F5679247420205F9401DDD1AF83CCE2B" label="8EB60B65…" />{' '}
        h 10978102 and{' '}
        <TxLink hash="A153118C9F291B86348E8C2283EE3A99D0DCD076781A2EA9A69FD1F3D66630F5" label="A153118C…" />{' '}
        h 10982398; see docs/EVIDENCE.md §8 and §8b). The original three-throwaway-accounts
        setup (100 QOR each) was never funded — test funds are nearly exhausted — so that
        exact setup remains unrun.
      </p>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* 11 — Run it yourself: three steps, real commands                    */
/* ------------------------------------------------------------------ */

const RUN_STEPS: {
  n: string;
  title: string;
  body: string;
  commands: string[];
  note?: React.ReactNode;
}[] = [
  {
    n: '01',
    title: 'Run the tests first',
    body: 'Rules, explainer, decision-log hashing, indexer parsing. Nothing to sign, nothing to fund.',
    commands: ['cd packages/watcher', 'npm install', 'npm test'],
  },
  {
    n: '02',
    title: 'Create the agent key, grant it revoke-only',
    body: 'The owner signs with their own key. The install grant is revoke-only, expiring in 7 days.',
    commands: [
      'npx tsx src/cli.ts init',
      'npx tsx src/cli.ts grant-agent --owner-key <owner key file> --owner <qor1...>',
    ],
    note: (
      <>
        The real grant transaction from the probe run is on chain:{' '}
        <TxLink hash="9D69D773AA50BB1576B0EE8AD6F8D6620F55FD45C1D12EF182B4D8858AF53838" label="9D69D773…" />{' '}
        height 10940993.
      </>
    ),
  },
  {
    n: '03',
    title: 'Watch',
    body: 'Polls the chain, checks the rules, revokes what breaks them. Read-only first: scan needs no agent key. Pause any time.',
    commands: [
      'npx tsx src/cli.ts watch --owner <qor1...>',
      'npx tsx src/cli.ts scan --owner <qor1...>   # read-only, no key',
      'npx tsx src/cli.ts pause --owner-key <owner key file> --owner <qor1...>',
    ],
  },
];

export function RunItYourself() {
  return (
    <section id="run" className="mx-auto max-w-[1200px] scroll-mt-6 px-[var(--cb-gut)] py-24" data-testid="run-it-yourself">
      <h2 className="text-balance font-display text-[clamp(32px,4.5vw,52px)] font-black leading-[1.05] tracking-tight">
        Run it yourself.
      </h2>
      <p className="mt-4 max-w-[640px] text-[17px] text-inksoft">
        No hosted relay holds your keys. The agent runs on your own machine; the commands below
        are the whole setup, copied from the watcher README.
      </p>
      <ol className="mt-10 space-y-8">
        {RUN_STEPS.map((step) => (
          <li key={step.n} className="grid gap-4 md:grid-cols-[96px_1fr]" data-testid="run-step">
            <span className="font-display text-[clamp(40px,5vw,56px)] font-black leading-none text-claw" aria-hidden>
              {step.n}
            </span>
            {/* min-w-0: this card is a grid item; without it the grid
                item refuses to shrink below the <pre>'s longest command
                line (~635px) and the card blows the 390px viewport out.
                With min-w-0 the long lines scroll inside the <pre>. */}
            <div className="min-w-0 rounded-[16px] border border-hairline bg-surface p-5">
              <h3 className="text-[19px] font-black">{step.title}</h3>
              <p className="mt-2 max-w-[560px] text-[15px] leading-relaxed text-inksoft">{step.body}</p>
              <pre className="cb-mono mt-4 overflow-x-auto whitespace-pre rounded-[12px] bg-dark p-4 text-[13px] leading-relaxed text-white" data-dark>
                {step.commands.join('\n')}
              </pre>
              {step.note && <p className="mt-3 text-[14px] leading-relaxed text-inksoft">{step.note}</p>}
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-8 max-w-[720px] text-[14px] leading-relaxed text-inksoft">
        Keys live in local files (<span className="cb-mono">data/keys/*.json</span>, chmod 600).
        Never printed, never committed, never sent anywhere. The demo watcher on Render runs
        with the production agent key provisioned: it watches the deployer and discovers every
        owner who installs the agent (owner discovery — it reads the grants to the agent each
        pass). To watch an address that never installed the agent, run your own copy (step 3
        above) with your own agent key.
      </p>
    </section>
  );
}
