/**
 * Editing an Input or a List in the sidebar: which nodes' menus offer it, what a node that is
 * edited elsewhere still takes (a copy, no change), files dropped on the tab, and the history's name
 * for what is typed there.
 */
import '@i18n';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { NodeCanvasEngineProvider } from '@features/node-canvas/engine/engine-context';
import { watchBar } from '@features/node-canvas/monitor-sidebar/bar-fit';
import type { BmUiNode, InputNode, ListInputNode } from '@shared/tools/bitsmixer/projection/sheet';
import { inlineRef } from '@shared/tools/bitsmixer/edit/input-value';
import { hexToBytes } from '@shared/utils/hex';
import { useEditorPlaces } from '@/bitsmixer/features/input-editor/editor-place';
import { InputField } from '@/bitsmixer/features/input-editor/input-field';
import { NodeMenu } from '@/bitsmixer/features/nodes/node-menu';
import {
  flushHistory,
  historyTyping,
  resetHistory,
  useHistoryStore,
} from '@/bitsmixer/stores/history';
import { shownReadOnly } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { InputTab } from './input-tab';

jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () => Promise.resolve({ request: jest.fn() }),
    onSyncChange: () => () => undefined,
  },
}));
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: { docId: 'doc-1', forget: () => undefined },
}));
jest.mock('@features/node-canvas/monitor-sidebar/bar-fit', () => ({
  watchBar: jest.fn(() => () => undefined),
}));
const mockOpened: { node: string; name: string }[] = [];
jest.mock('@/bitsmixer/engine/files', () => ({
  openFileInto: (node: string, { name }: { name: string }) => {
    mockOpened.push({ node, name });
    return Promise.resolve(null);
  },
}));
jest.mock('@/bitsmixer/stores/open-chain', () => ({
  ...jest.requireActual<object>('@/bitsmixer/stores/open-chain'),
  shownReadOnly: jest.fn(() => false),
}));

const wrapper = ({ children }: { children: ReactNode }) => (
  <MemoryRouter>
    <NodeCanvasEngineProvider>{children}</NodeCanvasEngineProvider>
  </MemoryRouter>
);
const sheet = useSheetStore.getState;
const nodeOf = (id: string) => sheet().nodes.find(n => n.id === id) as InputNode | ListInputNode;
const hexOf = (id: string) =>
  (useSourceStore.getState().sources[nodeOf(id).source]?.value as { hex: string }).hex;

/** An Input or a List with these bytes, nothing in the history */
function add(kind: 'input' | 'input.list', hex: string, mode: 'hex' | 'text' = 'text'): string {
  const id = sheet().addNode({ kind }, { x: 40, y: 20 });
  useSourceStore.getState().put('src-x', {
    ref: inlineRef('src-x', hexToBytes(hex), { mode, encoding: 'utf-8' }),
    state: 'ready',
    value: { hex },
    size: hex.length / 2,
  });
  sheet().setSource(id, 'src-x');
  resetHistory();
  return id;
}

beforeAll(() => {
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => 0,
    removeEventListener: () => 0,
  })) as never;
  window.ResizeObserver = class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  for (const name of ['clientWidth', 'clientHeight'])
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => 400 });
});

beforeEach(() => {
  mockOpened.length = 0;
  jest.mocked(shownReadOnly).mockReturnValue(false);
  useSheetStore.getState().reset();
  useSourceStore.getState().reset();
  useEditorPlaces.setState({ at: {}, focus: null });
  resetHistory();
});

describe('the menu', () => {
  const items = (id: string) => {
    render(<NodeMenu nodeId={id} at={{ anchor: { x: 0, y: 0 } }} onClose={() => undefined} />, {
      wrapper,
    });
    const all = [...document.querySelectorAll('[role=menuitem]')].map(e => e.textContent);
    cleanup();
    return all.filter(text => /^Edit in/.test(text ?? ''));
  };
  const make = (kind: BmUiNode['kind']) => sheet().addNode({ kind } as never, { x: 0, y: 0 });

  it('of an Input and a List offers both places', () => {
    for (const kind of ['input', 'input.list'] as const)
      expect(items(make(kind))).toEqual(['Edit in sidebar', 'Edit in window']);
  });

  it('of another node offers neither', () => {
    for (const kind of ['input.number', 'file', 'monitor.hex'] as const)
      expect({ kind, items: items(make(kind)) }).toEqual({ kind, items: [] });
  });

  it('in a built-in chain offers neither', () => {
    const id = make('input');
    jest.mocked(shownReadOnly).mockReturnValue(true);
    expect(items(id)).toEqual([]);
  });
});

describe('a node edited in the sidebar', () => {
  const field = (id: string) => {
    const { container } = render(
      <InputField
        nodeId={id}
        sourceId="src-x"
        width={400}
        maxHeight={200}
        editedIn="panel"
        onEditHere={() => undefined}
      />
    );
    const area = container.querySelector('textarea') as HTMLTextAreaElement;
    return { container, area };
  };
  const clipboard = (text = '') => {
    const data = { text };
    return {
      data,
      clipboardData: {
        getData: () => data.text,
        setData: (_: string, t: string) => (data.text = t),
      },
    };
  };

  it('has its bytes selected and copied, and changed by no key, paste or cut', () => {
    const id = add('input', '414243', 'hex');
    const { area } = field(id);
    act(() => area.focus());
    fireEvent.keyDown(area, { key: 'a', code: 'KeyA', ctrlKey: true });
    const copied = clipboard();
    fireEvent.copy(area, copied);
    expect(copied.data.text.replace(/\s/g, '')).toBe('414243');
    fireEvent.cut(area, clipboard());
    fireEvent.paste(area, clipboard('ff'));
    for (const key of ['Backspace', 'Delete', 'f']) fireEvent.keyDown(area, { key });
    act(() => flushHistory());
    expect(hexOf(id)).toBe('414243');
    expect(useHistoryStore.getState().undo).toBeUndefined();
  });

  it('leaves undo’s keys to the sheet, and keeps its other keys', () => {
    const { area } = field(add('input', '414243'));
    const seen: string[] = [];
    const listen = (e: KeyboardEvent) => seen.push(e.key);
    window.addEventListener('keydown', listen);
    for (const key of ['z', 'a'])
      fireEvent.keyDown(area, { key, code: `Key${key.toUpperCase()}`, ctrlKey: true });
    window.removeEventListener('keydown', listen);
    expect(seen).toEqual(['z']);
  });

  it('isn’t changed by the undo its field had before', () => {
    const id = add('input', '41');
    const at = (editedIn?: 'panel') => (
      <InputField nodeId={id} sourceId="src-x" width={400} maxHeight={200} editedIn={editedIn} />
    );
    const { container, rerender } = render(at());
    const area = container.querySelector('textarea') as HTMLTextAreaElement;
    act(() => area.focus());
    fireEvent.input(area, { target: { value: 'AB' } });
    const undo = () => fireEvent.keyDown(area, { key: 'z', code: 'KeyZ', ctrlKey: true });
    undo();
    expect(hexOf(id)).toBe('41');
    fireEvent.input(area, { target: { value: 'AC' } });
    rerender(at('panel'));
    undo();
    expect(hexOf(id)).toBe('4143');
  });

  it('has the note and Copy in its bar, and none of the tools that change it', () => {
    const { container } = field(add('input', '414243'));
    const buttons = [...container.querySelectorAll('[data-bm-input-bar] button')];
    expect(buttons.map(b => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
      'Edit here',
      'Copy',
    ]);
    expect(container.querySelector('[data-bm-edited-in]')?.textContent).toContain(
      'Editing in sidebar'
    );
  });
});

describe('the tab', () => {
  const tab = (id: string) => render(<InputTab node={nodeOf(id)} place="panel" />, { wrapper });

  it('loads the first file dropped on it, and makes File nodes of the others', () => {
    const id = add('input', '41');
    const { container } = tab(id);
    const files = ['a.bin', 'b.bin'].map(name => new File(['x'], name));
    const target = container.querySelector('[data-bm-input-field]') as Element;
    fireEvent.drop(target, { dataTransfer: { types: ['Files'], files } });
    const other = sheet().nodes.find(n => n.kind === 'file')?.id;
    expect(mockOpened).toEqual([
      { node: id, name: 'a.bin' },
      { node: other, name: 'b.bin' },
    ]);
  });

  it('fits the bar it draws afresh for a loaded file', () => {
    const id = add('input', '41');
    const { container, rerender } = tab(id);
    const fitted = () => jest.mocked(watchBar).mock.lastCall?.[0];
    const bar = () => container.querySelector('[data-bm-input-bar]');
    const first = bar();
    expect(fitted()).toBe(first);
    act(() => {
      const source = useSourceStore.getState().sources['src-x'];
      useSourceStore.getState().put('src-y', { ...source, ref: { ...source.ref, id: 'src-y' } });
      sheet().setSource(id, 'src-y');
    });
    rerender(<InputTab node={nodeOf(id)} place="panel" />);
    expect(bar()).not.toBe(first);
    expect(fitted()).toBe(bar());
  });

  it.each(['input', 'input.list'] as const)('types into %s, a step named after it', kind => {
    const id = add(kind, '41');
    act(() => {
      sheet().setNodeName(id, 'Key');
      flushHistory();
    });
    const { container } = tab(id);
    const area = container.querySelector('textarea') as HTMLTextAreaElement;
    act(() => {
      area.focus();
      historyTyping(area);
      fireEvent.input(area, { target: { value: 'AB' } });
    });
    act(() => flushHistory());
    expect(hexOf(id)).toBe('4142');
    expect(useHistoryStore.getState().undo?.name.subject).toBe('Key');
  });

  it('lets Save’s key go on to the host, and keeps the canvas’s', () => {
    const { container } = tab(add('input', '41'));
    const area = container.querySelector('textarea') as HTMLTextAreaElement;
    const heard = jest.fn((e: KeyboardEvent) => e.key);
    window.addEventListener('keydown', heard);
    fireEvent.keyDown(area, { key: 's', code: 'KeyS', ctrlKey: true });
    fireEvent.keyDown(area, { key: 'Delete', code: 'Delete' });
    window.removeEventListener('keydown', heard);
    expect(heard.mock.results.map(r => r.value)).toEqual(['s']);
  });
});
