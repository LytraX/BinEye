/** A folded *More options* names the options that aren't at their default */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { i18n } from '@i18n';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { OpNode } from './op-node';

jest.mock('@features/node-canvas/nodes/base-node', () => ({
  BaseNode: (p: { children: React.ReactNode }) => <div>{p.children}</div>,
}));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
  useNodeLayout: () => null,
}));
jest.mock('@ui/edit-popper', () => ({
  useEditPopper: () => ({ openEditPopper: () => undefined, closeEditPopper: () => undefined }),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  ...jest.requireActual('@/bitsmixer/engine/runtime'),
  runtime: new Proxy(
    {},
    {
      get: (_t, k) => (k === 'ensureClient' ? () => new Promise(() => undefined) : () => undefined),
    }
  ),
}));
jest.mock('../status/source-status', () => ({
  SourceStatus: () => null,
}));
jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));

void i18n;

beforeAll(() => {
  registerOpTexts();
  // A bypassed node's pass line measures its rows (jsdom lays nothing out)
  window.ResizeObserver = class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

beforeEach(() => useSheetStore.getState().reset());

const frame = {
  spacePressed: false,
  hoveredPointId: null,
  activePortKey: null,
  invalidPorts: new Set<string>(),
  onDragStart: () => undefined,
  onConnectionMouseDown: () => undefined,
};

function fold(params: Record<string, unknown>, advanced = false): string | null {
  const store = useSheetStore.getState();
  store.reset();
  const op = 'bits.rotate.bits';
  const id = store.addNode({ kind: 'op', op, params } as never, { x: 0, y: 0 });
  store.setAdvanced(id, advanced);
  const Node = OpNode as unknown as React.ComponentType<Record<string, unknown>>;
  const { unmount } = render(<Node node={useSheetStore.getState().nodes[0]} {...frame} />);
  const words = screen.getByRole('button', { name: /(More|Fewer) options/ }).textContent;
  unmount();
  return words;
}

it('names what is changed under it, only while it is folded', () => {
  const word = { width: '32' };
  expect(fold(word)).toBe('More options');
  expect(fold({ ...word, order: 'big' })).toBe('More options');
  expect(fold({ ...word, order: 'little' })).toBe('More optionsByte order');
  expect(fold({ ...word, order: 'little' }, true)).toBe('Fewer options');
});
