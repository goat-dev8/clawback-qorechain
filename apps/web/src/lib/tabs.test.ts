import { describe, expect, it } from 'vitest';
import { DASHBOARD_TABS, tabIdFromHash } from './tabs';

describe('tabIdFromHash', () => {
  it('maps each tab hash to its tab', () => {
    for (const t of DASHBOARD_TABS) {
      expect(tabIdFromHash(t.hash)).toBe(t.id);
    }
  });

  it('defaults to overview for empty, missing or unknown hashes', () => {
    expect(tabIdFromHash('')).toBe('overview');
    expect(tabIdFromHash('#')).toBe('overview');
    expect(tabIdFromHash('#nope')).toBe('overview');
    expect(tabIdFromHash('install-agent')).toBe('overview');
  });

  it('maps legacy one-page anchors to the tab that now holds them', () => {
    // #install-agent and #live-lab were already section ids; they are
    // tab hashes now, so they still land on the right flow.
    expect(tabIdFromHash('#install-agent')).toBe('install-agent');
    expect(tabIdFromHash('#live-lab')).toBe('live-lab');
    expect(tabIdFromHash('#wallet-section')).toBe('install-agent');
    expect(tabIdFromHash('#proof-band')).toBe('overview');
  });

  it('has at most 5 tabs', () => {
    expect(DASHBOARD_TABS.length).toBeLessThanOrEqual(5);
    expect(DASHBOARD_TABS.length).toBeGreaterThanOrEqual(3);
  });
});
