import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { CheckMonitorNode } from '@/bitsmixer/features/check/check-monitor-node';
import { EntropyMonitorNode } from '@/bitsmixer/features/entropy/entropy-monitor-node';
import { ImageMonitorNode } from '@/bitsmixer/features/image/image-monitor-node';
import { HexMonitorNode } from '@/bitsmixer/features/nodes/hex-monitor-node';
import { TextMonitorNode } from '@/bitsmixer/features/nodes/text-monitor-node';
import { TreeMonitorNode } from '@/bitsmixer/features/nodes/tree-monitor-node';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { saveMonitorDataFromMenu } from './save-monitor';

jest.mock('@/bitsmixer/features/nodes/bm-node-frame', () => ({
  BmNodeFrame: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
  useNodeLayout: () => null,
}));
jest.mock('@/bitsmixer/features/document/links', () => ({}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: new Proxy({}, { get: () => () => new Promise(() => undefined) }),
}));
jest.mock('./save-monitor', () => ({
  ...jest.requireActual<object>('./save-monitor'),
  saveMonitorDataFromMenu: jest.fn(),
}));

beforeEach(() => {
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  jest.clearAllMocks();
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

it.each(cases)('%s offers the shared Save action and its unavailable reasons', (kind, View) => {
  const sheet = useSheetStore.getState();
  const upstream = sheet.addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  const id = sheet.addNode({ kind }, { x: 0, y: 0 });
  const node = useSheetStore.getState().nodes.find(n => n.id === id);
  const Monitor = View as unknown as ComponentType<{ node: typeof node }>;
  render(<Monitor node={node} />);

  const button = screen.getByRole('button', { name: 'Save the data as a file…' });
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
