import '@i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { LIST_ENTRY, LIST_TRAILER } from '@shared/tools/bitsmixer/list-value';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { saveMonitorDataFromMenu } from '@/bitsmixer/features/save/save-monitor';
import type { ImageCanvasProps } from './image-canvas';
import { ImageMonitorNode } from './image-monitor-node';
import { IMAGE_CHUNK } from './use-image-data';

const mockRequest = jest.fn();
/** What the canvas was given, each time it was drawn, with the stepper's words before that */
let mockDrawn: (ImageCanvasProps & { step: string })[] = [];

jest.mock('./image-canvas', () => ({
  ImageCanvas: (props: ImageCanvasProps) => {
    const step = document.querySelector('[data-bm-list-stepper]')?.textContent ?? '';
    mockDrawn.push({ ...props, step });
    return <i data-drawn={`${props.dims.width} × ${props.dims.height}`} />;
  },
}));

jest.mock('@/bitsmixer/features/nodes/bm-node-frame', () => ({
  BmNodeFrame: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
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
jest.mock('@/bitsmixer/features/save/save-monitor', () => ({
  ...jest.requireActual<object>('@/bitsmixer/features/save/save-monitor'),
  saveMonitorDataFromMenu: jest.fn(),
}));

const be32 = (v: number) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];

/** A PNG's signature and IHDR: what detection, the header and the decode stub read */
const png = (width: number, height: number) =>
  Uint8Array.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    0,
    0,
    0,
    13,
    ...[...'IHDR'].map(c => c.charCodeAt(0)),
    ...be32(width),
    ...be32(height),
    8,
    2,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);

/**
 * A list of bytes items over a source, as Parse media's Pictures is: the payload is the whole
 * file (`file`), the items ranges in it
 */
function pictures(file: Uint8Array, items: readonly { offset: number; length: number }[]) {
  const end = file.length + items.length * LIST_ENTRY;
  const bytes = new Uint8Array(end + LIST_TRAILER);
  bytes.set(file);
  const view = new DataView(bytes.buffer);
  items.forEach((item, i) => {
    view.setBigUint64(file.length + i * LIST_ENTRY, BigInt(item.offset), true);
    view.setBigUint64(file.length + i * LIST_ENTRY + 8, BigInt(item.length), true);
  });
  bytes.set(new TextEncoder().encode('BML1'), end);
  view.setUint16(end + 4, 1, true);
  bytes[end + 6] = 1;
  bytes[end + 7] = 1;
  view.setBigUint64(end + 8, BigInt(items.length), true);
  view.setBigUint64(end + 16, BigInt(file.length), true);
  return bytes;
}

// The file: a main picture of 1000 × 2000, then a 40 × 30 thumbnail, then a 400 × 300 image
const MAIN = png(1000, 2000);
const THUMB = png(40, 30);
const SECOND = png(400, 300);
const TEXT = new TextEncoder().encode('not a picture at all');
const FILE = new Uint8Array([...MAIN, ...THUMB, ...SECOND, ...TEXT]);
const ITEMS = [
  { offset: MAIN.length, length: THUMB.length },
  { offset: MAIN.length + THUMB.length, length: SECOND.length },
  { offset: MAIN.length + THUMB.length + SECOND.length, length: TEXT.length },
];

function serve(value: Uint8Array) {
  mockRequest.mockImplementation(
    (_node: string, _port: string, offset: number, length: number) => ({
      result: Promise.resolve({
        bytes: value.subarray(offset, offset + length),
        size: value.length,
      }),
      cancel: jest.fn(),
    })
  );
  act(() => useEngineStore.getState().setKeys({ [parse]: `k${value.length}` }));
}

/** The image reads: the requests whose bytes went to a decode (not the list's facts) */
const imageReads = () =>
  mockRequest.mock.calls
    .filter(([, , , , options]) => (options as { priority?: number })?.priority === 4)
    .map(([, port, offset, length]) => [port, offset, length]);

let parse = '';
let view = '';

beforeEach(() => {
  window.matchMedia ??= ((query: string) => ({
    media: query,
    matches: true,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  })) as unknown as typeof window.matchMedia;
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  // The page's decoder: a bitmap of the PNG's own size, from its header
  Object.defineProperty(globalThis, 'createImageBitmap', {
    configurable: true,
    value: jest.fn(async (blob: Blob) => {
      const b = await new Promise<ArrayBuffer>(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.readAsArrayBuffer(blob);
      });
      const v = new DataView(b);
      return { width: v.getUint32(16), height: v.getUint32(20), close: jest.fn() };
    }),
  });
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  mockRequest.mockReset();
  mockDrawn = [];
  jest.mocked(saveMonitorDataFromMenu).mockClear();
  const sheet = useSheetStore.getState();
  const source = sheet.addNode({ kind: 'op', op: 'generate.fill.pattern' }, { x: 0, y: 0 });
  parse = sheet.addNode({ kind: 'op', op: 'parse.media.parse' }, { x: 0, y: 0 });
  view = sheet.addNode({ kind: 'monitor.image' }, { x: 0, y: 0 });
  expect(sheet.connect({ node: source, port: 'out' }, { node: parse, port: 'in' })).toBe(true);
  expect(sheet.connect({ node: parse, port: 'pictures' }, { node: view, port: 'in' })).toBe(true);
});

function renderView() {
  const node = useSheetStore.getState().nodes.find(n => n.id === view);
  const Node = ImageMonitorNode as unknown as ComponentType<{ node: typeof node }>;
  return render(<Node node={node} />);
}

const header = () => document.querySelector('[data-bm-image-header]')?.textContent ?? '';
const words = () => document.querySelector('[data-bm-image-empty]')?.textContent ?? '';

describe('the Image view on a list', () => {
  it('reads and draws the item shown, never the whole list value; a step reads the next', async () => {
    serve(pictures(FILE, ITEMS));
    renderView();
    await waitFor(() => expect(header()).toMatch(/^PNG · 40 × 30 · /));
    expect(document.querySelector('[data-bm-list-stepper]')?.textContent).toContain('1 / 3');
    // The thumbnail's range only: nothing from 0, nothing of the main picture
    expect(imageReads()).toEqual([['pictures', ITEMS[0].offset, ITEMS[0].length]]);
    expect(imageReads()).not.toContainEqual(['pictures', 0, IMAGE_CHUNK]);

    fireEvent.click(screen.getByRole('button', { name: 'The next item' }));
    await waitFor(() => expect(header()).toMatch(/^PNG · 400 × 300 · /));
    expect(document.querySelector('[data-bm-list-stepper]')?.textContent).toContain('2 / 3');
    expect(imageReads().at(-1)).toEqual(['pictures', ITEMS[1].offset, ITEMS[1].length]);
  });

  it('shows an item that isn’t a picture as not an image, with its own first bytes', async () => {
    serve(pictures(FILE, ITEMS));
    renderView();
    await waitFor(() => expect(header()).toMatch(/^PNG · 40 × 30/));
    fireEvent.click(screen.getByRole('button', { name: 'The next item' }));
    await waitFor(() => expect(header()).toMatch(/^PNG · 400 × 300/));
    fireEvent.click(screen.getByRole('button', { name: 'The next item' }));
    await waitFor(() => expect(words()).toMatch(/6e 6f 74 20 61/));
    expect(header()).toBe('');
    expect(imageReads().at(-1)).toEqual(['pictures', ITEMS[2].offset, ITEMS[2].length]);
  });

  it('shows an empty list in the list’s own words, with no read of a picture', async () => {
    serve(pictures(FILE, []));
    renderView();
    await waitFor(() => expect(words()).toBe('The list has no items'));
    expect(imageReads()).toEqual([]);
    const save = screen.getByRole('button', { name: 'Save the data as a file…' });
    expect(save).toHaveAttribute('aria-description', 'The list has no item to save.');
  });

  it('saves the item shown, not the list', async () => {
    serve(pictures(FILE, ITEMS));
    renderView();
    await waitFor(() => expect(header()).toMatch(/^PNG · 40 × 30/));
    fireEvent.click(screen.getByRole('button', { name: 'The next item' }));
    await waitFor(() => expect(header()).toMatch(/^PNG · 400 × 300/));
    fireEvent.click(screen.getByRole('button', { name: 'Save the data as a file…' }));
    expect(saveMonitorDataFromMenu).toHaveBeenCalledWith(view, undefined, ITEMS[1]);
  });
});

describe('the place in a list’s pictures', () => {
  const next = () => fireEvent.click(screen.getByRole('button', { name: 'The next item' }));
  const previous = () => fireEvent.click(screen.getByRole('button', { name: 'The item before' }));
  const drawn = () => document.querySelector('[data-drawn]')?.getAttribute('data-drawn') ?? null;
  const step = () => document.querySelector('[data-bm-list-stepper]')?.textContent ?? '';
  const pan = () => mockDrawn.at(-1)?.pan;
  const LARGE_FIRST = [ITEMS[1], ITEMS[0], ITEMS[2]];

  it('starts another item at its middle, with nothing of the last one', async () => {
    serve(pictures(FILE, LARGE_FIRST));
    renderView();
    await waitFor(() => expect(drawn()).toBe('400 × 300'));
    act(() => mockDrawn.at(-1)?.onPan({ x: 10, y: 20 }));
    expect(pan()).toEqual({ x: 10, y: 20 });

    next();
    expect(step()).toContain('2 / 3');
    expect(drawn()).toBeNull();
    await waitFor(() => expect(drawn()).toBe('40 × 30'));
    expect(pan()).toEqual({ x: 20, y: 15 });

    previous();
    expect(step()).toContain('1 / 3');
    expect(drawn()).toBeNull();
    await waitFor(() => expect(drawn()).toBe('400 × 300'));
    expect(pan()).toEqual({ x: 200, y: 150 });
  });

  it('keeps the same item’s place when its range moves in a changed list', async () => {
    serve(pictures(FILE, LARGE_FIRST));
    renderView();
    await waitFor(() => expect(drawn()).toBe('400 × 300'));
    act(() => mockDrawn.at(-1)?.onPan({ x: 10, y: 20 }));

    const moved = new Uint8Array([...TEXT, ...FILE]);
    const seen: string[] = [];
    const watch = new MutationObserver(() => seen.push(words()));
    watch.observe(document.body, { subtree: true, childList: true, characterData: true });
    mockRequest.mockClear();
    serve(
      pictures(
        moved,
        LARGE_FIRST.map(i => ({ ...i, offset: i.offset + TEXT.length }))
      )
    );
    const range = ['pictures', ITEMS[1].offset + TEXT.length, ITEMS[1].length];
    await waitFor(() => expect(imageReads()).toEqual([range]));
    await waitFor(() => expect(drawn()).toBe('400 × 300'));
    watch.disconnect();
    expect(seen.filter(Boolean)).toEqual([]);
    expect(pan()).toEqual({ x: 10, y: 20 });
  });
});

describe('the Image view’s bar when it’s narrow', () => {
  // The bar's layout as a browser measures it: the header's full words 170 px wide, the
  // stepper 70, each tool 24; the bar as wide as `barWidth`
  let barWidth = 500;
  let resized: (() => void) | null = null;
  const toolsOf = (e: Element) => e.children.length * 24;

  beforeEach(() => {
    barWidth = 500;
    resized = null;
    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      value: class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe = () => undefined;
        disconnect = () => undefined;
      },
    });
    jest.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as never);
    jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this.hasAttribute('data-monitor-tools')) return toolsOf(this);
      if (this.hasAttribute('data-bm-list-stepper')) return 70;
      return this.hasAttribute('data-bm-bar-info') ? 60 : 24;
    });
    jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.hasAttribute('data-bm-bar-info') ? 170 : this.offsetWidth;
    });
    jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.hasAttribute('data-node-canvas-port-row') ? barWidth : 0;
    });
  });

  afterEach(() => Reflect.deleteProperty(globalThis, 'ResizeObserver'));

  const zoomIn = () => screen.queryByRole('button', { name: 'Zoom in' });
  const zoomOut = () => screen.queryByRole('button', { name: /^Zoom out/ });
  const resize = (width: number) => {
    barWidth = width;
    act(() => resized?.());
  };

  it('folds Zoom out and Zoom in into a menu on the zoom label, a plain label while they fit', async () => {
    serve(pictures(FILE, ITEMS));
    renderView();
    await waitFor(() => expect(header()).toMatch(/^PNG · 40 × 30/));
    expect(zoomIn()).not.toBeNull();
    expect(zoomOut()).not.toBeNull();

    // Too narrow for the header's full words with every tool: the two zoom buttons go
    resize(360);
    expect(screen.queryByRole('button', { name: /^Zoom: / })).toBeNull();
    await waitFor(() => expect(zoomIn()).toBeNull());
    expect(zoomOut()).toBeNull();
    const label = screen.getByRole('button', { name: /^Zoom: / });
    expect(label).toHaveAttribute('data-bm-image-folded');
    expect(label).toHaveAttribute('aria-haspopup', 'menu');

    // Their actions in its menu, with their disabled states: from Fit, out is off, in is on
    fireEvent.click(label);
    const menuOut = await screen.findByRole('menuitem', { name: /^Zoom out/ });
    const menuIn = screen.getByRole('menuitem', { name: /^Zoom in/ });
    expect(menuOut).toHaveAttribute('aria-disabled', 'true');
    expect(menuIn).not.toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(menuIn);
    // The node passed in is a snapshot: the zoom set is the sheet's
    const zoomOf = () =>
      (useSheetStore.getState().nodes.find(n => n.id === view) as { zoom?: unknown }).zoom;
    await waitFor(() => expect(typeof zoomOf()).toBe('number'));

    // Wide again: the buttons come back
    resize(500);
    await waitFor(() => expect(zoomIn()).not.toBeNull());
    expect(zoomOut()).not.toBeNull();
    // A plain label again while the buttons fit
    expect(screen.queryByRole('button', { name: /^Zoom: / })).toBeNull();
  });
});
