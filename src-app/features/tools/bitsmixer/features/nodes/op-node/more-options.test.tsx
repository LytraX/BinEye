/**
 * More options folded: it names the options that aren't at their default, and an option's row and
 * port go away with it, but for a wired one's
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { i18n } from '@i18n';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { OpNode } from './op-node';

let mockPorts: string[] = [];
jest.mock('@features/node-canvas/nodes/base-node', () => ({
  BaseNode: (p: { children: React.ReactNode; connectionDefinitions: { id: string }[] }) => {
    mockPorts = p.connectionDefinitions.map(d => d.id);
    return <div>{p.children}</div>;
  },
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

describe('an option with a port', () => {
  const Node = OpNode as unknown as React.ComponentType<Record<string, unknown>>;
  const drawn = (id: string) => {
    const node = useSheetStore.getState().nodes.find(n => n.id === id);
    const { container, unmount } = render(<Node node={node} {...frame} />);
    const rows = [...container.querySelectorAll('[data-bm-param]')].map(
      row => (row as HTMLElement).dataset.bmParam
    );
    const words = screen.getByRole('button', { name: /(More|Fewer) options/ }).textContent;
    unmount();
    return { rows, ports: mockPorts, words };
  };

  it.each([
    ['cipher.aes.encrypt', { mode: 'gcm', tagLength: 12 }, 'tagLength', 'Tag length'],
    ['cipher.chacha20.crypt', { counter: 1 }, 'counter', 'Counter'],
    ['cipher.rc4.crypt', { drop: 768 }, 'drop', 'Drop'],
    ['list.split.split', { limit: 5 }, 'limit', 'Most items'],
  ])('%s: folds away with its port, and stays while it is wired', (op, params, option, label) => {
    const store = useSheetStore.getState();
    const number = store.addNode({ kind: 'input.number' }, { x: 0, y: 0 });
    const id = store.addNode({ kind: 'op', op, params } as never, { x: 400, y: 0 });

    const folded = drawn(id);
    expect(folded.rows).not.toContain(option);
    expect(folded.ports).not.toContain(option);
    expect(folded.words).toBe(`More options${label}`);

    expect(store.connect({ node: number, port: 'out' }, { node: id, port: option })).toBe(true);
    const wired = drawn(id);
    expect(wired.rows).toEqual([...folded.rows, option]);
    expect(wired.ports).toContain(option);
    expect(wired.words).toBe('More options');

    store.disconnect({ node: id, port: option });
    expect(drawn(id)).toEqual(folded);

    store.setAdvanced(id, true);
    expect(drawn(id).ports).toContain(option);
  });
});
