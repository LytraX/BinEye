/** A view after a failed node names the node that failed, not the one wired into it */
import '@i18n';
import { render } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { EntropyMonitorNode } from '@/bitsmixer/features/entropy/entropy-monitor-node';
import { ImageMonitorNode } from '@/bitsmixer/features/image/image-monitor-node';
import { HexMonitorNode } from './hex-monitor-node';
import { TextMonitorNode } from './text-monitor-node';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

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
      get: (_, key) => () =>
        key === 'onSyncChange' ? () => undefined : new Promise(() => undefined),
    }
  ),
}));

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    media: query,
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

const VIEWS = {
  'monitor.image': ImageMonitorNode,
  'monitor.entropy': EntropyMonitorNode,
  'monitor.hex': HexMonitorNode,
  'monitor.text': TextMonitorNode,
};
const kinds = Object.keys(VIEWS) as (keyof typeof VIEWS)[];

/** The view after a failed Base64 decode and `op`, itself behind a Reroute */
function drawn(kind: keyof typeof VIEWS, op: string, reroute: boolean): string {
  const sheet = useSheetStore.getState();
  sheet.reset();
  useEngineStore.getState().reset();
  const at = { x: 0, y: 0 };
  const bytes = sheet.addNode({ kind: 'op', op: 'generate.fill.pattern' }, at);
  const failed = sheet.addNode({ kind: 'op', op: 'encode.base64.decode' }, at);
  const next = sheet.addNode({ kind: 'op', op }, at);
  const view = sheet.addNode({ kind }, at);
  sheet.connect({ node: bytes, port: 'out' }, { node: failed, port: 'in' });
  sheet.connect({ node: failed, port: 'out' }, { node: next, port: 'in' });
  const port = kind === 'monitor.image' ? 'image' : 'out';
  let from = next;
  if (reroute) {
    from = sheet.addNode({ kind: 'reroute' }, at);
    sheet.connect({ node: next, port }, { node: from, port: 'in' });
  }
  expect(
    sheet.connect({ node: from, port: reroute ? 'out' : port }, { node: view, port: 'in' })
  ).toBe(true);
  const error = { key: 'engine.errors.base64Char', values: {}, node: failed };
  useEngineStore.getState().setResult(next, { error } as never);
  const Node = VIEWS[kind] as unknown as ComponentType<{ node: unknown }>;
  const { container, unmount } = render(
    <Node node={useSheetStore.getState().nodes.find(n => n.id === view)} />
  );
  const text = container.textContent ?? '';
  unmount();
  return text;
}

it.each(kinds)('%s names the node that failed, also through a Reroute', kind => {
  const op = kind === 'monitor.image' ? 'image.raw.make' : 'bytes.order.reverse';
  for (const reroute of [false, true])
    expect(drawn(kind, op, reroute)).toMatch(/base64\.decode\.title failed$/);
});
