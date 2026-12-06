import '@i18n';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { DiffMonitorNode as DiffModel } from '@shared/tools/bitsmixer/projection/sheet';
import {
  monitorSaveBlocked,
  useMonitorTexts,
  type MonitorText,
} from '@/bitsmixer/features/save/save-monitor';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { registerOpTexts } from '@/bitsmixer/engine/ops';
import { DiffMonitorNode, DiffMonitorView } from './diff-monitor-node';

jest.mock('@/bitsmixer/features/nodes/bm-node-frame', () => ({
  BmNodeFrame: ({ children, title }: { children: ReactNode; title: string }) => (
    <>
      <header>{title}</header>
      {children}
    </>
  ),
}));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
  useNodeLayout: () => null,
}));
jest.mock('@/bitsmixer/features/document/links', () => ({}));
// The engine's client, when a test gives one: else nothing ever answers
let CLIENT: unknown = null;
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: new Proxy(
    {},
    {
      get: (_t, k) =>
        k === 'ensureClient' && CLIENT
          ? () => Promise.resolve(CLIENT)
          : () => new Promise(() => undefined),
    }
  ),
}));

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
  CLIENT = null;
});

function addDiff(): string {
  return useSheetStore.getState().addNode({ kind: 'monitor.diff' }, { x: 0, y: 0 });
}

const model = (id: string) => useSheetStore.getState().nodes.find(n => n.id === id) as DiffModel;

function propsOf(id: string) {
  return {
    node: model(id),
    nodeId: id,
    spacePressed: false,
    hoveredPointId: null,
    activePortKey: null,
    invalidPorts: new Set(),
    onDragStart: () => undefined,
    onConnectionMouseDown: () => undefined,
  } as unknown as React.ComponentProps<typeof DiffMonitorNode>;
}

function renderDiff(id: string) {
  const view = render(<DiffMonitorNode {...propsOf(id)} />);
  const update = () => view.rerender(<DiffMonitorNode {...propsOf(id)} />);
  return { ...view, update };
}

describe('the Diff monitor’s node', () => {
  it('opens wider than a Text view, with all its options off', () => {
    const n = model(addDiff());
    expect(n).toMatchObject({
      width: 840,
      height: 380,
      ignoreWhitespace: false,
      ignoreCase: false,
      compareLineEndings: false,
    });
    expect(n.mode).toBeUndefined();
  });

  it('asks for its values, side by side with its outputs', () => {
    const id = addDiff();
    const { container, update } = renderDiff(id);
    expect(screen.getByText('Wire two values into A and B')).toBeTruthy();
    const a = container.querySelector('[data-bm-diff-side="a"]') as HTMLElement;
    const b = container.querySelector('[data-bm-diff-side="b"]') as HTMLElement;
    expect(within(a).getByText('same')).toBeTruthy();
    expect(within(b).getByText('changes')).toBeTruthy();
    expect(a.querySelector('[data-bm-diff-output="same"]')?.textContent).toBe('…');
    // One side wired: the other one is asked for
    const input = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
    act(() => {
      useSheetStore.getState().connect({ node: input, port: 'out' }, { node: id, port: 'a' });
    });
    update();
    expect(screen.getByText('Wire a value into B too')).toBeTruthy();
  });

  it('says which side has no value when its source has none', () => {
    const id = addDiff();
    const { update } = renderDiff(id);
    // Two File nodes with no file chosen: wired, yet without a value
    for (const side of ['a', 'b']) {
      const file = useSheetStore.getState().addNode({ kind: 'file' }, { x: 0, y: 0 });
      act(() => {
        useSheetStore.getState().connect({ node: file, port: 'out' }, { node: id, port: side });
      });
    }
    update();
    expect(screen.getByText('A has no value')).toBeTruthy();
    expect(screen.queryByText('Comparing…')).toBeNull();
  });

  it('has previous and next as plain icons, no hover words, greyed with no changes', () => {
    renderDiff(addDiff());
    for (const name of ['Previous change', 'Next change', 'Options']) {
      const button = screen.getByRole('button', { name });
      expect(button.getAttribute('title')).toBeNull();
      expect(button.querySelector('[data-hint]')).toBeNull();
    }
    expect(screen.getByRole('button', { name: 'Previous change' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next change' })).toBeDisabled();
  });

  it('opens its options from ⋯, sets one, and closes on a second press', () => {
    const id = addDiff();
    const { update } = renderDiff(id);
    const more = screen.getByRole('button', { name: 'Options' });
    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const items = screen.getAllByRole('menuitemcheckbox');
    expect(items.map(i => i.textContent)).toEqual([
      'Ignore white space',
      'Ignore case',
      'Compare line endings',
    ]);
    expect(items.map(i => i.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false']);
    fireEvent.click(items[2]);
    expect(model(id).compareLineEndings).toBe(true);
    update();
    fireEvent.click(more);
    expect(
      screen.getAllByRole('menuitemcheckbox').map(i => i.getAttribute('aria-checked'))
    ).toEqual(['false', 'false', 'true']);
    fireEvent.click(more);
    expect(screen.queryAllByRole('menuitemcheckbox')).toHaveLength(0);
  });

  it('says Cancelled when it or a side’s source is cancelled, and stops saying it on Run', () => {
    const id = addDiff();
    const { update } = renderDiff(id);
    const inputs = ['a', 'b'].map(side => {
      const input = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
      act(() => {
        useSheetStore.getState().connect({ node: input, port: 'out' }, { node: id, port: side });
      });
      return input;
    });
    update();
    expect(screen.queryByText('Cancelled')).toBeNull();
    // Its own cancel, and a source's (which cancels what waits on it, the Diff too)
    for (const cancelled of [[id], [inputs[1], id]]) {
      act(() => useEngineStore.getState().setCancelled(cancelled, true));
      // In its body, and as its outputs' values, quiet
      expect(screen.getAllByText('Cancelled')).toHaveLength(3);
      expect(
        document
          .querySelector('[data-bm-diff-output="same"]')
          ?.getAttribute('data-bm-diff-output-failed')
      ).toBe('quiet');
      // Run beside it when it's the Diff's own cancel; a source's Run is on its strip
      expect(!!screen.queryByRole('button', { name: 'Run' })).toBe(cancelled.length === 1);
      act(() => useEngineStore.getState().setCancelled(cancelled, false));
      expect(screen.queryByText('Cancelled')).toBeNull();
    }
  });

  it('shows a refusal as its outputs’ values, in the error’s colour, as a failed node’s strip does', async () => {
    const id = addDiff();
    const refusal = new BmError('op-error', 'refused', {
      key: 'text.diff.lines.errors.tooLarge',
      values: { lines: '2', size: '8.6 MB' },
    });
    CLIENT = {
      request: () => ({ result: Promise.reject(refusal) }),
    };
    const { update } = renderDiff(id);
    for (const side of ['a', 'b']) {
      const input = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
      act(() => {
        useSheetStore.getState().connect({ node: input, port: 'out' }, { node: id, port: side });
      });
    }
    act(() => useEngineStore.setState({ keys: { [`${id}~diff`]: 'k1' } }));
    update();
    const words = 'Too large to compare as lines here: 2 lines need about 8.6 MB';
    await screen.findAllByText(words);
    for (const output of ['same', 'changes']) {
      const value = document.querySelector(`[data-bm-diff-output="${output}"]`);
      expect(value?.textContent).toBe(words);
      expect(value?.getAttribute('data-bm-diff-output-failed')).toBe('error');
    }
  });

  it('keeps nothing to save while it has no diff, and lets go of it when it goes', () => {
    const id = addDiff();
    const { unmount } = renderDiff(id);
    expect(useMonitorTexts.getState().texts[id]).toMatchObject({ pieces: null });
    expect(useMonitorTexts.getState().texts[id]?.name).toMatch(/\.diff$/);
    unmount();
    expect(useMonitorTexts.getState().texts[id]).toBeUndefined();
  });

  it('keeps the node’s text when the sidebar’s view of it closes', () => {
    const id = addDiff();
    const node = renderDiff(id);
    const nodeText = useMonitorTexts.getState().texts[id];
    expect(nodeText).toBeDefined();
    const sidebar = render(
      <DiffMonitorView
        node={model(id)}
        place="sidebar"
        size={{ width: 840, height: 380, resizing: false }}
      />
    );
    expect(useMonitorTexts.getState().held[id]).toHaveLength(2);
    sidebar.unmount();
    expect(useMonitorTexts.getState().texts[id]).toBe(nodeText);
    node.unmount();
    expect(useMonitorTexts.getState().texts[id]).toBeUndefined();
    expect(useMonitorTexts.getState().held[id]).toBeUndefined();
  });

  it('still saves from the node once a second view holding a text of its own has closed', () => {
    const pieces = async function* () {
      yield await Promise.resolve(new Uint8Array([0x2d]));
    };
    const nodeView = {};
    const sidebarView = {};
    const ofNode: MonitorText = { name: 'a - b.diff', pieces };
    const { hold, release } = useMonitorTexts.getState();
    hold('m1', nodeView, ofNode);
    hold('m1', sidebarView, { name: 'a - b.diff', pieces });
    // A new text from the node keeps its place: the sidebar's, opened since, is shown
    hold('m1', nodeView, ofNode);
    expect(useMonitorTexts.getState().texts.m1).not.toBe(ofNode);
    release('m1', sidebarView);
    expect(useMonitorTexts.getState().texts.m1).toBe(ofNode);
    expect(monitorSaveBlocked('m1')).toBeNull();
    release('m1', nodeView);
    expect(useMonitorTexts.getState().texts.m1).toBeUndefined();
  });
});
