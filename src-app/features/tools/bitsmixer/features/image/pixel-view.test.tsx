/**
 * The pixels of an `image` value in its view: the one under the pointer said in the bar, and one
 * selected with a click or by a byte clicked in a Hex view, its bytes marked in the values that have
 * them at that offset. Laid out by the test: jsdom has no widths
 */
import '@i18n';
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { selectOnPress } from '@features/node-canvas/canvas/selection';
import { fitScale, placement } from '@shared/tools/bitsmixer/image-model';
import { IMAGE_TRAILER } from '@shared/tools/bitsmixer/image-value';
import { imageOpId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { HexMonitorNode } from '@/bitsmixer/features/nodes/hex-monitor-node';
import { useHighlight } from '@/bitsmixer/stores/highlight';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { HINT_DELAY_MS } from '@ui/controls/hint-tooltip';
import { ImageMonitorNode, ImageMonitorView } from './image-monitor-node';
import { useImageData } from './use-image-data';

const mockRequest = jest.fn();
/** What each Hex view draws was given, by the size of its value */
const mockHex = new Map<number, HexProps>();
interface HexProps {
  bytes: number;
  highlight?: { start: number; end: number } | null;
  onPick?: (offset: number) => void;
}

jest.mock('@/bitsmixer/features/nodes/bm-node-frame', () => ({
  BmNodeFrame: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () =>
    new Proxy(
      {},
      { get: (_, key) => () => (key === 'getViewport' ? { x: 0, y: 0, zoom: 1 } : undefined) }
    ),
  useNodeLayout: () => null,
}));
jest.mock('@/bitsmixer/features/document/links', () => ({}));
jest.mock('@/bitsmixer/features/hex/hex-view', () => ({
  ...jest.requireActual<object>('@/bitsmixer/features/hex/hex-view'),
  HexView: (props: HexProps) => {
    mockHex.set(props.bytes, props);
    return null;
  },
}));
jest.mock('@ui/edit-popper', () => ({
  useEditPopper: () => ({ openEditPopper: jest.fn(), closeEditPopper: jest.fn() }),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: new Proxy(
    {},
    {
      get: (_target, key) =>
        key === 'onSyncChange'
          ? () => () => undefined
          : () =>
              key === 'ensureClient'
                ? Promise.resolve({ request: mockRequest })
                : new Promise(() => undefined),
    }
  ),
}));

/** BGR 8 with 1 byte that fills up a row: pixel x, y is blue x, green y, red 100 + x */
function image(width: number, height: number): Uint8Array {
  const rowBytes = width * 3 + 1;
  const bytes = new Uint8Array(rowBytes * height + IMAGE_TRAILER);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) bytes.set([x, y, 100 + x], y * rowBytes + x * 3);
  const v = new DataView(bytes.buffer, rowBytes * height);
  new Uint8Array(bytes.buffer, v.byteOffset).set([0x42, 0x4d, 0x49, 0x31, 1, 0, 9, 0]);
  v.setUint32(8, width, true);
  v.setUint32(12, height, true);
  v.setBigUint64(16, BigInt(rowBytes), true);
  return bytes;
}

let source = '';
let make = '';
let view = '';
let values: Record<string, Uint8Array>;
let size: { width: number; height: number };
const CANVAS = { width: 358, height: 330 };

function give(width: number, height: number, node = make, value = image(width, height)) {
  size = { width, height };
  values[node] = values[imageOpId('pixels', node, 'image')] = value;
  const fit = new Uint8Array(4 + IMAGE_TRAILER);
  fit.set(image(1, 1).subarray(-IMAGE_TRAILER), 4);
  values[imageOpId('fit', node, 'image')] = fit;
  const store = useEngineStore.getState();
  act(() => store.setKeys({ ...store.keys, [node]: `${width} ${height}` }));
}

/** The bar's width, and that of the tools at its end */
let bar = { width: 900, tools: 150 };
const GLYPH = 6;

function layOut() {
  const size = (name: 'offsetWidth' | 'offsetLeft', of: (e: HTMLElement) => number) =>
    jest.spyOn(HTMLElement.prototype, name, 'get').mockImplementation(function (this: HTMLElement) {
      return of(this);
    });
  size('offsetWidth', e => (e.style.width.endsWith('ch') ? parseInt(e.style.width) * GLYPH : 0));
  size('offsetLeft', e => (e.matches('[data-monitor-tools]') ? bar.width - bar.tools : 0));
  jest.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => bar.width);
}

beforeEach(() => {
  bar = { width: 900, tools: 150 };
  layOut();
  mockHex.clear();
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  jest
    .spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect')
    .mockReturnValue({ left: 0, top: 0, ...CANVAS } as DOMRect);
  window.matchMedia = (() => ({
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as never;
  window.PointerEvent ??= MouseEvent as unknown as typeof PointerEvent;
  Object.assign(Blob.prototype, {
    arrayBuffer(this: Blob) {
      return new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.readAsArrayBuffer(this);
      });
    },
  });
  Object.assign(globalThis, {
    ImageData: jest.fn(),
    createImageBitmap: () => Promise.resolve({ width: 1, height: 1, close: jest.fn() }),
  });
  values = {};
  mockRequest.mockReset();
  mockRequest.mockImplementation((node: string, _port: string, at: number, length: number) => {
    const value = values[node];
    return {
      result: Promise.resolve({ bytes: value.slice(at, at + length), size: value.length }),
      cancel: jest.fn(),
    };
  });
  const sheet = useSheetStore.getState();
  sheet.reset();
  useEngineStore.getState().reset();
  useHighlight.setState({ range: null, pick: null });
  source = sheet.addNode({ kind: 'op', op: 'generate.fill.pattern' }, { x: 0, y: 0 });
  make = sheet.addNode({ kind: 'op', op: 'image.raw.make' }, { x: 0, y: 0 });
  view = sheet.addNode({ kind: 'monitor.image' }, { x: 0, y: 0 });
  sheet.connect({ node: source, port: 'out' }, { node: make, port: 'in' });
  sheet.connect({ node: make, port: 'image' }, { node: view, port: 'in' });
  sheet.select(view, false);
});
afterEach(() => jest.restoreAllMocks());

function View() {
  const node = useSheetStore(s => s.nodes.find(n => n.id === view));
  const Node = ImageMonitorNode as unknown as ComponentType<{ node: typeof node }>;
  return (
    <div onPointerDownCapture={e => selectOnPress(e, useSheetStore.getState())}>
      <div data-node-canvas-container data-testid="sheet">
        <div data-node-canvas-node={view}>
          <Node node={node} />
        </div>
      </div>
    </div>
  );
}

const line = () =>
  document.querySelector('[data-bm-image-pixel]')?.textContent?.replace(/\u00a0/g, ' ') ?? null;
const numbers = () => waitFor(() => expect(line()).toMatch(/B +\d/));
const header = () => document.querySelector('[data-bm-image-header]')?.textContent ?? '';
const range = () => useHighlight.getState().range;
const anotherMark = () =>
  act(() => useHighlight.getState().setRange({ values: [], offset: 0, length: 1, tree: 'other' }));
const canvas = () => {
  const found = document.querySelector('canvas');
  if (!found) throw new Error('nothing drawn');
  return found;
};
const drawn = () => waitFor(() => expect(canvas()).not.toBeNull());

/** The middle of a pixel in Fit */
function at(x: number, y: number) {
  const scale = fitScale(size, CANVAS);
  const place = placement(size, CANVAS, scale, null);
  return { clientX: place.x + (x + 0.5) * scale, clientY: place.y + (y + 0.5) * scale };
}
function press(from: { clientX: number; clientY: number }, to = from, more = {}, on = canvas()) {
  fireEvent.pointerDown(on, { ...from, button: 0, ...more });
  fireEvent.mouseDown(on, { ...from, button: 0, ...more });
  if (to !== from) fireEvent.mouseMove(window, to);
  fireEvent.mouseUp(window, to);
}
const pick = (value: string, offset: number, port: string) =>
  act(() => useHighlight.getState().pickByte(value, offset, port));

it('says the pixel under the pointer: its place, the numbers it stores and its offset', async () => {
  give(12, 10);
  render(<View />);
  await drawn();
  expect(line()).toBeNull();
  fireEvent.pointerMove(canvas(), at(3, 2));
  expect(line()).toBe('3, 2  · R     G     B     · 0x53');
  await waitFor(() => expect(line()).toBe('3, 2  · R 103 G 2   B 3   · 0x53'));
  // The numbers of the pixel before never stand beside another place
  fireEvent.pointerMove(canvas(), at(11, 9));
  expect(line()).toBe('11, 9 · R 111 G 9   B 11  · 0x16E');
  fireEvent.pointerMove(canvas(), { clientX: 1, clientY: 1 });
  expect(line()).toBeNull();
  fireEvent.pointerMove(canvas(), at(3, 2));
  fireEvent.pointerLeave(canvas());
  expect(line()).toBeNull();
});

it('stays at the last pixel whose numbers are here while newer ones are read, but not for long', async () => {
  give(100, 100);
  render(<View />);
  await drawn();
  fireEvent.pointerMove(canvas(), at(3, 2));
  await numbers();
  const answers: (() => void)[] = [];
  mockRequest.mockImplementation((node: string, _port: string, at: number, length: number) => ({
    result: new Promise(resolve =>
      answers.push(() =>
        resolve({ bytes: values[node].slice(at, at + length), size: values[node].length })
      )
    ),
    cancel: jest.fn(),
  }));
  // Three rows, each in a block of its own: the first is read, the others wait for it
  fireEvent.pointerMove(canvas(), at(4, 30));
  fireEvent.pointerMove(canvas(), at(5, 60));
  fireEvent.pointerMove(canvas(), at(6, 90));
  expect(line()).toMatch(/^3, 2 +· R 103 G 2 +B 3 +· 0x263$/);
  answers.shift()?.();
  await waitFor(() => expect(line()).toMatch(/^4, 30 +· R 104 G 30 +B 4 +· 0x/));
  // The next answer doesn't come
  await waitFor(() => expect(line()).toMatch(/^6, 90 +· R +G +B +· 0x/));
  answers.shift()?.();
  await waitFor(() => expect(line()).toMatch(/^6, 90 +· R 106 G 90 +B 6 +· 0x/));
});

it('says none in a picture drawn smaller than it is', async () => {
  give(1000, 10);
  render(<View />);
  await drawn();
  fireEvent.pointerMove(canvas(), { clientX: 179, clientY: 165 });
  expect(line()).toBeNull();
  press({ clientX: 179, clientY: 165 });
  expect(range()).toBeNull();
});

it('marks the bytes of the pixel clicked, in the image and in what Make image read', async () => {
  give(12, 10);
  render(<View />);
  await drawn();
  press(at(3, 2));
  const values = [`${make}:image`, `${source}:out`];
  expect(range()).toEqual({ values, offset: 2 * 37 + 9, length: 3, tree: view });
  await waitFor(() => expect(line()).toBe('3, 2  · R 103 G 2   B 3   · 0x53'));
  expect(document.activeElement).toBe(canvas());

  fireEvent.keyDown(canvas(), { key: 'ArrowDown' });
  fireEvent.keyDown(canvas(), { key: 'ArrowRight' });
  expect(range()).toMatchObject({ offset: 3 * 37 + 12 });
  expect(line()).toBe('4, 3  · R 104 G 3   B 4   · 0x7B');
  for (let i = 0; i < 20; i++) fireEvent.keyDown(canvas(), { key: 'ArrowRight' });
  expect(range()).toMatchObject({ offset: 3 * 37 + 33 });
  fireEvent.keyDown(canvas(), { key: 'Escape' });
  expect(range()).toBeNull();
  expect(line()).toBeNull();
});

it('leaves the pixels to the next click when a press selects the node', async () => {
  give(12, 10);
  render(<View />);
  await drawn();
  act(() => useSheetStore.getState().clearSelection());
  press(at(3, 2));
  expect(useSheetStore.getState().selected).toEqual([view]);
  expect(range()).toBeNull();
  press(at(3, 2));
  expect(range()).not.toBeNull();
  await numbers();
});

it('ends with a click beside the picture or on the empty sheet, and by Escape on the sheet', async () => {
  give(12, 10);
  const { getByTestId } = render(<View />);
  await drawn();
  const ends = [
    () => press({ clientX: 1, clientY: 1 }),
    () => fireEvent.pointerDown(getByTestId('sheet'), { button: 0 }),
    () => act(() => useSheetStore.getState().clearSelection()),
  ];
  for (const end of ends) {
    act(() => useSheetStore.getState().select(view, false));
    press(at(3, 2));
    expect(range()).not.toBeNull();
    await numbers();
    end();
    expect(range()).toBeNull();
  }

  // With no node selected, too
  act(() => useSheetStore.getState().clearSelection());
  pick(make, 83, 'image');
  expect(range()).not.toBeNull();
  await numbers();
  fireEvent.pointerDown(getByTestId('sheet'), { button: 0 });
  expect(range()).toBeNull();
});

it('forgets its pixel with the last view of it', async () => {
  give(12, 10);
  const { unmount } = render(<View />);
  await drawn();
  press(at(3, 2));
  await numbers();
  unmount();
  expect(range()).toBeNull();
  render(<View />);
  await drawn();
  await waitFor(() => expect(header()).toContain('12 × 10'));
  expect([line(), range()]).toEqual([null, null]);
});

it('selects nothing at the end of a drag, nor with a key that changes the nodes’ selection', async () => {
  give(12, 10);
  render(<View />);
  await drawn();
  press(at(3, 2), at(4, 2));
  expect(range()).toBeNull();
  press(at(3, 2), at(3, 2), { ctrlKey: true });
  expect(range()).toBeNull();
  await numbers();
});

it('selects the pixel of a byte picked in a Hex view of the image or of Make image’s bytes', async () => {
  give(12, 10);
  render(<View />);
  await drawn();
  pick(make, 85, 'image');
  expect(range()).toMatchObject({ offset: 83, length: 3 });
  await numbers();
  pick(source, 36, 'out');
  // A byte that fills up a row has no pixel
  expect(range()).toMatchObject({ offset: 83 });
  pick(source, 38, 'out');
  expect(range()).toMatchObject({ offset: 37 });
  pick(make, 0, 'palette');
  expect(range()).toMatchObject({ offset: 37 });
});

it('takes the mark back with a click on its pixel, after another view marked something', async () => {
  give(12, 10);
  render(<View />);
  await drawn();
  press(at(3, 2));
  await numbers();
  anotherMark();
  press(at(3, 2));
  expect(range()).toMatchObject({ offset: 83, tree: view });

  // And with a byte of it, which reads nothing again
  anotherMark();
  mockRequest.mockClear();
  pick(make, 84, 'image');
  expect(range()).toMatchObject({ offset: 83, tree: view });
  expect(mockRequest).not.toHaveBeenCalled();
});

it('selects the pixel it says, wherever in a px the pointer is', async () => {
  give(300, 300);
  // On a sheet at 50 %, where a px of the window has two pixels
  jest.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: CANVAS.width / 2,
    height: CANVAS.height / 2,
  } as DOMRect);
  render(<View />);
  await drawn();
  const between = { clientX: 100.6, clientY: 100.6 };
  fireEvent.pointerDown(canvas(), { ...between, button: 0 });
  const said = line()?.split(' · ')[0];
  fireEvent.mouseDown(canvas(), { clientX: 100, clientY: 100, button: 0 });
  fireEvent.mouseUp(window);
  fireEvent.pointerLeave(canvas());
  expect(line()?.split(' · ')[0]).toBe(said);
  await numbers();
});

it('keeps the pixel while the picture has it, at its new offset', async () => {
  give(12, 10);
  render(<View />);
  await drawn();
  press(at(3, 2));
  give(13, 10);
  await waitFor(() => expect(range()).toMatchObject({ offset: 2 * 40 + 9 }));
  give(13, 2);
  await waitFor(() => expect(range()).toBeNull());
  give(13, 10);
  await waitFor(() => expect(header()).toContain('13 × 10'));
  expect(range()).toBeNull();
});

it('has one selected pixel in the node and in its sidebar tab', async () => {
  give(12, 10);
  const node = useSheetStore.getState().nodes.find(n => n.id === view);
  if (node?.kind !== 'monitor.image') throw new Error('no view');
  const views = (tab: boolean) => (
    <>
      <View />
      {tab && (
        <div data-testid="tab">
          <ImageMonitorView
            node={node}
            place="sidebar"
            size={{ width: 360, height: 360, resizing: false }}
          />
        </div>
      )}
    </>
  );
  const { rerender, getByTestId } = render(views(false));
  await drawn();
  press(at(3, 2));
  const first = range();
  expect(first).toMatchObject({ offset: 83, tree: view });
  rerender(views(true));
  const said = () =>
    [...document.querySelectorAll('[data-bm-image-pixel]')].map(e =>
      e.textContent?.split(' · ')[0].trimEnd()
    );
  await waitFor(() => expect(said()).toEqual(['3, 2', '3, 2']));
  expect(range()).toBe(first);

  const inTab = getByTestId('tab').querySelector('canvas') ?? undefined;
  press(at(5, 1), at(5, 1), {}, inTab);
  fireEvent.pointerLeave(canvas());
  expect(said()).toEqual(['5, 1', '5, 1']);
  expect(range()).toMatchObject({ offset: 37 + 15 });
  await waitFor(() => expect(document.body.textContent?.match(/R 105/g)).toHaveLength(2));

  rerender(views(false));
  expect(said()).toEqual(['5, 1']);
  expect(range()).toMatchObject({ offset: 37 + 15 });
  act(() => useSheetStore.getState().clearSelection());
  expect([said(), range()]).toEqual([[], null]);
});

it('says the pixels in a Report’s slot, and selects none', async () => {
  give(12, 10);
  const node = useSheetStore.getState().nodes.find(n => n.id === view);
  if (node?.kind !== 'monitor.image') throw new Error('no view');
  render(
    <ImageMonitorView
      node={node}
      place="slot"
      settings={{ value: { zoom: 'fit' }, set: () => undefined }}
      size={{ width: 360, height: 360, resizing: false }}
    />
  );
  await drawn();
  fireEvent.pointerMove(canvas(), at(3, 2));
  await waitFor(() => expect(line()).toBe('3, 2  · R 103 G 2   B 3   · 0x53'));
  press(at(3, 2));
  pick(make, 0, 'image');
  expect(range()).toBeNull();
});

/** A picture of 1,200 × 900 at 1:1, its line 40 glyphs with the widest pixel; the pointer is in the middle */
async function wide(width: number, tools: number) {
  bar = { width, tools };
  give(1200, 900);
  render(<View />);
  await waitFor(() => expect(header()).toContain('1,200'));
  act(() => useSheetStore.getState().setImageZoom(view, 1));
}

it.each([
  [417, 'numbers offset', 'numbers offset'],
  [416, 'numbers offset', 'offset'],
  [297, 'numbers offset', 'offset'],
  [296, 'numbers offset', ''],
  [261, 'numbers offset', ''],
  [260, 'numbers', ''],
  [195, 'numbers', ''],
  [194, '', ''],
])('says whole parts in a bar of %i px', async (width, hovered, selected) => {
  await wide(width, 150);
  const parts = () => {
    const [place, ...rest] = line()?.split(' · ') ?? [];
    expect(place.trim()).toMatch(/^\d+, \d+$/);
    return rest.map(part => {
      if (!/^(R [\d ]{4}G [\d ]{4}B [\d ]{3}|0x[0-9A-F]+)$/.test(part)) throw new Error(part);
      return part.startsWith('0x') ? 'offset' : 'numbers';
    });
  };
  // The first pixels' offsets are short, the last ones' long: the same parts
  for (const offset of [0, 899 * 3601 + 1199 * 3]) {
    pick(make, offset, 'image');
    expect(parts().join(' ')).toBe(selected);
    fireEvent.pointerMove(canvas(), { clientX: 179, clientY: 165 });
    await waitFor(() => expect(parts().join(' ')).toBe(hovered));
    fireEvent.pointerLeave(canvas());
  }
});

it('says the whole line on hover where parts of it are left out', async () => {
  await wide(300, 150);
  pick(make, 3601, 'image');
  await waitFor(() => expect(line()).toBe('0, 1      · 0xE11'));
  jest.useFakeTimers();
  try {
    const shown = document.querySelector('[data-bm-image-pixel]');
    if (!shown) throw new Error('no line');
    fireEvent.mouseEnter(shown);
    act(() => void jest.advanceTimersByTime(HINT_DELAY_MS));
    const all = document.body.textContent?.replace(/\u00a0/g, ' ');
    expect(all).toContain('0, 1      · R 100 G 1   B 0   · 0xE11');
  } finally {
    jest.useRealTimers();
  }
});

it('marks a pixel in the Hex views of the image and of Make image’s bytes, and takes a byte of theirs', async () => {
  give(12, 10);
  values[source] = values[make].slice(0, 370);
  const store = useEngineStore.getState();
  const pixels = imageOpId('pixels', make, 'image');
  store.setKeys({ ...store.keys, [source]: 's', [pixels]: 'p' });
  for (const node of [source, pixels]) {
    const size = values[node].length;
    store.setResult(node, { head: values[node].slice(0, 64), size, known: size, state: 'done' });
  }
  const sheet = useSheetStore.getState();
  const hex = [
    { node: make, port: 'image' },
    { node: source, port: 'out' },
  ].map(from => {
    const id = sheet.addNode({ kind: 'monitor.hex' }, { x: 0, y: 0 });
    expect(sheet.connect(from, { node: id, port: 'in' })).toBe(true);
    return useSheetStore.getState().nodes.find(n => n.id === id);
  });
  sheet.select(view, false);
  const Hex = HexMonitorNode as unknown as ComponentType<{ node: unknown }>;
  render(
    <>
      <View />
      {hex.map(node => (
        <Hex key={node?.id} node={node} />
      ))}
    </>
  );
  await drawn();
  const shown = [values[make].length, 370];
  await waitFor(() => expect([...mockHex.keys()]).toEqual(expect.arrayContaining(shown)));
  const marks = () => shown.map(bytes => mockHex.get(bytes)?.highlight);

  press(at(3, 2));
  expect(marks()).toEqual([
    { start: 83, end: 86 },
    { start: 83, end: 86 },
  ]);
  await numbers();
  fireEvent.pointerLeave(canvas());
  act(() => mockHex.get(shown[0])?.onPick?.(38));
  expect(marks()).toEqual([
    { start: 37, end: 40 },
    { start: 37, end: 40 },
  ]);
  await waitFor(() => expect(line()).toMatch(/^0, 1/));
  act(() => mockHex.get(shown[1])?.onPick?.(6));
  expect(range()).toMatchObject({ offset: 6, tree: view });
  await waitFor(() => expect(line()).toMatch(/^2, 0/));
});

it('ends with another picture wired into the view', async () => {
  give(12, 10);
  const other = useSheetStore
    .getState()
    .addNode({ kind: 'op', op: 'image.raw.make' }, { x: 0, y: 0 });
  useSheetStore.getState().connect({ node: source, port: 'out' }, { node: other, port: 'in' });
  give(13, 11, other);
  size = { width: 12, height: 10 };
  render(<View />);
  await drawn();
  press(at(3, 2));
  await numbers();
  act(() => {
    useSheetStore.getState().connect({ node: other, port: 'image' }, { node: view, port: 'in' });
  });
  await waitFor(() => expect(header()).toContain('13 × 11'));
  expect([line(), range()]).toEqual([null, null]);
});

it('brings a pixel into sight that a byte or a key selects', async () => {
  give(300, 300);
  render(<View />);
  await drawn();
  act(() => useSheetStore.getState().setImageZoom(view, 16));
  const said = (clientX: number) => {
    fireEvent.pointerMove(canvas(), { clientX, clientY: 165 });
    return line()?.split(' · ')[0].trim();
  };
  expect(said(179)).toBe('150, 150');
  pick(make, 20 * 901 + 250 * 3, 'image');
  expect(said(179)).toBe('250, 20');

  press({ clientX: 179, clientY: 165 });
  for (let i = 0; i < 30; i++) fireEvent.keyDown(canvas(), { key: 'ArrowRight' });
  expect(range()).toMatchObject({ offset: 20 * 901 + 280 * 3 });
  // At the view's right edge, where the key took it
  expect(said(350)).toBe('280, 20');
  await numbers();
});

it('leaves the keys with Ctrl, Shift, Alt or Cmd to the sheet', async () => {
  give(12, 10);
  render(<View />);
  await drawn();
  press(at(3, 2));
  const first = range();
  for (const key of ['ArrowRight', 'Escape'])
    for (const held of ['ctrlKey', 'shiftKey', 'altKey', 'metaKey'])
      expect(fireEvent.keyDown(canvas(), { key, [held]: true })).toBe(true);
  expect(range()).toBe(first);
  expect(fireEvent.keyDown(canvas(), { key: 'ArrowRight' })).toBe(false);
  await numbers();
});

it('shows a file at 16× at most, whatever zoom an image had', () => {
  const sheet = useSheetStore.getState();
  sheet.setImageZoom(view, 64);
  const zoom = () => document.querySelector('[data-bm-image-zoom]')?.textContent;
  const { unmount } = render(<View />);
  expect(zoom()).toBe('64×');
  unmount();
  expect(sheet.connect({ node: source, port: 'out' }, { node: view, port: 'in' })).toBe(true);
  render(<View />);
  expect(zoom()).toBe('16×');
});

it('says no numbers of a palette’s picture until its colours are here', async () => {
  // 4 × 2, an index a pixel; its colours after the rows
  const value = new Uint8Array(8 + 4 * 4 + IMAGE_TRAILER);
  value.set([0, 1, 2, 3, 3, 2, 1, 0]);
  for (let i = 0; i < 4; i++) value.set([10 * i, 20 * i, 30 * i, 255], 8 + i * 4);
  value.set(image(4, 2).subarray(-IMAGE_TRAILER), 24);
  value[24 + 6] = 6;
  const v = new DataView(value.buffer, 24);
  v.setBigUint64(16, 4n, true);
  v.setBigUint64(32, 8n, true);
  v.setUint32(40, 4, true);
  const answer = mockRequest.getMockImplementation();
  let colours: (() => void) | undefined;
  const waits = new Promise<void>(resolve => (colours = resolve));
  mockRequest.mockImplementation((node: string, port: string, at: number, length: number) => {
    const read = answer?.(node, port, at, length);
    return at === 8 && length === 16 ? { ...read, result: waits.then(() => read.result) } : read;
  });
  give(4, 2, make, value);
  render(<View />);
  await drawn();
  fireEvent.pointerMove(canvas(), at(2, 1));
  await waitFor(() => expect(mockRequest.mock.calls.some(([, , at]) => at === 8)).toBe(true));
  expect(line()).toMatch(/^2, 1 · [^\d]* · 0x6$/);
  colours?.();
  await waitFor(() => expect(line()).toMatch(/^2, 1 · .*1 .*R 10 +G 20 +B 30 +· 0x6$/));
});

it('reads no pixel of a picture whose node gives another one now', async () => {
  give(100, 100);
  render(<View />);
  await drawn();
  fireEvent.pointerMove(canvas(), at(3, 2));
  await numbers();
  mockRequest.mockReset();
  mockRequest.mockImplementation(() => ({
    result: new Promise(() => undefined),
    cancel: jest.fn(),
  }));
  give(100, 101);
  size = { width: 100, height: 100 };
  fireEvent.pointerMove(canvas(), at(3, 90));
  await waitFor(() => expect(line()).toMatch(/^3, 90 +· R +G +B +· 0x/));
  const rows = imageOpId('pixels', make, 'image');
  expect(mockRequest.mock.calls.filter(([node]) => node === rows)).toEqual([]);
});

it('stops the read of a pixel with its picture', async () => {
  give(12, 10);
  const { result, unmount } = renderHook(() =>
    useImageData(make, undefined, '12 10', undefined, null, 'image')
  );
  await waitFor(() => expect(result.current.state).toBe('ready'));
  const data = result.current;
  if (data.state !== 'ready' || !data.info) throw new Error('no picture');
  const cancel = jest.fn();
  mockRequest.mockImplementation(() => ({ result: new Promise(() => undefined), cancel }));
  data.numbers.want({}, { offset: 0, length: 3 });
  expect(cancel).not.toHaveBeenCalled();
  unmount();
  expect(cancel).toHaveBeenCalledTimes(1);
});
