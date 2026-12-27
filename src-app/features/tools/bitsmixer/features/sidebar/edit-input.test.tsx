/**
 * Editing an Input or a List in the sidebar: which nodes' menus offer it, what a node that is
 * edited elsewhere still takes (a copy, no change), *Edit here* and the caret, a text the encoding can't
 * hold, files dropped on the tab, and the history's name for what is typed there.
 */
import '@i18n';
import { useState, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { NodeCanvasEngineProvider } from '@features/node-canvas/engine/engine-context';
import { watchBar } from '@features/node-canvas/monitor-sidebar/bar-fit';
import type { BmUiNode, InputNode, ListInputNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { EncodingId } from '@shared/tools/bitsmixer/encodings/encodings';
import { inlineRef } from '@shared/tools/bitsmixer/edit/input-value';
import { hexToBytes } from '@shared/utils/hex';
import {
  askEditorFocus,
  keepEditorFocus,
  useEditorPlaces,
} from '@/bitsmixer/features/input-editor/editor-place';
import { InputField } from '@/bitsmixer/features/input-editor/input-field';
import { NodeMenu } from '@/bitsmixer/features/nodes/node-menu';
import {
  applyHistory,
  flushHistory,
  historyTyping,
  resetHistory,
  useHistoryStore,
} from '@/bitsmixer/stores/history';
import { shownReadOnly } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { InputTab } from './input-tab';

jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () => Promise.resolve({ request: jest.fn() }),
    onSyncChange: () => () => undefined,
  },
}));
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: { docId: 'doc-1', forget: () => undefined, untilPlaced: () => null },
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
  takeFile: (_: string, { name }: { name: string }) =>
    Promise.resolve({
      id: `of ${name}`,
      source: { ref: {}, state: 'ready', value: null, size: 1 },
    }),
}));
jest.mock('@/bitsmixer/stores/open-chain', () => ({
  ...jest.requireActual<object>('@/bitsmixer/stores/open-chain'),
  shownReadOnly: jest.fn(() => false),
  useShownReadOnly: () => jest.mocked(shownReadOnly)(),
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
function add(
  kind: 'input' | 'input.list',
  hex: string,
  mode: 'hex' | 'text' = 'text',
  encoding: EncodingId = 'utf-8'
): string {
  const id = sheet().addNode({ kind }, { x: 40, y: 20 });
  useSourceStore.getState().put('src-x', {
    ref: inlineRef('src-x', hexToBytes(hex), { mode, encoding }),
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

  it('loads the first file dropped on it, and makes File nodes of the others', async () => {
    const id = add('input', '41');
    const { container } = tab(id);
    const files = ['a.bin', 'b.bin'].map(name => new File(['x'], name));
    const target = container.querySelector('[data-bm-input-field]') as Element;
    fireEvent.drop(target, { dataTransfer: { types: ['Files'], files } });
    await waitFor(() => expect(mockOpened).toEqual([{ node: id, name: 'a.bin' }]));
    await waitFor(() =>
      expect(sheet().nodes.filter(n => n.kind === 'file')).toMatchObject([{ source: 'of b.bin' }])
    );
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
});

/** The node's field and the tab's, whichever is on */
function Places({ id, elsewhere }: { id: string; elsewhere: boolean }) {
  const node = useSheetStore(s => s.nodes.find(n => n.id === id)) as InputNode;
  const [clicks, setClicks] = useState(0);
  const editedIn = elsewhere && clicks === 0 ? 'panel' : undefined;
  return (
    <>
      <div data-at="node">
        <InputField
          nodeId={id}
          sourceId={node.source}
          width={400}
          maxHeight={200}
          editedIn={editedIn}
          onEditHere={() => setClicks(clicks + 1)}
          onClear={mockClear}
          loaded
        />
      </div>
      <div data-at="tab">{editedIn && <InputTab node={node} place="panel" />}</div>
    </>
  );
}
const mockClear = jest.fn();
const areaIn = (at: 'node' | 'tab') =>
  document.querySelector(`[data-at=${at}] textarea`) as HTMLTextAreaElement;

describe('*Edit here*', () => {
  const open = () => {
    render(<Places id={add('input', '414243')} elsewhere />, { wrapper });
    const here = document.querySelector('[data-bm-edit-here]') as HTMLElement;
    fireEvent.click(here, { detail: 1, clientX: 50, clientY: 5 });
    return document.querySelector('[data-at=node] [data-bm-press-cover]') as HTMLElement;
  };

  it('lets no button be reached by the rest of a double click', () => {
    const cover = open();
    const seen = jest.fn();
    window.addEventListener('mousedown', seen);
    fireEvent.mouseDown(cover, { detail: 2, clientX: 50, clientY: 5 });
    fireEvent.click(cover, { detail: 2, clientX: 50, clientY: 5 });
    window.removeEventListener('mousedown', seen);
    expect(seen).not.toHaveBeenCalled();
    expect(cover.isConnected).toBe(true);
  });

  it('gives the buttons back once the pointer moves', () => {
    const cover = open();
    fireEvent.mouseMove(cover, { clientX: 52, clientY: 5 });
    expect(cover.isConnected).toBe(true);
    fireEvent.mouseMove(cover, { clientX: 60, clientY: 5 });
    expect(cover.isConnected).toBe(false);
  });

  it('gives them back after a double click’s time too', () => {
    jest.useFakeTimers();
    try {
      const cover = open();
      act(() => jest.advanceTimersByTime(400));
      expect(cover.isConnected).toBe(true);
      act(() => jest.advanceTimersByTime(200));
      expect(cover.isConnected).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('shows no hover text under a pointer that rests', () => {
    jest.useFakeTimers();
    try {
      open();
      act(() => jest.advanceTimersByTime(600));
      const load = within(document.querySelector('[data-at=node]') as HTMLElement).getByRole(
        'button',
        { name: 'Load file…' }
      );
      const enter = (clientX: number) => {
        load.dispatchEvent(new MouseEvent('mouseenter', { clientX, clientY: 5 }));
        act(() => jest.advanceTimersByTime(500));
      };
      enter(50);
      expect(screen.queryByRole('tooltip')).toBeNull();
      enter(60);
      expect(screen.getByRole('tooltip')).toHaveTextContent('Load file…');
    } finally {
      jest.useRealTimers();
    }
  });

  it('by a finger leaves them as they are', () => {
    render(<Places id={add('input', '414243')} elsewhere />, { wrapper });
    const here = document.querySelector('[data-bm-edit-here]') as HTMLElement;
    const tap = createEvent.click(here, { detail: 1 });
    Object.defineProperty(tap, 'pointerType', { value: 'touch' });
    fireEvent(here, tap);
    expect(areaIn('tab')).toBeNull();
    expect(document.querySelector('[data-bm-press-cover]')).toBeNull();
  });

  it('by the keyboard leaves them as they are', () => {
    render(<Places id={add('input', '414243')} elsewhere />, { wrapper });
    fireEvent.click(document.querySelector('[data-bm-edit-here]') as HTMLElement, { detail: 0 });
    expect(document.querySelector('[data-bm-press-cover]')).toBeNull();
  });
});

describe('the caret', () => {
  const tabAfter = (from: [number, number] | null) => {
    const id = add('input', '4142430a444546');
    const view = render(<Places id={id} elsewhere={false} />, { wrapper });
    if (from) areaIn('node').setSelectionRange(...from);
    act(() => askEditorFocus(id, 'panel'));
    view.rerender(<Places id={id} elsewhere />);
    return areaIn('tab');
  };

  it('is where it was in the field left', () => {
    const area = tabAfter([2, 5]);
    expect(document.activeElement).toBe(area);
    expect([area.selectionStart, area.selectionEnd]).toEqual([2, 5]);
  });

  it('goes to the end when the text is another', () => {
    const id = add('input', '414243');
    act(() => useEditorPlaces.setState({ focus: { node: id, place: 'panel', caret } }));
    render(<Places id={id} elsewhere />, { wrapper });
    expect(areaIn('tab').selectionStart).toBe(3);
  });
  const caret = { start: 1, end: 1, length: 99 };

  /** The tab over the node as the store has it */
  function Tab({ id }: { id: string }) {
    const node = useSheetStore(s => s.nodes.find(n => n.id === id)) as InputNode;
    return <InputTab node={node} place="panel" />;
  }
  const area = () => document.querySelector('textarea') as HTMLTextAreaElement;
  const undo = () => act(() => void applyHistory('undo'));

  it('is in the field again after Clear and after its undo, and the node isn’t selected', () => {
    const id = add('input', '414243');
    render(<Tab id={id} />, { wrapper });
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    act(() => flushHistory());
    expect([document.activeElement, area().value]).toEqual([area(), '']);
    undo();
    expect([document.activeElement, area().value]).toEqual([area(), 'ABC']);
    expect(area().selectionStart).toBe(3);
    expect(sheet().selected).toEqual([]);
  });

  it('stays where the user has put it when another value comes', () => {
    const id = add('input', '414243');
    render(
      <>
        <button>elsewhere</button>
        <Tab id={id} />
      </>,
      { wrapper }
    );
    act(() => {
      const source = useSourceStore.getState().sources['src-x'];
      useSourceStore.getState().put('src-y', { ...source, ref: { ...source.ref, id: 'src-y' } });
      sheet().setSource(id, 'src-y');
      flushHistory();
    });
    const button = screen.getByRole('button', { name: 'elsewhere' });
    act(() => button.focus());
    undo();
    expect(document.activeElement).toBe(button);
    // The field's own, asked for while its value is read
    act(() => keepEditorFocus(id, 'panel', 'end'));
    expect(document.activeElement).toBe(button);
  });
});

describe('a character the encoding can’t hold', () => {
  const problem = (at: 'node' | 'tab') =>
    document.querySelector(`[data-at=${at}] [data-bm-input-line]`)?.textContent ?? '';
  const framed = (at: 'node' | 'tab') =>
    !!document.querySelector(`[data-at=${at}] [data-bm-input-face=error]`);
  const type = (area: HTMLTextAreaElement, text: string) => {
    act(() => area.focus());
    fireEvent.input(area, { target: { value: text } });
  };
  const typed = (elsewhere: boolean) => {
    const id = add('input', '616263', 'text', 'iso-8859-1');
    const view = render(<Places id={id} elsewhere={elsewhere} />, { wrapper });
    const at = elsewhere ? 'tab' : 'node';
    type(areaIn(at), 'abcΩd');
    return { id, at, ...view } as const;
  };

  it.each([false, true])('is said, and its text kept when the field is left (tab: %s)', tab => {
    const { id, at } = typed(tab);
    const holds = () => [areaIn(at).value, problem(at).includes('Ω'), framed(at), hexOf(id)];
    expect(holds()).toEqual(['abcΩd', true, true, '616263']);
    act(() => areaIn(at).blur());
    expect(holds()).toEqual(['abcΩd', true, true, '616263']);
    type(areaIn(at), 'abcd');
    expect([problem(at).includes('Ω'), framed(at), hexOf(id)]).toEqual([false, false, '61626364']);
  });

  it('is kept across *Edit here*', () => {
    const { id } = typed(true);
    expect(areaIn('node').value).toBe('abcΩd');
    fireEvent.click(document.querySelector('[data-bm-edit-here]') as HTMLElement);
    expect(areaIn('tab')).toBeNull();
    expect([areaIn('node').value, framed('node'), hexOf(id)]).toEqual(['abcΩd', true, '616263']);
  });

  it('gives way to a value from elsewhere', () => {
    const { at } = typed(false);
    act(() => {
      const source = useSourceStore.getState().sources['src-x'];
      const ref = inlineRef('src-x', hexToBytes('7a'), { mode: 'text', encoding: 'iso-8859-1' });
      useSourceStore.getState().put('src-x', { ...source, ref, value: { hex: '7a' }, size: 1 });
    });
    expect([areaIn(at).value, framed(at)]).toEqual(['z', false]);
  });
});

describe('a text its encoding can’t hold', () => {
  const show = () => {
    const id = add('input', '616263', 'text', 'iso-8859-1');
    const view = render(<Places id={id} elsewhere={false} />, { wrapper });
    act(() => areaIn('node').focus());
    fireEvent.input(areaIn('node'), { target: { value: 'abcΩ日' } });
    act(() => areaIn('node').blur());
    act(() => flushHistory());
    return { id, ...view };
  };
  const says = () => document.querySelector('[data-bm-input-line]')?.textContent ?? '';
  const chip = () => document.querySelector('[data-bm-input-encoding]') as HTMLElement;
  const pick = async (name: RegExp) => {
    const before = chip().textContent;
    fireEvent.click(chip());
    fireEvent.click(screen.getByRole('option', { name }));
    await waitFor(() => expect(chip().textContent).not.toBe(before));
    act(() => flushHistory());
  };
  const undo = () => act(() => void applyHistory('undo'));
  const LATIN = ['abcΩ日', true, '616263'];
  const now = (id: string) => [areaIn('node').value, says().includes('Latin-1'), hexOf(id)];

  it('stays in one that can’t hold it either, and after the undo of that choice', async () => {
    const { id } = show();
    expect(now(id)).toEqual(LATIN);
    await pick(/Greek \(ISO-8859-7\)/);
    expect([areaIn('node').value, hexOf(id)]).toEqual(['abcΩ日', '616263']);
    expect(says()).toMatch(/hold 日:/);
    undo();
    expect(now(id)).toEqual(LATIN);
  });

  it('is written in one that holds it, and is there again after the undo of that choice', async () => {
    const { id } = show();
    await pick(/UTF-8/);
    expect([areaIn('node').value, says(), hexOf(id)]).toEqual(['abcΩ日', '', '616263cea9e697a5']);
    undo();
    expect(now(id)).toEqual(LATIN);
    // Given up by typing the value itself
    fireEvent.input(areaIn('node'), { target: { value: 'abc' } });
    act(() => areaIn('node').blur());
    expect([areaIn('node').value, says()]).toEqual(['abc', '']);
  });

  it('is what Copy gives', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    show();
    fireEvent.click(document.querySelector('[data-bm-input-copy]') as HTMLElement);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('abcΩ日'));
  });

  it('isn’t shown in another document, whose source has the same id and value', () => {
    show().unmount();
    act(() => useSheetsStore.setState(s => ({ documentLoad: s.documentLoad + 1 })));
    render(<Places id={sheet().nodes[0].id} elsewhere={false} />, { wrapper });
    expect([areaIn('node').value, says()]).toEqual(['abc', '']);
  });
});

describe('the sheet’s undo from the field', () => {
  const undoOf = (area: HTMLTextAreaElement) => {
    const seen = jest.fn();
    window.addEventListener('keydown', seen);
    fireEvent.keyDown(area, { key: 'z', code: 'KeyZ', ctrlKey: true });
    window.removeEventListener('keydown', seen);
    return seen.mock.calls.length > 0;
  };

  it('is what the keys are for while the field has no step of its own', () => {
    render(<Places id={add('input', '41')} elsewhere={false} />, { wrapper });
    const area = areaIn('node');
    act(() => area.focus());
    expect(undoOf(area)).toBe(true);
    fireEvent.input(area, { target: { value: 'AB' } });
    expect(undoOf(area)).toBe(false);
    expect(area.value).toBe('A');
    // A step to redo is the field's too
    expect(undoOf(area)).toBe(false);
  });
});

describe('a long text typed in the tab', () => {
  it('is measured at no key, and shown in the node once the typing pauses', () => {
    jest.useFakeTimers();
    try {
      const long = 'a'.repeat(70_000);
      const id = add('input', '61'.repeat(long.length));
      render(<Places id={id} elsewhere />, { wrapper });
      const read = jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get');
      fireEvent.input(areaIn('tab'), { target: { value: `${long}b` } });
      act(() => jest.advanceTimersByTime(700));
      fireEvent.input(areaIn('tab'), { target: { value: `${long}bc` } });
      act(() => jest.advanceTimersByTime(700));
      expect([read.mock.calls.length, areaIn('node').value.length]).toEqual([0, long.length]);
      act(() => jest.advanceTimersByTime(1000));
      expect(areaIn('node').value.length).toBe(long.length + 2);
      read.mockRestore();
    } finally {
      jest.useRealTimers();
    }
  });
});
