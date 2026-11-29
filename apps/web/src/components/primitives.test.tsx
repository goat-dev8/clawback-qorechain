import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Tag } from './primitives';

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
