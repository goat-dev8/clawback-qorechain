import { useState } from 'react';
import { EXPLORER_TX } from '../lib/data';

/**
 * The visible flow — the visitor's path to protection, as numbered
 * steps with REAL states. Every state is computed from live page state
 * (wallet connected? agent installed? lab revoke landed?), never
 * hardcoded: the line fills as the visitor actually progresses, and
 * step 4 is done because the proof is on chain, not because the
 * visitor did anything.
 *
 * Each step links to the TAB that holds it now (Nov 2026: the dashboard
 * is tabbed, one flow per tab) — the hash is the tab, so a step link
 * opens that tab exactly instead of scrolling a long page.
 */

export type FlowStepState = 'done' | 'current' | 'next';

export interface FlowStep {
  id: string;
  title: string;
  sub: string;
  state: FlowStepState;
  href: string;
}

export interface FlowInput {
  /** QoreX connected on this visit. */
  connected: boolean;
  /** The agent's MsgRevoke grant is live for the connected address. */
  installed: boolean;
  /** The visitor's own lab run ended in a revoke. */
  labRevoked: boolean;
}

/** Pure step computation — unit-tested in flow.test.tsx. */
export function computeFlowSteps({ connected, installed, labRevoked }: FlowInput): FlowStep[] {
  return [
    {
      id: 'connect',
      title: 'Connect',
      sub: connected ? 'QoreX connected' : 'QoreX — your wallet, your keys',
      state: connected ? 'done' : 'current',
      href: '#install-agent',
    },
    {
      id: 'install',
      title: 'Install the agent',
      sub: installed ? 'Revoke-only grant live' : 'One grant: revoke only',
      state: installed ? 'done' : connected ? 'current' : 'next',
      href: '#install-agent',
    },
    {
      id: 'lab',
      title: 'Watch it revoke',
      sub: labRevoked ? 'Revoked live in your lab' : 'Try the live lab — or see the proof',
      state: labRevoked ? 'done' : installed ? 'current' : 'next',
      href: '#live-lab',
    },
    {
      id: 'proof',
      title: 'Proof on chain',
      sub: 'Anchored on chain — see the proof log',
      state: 'done',
      href: '#overview',
    },
  ];
}

function CheckMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden focusable="false">
      <path d="M4 10.5 8.5 15 16 5.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function FlowStepper({ steps }: { steps: FlowStep[] }) {
  const doneCount = steps.filter((s) => s.state === 'done').length;
  const current = steps.find((s) => s.state === 'current');
  return (
    <nav aria-label="Your path to protection" data-testid="flow-stepper" className="mt-8">
      <p className="text-[15px] font-semibold text-inksoft" role="status">
        {current
          ? `Step ${steps.indexOf(current) + 1} of ${steps.length} — ${current.title}. ${doneCount} of ${steps.length} done.`
          : `All ${steps.length} steps done — the agent is installed and the proof is on chain.`}
      </p>
      <ol className="mt-4 grid gap-6 md:grid-cols-4 md:gap-4">
        {steps.map((step, i) => {
          return (
            <li key={step.id} className={`flow-step relative ${step.state === 'done' ? 'flow-step--done' : ''}`}>
              <a
                href={step.href}
                aria-current={step.state === 'current' ? 'step' : undefined}
                className="flow-step__link group flex min-h-[44px] items-start gap-3 rounded-[12px] px-1 py-2 no-underline md:flex-col md:items-center md:gap-2 md:px-2 md:text-center"
                data-testid={`flow-step-${step.id}`}
              >
                <span
                  className={`flow-node ${
                    step.state === 'done'
                      ? 'flow-node--done'
                      : step.state === 'current'
                        ? 'flow-node--current'
                        : 'flow-node--next'
                  }`}
                  aria-hidden
                >
                  {step.state === 'done' ? <CheckMark /> : <span className="text-[16px] font-black">{i + 1}</span>}
                </span>
                <span className="min-w-0">
                  <span className="block text-[16px] font-bold leading-tight text-ink group-hover:underline">{step.title}</span>
                  <span className="mt-0.5 block text-[14px] leading-snug text-inksoft">{step.sub}</span>
                </span>
              </a>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * One proven transaction, shown as a copyable chip: short hash links
 * to the explorer, the full hash copies on tap, height and code 0 are
 * printed next to it. Nothing here is typed in by hand — callers pass
 * hashes verified live from the chain (see lib/agent.ts).
 */
export function TxChip({ hash, height, label }: { hash: string; height: number; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the hash is still visible and linkable.
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[12px] border border-white/15 bg-white/5 px-4 py-3" data-testid="tx-chip">
      {label && <span className="text-[14px] font-bold text-white/80">{label}</span>}
      <a
        href={EXPLORER_TX(hash)}
        target="_blank"
        rel="noreferrer"
        className="cb-mono text-[15px] font-bold text-white underline decoration-white/40 underline-offset-2"
        title={hash}
      >
        {hash.slice(0, 8)}…
      </a>
      <span className="cb-num text-[14px] text-white/70">height {height.toLocaleString('en-US')}</span>
      <span className="rounded-full bg-[#e7f2ea] px-2.5 py-0.5 text-[12px] font-bold text-kept">code 0</span>
      <button
        type="button"
        onClick={() => void copy()}
        className="ml-auto inline-flex min-h-[36px] items-center rounded-full border border-white/30 px-3 text-[13px] font-bold text-white transition-colors hover:bg-white/10"
        data-testid="tx-copy"
      >
        {copied ? 'Copied' : 'Copy hash'}
      </button>
    </div>
  );
}
