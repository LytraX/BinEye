/** The operations sidebar's stored settings: read within their limits, whatever was stored */
import {
  defaultOpsSidebarSettings,
  OPS_SIDEBAR_WIDTH,
  readOpsSidebarSettings,
  type OpsSidebarSettings,
} from './ops-sidebar-settings';

const stored = (value: Record<string, unknown>) =>
  readOpsSidebarSettings({ ...defaultOpsSidebarSettings(), ...value } as OpsSidebarSettings);

it('is open at its default width at first, nothing folded or pinned', () => {
  expect(defaultOpsSidebarSettings()).toEqual({ width: 232, open: true, folded: [], pinned: [] });
});

it.each<[unknown, number]>([
  [300, 300],
  [300.4, 300],
  [1, OPS_SIDEBAR_WIDTH.min],
  [5000, OPS_SIDEBAR_WIDTH.max],
  ['300', OPS_SIDEBAR_WIDTH.default],
  [Number.NaN, OPS_SIDEBAR_WIDTH.default],
  [null, OPS_SIDEBAR_WIDTH.default],
])('reads the width %p as %p', (width, read) => {
  expect(stored({ width }).width).toBe(read);
});

it.each<[unknown, string[]]>([
  [
    ['b', 'a', 'b'],
    ['b', 'a'],
  ],
  [['a', 1, null, { x: 1 }], ['a']],
  ['a', []],
  [{ 0: 'a' }, []],
  [null, []],
])('reads the folded groups and the pins %p as %p', (value, read) => {
  expect(stored({ folded: value, pinned: value })).toMatchObject({ folded: read, pinned: read });
});
