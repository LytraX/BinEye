/** What is selected in a Text view, once its value comes in another encoding */
import '@i18n';
import { act, fireEvent, render } from '@testing-library/react';
import { lineIndexId, textDetectId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import type { TextMonitorNode } from '@shared/tools/bitsmixer/projection/sheet';
import { TextMonitorView } from '@/bitsmixer/features/nodes/text-monitor-node';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { Selection } from './text-view';

const SIZE = 64;
let mockEncoding = 'utf-8';
const mockRequest = (node: string, port: string | undefined) => {
  let bytes = new Uint8Array(SIZE).fill(65);
  if (port === 'found') bytes = Uint8Array.of(1);
  else if (port === 'encoding') bytes = new TextEncoder().encode(mockEncoding);
  else if (node.endsWith('~lines')) bytes = new Uint8Array(4);
  return {
    result: Promise.resolve({ bytes, offset: 0, size: SIZE, state: 'done' as const }),
    cancel: jest.fn(),
  };
};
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
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    new Proxy(
      {},
      {
        get: (_target, name) => (name === 'measureText' ? () => ({ width: 7 }) : () => undefined),
        set: () => true,
      }
    ) as never
  );
});

const sheet = useSheetStore.getState;
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 80)));

/** A Text view on bytes, in one of its places */
async function opened(place: 'node' | 'sidebar' | 'slot') {
  sheet().reset();
  useEngineStore.getState().reset();
  mockEncoding = 'utf-8';
  const input = sheet().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const from = sheet().addNode({ kind: 'op', op: 'text.encoding.encode' }, { x: 0, y: 0 });
  sheet().connect({ node: input, port: 'out' }, { node: from, port: 'in' });
  const id = sheet().addNode({ kind: 'monitor.text' }, { x: 0, y: 0 });
  sheet().connect({ node: from, port: 'out' }, { node: id, port: 'in' });
  const value = async (key: string, encoding: string) => {
    mockEncoding = encoding;
    act(() =>
      useEngineStore.setState({
        keys: { [from]: key, [textDetectId(id)]: key, [lineIndexId(id)]: key },
        results: { [from]: { size: SIZE, known: SIZE, state: 'done', head: new Uint8Array() } },
      })
    );
    await settle();
    await settle();
  };
  const view = () => (
    <TextMonitorView
      node={sheet().nodes.find(n => n.id === id) as TextMonitorNode}
      place={place}
      size={{ width: 600, height: 300, resizing: false }}
    />
  );
  const rendered = render(view());
  await value('first', 'utf-8');
  const canvas = () => {
    const at = rendered.container.querySelector<
      HTMLCanvasElement & { bmSelection?: Selection | null; bmTextX?: number }
    >('[data-bm-text-canvas]');
    if (!at) throw new Error('no text shown');
    return at;
  };
  /** A press or a move at a column of the first line */
  const pointer = (type: 'mouseDown' | 'mouseMove' | 'mouseUp', column: number) => {
    const at = { clientX: (canvas().bmTextX ?? 0) + column * 7, clientY: 8 };
    fireEvent[type](type === 'mouseDown' ? canvas() : window, {
      ...at,
      ...{ button: 0, buttons: type === 'mouseUp' ? 0 : 1 },
    });
  };
  const selection = () => canvas().bmSelection;
  const redraw = () => rendered.rerender(view());
  return { id, value, pointer, selection, redraw };
}

it.each(['node', 'sidebar', 'slot'] as const)(
  'drops the selection with the encoding, and keeps it for a value in the same one (%s)',
  async place => {
    const { value, pointer, selection } = await opened(place);
    pointer('mouseDown', 1);
    pointer('mouseMove', 6);
    pointer('mouseUp', 6);
    expect(selection()).toEqual({ from: 1, to: 6 });
    await value('second', 'utf-8');
    expect(selection()).toEqual({ from: 1, to: 6 });
    await value('third', 'utf-16le');
    expect(selection()).toBeNull();
    // Nor does it come back with the encoding
    await value('fourth', 'utf-8');
    expect(selection()).toBeNull();
  }
);

it('drops it when another encoding is chosen', async () => {
  const { id, pointer, selection, redraw } = await opened('node');
  pointer('mouseDown', 1);
  pointer('mouseMove', 6);
  pointer('mouseUp', 6);
  act(() => sheet().setMonitorEncoding(id, 'utf-16le'));
  redraw();
  await settle();
  expect(selection()).toBeNull();
});

it('ends a drag whose start is another letter’s now', async () => {
  const { value, pointer, selection } = await opened('node');
  pointer('mouseDown', 1);
  pointer('mouseMove', 6);
  await value('second', 'utf-16le');
  pointer('mouseMove', 8);
  expect(selection()).toBeNull();
});
