/**
 * What an Image view keeps while the value wired into it changes: the picture and its facts until
 * the next picture is there, the zoom, and the place in it. A failure is said at once
 */
import '@i18n';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { IMAGE_TRAILER } from '@shared/tools/bitsmixer/image-value';
import { LIST_TRAILER } from '@shared/tools/bitsmixer/list-value';
import { imageOpId, viewItemId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import type { BmEdit, BmGraph } from '@shared/tools/bitsmixer/client/types';
import { hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { FramePace } from '@/bitsmixer/engine/frame-pace';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { applyHistory, historyStepIds, resetHistory } from '@/bitsmixer/stores/history';
import { openInstance, up } from '@/bitsmixer/stores/open-chain';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { ImageCanvasProps } from './image-canvas';
import { ImageMonitorNode } from './image-monitor-node';

const mockRequest = jest.fn();
let mockDrawn: ImageCanvasProps | null = null;

jest.mock('./image-canvas', () => ({
  ImageCanvas: (props: ImageCanvasProps) => {
    mockDrawn = props;
    return <i data-drawn />;
  },
}));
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

/** An image value of no pixels but its facts, as BGRA 8 */
function image(width: number, height: number, flags = 0): Uint8Array {
  const t = new Uint8Array(IMAGE_TRAILER);
  t.set(new TextEncoder().encode('BMI1'));
  const v = new DataView(t.buffer);
  v.setUint16(4, 1, true);
  t[6] = 7;
  t[7] = flags;
  v.setUint32(8, width, true);
  v.setUint32(12, height, true);
  v.setBigUint64(16, BigInt(width * 4), true);
  return t;
}

let make = '';
let other = '';
let view = '';
let source = '';
/** What each engine node gives (an output other than the first: `node port`), and the reads that wait for `open` */
let values: Record<string, Uint8Array>;
let held: (() => void)[] | null;

/** The value of a node's image output changed; `flags` are its Fit's */
function give(node: string, width: number, height: number, flags = 0) {
  values[node] = image(width, height);
  const fit = new Uint8Array(4 + IMAGE_TRAILER);
  fit.set(image(1, 1, flags), 4);
  values[imageOpId('fit', node, 'image')] = fit;
  const store = useEngineStore.getState();
  act(() => store.setKeys({ ...store.keys, [node]: `${node} ${width} ${height} ${flags}` }));
}

const open = () =>
  act(async () => {
    held?.forEach(go => go());
    held = null;
    await new Promise(resolve => setTimeout(resolve));
  });

beforeEach(() => {
  mockDrawn = null;
  values = {};
  held = null;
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
  mockRequest.mockImplementation((node: string, port: string, at: number, length: number) => {
    const value = values[`${node} ${port}`] ?? values[node];
    const answer = { bytes: value.subarray(at, at + length), size: value.length };
    return {
      result: held
        ? new Promise(resolve => held?.push(() => resolve(answer)))
        : Promise.resolve(answer),
      cancel: jest.fn(),
    };
  });
  const sheet = useSheetStore.getState();
  sheet.reset();
  useEngineStore.getState().reset();
  make = sheet.addNode({ kind: 'op', op: 'image.raw.make' }, { x: 0, y: 0 });
  other = sheet.addNode({ kind: 'op', op: 'image.raw.make' }, { x: 0, y: 0 });
  view = sheet.addNode({ kind: 'monitor.image' }, { x: 0, y: 0 });
  source = sheet.addNode({ kind: 'op', op: 'generate.fill.pattern' }, { x: 0, y: 0 });
  for (const node of [make, other])
    sheet.connect({ node: source, port: 'out' }, { node, port: 'in' });
  sheet.connect({ node: make, port: 'image' }, { node: view, port: 'in' });
});

function View() {
  const node = useSheetStore(s => s.nodes.find(n => n.id === view));
  const Node = ImageMonitorNode as unknown as ComponentType<{ node: typeof node }>;
  return <Node node={node} />;
}
const header = () => document.querySelector('[data-bm-image-header]')?.textContent ?? '';
const words = () => document.querySelector('[data-bm-image-empty]')?.textContent ?? '';
const note = () => document.querySelector('[data-bm-image-note]')?.textContent ?? '';
const drawn = () => {
  if (!document.querySelector('[data-drawn]') || !mockDrawn) throw new Error('nothing drawn');
  return mockDrawn;
};

it('shows the last picture as old when the next one takes long, and that one as any other', async () => {
  const old = () => document.querySelector('[data-bm-old]') !== null;
  give(make, 640, 480);
  render(<View />);
  await waitFor(() => expect(header()).toBe('640 × 480 · BGRA 8'));
  expect(old()).toBe(false);

  held = [];
  give(make, 641, 480);
  await act(() => Promise.resolve());
  expect(old()).toBe(false);
  await waitFor(() => expect(old()).toBe(true));
  expect(header()).toBe('640 × 480 · BGRA 8');
  // Back to the value it shows: nothing is old
  give(make, 640, 480);
  await waitFor(() => expect(old()).toBe(false));
  give(make, 641, 480);
  await waitFor(() => expect(old()).toBe(true));
  await open();
  await waitFor(() => expect(header()).toBe('641 × 480 · BGRA 8'));
  expect(old()).toBe(false);
});

it('keeps the picture and its facts until the next one is there, and the place in it', async () => {
  give(make, 640, 480);
  render(<View />);
  await waitFor(() => expect(header()).toBe('640 × 480 · BGRA 8'));
  act(() => useSheetStore.getState().setImageZoom(view, 3));
  expect(drawn().pan).toEqual({ x: 320, y: 240 });
  act(() => drawn().onPan({ x: 500, y: 100 }));
  const first = drawn().picture;

  held = [];
  give(make, 641, 480);
  await act(() => Promise.resolve());
  expect(words()).toBe('');
  expect(header()).toBe('640 × 480 · BGRA 8');
  expect(drawn().picture).toBe(first);
  await open();
  await waitFor(() => expect(header()).toBe('641 × 480 · BGRA 8'));
  expect(drawn()).toMatchObject({ scale: 3, pan: { x: 500, y: 100 } });
  expect(drawn().picture).not.toBe(first);

  // A picture that ends before the place: it's back with one that has it
  give(make, 64, 480);
  await waitFor(() => expect(header()).toBe('64 × 480 · BGRA 8'));
  give(make, 640, 480);
  await waitFor(() => expect(header()).toBe('640 × 480 · BGRA 8'));
  expect(drawn().pan).toEqual({ x: 500, y: 100 });

  act(() => useSheetStore.getState().setImageZoom(view, 4));
  expect(drawn().pan).toEqual({ x: 320, y: 240 });
});

it('says a failure at once, and is at the same place after it', async () => {
  give(make, 640, 480);
  render(<View />);
  await waitFor(() => expect(header()).toBe('640 × 480 · BGRA 8'));
  act(() => useSheetStore.getState().setImageZoom(view, 3));
  act(() => drawn().onPan({ x: 500, y: 100 }));

  const error = { key: 'image.raw.make.errors.tooFew', values: { needed: '4', size: '2' } };
  act(() => {
    useEngineStore.setState({
      status: { [make]: { state: 'error', error } },
      results: { [make]: { error } },
    } as never);
  });
  await waitFor(() => expect(words()).not.toBe(''));
  expect(document.querySelector('[data-drawn]')).toBeNull();

  act(() => useEngineStore.setState({ status: {}, results: {} }));
  give(make, 642, 480);
  await waitFor(() => expect(header()).toBe('642 × 480 · BGRA 8'));
  expect(drawn()).toMatchObject({ scale: 3, pan: { x: 500, y: 100 } });
});

it('starts in the middle of another node’s picture, with nothing of the last one', async () => {
  give(make, 640, 480);
  give(other, 100, 100);
  render(<View />);
  await waitFor(() => expect(header()).toBe('640 × 480 · BGRA 8'));
  act(() => drawn().onPan({ x: 500, y: 100 }));
  held = [];
  act(() => {
    const sheet = useSheetStore.getState();
    sheet.connect({ node: other, port: 'image' }, { node: view, port: 'in' });
  });
  expect(words()).toBe('Reading…');
  await open();
  await waitFor(() => expect(header()).toBe('100 × 100 · BGRA 8'));
  expect(drawn().pan).toEqual({ x: 50, y: 50 });
});

it('is waited for from its new value until that is drawn, before another frame is made', async () => {
  give(make, 640, 480);
  render(<View />);
  await waitFor(() => expect(header()).toBe('640 × 480 · BGRA 8'));
  const graph = {
    nodes: { [make]: { type: 'op', op: 'image.file.decode', params: {} } },
    wires: [],
  } as unknown as BmGraph;
  const next = [{ setParam: { node: make, param: 'frame', value: 2 } }] as unknown as BmEdit[];
  const pace = new FramePace(() => false);
  expect(pace.hold(next, graph)).toBeNull();
  held = [];
  act(() => {
    const store = useEngineStore.getState();
    store.setKeys({ ...store.keys, [make]: 'the next frame' });
    pace.told();
    // Told of it, not drawn yet
    expect(pace.hold(next, graph)).not.toBeNull();
  });
  expect(pace.hold(next, graph)).not.toBeNull();
  await open();
  await waitFor(() => expect(pace.hold(next, graph)).toBeNull());
});

it('says it when no pixel shows, with what to do about it after Make image alone', async () => {
  give(make, 640, 480, 4);
  render(<View />);
  await waitFor(() => expect(note()).toContain('Every pixel is transparent'));
  expect(note()).toContain('Turn Alpha off in Make image');
  expect(drawn()).not.toBeNull();
  give(make, 640, 480);
  await waitFor(() => expect(note()).toBe(''));

  // Behind a Reroute it's still that Make image's
  act(() => {
    const sheet = useSheetStore.getState();
    const dot = sheet.addNode({ kind: 'reroute' }, { x: 0, y: 0 });
    sheet.connect({ node: other, port: 'image' }, { node: dot, port: 'in' });
    sheet.connect({ node: dot, port: 'out' }, { node: view, port: 'in' });
  });
  give(other, 640, 480, 4);
  await waitFor(() => expect(note()).toContain('Turn Alpha off in Make image'));
});

const press = (channel: string, ...details: number[]) => {
  const button = screen.getByRole('switch', { name: channel });
  for (const detail of details) {
    fireEvent.pointerDown(button);
    fireEvent.click(button, { detail });
  }
};
const shownChannels = () => drawn().channels;
const kept = () => {
  const node = useSheetStore.getState().nodes.find(n => n.id === view);
  return node?.kind === 'monitor.image' ? node.channels : undefined;
};

it('draws the channels switched on from what it has read, a double click in one step', async () => {
  give(make, 640, 480);
  render(<View />);
  await waitFor(() => expect(header()).toBe('640 × 480 · BGRA 8'));
  expect(shownChannels()).toBe('rgba');
  resetHistory();
  const whole = drawn().picture;
  const reads = mockRequest.mock.calls.length;
  press('Green', 1);
  expect(shownChannels()).toBe('rba');
  press('Green', 2);
  expect(shownChannels()).toBe('g');
  expect(kept()).toBe('g');
  expect(drawn().picture).not.toBe(whole);
  press('Green', 1, 2);
  expect(shownChannels()).toBe('rgba');
  expect(kept()).toBeUndefined();
  expect(drawn().picture).toBe(whole);
  press('Alpha', 0);
  expect(shownChannels()).toBe('rgb');
  expect(mockRequest).toHaveBeenCalledTimes(reads);
  await act(() => Promise.resolve());
  expect(historyStepIds().undo).toHaveLength(3);
  for (const set of ['rgba', 'g', 'rgba']) {
    act(() => void applyHistory('undo'));
    expect(shownChannels()).toBe(set);
  }
  act(() => void applyHistory('redo'));
  expect(shownChannels()).toBe('g');
});

it('says on Copy and Save that all channels are in them, while one is off', async () => {
  give(make, 640, 480);
  render(<View />);
  await waitFor(() => expect(header()).toBe('640 × 480 · BGRA 8'));
  const names = () =>
    ['copy', 'save'].map(what =>
      document
        .querySelector(what === 'copy' ? '[data-bm-image-copy]' : '[data-bm-monitor-save]')
        ?.getAttribute('aria-label')
    );
  const usual = ['Copy image', 'Save the data as a file…'];
  expect(names()).toEqual(usual);
  press('Alpha', 0);
  expect(names()).toEqual(['Copy image, all channels', 'Save the data as a file, all channels…']);
  press('Alpha', 0);
  expect(names()).toEqual(usual);
});

it('leaves one alone with a double click in a built-in chain too, where no step is recorded', async () => {
  const at = { x: 0, y: 0 };
  const looked = {
    id: 'encode.fixture.looked',
    defVersion: 1,
    hash: '',
    history: [],
    card: { name: 'Looked at', category: 'encode', colour: null },
    inputs: [],
    outputs: [],
    params: [],
    pair: null,
    sheet: {
      nodes: [
        { id: 'fill', type: 'op', op: 'generate.fill.pattern', params: {}, ...at },
        { id: 'made', type: 'op', op: 'image.raw.make', params: {}, ...at },
        {
          id: 'pic',
          type: 'monitor',
          monitorType: 'image',
          kindVersion: 1,
          width: 360,
          height: 300,
          ...at,
        },
      ],
      edges: [
        { from: { node: 'fill', port: 'out' }, to: { node: 'made', port: 'in' } },
        { from: { node: 'made', port: 'image' }, to: { node: 'pic', port: 'in' } },
      ],
    },
    sources: [],
    view: { zoom: 1, pan: at },
  } as unknown as ChainDoc;
  const definition = { ...looked, hash: hashChain(looked) };
  useChainsStore.getState().setVersions({ versions: [definition], bases: {} });
  const { id, hash } = definition;
  const raw = { id: 'nl', type: 'chain' as const, chain: id, hash, params: {}, ...at };
  useSheetStore.setState(s => ({
    nodes: [...s.nodes, { id: 'nl', kind: 'chain' as const, raw, definition, params: {}, ...at }],
  }));
  openInstance('nl');
  try {
    view = 'pic';
    for (const node of ['made', 'nl/made']) give(node, 640, 480);
    render(<View />);
    await screen.findByRole('switch', { name: 'Red' });
    resetHistory();
    press('Red', 1);
    expect(kept()).toBe('gba');
    press('Red', 2);
    expect(kept()).toBe('r');
    expect(historyStepIds().undo).toHaveLength(0);
  } finally {
    cleanup();
    up();
  }
});

it('says nothing of a transparent picture while its alpha isn’t drawn as that', async () => {
  give(make, 640, 480, 4);
  render(<View />);
  await waitFor(() => expect(note()).toContain('Every pixel is transparent'));
  press('Alpha', 0);
  expect(note()).toBe('');
  press('Alpha', 0);
  expect(note()).toContain('Every pixel is transparent');
  press('Alpha', 1, 2);
  expect(note()).toBe('');
});

it('shows what alpha hides in a picture too large to draw whole, from the colours without it', async () => {
  const fit = imageOpId('fit', make, 'image');
  give(make, 4096, 3000);
  values[fit].set([10, 20, 30, 40]);
  values[`${fit} plain`] = Uint8Array.of(200, 150, 100);
  render(<View />);
  await waitFor(() => expect(header()).toBe('4,096 × 3,000 · BGRA 8'));
  const last = () => Array.from((globalThis.ImageData as jest.Mock).mock.lastCall[0] as Uint8Array);
  press('Alpha', 0);
  expect(last()).toEqual([200, 150, 100, 255]);
  press('Alpha', 0);
  press('Red', 0);
  expect(last()).toEqual([0, 20, 30, 40]);
});

/** Gives the view a file that starts with `head` */
const file = (...head: number[]) => {
  values[source] = Uint8Array.from([...head, ...new Array(60).fill(0)]);
  const store = useEngineStore.getState();
  act(() => store.setKeys({ ...store.keys, [source]: `file ${head.join()}` }));
};
const wireFile = () =>
  act(() => {
    useSheetStore.getState().connect({ node: source, port: 'out' }, { node: view, port: 'in' });
  });
const showPixelsButton = () => screen.queryByRole('button', { name: 'Show pixels' });

it('offers Show pixels for a file that Decode image reads, and puts one before the view', async () => {
  wireFile();
  render(<View />);
  const still = 'RIFF\x64\0\0\0WEBPVP8 ';
  const animated = 'RIFF\x64\0\0\0WEBPVP8X\x0a\0\0\0\x02\0\0\0\x63\0\0\x63\0\0';
  for (const webp of [still, animated]) {
    file(0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0, 100, 0, 0, 0, 22, 0, 0, 0);
    await waitFor(() => expect(header()).toContain('ICO'));
    expect(showPixelsButton()).toBeNull();
    file(...Array.from(webp, c => c.charCodeAt(0)));
    await waitFor(() => expect(header()).toContain('WebP'));
    expect(showPixelsButton()).not.toBeNull();
  }
  file(...Array.from('GIF89a', c => c.charCodeAt(0)));
  await waitFor(() => expect(header()).toContain('GIF'));
  expect(showPixelsButton()).not.toBeNull();
  file(0xff, 0xd8, 0xff, 0xe0);
  await waitFor(() => expect(header()).toContain('JPEG'));
  fireEvent.click(showPixelsButton() as HTMLElement);
  const { nodes, edges } = useSheetStore.getState();
  const from = edges.find(e => e.to.node === view)?.from.node;
  expect(nodes.find(n => n.id === from)).toMatchObject({ kind: 'op', op: 'image.file.decode' });
});

/** Lays the view's bar out: 22 px a button, 80 for the switches, 40 for the zoom, 150 for its words */
function layOut(bar: number) {
  const size = (e: HTMLElement): number => {
    if (e.matches('[data-monitor-tools]'))
      return Array.from(e.children, c => size(c as HTMLElement)).reduce((a, b) => a + b, 0);
    if (e.matches('[data-bm-bar-info]')) return 150;
    if (e.querySelector('[data-bm-channel]')) return 80;
    return e.matches('[data-bm-image-zoom]') ? 40 : 22;
  };
  const get = (name: string, value: (e: HTMLElement) => unknown) =>
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        return value(this);
      },
    });
  get('offsetWidth', size);
  get('scrollWidth', size);
  get('clientWidth', () => bar);
  const rects = jest
    .spyOn(HTMLElement.prototype, 'getClientRects')
    .mockReturnValue([{}] as unknown as DOMRectList);
  window.ResizeObserver = jest.fn(() => ({ observe: jest.fn(), disconnect: jest.fn() })) as never;
  return () => {
    for (const name of ['offsetWidth', 'scrollWidth', 'clientWidth'])
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
    delete (window as Partial<typeof window>).ResizeObserver;
    rects.mockRestore();
  };
}

// 150 + 80 + 40 + six buttons of 22 is 402
it.each([
  [402, ['fit', 'actual', 'zoom-out', 'zoom-in']],
  [380, ['fit', 'actual']],
  [330, []],
])('folds the zooms of a bar %i wide, then Fit and 1:1, never the switches', async (bar, inBar) => {
  const restore = layOut(bar);
  try {
    give(make, 640, 480);
    render(<View />);
    await waitFor(() => expect(header()).toBe('640 × 480 · BGRA 8'));
    const tools = ['fit', 'actual', 'zoom-out', 'zoom-in'];
    await waitFor(() =>
      expect(tools.filter(t => document.querySelector(`[data-bm-image-${t}]`))).toEqual(inBar)
    );
    expect(screen.getAllByRole('switch')).toHaveLength(4);
    if (inBar.length) return;
    fireEvent.click(document.querySelector('[data-bm-image-folded]') as HTMLElement);
    fireEvent.click(screen.getByRole('menuitem', { name: /^1:1/ }));
    expect(useSheetStore.getState().nodes.find(n => n.id === view)).toMatchObject({ zoom: 1 });
  } finally {
    restore();
  }
});

// 150 + 40 + seven buttons of 22 is 344
it.each([
  [344, ['fit', 'actual', 'zoom-out', 'zoom-in']],
  [310, ['fit', 'actual']],
  [260, []],
])('folds them in a file’s bar %i wide too, never Show pixels', async (bar, inBar) => {
  const restore = layOut(bar);
  try {
    wireFile();
    render(<View />);
    file(0xff, 0xd8, 0xff, 0xe0);
    await waitFor(() => expect(header()).toContain('JPEG'));
    const tools = ['fit', 'actual', 'zoom-out', 'zoom-in'];
    await waitFor(() =>
      expect(tools.filter(t => document.querySelector(`[data-bm-image-${t}]`))).toEqual(inBar)
    );
    expect(showPixelsButton()).not.toBeNull();
  } finally {
    restore();
  }
});

describe('on a list of images', () => {
  const ENTRY = 16;

  /** The item the view's hidden Item at gives, as the engine has it after a step */
  function giveItem(width: number, height: number) {
    const item = viewItemId(view);
    values[item] = image(width, height);
    const fit = new Uint8Array(4 + IMAGE_TRAILER);
    fit.set(image(1, 1), 4);
    values[imageOpId('fit', item, 'out')] = fit;
    const store = useEngineStore.getState();
    act(() => store.setKeys({ ...store.keys, [item]: `${width} ${height}` }));
  }

  /** The list itself: pictures of no pixels but what they are */
  function giveList(sizes: readonly [number, number][]) {
    const at = sizes.length * IMAGE_TRAILER;
    const list = new Uint8Array(at + sizes.length * ENTRY + LIST_TRAILER);
    const v = new DataView(list.buffer);
    sizes.forEach(([width, height], i) => {
      list.set(image(width, height), i * IMAGE_TRAILER);
      v.setBigUint64(at + i * ENTRY, BigInt(i * IMAGE_TRAILER), true);
      v.setBigUint64(at + i * ENTRY + 8, BigInt(IMAGE_TRAILER), true);
    });
    const end = at + sizes.length * ENTRY;
    list.set(new TextEncoder().encode('BML1'), end);
    v.setUint16(end + 4, 1, true);
    list[end + 6] = 5;
    v.setBigUint64(end + 8, BigInt(sizes.length), true);
    v.setBigUint64(end + 16, BigInt(at), true);
    values[`${make} all`] = list;
    const store = useEngineStore.getState();
    act(() => store.setKeys({ ...store.keys, [make]: 'the list' }));
  }

  const step = () => usePinDrafts.getState().steps[view];
  const next = () => fireEvent.click(screen.getByRole('button', { name: 'The next item' }));

  beforeEach(() => {
    usePinDrafts.setState({ steps: {} });
    const sheet = useSheetStore.getState();
    make = sheet.addNode({ kind: 'op', op: 'image.file.decode' }, { x: 0, y: 0 });
    sheet.connect({ node: source, port: 'out' }, { node: make, port: 'in' });
    expect(sheet.connect({ node: make, port: 'all' }, { node: view, port: 'in' })).toBe(true);
  });

  it('keeps a frame until the next one is there, and the place in it', async () => {
    giveList([
      [640, 480],
      [640, 480],
      [32, 16],
    ]);
    giveItem(640, 480);
    render(<View />);
    await waitFor(() => expect(header()).toBe('640 × 480 · BGRA 8'));
    expect(step()).toBe(0);
    act(() => useSheetStore.getState().setImageZoom(view, 3));
    act(() => drawn().onPan({ x: 500, y: 100 }));
    const first = drawn().picture;

    next();
    await waitFor(() => expect(step()).toBe(1));
    expect(drawn().picture).toBe(first);
    values[viewItemId(view)] = image(640, 480);
    const store = useEngineStore.getState();
    act(() => store.setKeys({ ...store.keys, [viewItemId(view)]: 'the second' }));
    expect(words()).toBe('');
    await waitFor(() => expect(drawn().picture).not.toBe(first));
    expect(drawn()).toMatchObject({ scale: 3, pan: { x: 500, y: 100 } });

    next();
    await waitFor(() => expect(step()).toBe(2));
    expect(header()).toBe('640 × 480 · BGRA 8');
    giveItem(32, 16);
    await waitFor(() => expect(header()).toBe('32 × 16 · BGRA 8'));
  });

  it('says when there are none', async () => {
    giveList([]);
    render(<View />);
    await waitFor(() => expect(words()).toBe('The list has no items'));
  });
});
