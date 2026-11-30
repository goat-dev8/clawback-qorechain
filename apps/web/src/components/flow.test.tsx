import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { computeFlowSteps, FlowStepper, TxChip } from './flow';

describe('computeFlowSteps', () => {
  it('fresh visitor: connect is current, install and lab are next, proof is done', () => {
    const steps = computeFlowSteps({ connected: false, installed: false, labRevoked: false });
    expect(steps.map((s) => s.state)).toEqual(['current', 'next', 'next', 'done']);
    expect(steps[0].href).toBe('#install-agent');
    // The proof step carries no hardcoded counts: live revokes/anchors
    // keep growing (the '4 revokes · 6 anchors' band went stale twice),
    // so it points at the proof log instead of freezing a number.
    expect(steps[3].sub).toContain('proof log');
    expect(steps[3].sub).not.toMatch(/\d+ revokes|\d+ anchors/);
  });

  it('connected but not installed: install is current', () => {
    const steps = computeFlowSteps({ connected: true, installed: false, labRevoked: false });
    expect(steps.map((s) => s.state)).toEqual(['done', 'current', 'next', 'done']);
  });

  it('installed: lab is current', () => {
    const steps = computeFlowSteps({ connected: true, installed: true, labRevoked: false });
    expect(steps.map((s) => s.state)).toEqual(['done', 'done', 'current', 'done']);
  });

  it('lab revoked: every step is done', () => {
    const steps = computeFlowSteps({ connected: true, installed: true, labRevoked: true });
    expect(steps.map((s) => s.state)).toEqual(['done', 'done', 'done', 'done']);
  });
});

describe('FlowStepper', () => {
  it('announces the current step and links each step to its section', () => {
    const steps = computeFlowSteps({ connected: true, installed: false, labRevoked: false });
    const { container } = render(<FlowStepper steps={steps} />);
    expect(container.textContent).toContain('Step 2 of 4 — Install the agent. 2 of 4 done.');
    expect(screen.getByTestId('flow-step-install').getAttribute('href')).toBe('#install-agent');
    expect(screen.getByTestId('flow-step-install').getAttribute('aria-current')).toBe('step');
    expect(screen.getByTestId('flow-step-proof').getAttribute('href')).toBe('#overview');
  });
});

describe('TxChip', () => {
  it('shows the short hash, height and code 0, and links to the explorer', () => {
    const { container } = render(
      <TxChip hash="C184A33EA70867B828DCD3856261FF56D6EF2D74AF25E8F92599F06DF24130CB" height={10986637} label="Watcher revoke" />,
    );
    expect(container.textContent).toContain('C184A33E…');
    expect(container.textContent).toContain('height 10,986,637');
    expect(container.textContent).toContain('code 0');
    expect(container.textContent).toContain('Watcher revoke');
    const link = container.querySelector('a');
    expect(link?.getAttribute('href')).toBe(
      'https://explore.qore.network/tx/C184A33EA70867B828DCD3856261FF56D6EF2D74AF25E8F92599F06DF24130CB',
    );
    expect(screen.getByTestId('tx-copy').textContent).toBe('Copy hash');
  });
});
