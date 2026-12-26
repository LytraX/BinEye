/**
 * What a node's header answers to: a double-click and F2 name the node, a right-click opens its
 * menu. Neither is the header's in a popover it opened, nor is a name changed in a chain nobody can
 * change.
 */
import React from 'react';
import { MemoryRouter } from 'react-router';
import { act, createEvent, fireEvent, render, screen } from '@testing-library/react';
import '@i18n';
import { useEditPopperStore } from '@ui/edit-popper/edit-popper-store';
import { requestRename } from '@/bitsmixer/stores/rename-request';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { type NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import type { OpaqueNode } from '@shared/tools/bitsmixer/projection/sheet';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { FileNode } from './file-node';
import { OpaqueFrame } from './opaque-node';

// The document's links and the browser's kept handles (which Jest doesn't load): not acted on here
jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));
jest.mock('@/bitsmixer/features/document/web-storage', () => ({
  getLinkHandle: () => Promise.resolve(null),
}));
jest.mock('@features/node-canvas/nodes/base-node', () => ({
  BaseNode: (p: { children: React.ReactNode }) => <div>{p.children}</div>,
}));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
  useNodeLayout: () => null,
}));

beforeEach(() => {
  useSheetStore.getState().reset();
  useSourceStore.getState().reset();
  act(() => useEditPopperStore.getState().closePopper());
});
afterEach(() => useOpenChain.setState({ levels: [] }));

const nodeOf = (id: string) => {
  const node = useSheetStore.getState().nodes.find(n => n.id === id);
  if (!node) throw new Error(`no node ${id}`);
  return node;
};
const propsOf = (id: string) =>
  ({
    node: nodeOf(id),
    spacePressed: false,
    hoveredPointId: null,
    activePortKey: null,
    invalidPorts: new Set(),
    onDragStart: () => undefined,
    onConnectionMouseDown: () => undefined,
  }) as unknown as BmNodeProps;
const add = (kind: NewNode) => useSheetStore.getState().addNode(kind, { x: 0, y: 0 });
const title = (id: string) =>
  document.querySelector(`#calc-node-${id} [data-node-canvas-title]`) as HTMLElement;
const editing = () => useEditPopperStore.getState().open;
const renderFrame = (id: string) =>
  render(
    <BmNodeFrame {...propsOf(id)} title="Hex view" accent="#000" connectionDefinitions={[]}>
      body
    </BmNodeFrame>,
    { wrapper: MemoryRouter }
  );
/** A right-click; whether the browser's own menu was kept away */
function rightClick(target: Element): boolean {
  const event = createEvent.contextMenu(target, { clientX: 5, clientY: 5 });
  fireEvent(target, event);
  return event.defaultPrevented;
}

describe('a node’s header', () => {
  it('leaves the events of its popover to the popover: a missing link’s path', () => {
    useSourceStore.getState().put('src-1', {
      ref: {
        kind: 'file',
        kindVersion: 1,
        mode: 'linked',
        name: 'capture.bin',
        path: { absolute: 'D:\\captures\\capture.bin', relative: null },
      } as never,
      state: 'missing',
      value: null,
      size: null,
    });
    const id = add({ kind: 'file' });
    act(() => useSheetStore.getState().setSource(id, 'src-1'));
    render(<FileNode {...(propsOf(id) as React.ComponentProps<typeof FileNode>)} />, {
      wrapper: MemoryRouter,
    });
    const glyph = document.querySelector(
      `[data-bm-node-header="${id}"] [data-bm-source-state="missing"]`
    );
    fireEvent.click(glyph as Element);
    const path = screen.getByText('D:\\captures\\capture.bin', { selector: 'div' });

    fireEvent.doubleClick(path);
    expect(editing()).toBe(false);
    expect(rightClick(path)).toBe(false);
    expect(screen.queryByRole('menuitem', { name: /^Copy ID/ })).toBeNull();
    expect(document.querySelector('[data-bm-source-popover]')).not.toBeNull();

    expect(rightClick(title(id))).toBe(true);
    expect(screen.getByRole('menuitem', { name: /^Copy ID/ })).toBeTruthy();
    fireEvent.doubleClick(title(id));
    expect(useEditPopperStore.getState()).toMatchObject({ open: true, takesOnLeave: true });
  });

  it('opens no editor in a built-in chain: the bar’s line flashes, and the menu has no Rename…', () => {
    const id = add({ kind: 'monitor.hex' });
    const { unmount } = renderFrame(id);
    rightClick(title(id));
    expect(screen.getByRole('menuitem', { name: /^Rename…/ })).toBeTruthy();
    expect(screen.getAllByRole('menuitem').at(-1)).toHaveTextContent('Documentation');
    unmount();

    jest.useFakeTimers();
    try {
      useOpenChain.setState({
        levels: [
          {
            chain: { id: 'encode.fixture.hex', hash: 'sha256:0' },
            instance: null,
            sourceIds: new Map(),
          },
        ],
      });
      renderFrame(id);
      const flashes = () => useOpenChain.getState().flash;
      for (const ask of [() => fireEvent.doubleClick(title(id)), () => requestRename(id)]) {
        const before = flashes();
        act(ask);
        expect(flashes()).toBe(before + 1);
        expect(editing()).toBe(false);
        act(() => jest.runOnlyPendingTimers());
      }
      rightClick(title(id));
      expect(screen.getByRole('menuitem', { name: /^Copy ID/ })).toBeTruthy();
      expect(screen.queryByRole('menuitem', { name: /^Rename…/ })).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('of a newer BinEye’s node opens its menu with a right-click too', () => {
    const raw = { id: 'n9', type: 'recorder', x: 0, y: 0 };
    useSheetStore.setState({ nodes: [{ id: 'n9', kind: 'opaque', x: 0, y: 0, raw } as never] });
    render(<OpaqueFrame {...(propsOf('n9') as BmNodeProps<OpaqueNode>)} />);
    expect(rightClick(screen.getByText('recorder'))).toBe(true);
    expect(screen.getByRole('menuitem', { name: /^Copy ID/ })).toBeTruthy();
  });
});
