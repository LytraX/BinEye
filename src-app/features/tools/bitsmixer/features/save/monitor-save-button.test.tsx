import '@i18n';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { CheckMonitorNode } from '@/bitsmixer/features/check/check-monitor-node';
import { EntropyMonitorNode } from '@/bitsmixer/features/entropy/entropy-monitor-node';
import { ImageMonitorNode } from '@/bitsmixer/features/image/image-monitor-node';
import { HexMonitorNode } from '@/bitsmixer/features/nodes/hex-monitor-node';
import { TextMonitorNode } from '@/bitsmixer/features/nodes/text-monitor-node';
import { TreeMonitorNode } from '@/bitsmixer/features/nodes/tree-monitor-node';
import { FileNode } from '@/bitsmixer/features/nodes/file-node';
import { InputNode } from '@/bitsmixer/features/nodes/input-node';
import type { MonitorKind } from '@/bitsmixer/features/nodes/monitor-icon';
import styles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import { themeColor } from '@shared/theme/theme';
import { SaveNode } from './save-node';
import { saveNodeHost } from './save-node-host';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { saveMonitorDataFromMenu } from './save-monitor';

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
  runtime: new Proxy({}, { get: () => () => new Promise(() => undefined) }),
}));
jest.mock('@/bitsmixer/features/nodes/bm-node.module.scss', () => ({
  __esModule: true,
  default: { viewGlyph: 'viewGlyph', nodeAction: 'nodeAction', monitorSize: 'monitorSize' },
}));
jest.mock('@ui/edit-popper', () => ({
  useEditPopper: () => ({ openEditPopper: jest.fn(), closeEditPopper: jest.fn() }),
}));
jest.mock('@/bitsmixer/features/document/document', () => ({
  onInputFlush: () => () => undefined,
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
  jest.clearAllMocks();
  jest.mocked(saveNodeHost).mockReturnValue({
    status: () => Promise.resolve({ kind: 'empty' }),
    choose: jest.fn(),
    adopt: jest.fn(),
    forget: jest.fn(),
    write: jest.fn(),
  });
});

afterEach(() => jest.restoreAllMocks());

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
    expect(header).toHaveAttribute('data-accent', themeColor('tools.bitsmixer.categories.monitor'));
    expect(header).toHaveAttribute('data-color', themeColor('tools.bitsmixer.nodes.monitorText'));
    const icon = header?.querySelector(`[data-bm-monitor-icon="${kind}"]`);
    expect(icon?.parentElement).toHaveClass(styles.viewGlyph);
    expect(icon?.parentElement?.title).toBeTruthy();
    expect(header?.textContent?.trim()).toBeTruthy();
  }
);

it.each([
  ['input', InputNode, 'Load file…'],
  ['file', FileNode, 'Choose a file…'],
  ['monitor.check', CheckMonitorNode, 'Add a check'],
] as const)('%s uses the outlined action in its body', (kind, View, name) => {
  renderNode(kind, View);
  expect(screen.getByRole('button', { name })).toHaveAttribute('data-bm-node-action');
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
  const upstream = sheet.addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  const id = sheet.addNode({ kind }, { x: 0, y: 0 });
  const node = useSheetStore.getState().nodes.find(n => n.id === id);
  const Monitor = View as unknown as ComponentType<{ node: typeof node }>;
  render(<Monitor node={node} />);

  const tools = document.querySelector<HTMLElement>('[data-bm-monitor-tools]');
  if (!tools) throw new Error('Missing monitor actions');
  const actions = within(tools);
  const button = actions.getByRole('button', { name: 'Save the data as a file…' });
  const buttons = actions.getAllByRole('button');
  expect(buttons.at(-1)).toBe(button);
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

  act(() => useEngineStore.getState().setResult(upstream, null));
  expect(button).not.toHaveAttribute('aria-disabled');
  fireEvent.click(button);
  expect(saveMonitorDataFromMenu).toHaveBeenCalledWith(id);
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
