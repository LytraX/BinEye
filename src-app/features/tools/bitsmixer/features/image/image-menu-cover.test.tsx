/** The Image node's menu copies through the view it shows, and nothing once that is covered again */
import '@i18n';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { MONITOR_IN } from '@shared/tools/bitsmixer/projection/sheet';
import type { ImageCopyActions } from '@/bitsmixer/features/nodes/node-menu';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { ImageMonitorNode } from './image-monitor-node';

let mockMenu: ImageCopyActions | undefined;
jest.mock('@/bitsmixer/features/nodes/bm-node-frame', () => ({
  BmNodeFrame: (props: { children: ReactNode; imageCopy?: ImageCopyActions }) => {
    mockMenu = props.imageCopy;
    return props.children;
  },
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
        key === 'onSyncChange' ? () => () => undefined : () => new Promise(() => undefined),
    }
  ),
}));

it('has no picture to copy before Show and after Cover again', () => {
  const sheet = useSheetStore.getState;
  const key = sheet().addNode({ kind: 'secret', name: 'API_KEY' }, { x: 0, y: 0 });
  const view = sheet().addNode({ kind: 'monitor.image' }, { x: 0, y: 0 });
  sheet().connect({ node: key, port: 'out' }, { node: view, port: MONITOR_IN });
  useEngineStore.setState({ covered: { [key]: { out: [key] } } });
  const node = sheet().nodes.find(n => n.id === view);
  if (node?.kind !== 'monitor.image') throw new Error('no view');
  const Node = ImageMonitorNode as unknown as ComponentType<{ node: typeof node }>;
  render(<Node node={node} />);
  expect(mockMenu?.reason).toBe('Covered');
  fireEvent.click(screen.getByRole('button', { name: 'Show' }));
  expect(mockMenu?.reason).not.toBe('Covered');
  fireEvent.click(screen.getByRole('button', { name: 'Cover again' }));
  expect(mockMenu?.reason).toBe('Covered');
});
