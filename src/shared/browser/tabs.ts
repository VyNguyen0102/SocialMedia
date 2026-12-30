/** Tabs of the account browser. An account has at most one tab. */
export interface BrowserTab {
  accountId: string;
  /** Last page. It is opened again after a restart. */
  url: string;
}

export const LAYOUTS = [1, 2, 3] as const;
export type Layout = (typeof LAYOUTS)[number];

export interface TabsState {
  tabs: BrowserTab[];
  /** Number of panes side by side. */
  layout: Layout;
  /** Account ids of the visible tabs, from left to right. */
  panes: string[];
  /** The visible tab that the toolbar controls; null without tabs. */
  active: string | null;
}

export const NO_TABS: TabsState = { tabs: [], layout: 1, panes: [], active: null };

/** Fills every pane that has a tab for it and always shows the active tab. */
function arrange({ tabs, layout, panes, active }: TabsState): TabsState {
  const ids = tabs.map((tab) => tab.accountId);
  const visible = [...new Set(panes)].filter((id) => ids.includes(id));
  const current = active !== null && ids.includes(active) ? active : (visible[0] ?? ids[0] ?? null);
  if (current !== null && !visible.includes(current)) visible.push(current);
  while (visible.length > layout) {
    visible.splice(
      visible.findLastIndex((id) => id !== current),
      1,
    );
  }
  const hidden = ids.filter((id) => !visible.includes(id));
  return {
    tabs,
    layout,
    panes: [...visible, ...hidden.slice(0, layout - visible.length)],
    active: current,
  };
}

/** Shows a tab in the active pane, unless it is already visible. */
export function activateTab(state: TabsState, accountId: string): TabsState {
  if (state.tabs.every((tab) => tab.accountId !== accountId)) return state;
  const { panes, active } = state;
  const next = panes.includes(accountId)
    ? panes
    : panes.length < state.layout
      ? [...panes, accountId]
      : panes.map((id) => (id === active ? accountId : id));
  return arrange({ ...state, panes: next, active: accountId });
}

/** Adds the account's tab if it has none, and activates it. */
export function openTab(state: TabsState, accountId: string, url: string): TabsState {
  const exists = state.tabs.some((tab) => tab.accountId === accountId);
  const tabs = exists ? state.tabs : [...state.tabs, { accountId, url }];
  return activateTab({ ...state, tabs }, accountId);
}

export function closeTab(state: TabsState, accountId: string): TabsState {
  return arrange({ ...state, tabs: state.tabs.filter((tab) => tab.accountId !== accountId) });
}

export function setLayout(state: TabsState, layout: Layout): TabsState {
  return arrange({ ...state, layout });
}

export function setTabUrl(state: TabsState, accountId: string, url: string): TabsState {
  return {
    ...state,
    tabs: state.tabs.map((tab) => (tab.accountId === accountId ? { ...tab, url } : tab)),
  };
}

export function isTabsState(value: unknown): value is TabsState {
  if (typeof value !== 'object' || value === null) return false;
  const { tabs, layout, panes, active } = value as Partial<Record<keyof TabsState, unknown>>;
  const isTab = (tab: unknown): boolean =>
    typeof tab === 'object' &&
    tab !== null &&
    'accountId' in tab &&
    typeof tab.accountId === 'string' &&
    'url' in tab &&
    typeof tab.url === 'string';
  return (
    Array.isArray(tabs) &&
    tabs.every(isTab) &&
    LAYOUTS.some((count) => count === layout) &&
    Array.isArray(panes) &&
    panes.every((id) => typeof id === 'string') &&
    (active === null || typeof active === 'string')
  );
}

/** What the browser page shows. */
export interface BrowserInfo extends Omit<TabsState, 'tabs'> {
  tabs: (BrowserTab & {
    /** Title of the page; empty until it is known. */
    title: string;
    canGoBack: boolean;
    canGoForward: boolean;
    proxyProblem: boolean;
  })[];
}

export type BrowserAction = 'back' | 'forward' | 'reload';

/** Position of a pane in the window, in CSS pixels. */
export interface PaneBounds {
  accountId: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Turns what the user typed into a web address; null if it is none. */
export function parseAddress(text: string): string | null {
  const address = text.trim();
  const url = /^[a-z][a-z\d+.-]*:\/\//i.test(address) ? address : `https://${address}`;
  if (!URL.canParse(url)) return null;
  const { protocol, href } = new URL(url);
  return protocol === 'http:' || protocol === 'https:' ? href : null;
}
