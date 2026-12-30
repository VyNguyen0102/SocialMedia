import { describe, expect, it } from 'vitest';
import { tabShortcut } from '../../../src/main/browser/service';
import {
  activateTab,
  closeTab,
  isTabsState,
  NO_TABS,
  openTab,
  parseAddress,
  setLayout,
  setTabUrl,
  type TabsState,
} from '../../../src/shared/browser/tabs';

const withTabs = (ids: string): TabsState =>
  [...ids].reduce((state, id) => openTab(state, id, `https://x.com/${id}`), NO_TABS);
const view = ({ tabs, panes, active }: TabsState) =>
  `${tabs.map((tab) => tab.accountId).join('')} ${panes.join('')} ${active ?? '-'}`;

describe('tabs', () => {
  it('opens one tab per account and focuses it again', () => {
    const state = withTabs('ab');
    expect(view(state)).toBe('ab b b');
    expect(view(openTab(state, 'a', 'https://other.com'))).toBe('ab a a');
    expect(openTab(state, 'a', 'https://other.com').tabs[0]?.url).toBe('https://x.com/a');
  });

  it('fills the panes, and replaces only the active one', () => {
    let state = setLayout(withTabs('abcd'), 3);
    expect(view(state)).toBe('abcd dab d');
    state = activateTab(state, 'a'); // Already visible: nothing moves.
    expect(view(state)).toBe('abcd dab a');
    state = activateTab(state, 'c');
    expect(view(state)).toBe('abcd dcb c');
    state = activateTab(state, 'b');
    expect(view(setLayout(state, 2))).toBe('abcd db b');
    expect(view(setLayout(state, 1))).toBe('abcd b b');
    expect(activateTab(state, 'unknown')).toBe(state);
  });

  it('closing a tab shows a hidden one', () => {
    let state = setLayout(withTabs('abc'), 2);
    expect(view(state)).toBe('abc ca c');
    state = closeTab(state, 'c');
    expect(view(state)).toBe('ab ab a');
    state = closeTab(closeTab(state, 'a'), 'b');
    expect(view(state)).toBe('  -');
    expect(state.layout).toBe(2);
  });

  it('accepts only complete stored states', () => {
    const state = setTabUrl(withTabs('ab'), 'a', 'https://x.com/new');
    expect(isTabsState(JSON.parse(JSON.stringify(state)))).toBe(true);
    for (const wrong of [null, {}, { ...state, layout: 4 }, { ...state, tabs: [{}] }]) {
      expect(isTabsState(wrong)).toBe(false);
    }
  });
});

it.each([
  ['facebook.com', 'https://facebook.com/'],
  [' http://127.0.0.1:80/a ', 'http://127.0.0.1/a'],
  ['localhost:3000', 'https://localhost:3000/'],
  ['file:///etc/passwd', null],
  ['javascript:alert(1)', null],
  ['two words', null],
  ['', null],
])('address "%s"', (text, expected) => {
  expect(parseAddress(text)).toBe(expected);
});

it('TC-6: Cmd on macOS and Ctrl elsewhere', () => {
  const input = {
    ...{ type: 'keyDown', key: '3', code: 'Digit3', location: 0 },
    ...{ isAutoRepeat: false, isComposing: false },
    ...{ meta: false, control: false, alt: false, shift: false },
  };
  const press = (changes: object, platform: NodeJS.Platform) =>
    tabShortcut({ ...input, ...changes }, platform);
  expect(press({ meta: true }, 'darwin')).toBe(2);
  expect(press({ control: true }, 'win32')).toBe(2);
  expect(press({ control: true }, 'darwin')).toBeNull();
  expect(press({}, 'darwin')).toBeNull();
  expect(press({ meta: true, shift: true }, 'darwin')).toBeNull();
  expect(press({ meta: true, key: '0' }, 'darwin')).toBeNull();
  expect(press({ meta: true, type: 'keyUp' }, 'darwin')).toBeNull();
});
