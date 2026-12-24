/**
 * A view of one output of several (LEB128 decode's *Rest*, *First* being the first): an op can fail
 * one output and give the others, so the view shows what its own output gave, whatever the node's
 * first one did.
 */
import '@i18n';
import { act, render, screen, waitFor } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { entropyId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { EntropyMonitorNode } from '@/bitsmixer/features/entropy/entropy-monitor-node';
import { ImageMonitorNode } from '@/bitsmixer/features/image/image-monitor-node';
import { HexMonitorNode } from './hex-monitor-node';
import { TextMonitorNode } from './text-monitor-node';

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

const LEB = 'bridge.leb128.decode';
const NO_BYTES = /There are no bytes/;
const CUT = /The number at offset 1 is cut/;

const strip = (size: number, error?: StripResult['error']): StripResult => ({
  head: new Uint8Array(error ? 0 : size),
  size: error ? null : size,
  known: error ? 0 : size,
  state: error ? 'error' : 'done',
  ...(error ? { error } : {}),
});

/** A view on *Rest*, which gives `rest`, beside a *First* that gave `first` */
function viewOfRest(
  kind: 'monitor.hex' | 'monitor.text' | 'monitor.entropy' | 'monitor.image',
  View: unknown,
  first: StripResult,
  rest: Uint8Array | BmError
) {
  const sheet = useSheetStore.getState();
  const leb = sheet.addNode({ kind: 'op', op: LEB }, { x: 0, y: 0 });
  const id = sheet.addNode({ kind }, { x: 0, y: 0 });
  const bytes = sheet.addNode({ kind: 'op', op: 'generate.fill.pattern' }, { x: 0, y: 0 });
  expect(sheet.connect({ node: bytes, port: 'out' }, { node: leb, port: 'in' })).toBe(true);
  expect(sheet.connect({ node: leb, port: 'rest' }, { node: id, port: 'in' })).toBe(true);
  mockRequest.mockImplementation((node: string, port: string, offset: number, length: number) => ({
    result:
      node !== leb
        ? new Promise(() => undefined)
        : port !== 'rest'
          ? Promise.reject(new Error(`asked for ${port}`))
          : rest instanceof BmError
            ? Promise.reject(rest)
            : Promise.resolve({ bytes: rest.slice(offset, offset + length), size: rest.length }),
    cancel: jest.fn(),
  }));
  act(() => {
    useEngineStore.getState().setKeys({ [leb]: 'k', [entropyId(id)]: 'e' });
    useEngineStore.getState().setResult(leb, first);
  });
  const Node = View as ComponentType<{ node: unknown }>;
  render(<Node node={useSheetStore.getState().nodes.find(n => n.id === id)} />);
}

const save = () => screen.getByRole('button', { name: /^Save the/ });

beforeAll(() => registerOpTexts());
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
  mockRequest.mockReset();
});
afterEach(() => jest.restoreAllMocks());

describe.each([
  ['Hex', 'monitor.hex', HexMonitorNode, '2 B'],
  ['Text', 'monitor.text', TextMonitorNode, '2 B'],
  ['Entropy', 'monitor.entropy', EntropyMonitorNode, 'Measuring'],
  ['Image', 'monitor.image', ImageMonitorNode, 'image'],
] as const)('the %s view of an output', (_name, kind, View, own) => {
  it('shows its value, not the error of the first output', async () => {
    const error = { key: `${LEB}.errors.noNumbers`, values: {} };
    viewOfRest(kind, View, strip(0, error), Uint8Array.of(0x61, 0x62));
    await waitFor(() => expect(document.body).toHaveTextContent(own));
    expect(document.body).not.toHaveTextContent(NO_BYTES);
    expect(document.body).not.toHaveTextContent('LEB128 decode');
    await waitFor(() => expect(save()).not.toHaveAttribute('aria-disabled', 'true'));
  });

  it('shows its own error, not the size of the first output', async () => {
    const key = `${LEB}.errors.cutLater`;
    const failed = new BmError('op-error', key, { key, values: { offset: '1', before: '1' } });
    viewOfRest(kind, View, strip(12), failed);
    await waitFor(() =>
      expect(document.body.textContent).toMatch(
        kind === 'monitor.hex' || kind === 'monitor.text' ? CUT : /LEB128 decode/
      )
    );
    expect(document.body).not.toHaveTextContent('12 B');
    await waitFor(() => expect(save()).toHaveAttribute('aria-disabled', 'true'));
  });
});
