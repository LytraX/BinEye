import '@i18n';
import { act, render } from '@testing-library/react';
import { lineIndexId, textDetectId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { TextMonitorModel } from '@shared/tools/bitsmixer/projection/sheet';
import { TextMonitorView } from '../nodes/text-monitor-node';

const asked: { node: string; offset: number }[] = [];
// A 10 MB value of 160 blocks: every line count is 4 bytes a block
const SIZE = 10 * 1024 * 1024;
const BLOCK = 64 * 1024;
const mockRequest = jest.fn((node: string, port: string | undefined, offset: number) => {
  asked.push({ node, offset });
  let bytes: Uint8Array;
  if (port === 'found') bytes = Uint8Array.of(1);
  else if (port === 'encoding') bytes = new TextEncoder().encode('utf-8');
  else if (node.endsWith('~lines')) bytes = new Uint8Array((SIZE / BLOCK) * 4);
  else bytes = new Uint8Array(BLOCK).fill(65);
  return {
    result: Promise.resolve({ bytes, offset, size: SIZE, state: 'done' as const }),
    cancel: jest.fn(),
  };
});
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: mockRequest }) },
}));

jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
  useNodeLayout: () => null,
}));

beforeAll(() => {
  window.matchMedia = () =>
    ({ addEventListener: () => undefined, removeEventListener: () => undefined }) as never;
  // A 2D context that draws nothing and measures as a monospace font does
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    new Proxy(
      {},
      {
        get: (_target, name) =>
          name === 'measureText' ? () => ({ width: 7 }) : () => undefined,
        set: () => true,
      }
    ) as never
  );
});

const sheet = useSheetStore.getState;
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 80)));

it('keeps what it detected and counted while scrolled out, and reads nothing there', async () => {
  sheet().reset();
  useEngineStore.getState().reset();
  // Bytes, so the view detects their encoding
  const input = sheet().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const file = sheet().addNode({ kind: 'op', op: 'text.encoding.encode' }, { x: 0, y: 0 });
  sheet().connect({ node: input, port: 'out' }, { node: file, port: 'in' });
  const id = sheet().addNode({ kind: 'monitor.text' }, { x: 0, y: 0 });
  sheet().connect({ node: file, port: 'out' }, { node: id, port: 'in' });
  useEngineStore.setState({
    keys: { [file]: 'value', [textDetectId(id)]: 'detect', [lineIndexId(id)]: 'lines' },
    results: { [file]: { size: SIZE, known: SIZE, state: 'done', head: new Uint8Array() } },
  });
  const node = () => sheet().nodes.find(n => n.id === id) as TextMonitorModel;
  const view = (visible: boolean) => (
    <TextMonitorView
      node={node()}
      place="slot"
      size={{ width: 600, height: 300, resizing: false }}
      visible={visible}
    />
  );
  const rendered = render(view(true));
  await settle();
  await settle();
  const detected = () => usePinDrafts.getState().detected;
  const found = { ...detected() };
  expect(Object.values(found)).toEqual(['utf-8']);
  expect(asked.some(a => a.node === lineIndexId(id))).toBe(true);
  const counted = rendered.container.textContent;
  const before = asked.length;
  // Every write to the page's state is what the graph is synced from
  const writes = jest.fn();
  const stop = usePinDrafts.subscribe(writes);

  rendered.rerender(view(false));
  await settle();
  rendered.rerender(view(true));
  await settle();
  stop();
  expect(writes).not.toHaveBeenCalled();
  expect(detected()).toEqual(found);
  expect(asked.slice(before)).toEqual([]);
  expect(rendered.container.textContent).toBe(counted);
  expect(rendered.container.textContent).not.toContain('Counting lines');
});
