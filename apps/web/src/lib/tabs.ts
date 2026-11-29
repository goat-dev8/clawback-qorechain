/**
 * Dashboard tabs — one flow per tab, deep-linkable by #hash.
 *
 * The dashboard used to be one long scrolling page (5,793px at 1920,
 * 11,068px at 390): proof band + Connect wallet + install card stacked,
 * and reaching any flow meant scrolling. Each flow is now a tab; the URL
 * hash is the tab, so #install-agent opens the install flow exactly —
 * never the top of the page, never another tab.
 *
 * Tabs (5 max, from the real flows):
 *   overview      — hero + flow stepper + proof band (default)
 *   install-agent — connect wallet + install the agent + browser identity
 *   live-lab      — the risky-grant lab
 *   grants        — lookup + walkthrough + decisions
 *   proof-log     — decision log + DecisionLog contract anchors
 */

export type TabId = 'overview' | 'install-agent' | 'live-lab' | 'grants' | 'proof-log';

export interface DashboardTab {
  id: TabId;
  label: string;
  hash: `#${TabId}`;
}

export const DASHBOARD_TABS: DashboardTab[] = [
  { id: 'overview', label: 'Overview', hash: '#overview' },
  { id: 'install-agent', label: 'Install the agent', hash: '#install-agent' },
  { id: 'live-lab', label: 'Live lab', hash: '#live-lab' },
  { id: 'grants', label: 'Grants', hash: '#grants' },
  { id: 'proof-log', label: 'Proof log', hash: '#proof-log' },
];

const TAB_IDS = new Set<string>(DASHBOARD_TABS.map((t) => t.id));

/** Legacy in-page anchors from the one-page dashboard, mapped to the
 * tab that now holds them — old links and the flow stepper keep working. */
const LEGACY_HASH_TO_TAB: Record<string, TabId> = {
  '#wallet-section': 'install-agent',
  '#proof-band': 'overview',
};

/** Which tab a URL hash opens. Unknown or empty hash → Overview. */
export function tabIdFromHash(hash: string): TabId {
  const clean = hash.trim();
  if (clean.startsWith('#')) {
    const id = clean.slice(1);
    if (TAB_IDS.has(id)) return id as TabId;
    const legacy = LEGACY_HASH_TO_TAB[clean];
    if (legacy) return legacy;
  }
  return 'overview';
}
