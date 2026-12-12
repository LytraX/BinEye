/**
 * Every port of an op's node has its row's element (UI.md, "The strip"): a wire ends at the row its
 * port is on, whichever component draws the row.
 */
import React from 'react';
import { render } from '@testing-library/react';
import { i18n } from '@i18n';
import { allOps, registerOpTexts } from '@/bitsmixer/engine/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import { OpNode } from './op-node/op-node';

interface Ports {
  connectionDefinitions: ConnectionPointDefinition[];
  anchorRefs: ReadonlyMap<string, React.RefObject<HTMLElement | null>>;
}
let mockPorts: Ports | undefined;
jest.mock('@features/node-canvas/nodes/base-node', () => ({
  BaseNode: (p: Ports & { children: React.ReactNode }) => {
    mockPorts = p;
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
jest.mock('./status/source-status', () => ({
  SourceStatus: () => null,
  useSourceReason: () => null,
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

it('gives every port of every op the element of its row', () => {
  const missing: string[] = [];
  let anchored = 0;
  for (const op of allOps()) {
    useSheetStore.getState().reset();
    const id = useSheetStore
      .getState()
      .addNode({ kind: 'op', op: op.id, params: {} }, { x: 0, y: 0 });
    // The folded rows too: an advanced parameter can have a port
    useSheetStore.getState().setAdvanced(id, true);
    const node = useSheetStore.getState().nodes[0] as never;
    const Node = OpNode as unknown as React.ComponentType<Record<string, unknown>>;
    const { container, unmount } = render(
      <Node
        node={node}
        spacePressed={false}
        hoveredPointId={null}
        activePortKey={null}
        invalidPorts={new Set()}
        onDragStart={() => undefined}
        onConnectionMouseDown={() => undefined}
      />
    );
    for (const port of mockPorts?.connectionDefinitions ?? []) {
      if (port.positionMode !== 'anchor' || !port.anchorId) continue;
      anchored++;
      const row = mockPorts?.anchorRefs.get(port.anchorId)?.current;
      if (!row || !container.contains(row)) missing.push(`${op.id}.${port.id}`);
    }
    unmount();
  }
  expect(missing).toEqual([]);
  expect(anchored).toBeGreaterThan(allOps().length);
});
