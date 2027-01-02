/**
 * What's drawn on a canvas follows the mode: changed from dark to light, each of the app's drawings
 * is drawn again by itself, and in the light colours alone. The table's light half is replaced by a
 * colour of its own for each role, so a value kept from the dark drawing is seen.
 */
import { act, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import colors from '@config/theme/colors.json';
import { NodeCanvasEngineProvider } from '@features/node-canvas/engine/engine-context';
import { NodeCanvasMinimap } from '@features/node-canvas/minimap/node-canvas-minimap';
import type { CanvasFrames } from '@features/node-canvas/frames/canvas-frames';
import { FREE_STRENGTH, mixWithGround, PortShape } from '@features/node-canvas/ui/connection-dot';
import { DiffView } from '@/bitsmixer/features/diff/diff-view';
import { EntropyChart } from '@/bitsmixer/features/entropy/entropy-chart';
import { HexView } from '@/bitsmixer/features/hex/hex-view';
import type { HexWindows } from '@/bitsmixer/features/hex/use-hex-windows';
import { ImageCanvas } from '@/bitsmixer/features/image/image-canvas';
import { nodeCategoryColor } from '@/bitsmixer/features/nodes/category-colour';
import type { ByteRow } from '@/bitsmixer/features/diff/diff-model';
import { HexEditor } from '@/bitsmixer/features/input-editor/hex-editor';
import type { InputBytes } from '@/bitsmixer/features/input-editor/use-input-bytes';
import { layoutBlock } from '@/bitsmixer/features/text/text-layout';
import { TextView } from '@/bitsmixer/features/text/text-view';
import { Bits } from '@/words/features/bitnum/bits';
import { IntegerWordsSelector } from '@/words/ui/selectors/integer-words-selector/integer-words-selector';
import { encodingOrDefault } from '@shared/tools/bitsmixer/encodings/encodings';
import { hexLayout } from '@shared/tools/bitsmixer/hex-layout';
import { BitInt } from '@shared/tools/words/bitint';
import { themeColor, themeCssColor, type ThemeMode } from '@shared/theme/theme';
import { BitsMapper } from '@ui/controls/bits-mapper/bits-mapper';
import { CompactBits } from '@ui/controls/compact-number/shared/compact-bits';
import { themeMode } from '@ui/theme-mode';

jest.mock('@config/theme/colors.json', () => {
  let next = 0x100000;
  const marked = (entry: Record<string, unknown>): Record<string, unknown> =>
    typeof entry.dark === 'string'
      ? { dark: entry.dark, light: `#${(next++).toString(16)}` }
      : Object.fromEntries(
          Object.entries(entry).map(([name, value]) => [
            name,
            typeof value === 'object' ? marked(value as Record<string, unknown>) : value,
          ])
        );
  return marked(jest.requireActual('@config/theme/colors.json'));
});

const LIGHT = new Set<string>();
(function collect(entry: object) {
  if ('light' in entry && typeof entry.light === 'string') LIGHT.add(entry.light);
  else Object.values(entry).forEach(value => typeof value === 'object' && collect(value));
})(colors);

const nothing = () => undefined;
const ROOT = document.documentElement;
const MODE = 'data-joy-color-scheme';
let drawn: string[] = [];

/** `#rrggbb` of what was given to the canvas; the minimap's colours have an opacity of their own */
function plain(color: string): string {
  const rgb = /^rgba\((\d+), (\d+), (\d+), /.exec(color);
  if (!rgb) return color;
  return `#${rgb
    .slice(1)
    .map(part => Number(part).toString(16).padStart(2, '0'))
    .join('')}`;
}

beforeEach(() => {
  drawn = [];
  ROOT.setAttribute(MODE, 'dark');
  const size = { width: 6, actualBoundingBoxAscent: 7, actualBoundingBoxDescent: 2 };
  const context = new Proxy(
    {},
    {
      get: () => () => size,
      set: (_, name, value) => {
        if (name === 'fillStyle' || name === 'strokeStyle') drawn.push(plain(value));
        return true;
      },
    }
  );
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
    queueMicrotask(() => cb(0));
    return 1;
  });
  window.matchMedia = () =>
    ({
      addEventListener: nothing,
      removeEventListener: nothing,
    }) as Partial<MediaQueryList> as MediaQueryList;
  // Told its size at once: the bit grid and the minimap wait for it
  window.ResizeObserver = class {
    constructor(private readonly told: ResizeObserverCallback) {}
    observe(target: Element) {
      const entry = { target, contentRect: { width: 640 } } as unknown as ResizeObserverEntry;
      this.told([entry], this as unknown as ResizeObserver);
    }
    unobserve = () => undefined;
    disconnect = () => undefined;
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  jest.restoreAllMocks();
  ROOT.removeAttribute(MODE);
});

/** Does it, and waits for what it's told of (the mode's observer) and draws */
const done = (change: () => unknown) =>
  act(() => {
    change();
    return Promise.resolve();
  });

const bytes = Uint8Array.from({ length: 64 }, (_, i) => (i % 5 ? i + 60 : 0));

const words = {
  unchanged: (n: number) => `${n} unchanged`,
  identical: (n: number) => `${n} identical`,
  stopped: () => 'stopped',
  longer: 'longer',
  cut: 'cut',
};

const INPUT = {
  bytes: { length: bytes.length, byteAt: (at: number) => bytes[at] },
  setView: nothing,
} as unknown as InputBytes;
const TEXT = layoutBlock({
  enc: encodingOrDefault('utf-8'),
  block: 0,
  // A letter, a control character, a byte that's no text, a line
  bytes: Uint8Array.of(0x61, 0x00, 0x62, 0xff, 0x0a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x0a),
  prevTail: null,
  next: null,
  cols: 40,
});
const DIFF_ROWS: ByteRow[] = [
  { kind: 'a', row: 0 },
  { kind: 'b', row: 0 },
  { kind: 'fold', row: 1, rows: 3 },
];
const WORD = BitInt.fromBigInt(0x1234n, 32);
const SELECTED_WORDS = new Set(['8-1']);
const FRAMES = {
  list: () => [{ id: 'f', colour: 'c2', x: 0, y: 0, width: 200, height: 100 }],
  subscribe: () => nothing,
} as Partial<CanvasFrames> as CanvasFrames;
const LABELS = [
  {
    from: 0,
    bits: 4,
    label: 'M',
    bgcolor: themeCssColor('tools.words.float.mantissa'),
    fgcolor: themeCssColor('tools.words.float.text'),
  },
];

const DRAWINGS: Record<string, () => ReactElement> = {
  'the hex view': () => (
    <HexView
      width={600}
      height={120}
      firstRow={0}
      bytes={bytes.length}
      windows={{ shownWindow: () => bytes, version: 0 } as unknown as HexWindows}
      onFirstRow={nothing}
      highlight={{ start: 2, end: 9 }}
    />
  ),
  'the hex editor': () => (
    <HexEditor
      value={INPUT}
      encoding="utf-8"
      width={600}
      maxHeight={120}
      placeholder=""
      editing
      onEditing={nothing}
      onLeave={nothing}
      onHint={nothing}
    />
  ),
  'the text view': () => (
    <TextView
      width={600}
      height={120}
      charWidth={7}
      gutter={4}
      anchor={{ block: 0, row: 0 }}
      layoutOf={block => (block ? null : TEXT)}
      lastBlock={0}
      extent={11}
      goingTo={null}
      index={{ before: () => 0, counted: 1, total: 2, counting: false }}
      selection={{ from: 2, to: 9 }}
      version={0}
      onAnchor={nothing}
      onScroll={nothing}
      onOffset={nothing}
      onSelection={nothing}
      onCopy={nothing}
      onSelectAll={nothing}
    />
  ),
  'the diff': () => (
    <DiffView
      width={600}
      height={120}
      charWidth={7}
      count={3}
      top={0}
      onTop={nothing}
      left={0}
      onLeft={nothing}
      words={words}
      onUnfold={nothing}
      version={0}
      bytes={{
        rowAt: i => DIFF_ROWS[i],
        layout: hexLayout(4, 16),
        row: () => bytes.slice(0, 16),
      }}
    />
  ),
  'the entropy graph': () => (
    <EntropyChart
      width={300}
      height={120}
      mode="entropy"
      values={[1, 7, 3, 5]}
      count={4}
      total={4}
      counts={null}
      selected={1}
      version={0}
      onHover={nothing}
      onPick={nothing}
      axisEnd="0x400"
    />
  ),
  'the picture': () => (
    <ImageCanvas
      width={100}
      height={100}
      picture={document.createElement('canvas')}
      dims={{ width: 20, height: 20 }}
      scale={1}
      pan={{ x: 10, y: 10 }}
      onPan={nothing}
    />
  ),
  'the bit grid': () => (
    <Bits bits={16} intValue={0x1234n} focused minWidth={320} labels={LABELS} />
  ),
  'the bits mapper': () => <BitsMapper bits={16} intValue={0x1234n} />,
  'the compact bits': () => <CompactBits bits={16} intValue={0x1234n} />,
  'the words selector': () => (
    <IntegerWordsSelector value={WORD} selectedWords={SELECTED_WORDS} onToggleWord={nothing} />
  ),
  'the minimap': () => (
    <NodeCanvasEngineProvider>
      <NodeCanvasMinimap
        containerRef={{ current: document.createElement('div') }}
        nodes={{
          getNodes: () => [{ id: 'a', x: 0, y: 0 }],
          subscribeNodes: () => nothing,
          nodeSize: () => ({ width: 100, height: 100 }),
          nodeColor: () => nodeCategoryColor('input'),
          frames: FRAMES,
        }}
      />
    </NodeCanvasEngineProvider>
  ),
};

it.each(Object.entries(DRAWINGS))('%s is drawn again in the other mode', async (_, drawing) => {
  await done(() => render(drawing()));
  const dark = drawn;
  expect(dark.length).toBeGreaterThan(1);
  expect(dark.filter(color => LIGHT.has(color))).toEqual([]);

  drawn = [];
  await done(() => ROOT.setAttribute(MODE, 'light'));
  expect(themeMode()).toBe('light');
  expect(drawn.length).toBeGreaterThan(1);
  expect(drawn.filter(color => !LIGHT.has(color))).toEqual([]);
});

it.each(['the hex view', 'the text view'])('%s is marked while a part is selected', name => {
  const { container } = render(DRAWINGS[name]());
  expect(container.querySelector('[data-part-selected]')).not.toBeNull();
});

it('a free port’s colour is mixed again in the other mode', async () => {
  const ground = themeCssColor('tools.bitsmixer.nodes.background');
  const { container } = render(
    <PortShape type="receiver" wired={false} ground={ground} radius={6} />
  );
  const shown = () => container.querySelector<HTMLElement>('[data-port-color]')?.dataset.portColor;
  const mixed = (mode: ThemeMode) =>
    mixWithGround(
      themeColor('nodeCanvas.connections.receiver', mode),
      themeColor('tools.bitsmixer.nodes.background', mode),
      FREE_STRENGTH
    );
  expect(shown()).toBe(mixed('dark'));
  await done(() => ROOT.setAttribute(MODE, 'light'));
  expect(shown()).toBe(mixed('light'));
  expect(mixed('light')).not.toBe(mixed('dark'));
});
