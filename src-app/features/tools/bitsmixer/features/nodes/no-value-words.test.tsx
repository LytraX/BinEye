/**
 * The File node and the List input without a value say why (task 141 fix 2), and their strips point
 * there instead of "no input": a source that isn't in the document, or one in a state without a
 * value. Typing into a List whose source isn't in the document gives it a new one.
 */
import React from 'react';
import { fireEvent, render } from '@testing-library/react';
import { i18n } from '@i18n';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { FileNode } from './file-node';
import { ListInputNode } from './list-input-node';

void i18n;

jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));
jest.mock('@/bitsmixer/features/document/web-storage', () => ({
  getHandle: () => Promise.resolve(null),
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
jest.mock('@features/node-canvas/nodes/base-node', () => ({
  BaseNode: (p: { children: React.ReactNode }) => <div>{p.children}</div>,
}));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
  useNodeLayout: () => null,
}));

beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

beforeEach(() => {
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  useSourceStore.getState().reset();
});

function props(id: string): React.ComponentProps<typeof FileNode> {
  const node = useSheetStore.getState().nodes.find(n => n.id === id);
  if (!node) throw new Error(`no node ${id}`);
  return {
    node,
    spacePressed: false,
    hoveredPointId: null,
    activePortKey: null,
    invalidPorts: new Set(),
    onDragStart: () => undefined,
    onConnectionMouseDown: () => undefined,
  } as unknown as React.ComponentProps<typeof FileNode>;
}

function naming(kind: 'file' | 'input.list', source: string): string {
  const id = useSheetStore.getState().addNode({ kind }, { x: 0, y: 0 });
  const made = (useSheetStore.getState().nodes.find(n => n.id === id) as { source: string | null })
    .source;
  if (made) useSourceStore.getState().remove(made);
  useSheetStore.setState(s => ({
    nodes: s.nodes.map(n => (n.id === id ? ({ ...n, source } as typeof n) : n)),
  }));
  return id;
}

const strip = (c: HTMLElement) => c.querySelector('[data-bm-strip-no-value]');

describe('the File node without a value (task 141 fix 2)', () => {
  it('its source isn’t in the document: said on the node and on the strip', () => {
    const id = naming('file', 'src-9');
    const { container } = render(<FileNode {...props(id)} />);
    expect(container.querySelector(`[data-bm-file-absent="${id}"]`)?.textContent).toBe(
      'This File’s file isn’t in the document: choose one'
    );
    expect(strip(container)?.textContent).toBe('no value: not in the document');
  });

  it('a link that’s missing: its reason in the body, the strip points to it', () => {
    useSourceStore.getState().put('src-1', {
      ref: {
        id: 'src-1',
        kind: 'file',
        kindVersion: 1,
        mode: 'linked',
        name: 'cap.bin',
        path: { absolute: 'D:/x/cap.bin', relative: null },
      } as never,
      state: 'missing',
      value: null,
      size: null,
    });
    const id = naming('file', 'src-1');
    const { container } = render(<FileNode {...props(id)} />);
    expect(container.querySelector(`[data-bm-file-reason="${id}"]`)?.textContent).toBe(
      'cap.bin isn’t at D:/x/cap.bin'
    );
    expect(strip(container)?.textContent).toBe('no value: see above');
  });
});

describe('the List input without a value (task 141 fix 2)', () => {
  it('says so, and typing gives it a new source', () => {
    const id = naming('input.list', 'src-4');
    const { container } = render(
      <ListInputNode {...(props(id) as unknown as React.ComponentProps<typeof ListInputNode>)} />
    );
    expect(container.querySelector(`[data-bm-list-reason="${id}"]`)?.textContent).toBe(
      'This List’s items aren’t in the document: type new ones'
    );
    const field = container.querySelector(`[data-bm-list-field="${id}"]`);
    if (!field) throw new Error('no field');
    fireEvent.change(field, { target: { value: 'a\nb' } });
    const node = useSheetStore.getState().nodes.find(n => n.id === id) as { source: string };
    expect(node.source).not.toBe('src-4');
    expect(useSourceStore.getState().sources[node.source].value).toEqual({ hex: '610a62' });
  });
});
