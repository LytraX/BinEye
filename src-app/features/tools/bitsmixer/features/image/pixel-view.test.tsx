/**
 * The pixels of an `image` value in its view: the one under the pointer said in the bar, and one
 * selected with a click or by a byte clicked in a Hex view, its bytes marked in the values that have
 * them at that offset
 */
import '@i18n';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { selectOnPress } from '@features/node-canvas/canvas/selection';
import { fitScale, placement } from '@shared/tools/bitsmixer/image-model';
import { IMAGE_TRAILER } from '@shared/tools/bitsmixer/image-value';
import { imageOpId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useHighlight } from '@/bitsmixer/stores/highlight';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { ImageMonitorNode, ImageMonitorView } from './image-monitor-node';

const mockRequest = jest.fn();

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

function give(width: number, height: number) {
  size = { width, height };
  values[make] = values[imageOpId('pixels', make, 'image')] = image(width, height);
  const fit = new Uint8Array(4 + IMAGE_TRAILER);
  fit.set(image(1, 1).subarray(-IMAGE_TRAILER), 4);
  values[imageOpId('fit', make, 'image')] = fit;
  const store = useEngineStore.getState();
  act(() => store.setKeys({ ...store.keys, [make]: `${width} ${height}` }));
}

beforeEach(() => {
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
  act(() => useHighlight.getState().setRange({ values: [], offset: 0, length: 1, tree: 'other' }));
  press(at(3, 2));
  expect(range()).toMatchObject({ offset: 83, tree: view });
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
