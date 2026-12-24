/** The calculators and the layout for the tests of the monitor sidebar, the panel's and its window's */
import { createCalculatorSheet } from '@shared/tools/words/edit/sheets';

export const node = (id: string, type: string, more = {}) => ({ id, type, x: 0, y: 0, ...more });
const number = (id: string, int: bigint, intResolution: number, more = {}) =>
  node(id, 'number', { refId: null, int, intResolution, signMap: {}, ...more });
const wire = (from: string, to: string) => ({
  id: `${from}-${to}`,
  from: { node: from, port: 'output' },
  to: { node: to, port: 'input' },
});
export const calc = (id: string, nodes: object[], edges: object[] = []) => ({
  ...createCalculatorSheet(id, id),
  nodes,
  edges,
});

/** Two calculators: one with a monitor of each kind and more, one with a LED (`other`) */
export const monitorSheets = (first: string, second: string) => [
  calc(
    first,
    [
      number('n', 0x12345678n, 32),
      number('wide', 5n, 1024, { name: 'Wide' }),
      node('num', 'monitor', { monitorType: 'number' }),
      node('num2', 'monitor', { monitorType: 'number' }),
      node('bits', 'monitor', { monitorType: 'bits' }),
      node('col', 'monitor', { monitorType: 'color' }),
      node('led', 'monitor', { monitorType: 'led' }),
      node('free', 'monitor', { monitorType: 'number', name: 'Free' }),
      node('add', 'operation', { operationType: 'math', operation: 'ADD' }),
      node('switch', 'switch'),
      node('endian', 'converter', { converterType: 'endianness' }),
      node('later', 'of-a-later-version'),
    ],
    [wire('n', 'num'), wire('wide', 'num2'), wire('n', 'bits'), wire('n', 'col'), wire('n', 'led')]
  ),
  calc(
    second,
    [number('m', 1n, 8), node('other', 'monitor', { monitorType: 'led' })],
    [wire('m', 'other')]
  ),
];

/** What jsdom lacks in a window: every element is `width` wide, and what isn't hidden is shown */
export function layOut(win: Window & typeof globalThis, width: () => number): void {
  win.PointerEvent ??= win.MouseEvent as unknown as typeof PointerEvent;
  win.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
  win.matchMedia ??= (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  // A closed select's list is hidden
  jest.spyOn(win.Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    const hidden = this.closest('[style*="display: none"]');
    return (hidden ? [] : [{}]) as unknown as DOMRectList;
  });
  for (const [name, get] of [
    ['clientWidth', width],
    ['clientHeight', () => 600],
  ] as const)
    Object.defineProperty(win.HTMLElement.prototype, name, { configurable: true, get });
  // A canvas that takes every call, so its size is the one it would be drawn at
  jest
    .spyOn(win.HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(
      () => new Proxy({}, { get: () => () => ({ addColorStop: () => undefined }) }) as never
    );
}
