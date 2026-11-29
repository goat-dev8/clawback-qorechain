import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FactRow, StatusChip, Tag } from './primitives';

describe('FactRow — one row pattern', () => {
  it('keeps "Label: value" one contiguous string for copy tests', () => {
    const { container } = render(<FactRow label="Verdict" value="Revoke" />);
    expect(container.textContent).toContain('Verdict: Revoke');
  });

  it('keeps "Label: " contiguous with a status chip and no value', () => {
    const { container } = render(
      <FactRow label="Verdict" status={<StatusChip tone="revoke">Revoke</StatusChip>} />,
    );
    expect(container.textContent).toContain('Verdict: Revoke');
  });

  it('gives the status chip a fixed 144px right column', () => {
    const { container } = render(
      <FactRow label="Status" value="Verified" status={<StatusChip tone="live">LIVE</StatusChip>} />,
    );
    expect(container.querySelector('.w-\\[144px\\]')).not.toBeNull();
  });
});

describe('Tag — data honesty badges', () => {
  it.each([
    ['LIVE', 'Live'],
    ['RECORDED', 'Recorded'],
    ['ILLUSTRATION', 'Illustration'],
    ['SNAPSHOT', 'Recorded snapshot'],
  ] as const)('renders %s as %s', (kind, label) => {
    render(<Tag kind={kind} />);
    expect(screen.getByText(label)).not.toBeNull();
  });

  it('shows a pulsing dot only for LIVE', () => {
    const { container, rerender } = render(<Tag kind="LIVE" />);
    expect(container.querySelector('.cb-dot')).not.toBeNull();
    rerender(<Tag kind="RECORDED" />);
    expect(container.querySelector('.cb-dot')).toBeNull();
  });
});
