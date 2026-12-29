import { anchorText } from '@ui/controls/hint-tooltip/hint-test-utils';
import '@i18n';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import {
  DIALECT,
  FORMAT,
  ITEM_SIZE,
  TRAILER_SIZE,
  TRAILER_SCATTERED,
  TRAILER_UTF16LE,
} from '@shared/tools/bitsmixer/record/record';
import { recordJsonId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { LIST_ENTRY, LIST_TRAILER, type ListItemType } from '@shared/tools/bitsmixer/list-value';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { readListCopy } from '@/bitsmixer/features/lists/list-copy';
import { parseHexPaste } from '@shared/tools/bitsmixer/hex-paste';
import { COPY_MAX } from '@/bitsmixer/features/tree/copy';
import { CheckMonitorNode } from '@/bitsmixer/features/check/check-monitor-node';
import { DiffMonitorNode } from '@/bitsmixer/features/diff/diff-monitor-node';
import { ReportMonitorNode } from '@/bitsmixer/features/report/report-monitor-node';
import { EntropyMonitorNode } from '@/bitsmixer/features/entropy/entropy-monitor-node';
import { ImageMonitorNode } from '@/bitsmixer/features/image/image-monitor-node';
import { HexMonitorNode } from '@/bitsmixer/features/nodes/hex-monitor-node';
import { TextMonitorNode } from '@/bitsmixer/features/nodes/text-monitor-node';
import { TreeMonitorNode } from '@/bitsmixer/features/nodes/tree-monitor-node/tree-monitor-node';
import { FileNode } from '@/bitsmixer/features/nodes/file-node';
import { InputNode } from '@/bitsmixer/features/nodes/input-node';
import type { MonitorKind } from '@/bitsmixer/features/nodes/monitor-icon';
import { themeCssColor } from '@shared/theme/theme';
import { SaveNode } from './save-node';
import { saveNodeHost } from './save-node-host';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useHighlight } from '@/bitsmixer/stores/highlight';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { saveMonitorDataFromMenu } from './save-monitor';

const mockRequest = jest.fn();
const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const clipboardItem = Object.getOwnPropertyDescriptor(globalThis, 'ClipboardItem');

jest.mock('@/bitsmixer/features/nodes/bm-node-frame', () => ({
  BmNodeFrame: ({
    accent,
    children,
    icon,
    textColor,
    title,
  }: {
    accent: string;
    children: ReactNode;
    icon: ReactNode;
    textColor: string;
    title: string;
  }) => (
    <>
      <header data-accent={accent} data-color={textColor}>
        {icon}
        {title}
      </header>
      {children}
    </>
  ),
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
        // The sync events' subscription gives its unsubscribe
        key === 'onSyncChange'
          ? () => () => undefined
          : () =>
              key === 'ensureClient' && mockRequest.getMockImplementation()
                ? Promise.resolve({ request: mockRequest })
                : new Promise(() => undefined),
    }
  ),
}));
// Jest gives every style module the same stand-in, so this one has the header icon's class too
jest.mock('@/bitsmixer/features/nodes/bm-node.module.scss', () => ({
  __esModule: true,
  default: { nodeAction: 'nodeAction', monitorSize: 'monitorSize', icon: 'icon' },
}));
jest.mock('@ui/edit-popper', () => ({
  useEditPopper: () => ({ openEditPopper: jest.fn(), closeEditPopper: jest.fn() }),
}));
jest.mock('@/bitsmixer/features/document/input-flush', () => ({
  onInputFlush: () => () => undefined,
}));
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: { saveNodeScope: () => ({ doc: 'sheet', path: '', slot: null, file: null }) },
}));
jest.mock('./save-node-host', () => ({ saveNodeHost: jest.fn() }));
jest.mock('./save-monitor', () => ({
  ...jest.requireActual<object>('./save-monitor'),
  saveMonitorDataFromMenu: jest.fn(),
}));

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
  useHighlight.getState().setRange(null);
  mockRequest.mockReset();
  jest.clearAllMocks();
  jest.mocked(saveNodeHost).mockReturnValue({
    status: () => Promise.resolve({ kind: 'empty' }),
    choose: jest.fn(),
    adopt: jest.fn(),
    forget: jest.fn(),
    write: jest.fn(),
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
  else Reflect.deleteProperty(navigator, 'clipboard');
  if (clipboardItem) Object.defineProperty(globalThis, 'ClipboardItem', clipboardItem);
  else Reflect.deleteProperty(globalThis, 'ClipboardItem');
});

const cases = [
  ['monitor.hex', HexMonitorNode],
  ['monitor.text', TextMonitorNode],
  ['monitor.tree', TreeMonitorNode],
  ['monitor.entropy', EntropyMonitorNode],
  ['monitor.check', CheckMonitorNode],
  ['monitor.image', ImageMonitorNode],
] as const;

const monitorViews = {
  'monitor.hex': HexMonitorNode,
  'monitor.text': TextMonitorNode,
  'monitor.tree': TreeMonitorNode,
  'monitor.entropy': EntropyMonitorNode,
  'monitor.check': CheckMonitorNode,
  'monitor.diff': DiffMonitorNode,
  'monitor.report': ReportMonitorNode,
  'monitor.image': ImageMonitorNode,
  'monitor.save': SaveNode,
} satisfies Record<MonitorKind, ComponentType<never>>;

function renderNode(kind: MonitorKind | 'input' | 'file', View: ComponentType<never>) {
  const id = useSheetStore.getState().addNode({ kind }, { x: 0, y: 0 });
  const node = useSheetStore.getState().nodes.find(n => n.id === id);
  const Node = View as unknown as ComponentType<{ node: typeof node }>;
  return render(<Node node={node} />);
}

it.each(Object.entries(monitorViews) as [MonitorKind, ComponentType<never>][])(
  '%s renders the monitor accent, theme text and hinted glyph',
  async (kind, View) => {
    const { container } = renderNode(kind, View);
    if (kind === 'monitor.save') await screen.findByRole('button', { name: 'Choose a file…' });
    const header = container.querySelector('header');
    expect(header).toHaveAttribute(
      'data-accent',
      themeCssColor('tools.bitsmixer.categories.monitor')
    );
    expect(header).toHaveAttribute(
      'data-color',
      themeCssColor('tools.bitsmixer.nodes.monitorText')
    );
    const icon = header?.querySelector(`[data-bm-monitor-icon="${kind}"]`);
    expect(icon?.parentElement).toHaveClass('icon');
    expect(icon?.parentElement && anchorText(icon.parentElement)).toBeTruthy();
    expect(header?.textContent?.trim()).toBeTruthy();
  }
);

it.each([
  ['file', FileNode, 'Choose a file…'],
  ['monitor.check', CheckMonitorNode, 'Add a check'],
] as const)('%s uses the outlined action in its body', (kind, View, name) => {
  renderNode(kind, View);
  expect(screen.getByRole('button', { name })).toHaveAttribute('data-bm-node-action');
});

it('input has Load file… among its bar’s tools, as a view’s', () => {
  renderNode('input', InputNode);
  const load = screen.getByRole('button', { name: 'Load file…' });
  expect(load.closest('[data-monitor-tools]')).toBeTruthy();
  expect(load).not.toHaveAttribute('data-bm-node-action');
});

it('offers the shared text actions on the destination bar and explains an unavailable write', async () => {
  const status = jest
    .fn()
    .mockResolvedValueOnce({ kind: 'offer', file: { name: 'sample.bin' } })
    .mockResolvedValue({ kind: 'ready', file: { name: 'sample.bin' } });
  const write = jest.fn();
  jest.mocked(saveNodeHost).mockReturnValue({
    status,
    choose: jest.fn(),
    adopt: jest.fn(),
    forget: jest.fn(),
    write,
  });
  const { container } = renderNode('monitor.save', SaveNode);
  const adopt = await screen.findByRole('button', { name: 'Use it here' });
  const choose = screen.getByRole('button', { name: 'Choose a file…' });
  const bar = container.querySelector('[data-node-canvas-port-row]');
  expect(bar).toContainElement(adopt);
  expect(bar).toContainElement(choose);
  expect(adopt).toHaveAttribute('data-bm-node-action');
  expect(choose).toHaveAttribute('data-bm-node-action');
  fireEvent.click(adopt);

  const button = await screen.findByRole('button', { name: 'Write' });
  expect(bar).toContainElement(button);
  expect(button).toHaveAttribute('data-bm-node-action');
  expect(button).toHaveAttribute('aria-disabled', 'true');
  expect(button).toHaveAttribute(
    'aria-description',
    'Wire a value into the view to save it as a file.'
  );
  fireEvent.click(button);
  expect(write).not.toHaveBeenCalled();
});

it('shows the byte count first and updates it with the wired value', async () => {
  const upstream = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const { container } = renderNode('monitor.save', SaveNode);
  await screen.findByRole('button', { name: 'Choose a file…' });
  const bar = container.querySelector('[data-node-canvas-port-row]');
  const id = container.querySelector('[data-bm-save-node]')?.getAttribute('data-bm-save-node');
  if (!bar || !upstream || !id) throw new Error('Missing source or save bar');

  expect(bar.querySelector('.monitorSize')).toBeNull();
  act(() => {
    useSheetStore.setState({
      edges: [{ from: { node: upstream, port: 'out' }, to: { node: id, port: 'in' } }],
    });
    useEngineStore.getState().setResult(upstream, {
      head: new Uint8Array(8),
      size: null,
      known: 8,
      state: 'done',
    });
  });
  const chip = bar.firstElementChild;
  expect(chip).toHaveClass('monitorSize');
  expect(chip).toHaveTextContent('8 B');
  expect(chip?.nextElementSibling).toHaveTextContent('No file chosen');

  act(() => {
    useEngineStore.getState().setResult(upstream, {
      head: new Uint8Array(8),
      size: 2048,
      known: 2048,
      state: 'done',
    });
  });
  expect(chip).toHaveTextContent('2 KiB');
  act(() => useSheetStore.setState({ edges: [] }));
  expect(bar.querySelector('.monitorSize')).toBeNull();
});

it.each(cases)('%s offers the shared Save action and its unavailable reasons', (kind, View) => {
  const sheet = useSheetStore.getState();
  const upstream = sheet.addNode({ kind: 'op', op: 'generate.fill.pattern' }, { x: 0, y: 0 });
  const id = sheet.addNode({ kind }, { x: 0, y: 0 });
  const node = useSheetStore.getState().nodes.find(n => n.id === id);
  const Monitor = View as unknown as ComponentType<{ node: typeof node }>;
  render(<Monitor node={node} />);

  const tools = document.querySelector<HTMLElement>('[data-monitor-tools]');
  if (!tools) throw new Error('Missing monitor actions');
  const actions = within(tools);
  const button = actions.getByRole('button', { name: 'Save the data as a file…' });
  const buttons = actions.getAllByRole('button');
  const copy =
    kind === 'monitor.tree' || kind === 'monitor.hex'
      ? actions.getByRole('button', { name: 'Copy' })
      : null;
  const expectCopyBlocked = () => {
    if (!copy) return;
    expect(copy).toHaveAttribute('aria-disabled', 'true');
    expect(copy).toHaveAttribute('aria-description', button.getAttribute('aria-description'));
    fireEvent.click(copy);
    expect(mockRequest).not.toHaveBeenCalled();
  };
  expect(buttons.at(-1)).toBe(button);
  if (copy) expect(buttons.at(-2)).toBe(copy);
  if (kind === 'monitor.image') {
    expect(buttons.at(-2)).toBe(actions.getByRole('button', { name: 'Copy image' }));
    expect(
      buttons.map(b => b.getAttributeNames().find(name => name.startsWith('data-bm-')))
    ).toEqual([
      'data-bm-image-fit',
      'data-bm-image-actual',
      'data-bm-image-zoom-out',
      'data-bm-image-zoom-in',
      'data-bm-image-copy',
      'data-bm-monitor-save',
    ]);
  }
  expect(button).toHaveAttribute('aria-disabled', 'true');
  expect(button).toHaveAttribute(
    'aria-description',
    'Wire a value into the view to save it as a file.'
  );
  fireEvent.click(button);
  expect(saveMonitorDataFromMenu).not.toHaveBeenCalled();
  expectCopyBlocked();

  if (copy) {
    act(() => {
      const input = sheet.addNode({ kind: 'op', op: 'bytes.range.slice' }, { x: 0, y: 0 });
      useSheetStore.setState({
        edges: [{ from: { node: input, port: 'out' }, to: { node: id, port: 'in' } }],
      });
    });
    expectCopyBlocked();
  }

  act(() => {
    useSheetStore.setState({
      nodes: useSheetStore
        .getState()
        .nodes.map(n => (n.kind === 'monitor.check' ? { ...n, inputs: ['a'] } : n)),
      edges: [
        {
          from: { node: upstream, port: 'out' },
          to: { node: id, port: kind === 'monitor.check' ? 'a' : 'in' },
        },
      ],
    });
    useEngineStore.getState().setCancelled([upstream], true);
  });
  expect(button).toHaveAttribute(
    'aria-description',
    'The value upstream was cancelled: run it again to save it.'
  );
  expectCopyBlocked();

  act(() => {
    useEngineStore.getState().setCancelled([upstream], false);
    useEngineStore.getState().setResult(upstream, {
      head: new Uint8Array(),
      size: null,
      known: 0,
      state: 'done',
      error: { key: 'bad', values: {}, node: upstream },
    });
  });
  expect(button).toHaveAttribute(
    'aria-description',
    'The node upstream failed, so there are no bytes to save.'
  );
  expectCopyBlocked();

  act(() => useEngineStore.getState().setResult(upstream, null));
  expect(button).not.toHaveAttribute('aria-disabled');
  fireEvent.click(button);
  expect(saveMonitorDataFromMenu).toHaveBeenCalledWith(id);
});

function engineValue(source: string, value: Uint8Array, size = value.length) {
  mockRequest.mockImplementation((_node, _port, offset: number, length: number) => ({
    result: Promise.resolve({ bytes: value.subarray(offset, offset + length), size }),
    cancel: jest.fn(),
  }));
  useEngineStore.getState().setResult(source, {
    head: value.subarray(0, 16),
    size,
    known: size,
    state: 'done',
  });
}

function wireForCopy(
  kind: 'monitor.hex' | 'monitor.tree',
  op: string,
  port = 'out',
  params?: Record<string, string>
) {
  const sheet = useSheetStore.getState();
  const source = sheet.addNode({ kind: 'op', op, params }, { x: 0, y: 0 });
  const id = sheet.addNode({ kind }, { x: 0, y: 0 });
  expect(sheet.connect({ node: source, port }, { node: id, port: 'in' })).toBe(true);
  const node = useSheetStore.getState().nodes.find(n => n.id === id);
  const Monitor = monitorViews[kind] as unknown as ComponentType<{ node: typeof node }>;
  return { source, monitor: <Monitor node={node} /> };
}

function stubCopy() {
  const copied = jest.fn();
  class PendingItem {
    constructor(readonly data: Record<string, Promise<Blob>>) {}
  }
  Object.defineProperty(globalThis, 'ClipboardItem', {
    configurable: true,
    value: PendingItem,
  });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      async write([item]: PendingItem[]) {
        const blob = await item.data['text/plain'];
        const text = await new Promise(resolve => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.readAsText(blob);
        });
        copied(text);
      },
    },
  });
  return copied;
}

function sourceRecord(text: string, format: number, flags: number) {
  const source = Buffer.from(text, flags & TRAILER_UTF16LE ? 'utf16le' : 'utf8');
  const end = source.length + ITEM_SIZE;
  const result = new Uint8Array(end + TRAILER_SIZE);
  result.set(source);
  result[source.length] = 6;
  const trailer = new DataView(result.buffer, end);
  trailer.setUint16(4, 2, true);
  trailer.setUint16(6, format, true);
  trailer.setBigUint64(8, 1n, true);
  trailer.setBigUint64(24, BigInt(source.length), true);
  trailer.setUint32(36, flags, true);
  if (format === FORMAT.json) trailer.setUint8(40, DIALECT.json5);
  result.set(new TextEncoder().encode('BMR1'), end);
  return result;
}

it.each([
  ['parse.json.parse', FORMAT.json, 0, '// keep this comment\n{ name: "café", }\n'],
  ['parse.csv.parse', FORMAT.csv, 0, 'city,note\r\n"Αθήνα","a,b"\r\n'],
  ['parse.xml.parse', FORMAT.xml, TRAILER_UTF16LE, '\uFEFF<!-- note --><root>été</root>'],
] as const)('copies the recorded source of %s as decoded text', async (op, format, flags, text) => {
  const copied = stubCopy();
  const { source, monitor } = wireForCopy('monitor.tree', op);
  const input = useSheetStore
    .getState()
    .addNode({ kind: 'op', op: 'generate.fill.pattern' }, { x: 0, y: 0 });
  expect(
    useSheetStore.getState().connect({ node: input, port: 'out' }, { node: source, port: 'in' })
  ).toBe(true);
  const record = sourceRecord(text, format, flags);
  engineValue(source, record);
  render(monitor);
  const button = screen.getByRole('button', { name: 'Copy' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await waitFor(() => expect(copied).toHaveBeenCalledWith(text.replace(/^\uFEFF/, '')));
  expect(mockRequest).toHaveBeenCalledWith(
    source,
    'out',
    0,
    record.length - TRAILER_SIZE - ITEM_SIZE,
    {
      priority: 10,
    }
  );
});

function wireTextSource(dest: string) {
  const sheet = useSheetStore.getState();
  const input = sheet.addNode({ kind: 'op', op: 'text.template.fill' }, { x: 0, y: 0 });
  expect(sheet.connect({ node: input, port: 'out' }, { node: dest, port: 'in' })).toBe(true);
}

function listValue(type: ListItemType, entries: readonly Uint8Array[]) {
  const total = entries.reduce((sum, entry) => sum + entry.length, 0);
  const end = total + entries.length * LIST_ENTRY;
  const bytes = new Uint8Array(end + LIST_TRAILER);
  const view = new DataView(bytes.buffer);
  let offset = 0;
  entries.forEach((value, i) => {
    bytes.set(value, offset);
    view.setBigUint64(total + i * LIST_ENTRY, BigInt(offset), true);
    view.setBigUint64(total + i * LIST_ENTRY + 8, BigInt(value.length), true);
    offset += value.length;
  });
  bytes.set(new TextEncoder().encode('BML1'), end);
  view.setUint16(end + 4, 1, true);
  bytes[end + 6] = { bytes: 1, text: 2, number: 3, bool: 4, image: 5 }[type];
  view.setBigUint64(end + 8, BigInt(entries.length), true);
  view.setBigUint64(end + 16, BigInt(total), true);
  return bytes;
}

const textBytes = (...items: string[]) => items.map(item => new TextEncoder().encode(item));
const wide = new Uint8Array(20);
wide.set([0, 0, 128, 0]);
const wideBody = new DataView(wide.buffer, 4);
wideBody.setBigUint64(0, 1n, true);
wideBody.setBigUint64(8, 1n, true);

it.each([
  ['text', textBytes('Index', 'Customer Id'), 'Index\nCustomer Id'],
  ['text', textBytes('one', 'line\r\n"quoted"'), '["one","line\\r\\n\\"quoted\\""]'],
  ['number', [wide, wide], '18446744073709551617\n18446744073709551617'],
  ['bytes', [Uint8Array.of(0xab, 0x00), Uint8Array.of(0xff)], 'ab 00\nff'],
  ['bool', [Uint8Array.of(0), Uint8Array.of(1)], 'false\ntrue'],
] as const)('copies all %s items from the Tree header', async (type, entries, expected) => {
  const copied = stubCopy();
  const { source, monitor } = wireForCopy('monitor.tree', 'list.make.lines', 'out', {
    itemType: type,
  });
  wireTextSource(source);
  engineValue(source, listValue(type, entries));
  render(monitor);
  const button = screen.getByRole('button', { name: 'Copy' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await waitFor(() => expect(copied).toHaveBeenCalledWith(expected));
  expect(mockRequest).toHaveBeenCalledWith(source, undefined, 0, 1, { priority: 10 });
});

it('counts UTF-8 bytes and line separators against the list copy limit', async () => {
  engineValue('list', listValue('text', textBytes('α', 'β')));
  const client = { request: mockRequest } as unknown as BmClient;
  await expect(readListCopy(client, 'list', undefined, 5)).resolves.toBe('α\nβ');
  await expect(readListCopy(client, 'list', undefined, 4)).rejects.toMatchObject({
    problem: 'tooLarge',
  });
});

it('copies a built record from the JSON output counted by the Tree header', async () => {
  const copied = stubCopy();
  const { source, monitor } = wireForCopy('monitor.tree', 'text.regex.find', 'matches');
  wireTextSource(source);
  const jsonId = recordJsonId(source, 'matches');
  const json = '{"match":"needle"}';
  const jsonBytes = textBytes(json)[0];
  const record = sourceRecord('needle in the input', FORMAT.json, TRAILER_SCATTERED);
  engineValue(source, record);
  mockRequest.mockImplementation((node: string, _port, offset: number, length: number) => {
    const bytes = node === jsonId ? jsonBytes : record;
    return {
      result: Promise.resolve({
        bytes: bytes.subarray(offset, offset + length),
        size: bytes.length,
      }),
      cancel: jest.fn(),
    };
  });
  useEngineStore.getState().setKeys({ [jsonId]: 'json' });
  render(monitor);
  const button = screen.getByRole('button', { name: 'Copy' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await waitFor(() => expect(copied).toHaveBeenCalledWith(json));
  expect(mockRequest).toHaveBeenCalledWith(jsonId, 'out', 0, jsonBytes.length, { priority: 10 });
});

it('copies a whole Hex value and a marked range that both paste as the same bytes', async () => {
  const copied = stubCopy();
  const { source, monitor } = wireForCopy('monitor.hex', 'generate.fill.pattern');
  const value = Uint8Array.of(0, 0x0a, 0xbe, 0xff);
  engineValue(source, value);
  render(monitor);
  const button = screen.getByRole('button', { name: 'Copy' });
  fireEvent.click(button);
  await waitFor(() => expect(copied).toHaveBeenLastCalledWith('00 0a be ff'));
  expect(parseHexPaste(copied.mock.lastCall[0])).toEqual(value);

  act(() =>
    useHighlight.getState().setRange({ values: [source], offset: 1, length: 2, tree: 'tree' })
  );
  fireEvent.click(button);
  await waitFor(() => expect(copied).toHaveBeenLastCalledWith('0a be'));
  expect(parseHexPaste(copied.mock.lastCall[0])).toEqual(value.subarray(1, 3));
  expect(mockRequest).toHaveBeenLastCalledWith(source, undefined, 1, 2, { priority: 10 });
});

it.each([0, 1])('enforces the Hex output limit at the maximum byte count plus %i', async extra => {
  const { source, monitor } = wireForCopy('monitor.hex', 'generate.fill.pattern');
  engineValue(source, Uint8Array.of(0), Math.floor(COPY_MAX / 3) + extra);
  render(monitor);
  await act(() => Promise.resolve());
  const button = screen.getByRole('button', { name: 'Copy' });
  if (extra) {
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAttribute('aria-description', expect.stringContaining('16 MiB'));
  } else {
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute('aria-disabled');
  }
});

it('Check saves its first wired row and blocks a Tree pin that has no value', () => {
  const sheet = useSheetStore.getState();
  const upstream = sheet.addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  const tree = sheet.addNode({ kind: 'monitor.tree' }, { x: 0, y: 0 });
  const check = sheet.addNode({ kind: 'monitor.check' }, { x: 0, y: 0 });
  const nodes = useSheetStore.getState().nodes.map(n => {
    if (n.kind === 'monitor.check') return { ...n, inputs: ['b', 'a'] };
    if (n.kind === 'monitor.tree')
      return {
        ...n,
        pins: [{ id: 'my-pin', name: 'Pin', path: '$.data', type: 'bytes' as const }],
      };
    return n;
  });
  useSheetStore.setState({
    nodes,
    edges: [
      { from: { node: upstream, port: 'out' }, to: { node: tree, port: 'in' } },
      { from: { node: upstream, port: 'out' }, to: { node: check, port: 'a' } },
      { from: { node: tree, port: 'my-pin' }, to: { node: check, port: 'b' } },
    ],
  });
  const node = nodes.find(n => n.kind === 'monitor.check');
  if (!node) throw new Error('Missing Check');
  const Monitor = CheckMonitorNode as unknown as ComponentType<{ node: typeof node }>;
  render(<Monitor node={node} />);
  const button = screen.getByRole('button', { name: 'Save the data as a file…' });
  expect(button).toHaveAttribute(
    'aria-description',
    'Wire a value into the view to save it as a file.'
  );
});
