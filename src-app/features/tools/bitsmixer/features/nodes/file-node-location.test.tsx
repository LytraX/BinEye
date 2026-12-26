/**
 * The File node's name opens its source's popover, as the Input's "from <name>"
 * mark does: the same `SourceStatus`, its name and size the label. The "· linked"
 * word after them still opens it too.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { i18n } from '@i18n';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { FileNode } from './file-node';

void i18n;

// The document's links and the browser's kept handles (which Jest doesn't load): not acted on here
jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));
jest.mock('@/bitsmixer/features/document/web-storage', () => ({
  getLinkHandle: () => Promise.resolve(null),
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

/** A File node with a linked file of 1.3 GiB, ready */
function fileNode() {
  useSourceStore.getState().put('src-1', {
    ref: {
      kind: 'file',
      kindVersion: 1,
      mode: 'linked',
      name: 'capture.bin',
      path: { absolute: 'D:\\captures\\capture.bin', relative: null },
    } as never,
    state: 'ready',
    value: { file: 'f1' } as never,
    size: 1395864371,
    file: 'f1',
  });
  const id = useSheetStore.getState().addNode({ kind: 'file' }, { x: 0, y: 0 });
  useSheetStore.setState(s => ({
    nodes: s.nodes.map(n => (n.id === id ? ({ ...n, source: 'src-1' } as typeof n) : n)),
  }));
  const node = useSheetStore.getState().nodes.find(n => n.id === id);
  if (!node) throw new Error(`no node ${id}`);
  const props = {
    node,
    spacePressed: false,
    hoveredPointId: null,
    activePortKey: null,
    invalidPorts: new Set(),
    onDragStart: () => undefined,
    onConnectionMouseDown: () => undefined,
  } as unknown as React.ComponentProps<typeof FileNode>;
  const r = render(<FileNode {...props} />);
  return { id, ...r };
}

/** The file's name and size in the node's body: its title has the name too */
const fileRow = () =>
  screen
    .getByText('capture.bin', { exact: false, ignore: '[data-node-canvas-title]' })
    .closest('[role="button"]');
const popover = () => document.querySelector('[data-bm-source-popover]');

describe('the File node’s location', () => {
  it('its name and size open the source’s popover', () => {
    const { id, container } = fileNode();
    const name = container.querySelector<HTMLElement>(`[data-bm-file-name="${id}"]`);
    expect(name?.textContent).toMatch(/^capture\.bin · 1\.3 GiB · linked$/);
    // The name and size are the popover's trigger: one button, as the Input's "from <name>"
    const trigger = fileRow();
    if (!trigger) throw new Error('no trigger');
    expect(trigger.textContent).toBe('capture.bin · 1.3 GiB');
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
    expect(popover()).toBeNull();
    fireEvent.click(trigger);
    expect(popover()?.textContent).toContain('capture.bin');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  it('the “linked” word still opens it', () => {
    const { container } = fileNode();
    const word = container.querySelector('[data-bm-source-mode="linked"] [role="button"]');
    if (!word) throw new Error('no mode word');
    expect(word.textContent).toBe('linked');
    fireEvent.click(word);
    expect(popover()).not.toBeNull();
  });
  it('replaces the name popover with the mode popover and toggles it closed', () => {
    const { container } = fileNode();
    const name = fileRow();
    const mode = container.querySelector('[data-bm-source-mode="linked"] [role="button"]');
    if (!name || !mode) throw new Error('missing popover triggers');

    fireEvent.click(name);
    const first = popover();
    expect(first).not.toBeNull();
    fireEvent.click(mode);
    expect(document.querySelectorAll('[data-bm-source-popover]')).toHaveLength(1);
    expect(popover()).not.toBe(first);
    expect(name).toHaveAttribute('aria-expanded', 'false');
    expect(mode).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(mode);
    expect(popover()).toBeNull();
    expect(mode).toHaveAttribute('aria-expanded', 'false');
  });
});
