/**
 * The views on a list (UI.md, "Lists"): a view's node and its sidebar tab show the same item, a
 * step in either moves both; Save, from the bar or the node's menu, writes the item shown; the
 * Entropy view measures the item shown; Save to file exports files from image and byte lists.
 */
import '@i18n';
import { MemoryRouter } from 'react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { LIST_ENTRY, LIST_TRAILER } from '@shared/tools/bitsmixer/list-value';
import { viewItemId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { outputValue, useHighlight } from '@/bitsmixer/stores/highlight';
import { HexMonitorNode } from '@/bitsmixer/features/nodes/hex-monitor-node';
import { TextMonitorNode } from '@/bitsmixer/features/nodes/text-monitor-node';
import { NodeMenu } from '@/bitsmixer/features/nodes/node-menu';
import { EntropyMonitorNode } from '@/bitsmixer/features/entropy/entropy-monitor-node';
import { SaveNode } from '@/bitsmixer/features/save/save-node';
import { saveFolderHost } from '@/bitsmixer/features/save/save-folder-host';
import { saveMonitorDataFromMenu } from '@/bitsmixer/features/save/save-monitor';

const mockRequest = jest.fn();

jest.mock('@/bitsmixer/features/nodes/bm-node-frame', () => ({
  BmNodeFrame: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
  useNodeLayout: () => null,
}));
jest.mock('@/bitsmixer/features/document/links', () => ({}));
jest.mock('@/bitsmixer/engine/strip-sizes', () => ({ HEAD_BYTES: 64 }));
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
jest.mock('@ui/edit-popper', () => ({
  useEditPopper: () => ({ openEditPopper: jest.fn(), closeEditPopper: jest.fn() }),
}));
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: { saveNodeScope: () => ({ doc: 'sheet', path: '', slot: null, file: null }) },
}));
jest.mock('@/bitsmixer/features/save/save-folder-host', () => ({ saveFolderHost: jest.fn() }));
jest.mock('@/bitsmixer/features/save/save-monitor', () => ({
  ...jest.requireActual<object>('@/bitsmixer/features/save/save-monitor'),
  saveMonitorDataFromMenu: jest.fn(),
}));

/** A list of bytes items over a source, as Parse media's Pictures is */
function listOver(file: Uint8Array, items: readonly { offset: number; length: number }[]) {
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

const FILE = new TextEncoder().encode('head:first item|the second item, longer|tail');
const ITEMS = [
  { offset: 5, length: 10 },
  { offset: 16, length: 23 },
];

let parse = '';

function serve(value: Uint8Array, keys: string[] = []) {
  mockRequest.mockImplementation(
    (_node: string, _port: string, offset: number, length: number) => ({
      result: Promise.resolve({
        bytes: value.subarray(offset, offset + length),
        size: value.length,
      }),
      cancel: jest.fn(),
    })
  );
  act(() =>
    useEngineStore
      .getState()
      .setKeys(Object.fromEntries([parse, ...keys].map(k => [k, `k${value.length}`])))
  );
}

/** A monitor wired to Parse media's Pictures */
function monitor(kind: 'monitor.hex' | 'monitor.text' | 'monitor.entropy' | 'monitor.save') {
  const sheet = useSheetStore.getState();
  const id = sheet.addNode({ kind }, { x: 0, y: 0 });
  expect(sheet.connect({ node: parse, port: 'pictures' }, { node: id, port: 'in' })).toBe(true);
  return id;
}

/** The view rendered twice for one node: on the sheet and in its sidebar tab */
function nodeAndTab(id: string, View: ComponentType<never>) {
  const node = useSheetStore.getState().nodes.find(n => n.id === id);
  const Node = View as unknown as ComponentType<{ node: typeof node }>;
  const sheet = render(
    <div data-testid="node">
      <Node node={node} />
    </div>
  );
  const tab = render(
    <div data-testid="tab">
      <Node node={node} />
    </div>
  );
  return [sheet.getByTestId('node'), tab.getByTestId('tab')] as const;
}

const stepper = (root: HTMLElement) =>
  root.querySelector('[data-bm-list-stepper]')?.textContent ?? '';

beforeEach(() => {
  window.matchMedia ??= ((query: string) => ({
    media: query,
    matches: true,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  })) as unknown as typeof window.matchMedia;
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  usePinDrafts.setState({ steps: {} });
  mockRequest.mockReset();
  jest.mocked(saveMonitorDataFromMenu).mockClear();
  jest
    .mocked(saveFolderHost)
    .mockReset()
    .mockReturnValue({
      status: () => Promise.resolve({ kind: 'ready', file: { name: 'frames' } }),
      choose: jest.fn(),
      adopt: jest.fn(),
      forget: jest.fn(),
      write: jest.fn(),
    });
  const sheet = useSheetStore.getState();
  const source = sheet.addNode({ kind: 'op', op: 'generate.fill.pattern' }, { x: 0, y: 0 });
  parse = sheet.addNode({ kind: 'op', op: 'parse.media.parse' }, { x: 0, y: 0 });
  expect(sheet.connect({ node: source, port: 'out' }, { node: parse, port: 'in' })).toBe(true);
});

afterEach(() => jest.restoreAllMocks());

describe.each([
  ['the Hex view', 'monitor.hex', HexMonitorNode],
  ['the Text view', 'monitor.text', TextMonitorNode],
] as const)('%s’s node and its sidebar tab', (_name, kind, View) => {
  it('show the same item: a step in either moves both', async () => {
    const id = monitor(kind);
    serve(listOver(FILE, ITEMS));
    const [node, tab] = nodeAndTab(id, View as ComponentType<never>);
    await waitFor(() => expect(stepper(node)).toContain('1 / 2'));
    await waitFor(() => expect(stepper(tab)).toContain('1 / 2'));

    fireEvent.click(within(node).getByRole('button', { name: 'The next item' }));
    await waitFor(() => expect(stepper(tab)).toContain('2 / 2'));
    await waitFor(() => expect(stepper(node)).toContain('2 / 2'));

    fireEvent.click(within(tab).getByRole('button', { name: 'The item before' }));
    await waitFor(() => expect(stepper(node)).toContain('1 / 2'));
    await waitFor(() => expect(stepper(tab)).toContain('1 / 2'));
  });
});

describe('the Hex view’s Save on a list', () => {
  async function onItem2() {
    const id = monitor('monitor.hex');
    serve(listOver(FILE, ITEMS));
    const [node] = nodeAndTab(id, HexMonitorNode as ComponentType<never>);
    await waitFor(() => expect(stepper(node)).toContain('1 / 2'));
    fireEvent.click(within(node).getByRole('button', { name: 'The next item' }));
    await waitFor(() => expect(stepper(node)).toContain('2 / 2'));
    return { id, node };
  }

  it('writes the item shown from the bar', async () => {
    const { id, node } = await onItem2();
    const save = within(node).getByRole('button', { name: 'Save the data as a file…' });
    await waitFor(() => expect(save).not.toHaveAttribute('aria-disabled', 'true'));
    fireEvent.click(save);
    expect(saveMonitorDataFromMenu).toHaveBeenCalledWith(id, undefined, ITEMS[1]);
  });

  it('writes the item shown from the node’s menu', async () => {
    const { id } = await onItem2();
    render(<NodeMenu nodeId={id} at={{ anchor: { x: 10, y: 10 } }} onClose={jest.fn()} />, {
      wrapper: MemoryRouter,
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: /Save the data as a file…/ }));
    expect(saveMonitorDataFromMenu).toHaveBeenCalledWith(id, undefined, ITEMS[1]);
  });
});

describe('the Entropy view on a list', () => {
  it('steps through the items and measures the one shown, its own Item at', async () => {
    const id = monitor('monitor.entropy');
    const item = viewItemId(id);
    serve(listOver(FILE, ITEMS), [item]);
    act(() =>
      useEngineStore.getState().setResult(item, {
        head: FILE.subarray(5, 15),
        size: 10,
        known: 10,
        state: 'done',
      })
    );
    const [node, tab] = nodeAndTab(id, EntropyMonitorNode as ComponentType<never>);
    await waitFor(() => expect(stepper(node)).toContain('1 / 2'));
    expect(usePinDrafts.getState().steps[id] ?? 0).toBe(0);

    fireEvent.click(within(node).getByRole('button', { name: 'The next item' }));
    await waitFor(() => expect(stepper(tab)).toContain('2 / 2'));
    // The step reaches the engine's graph: its hidden Item at takes the item shown
    await waitFor(() => expect(usePinDrafts.getState().steps[id]).toBe(1));

    const save = within(node).getByRole('button', { name: 'Save the data as a file…' });
    await waitFor(() => expect(save).not.toHaveAttribute('aria-disabled', 'true'));
    fireEvent.click(save);
    expect(saveMonitorDataFromMenu).toHaveBeenCalledWith(id, undefined, ITEMS[1]);
  });
});

it('scrolls a Hex view to a mark in the item shown, by its place in the item', async () => {
  const id = monitor('monitor.hex');
  const items = [0, 4096].map(offset => ({ offset, length: 4096 }));
  serve(listOver(new Uint8Array(8192), items));
  const [node] = nodeAndTab(id, HexMonitorNode as ComponentType<never>);
  await waitFor(() => expect(stepper(node)).toContain('1 / 2'));
  // The thumb's place, from 0 at the first row to the track's end at the last one
  const place = () => {
    const track = node.querySelector('[data-bm-hex-canvas]')?.nextElementSibling;
    return parseFloat(track?.querySelector<HTMLElement>('div')?.style.top ?? 'NaN');
  };
  const mark = (offset: number) =>
    act(() =>
      useHighlight
        .getState()
        .setRange({ values: [outputValue(parse, 'pictures')], offset, length: 4, tree: 'view' })
    );
  mark(4096 + 1024);
  expect(place()).toBe(0);
  fireEvent.click(within(node).getByRole('button', { name: 'The next item' }));
  await waitFor(() => expect(place()).toBeGreaterThan(0));
  const marked = place();
  fireEvent.click(within(node).getByRole('button', { name: 'End' }));
  await waitFor(() => expect(place()).toBeGreaterThan(marked * 2));
  act(() => useHighlight.getState().setRange(null));
});

it('reads a list of images at its own output, not at the first of its node', async () => {
  const sheet = useSheetStore.getState();
  const file = sheet.addNode({ kind: 'input' }, { x: 0, y: 0 });
  const decode = sheet.addNode({ kind: 'op', op: 'image.file.decode' }, { x: 0, y: 0 });
  const view = sheet.addNode({ kind: 'monitor.entropy' }, { x: 0, y: 0 });
  expect(sheet.connect({ node: file, port: 'out' }, { node: decode, port: 'in' })).toBe(true);
  expect(sheet.connect({ node: decode, port: 'all' }, { node: view, port: 'in' })).toBe(true);
  serve(listOver(FILE, ITEMS), [decode, view]);
  nodeAndTab(view, EntropyMonitorNode as never);
  await waitFor(() => expect(mockRequest).toHaveBeenCalled());
  const ports = mockRequest.mock.calls.filter(([node]) => node === decode).map(([, port]) => port);
  expect(new Set(ports)).toEqual(new Set(['all']));
});

describe('Save to file on a list', () => {
  function show(items: typeof ITEMS) {
    const id = monitor('monitor.save');
    serve(listOver(FILE, items));
    const node = useSheetStore.getState().nodes.find(n => n.id === id);
    const Node = SaveNode as unknown as ComponentType<{ node: typeof node }>;
    render(<Node node={node} />);
  }

  it('uses the folder choice and enables Write when the list has items', async () => {
    show(ITEMS);
    await screen.findByText('2 files');
    const write = await screen.findByRole('button', { name: 'Write' });
    expect(screen.getByRole('button', { name: 'frames' })).toBeVisible();
    expect(write).not.toHaveAttribute('aria-disabled', 'true');
    await act(() => Promise.resolve(fireEvent.click(write)));
    expect(jest.mocked(saveFolderHost).mock.results[0].value.write).toHaveBeenCalledTimes(1);
  });

  it('reports an empty list and keeps Write unavailable', async () => {
    show([]);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('The list is empty.'));
    const write = await screen.findByRole('button', { name: 'Write' });
    expect(write).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(write);
    expect(jest.mocked(saveFolderHost).mock.results[0].value.write).not.toHaveBeenCalled();
  });
});
