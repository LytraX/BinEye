/**
 * Turn with an Exif orientation wired in: Mirror and Turn show what the number comes to and can't be
 * changed, and the node's own settings stay and are back when the wire goes
 */
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { i18n } from '@i18n';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { uprightBy } from '@/bitsmixer/features/image/turn-orientation';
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
  runtime: new Proxy({}, { get: () => () => new Promise(() => undefined) }),
}));
jest.mock('../status/source-status', () => ({ SourceStatus: () => null }));
jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));

void i18n;

beforeAll(() => {
  registerOpTexts();
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

const Node = OpNode as unknown as React.ComponentType<Record<string, unknown>>;
const frame = {
  spacePressed: false,
  hoveredPointId: null,
  activePortKey: null,
  invalidPorts: new Set<string>(),
  onDragStart: () => undefined,
  onConnectionMouseDown: () => undefined,
};
const integer = (n: number) => new Uint8Array([0, n < 0 ? 1 : 0, 8, 0, n & 0xff]);
function float(n: number): Uint8Array {
  const bytes = new Uint8Array(12);
  bytes.set([1, 1, 64, 0]);
  new DataView(bytes.buffer).setFloat64(4, n, true);
  return bytes;
}

it('has the settings of the eight orientations, and none for another number', () => {
  // The list on the op's page
  expect([1, 2, 3, 4, 5, 6, 7, 8].map(n => uprightBy(integer(n)))).toEqual([
    { mirror: false, turn: 'none' },
    { mirror: true, turn: 'none' },
    { mirror: false, turn: 'half' },
    { mirror: true, turn: 'half' },
    { mirror: true, turn: 'left' },
    { mirror: false, turn: 'right' },
    { mirror: true, turn: 'right' },
    { mirror: false, turn: 'left' },
  ]);
  expect(uprightBy(float(6))).toEqual({ mirror: false, turn: 'right' });
  for (const other of [integer(0), integer(9), integer(-1), float(6.5), float(NaN)])
    expect(uprightBy(other)).toBeNull();
});

it('shows what the number comes to, and the node’s own settings again without the wire', () => {
  const store = useSheetStore.getState();
  store.reset();
  useEngineStore.getState().reset();
  const from = store.addNode({ kind: 'op', op: 'bridge.text.to-number' }, { x: 0, y: 0 });
  const id = store.addNode({ kind: 'op', op: 'image.area.turn' }, { x: 300, y: 0 });
  store.setParam(id, 'turn', 'half');
  store.setParam(id, 'mirror', true);
  const node = () => useSheetStore.getState().nodes.find(n => n.id === id);
  const own = JSON.stringify(node());
  const gives = (head: Uint8Array) =>
    act(() => {
      const result: StripResult = { head, size: head.length, known: head.length, state: 'done' };
      useEngineStore.setState({ results: { [from]: result } });
    });
  const { container, rerender } = render(<Node node={node()} {...frame} />);
  const says = () => {
    const mirror = screen.queryByRole('checkbox', { name: 'Mirror' });
    const turn = screen.queryByRole('combobox', { name: 'Turn' });
    return {
      mirror: mirror && (mirror as HTMLInputElement).checked,
      turn: turn?.textContent ?? null,
      locked: container.querySelectorAll('[data-bm-locked]').length,
    };
  };
  expect(says()).toEqual({ mirror: true, turn: '180°', locked: 0 });

  act(() => {
    store.connect({ node: from, port: 'out' }, { node: id, port: 'orientation' });
  });
  rerender(<Node node={node()} {...frame} />);
  // Nothing is known of the number yet: neither the node's own settings nor others
  expect(says()).toEqual({ mirror: null, turn: null, locked: 2 });
  expect(container.querySelector('[data-bm-wired-state]')).toBeNull();
  gives(integer(6));
  expect(says()).toEqual({ mirror: false, turn: '90° right', locked: 2 });
  expect(screen.getByRole('checkbox', { name: 'Mirror' })).toBeDisabled();
  expect(screen.getByRole('combobox', { name: 'Turn' })).toBeDisabled();
  gives(integer(9));
  expect(says()).toEqual({ mirror: null, turn: null, locked: 2 });
  expect(container.querySelectorAll('[data-bm-wired-state="empty"]')).toHaveLength(2);
  gives(integer(2));
  expect(says()).toEqual({ mirror: true, turn: 'None', locked: 2 });
  expect(JSON.stringify(node())).toBe(own);

  const wire = useSheetStore.getState().edges[0];
  act(() => useSheetStore.setState(s => ({ edges: s.edges.filter(e => e !== wire) })));
  rerender(<Node node={node()} {...frame} />);
  expect(says()).toEqual({ mirror: true, turn: '180°', locked: 0 });
});
