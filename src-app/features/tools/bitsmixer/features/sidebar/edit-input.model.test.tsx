/**
 * An Input and a List edited in the node, the panel and the window, with their real nodes, tabs and
 * history, against a small model: random typing in whichever field takes it, undo's and redo's keys
 * there (the field's own steps while it has one, else the sheet's), the places opened and
 * left, tabs and sheets switched, the panel and the window closed, files dropped on the Input's node, an
 * agent's edits, undo, redo and deletes. What is typed is left waiting for whatever comes next, and after
 * that:
 * - each node shown takes typing in exactly one place: in the tab that is on screen, else in the node;
 * - the document holds everything typed, and every field shows it;
 * - the history has the steps the node alone would have made: one for each run of typing.
 */
import '@i18n';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { NodeCanvasEngineProvider } from '@features/node-canvas/engine/engine-context';
import { READY } from '@features/node-canvas/monitor-sidebar/sidebar-window';
import { editorTab } from '@features/node-canvas/monitor-sidebar/tab-model';
import { useAppKeyboardShortcuts } from '@ui/use-menu-shortcuts';
import { AppWindows } from '@ui/window-portal/app-windows';
import type {
  InputNode as InputModel,
  ListInputNode as ListModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import type { DocSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { inlineRef } from '@shared/tools/bitsmixer/edit/input-value';
import { hexToBytes } from '@shared/utils/hex';
import { flushInputs, inputsWait } from '@/bitsmixer/features/document/input-flush';
import { useHistoryControls } from '@/bitsmixer/features/document/history-controls';
import { InputNode, inputDrops } from '@/bitsmixer/features/nodes/input-node';
import { ListInputNode } from '@/bitsmixer/features/nodes/list-input-node';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import {
  applyHistory,
  flushHistory,
  historyStepIds,
  recordAgentStep,
  resetHistory,
  useHistoryStore,
} from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { editInSidebar, editInWindow } from './edit-input';
import { MonitorSidebar } from './monitor-sidebar';
import { newWindowTabs, sidebarTabs, windowTabs } from './sidebar';
import { sidebarWindow } from './sidebar-window';
import { SidebarWindowHost } from './sidebar-window-view';
import { useSidebarWindow } from './sidebar-window-state';

jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () => Promise.resolve({ request: jest.fn() }),
    onSyncChange: () => () => undefined,
  },
}));
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: { docId: 'doc-1', forget: () => undefined },
}));
const mockLoad = jest.fn((_node: string, _name: string): void => undefined);
jest.mock('@/bitsmixer/engine/files', () => ({
  openFileInto: (node: string, { name }: { name: string }) => {
    mockLoad(node, name);
    return Promise.resolve(null);
  },
}));
jest.mock('./pins-host', () => {
  const none = {
    scope: () => null,
    read: () => Promise.resolve(null),
    write: () => Promise.resolve(),
  };
  return { hostPins: none, windowPins: none };
});
jest.mock('@/bitsmixer/features/nodes/bm-node-frame', () => ({
  BmNodeFrame: ({ node, children }: { node: { id: string }; children: ReactNode }) => (
    <div data-node-canvas-node={node.id}>{children}</div>
  ),
}));

type Id = 'input' | 'list';
const SHEETS = ['s1', 's2'] as const;
type Sheet = (typeof SHEETS)[number];
type Place = 'node' | 'panel' | 'window';
type Way = 'undo' | 'redo';
/** The text of each node on each sheet; none: the node is deleted */
type Content = Record<Sheet, Partial<Record<Id, string>>>;

const LAID_OUT = [
  ['clientWidth', 480],
  ['clientHeight', 400],
] as const;
/** jsdom lays nothing out, in the page as in a window it opens */
function layOut(win: Window & typeof globalThis): void {
  win.ResizeObserver = class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
  win.matchMedia = () =>
    ({ matches: false, addEventListener: () => 0, removeEventListener: () => 0 }) as never;
  win.HTMLCanvasElement.prototype.getContext = (() => null) as never;
  for (const [name, size] of LAID_OUT)
    Object.defineProperty(win.HTMLElement.prototype, name, {
      configurable: true,
      get: () => size,
    });
}

function openWindow(): Window {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const win = frame.contentWindow as Window & typeof globalThis;
  layOut(win);
  let closed = false;
  Object.defineProperty(win, 'closed', { configurable: true, get: () => closed });
  Object.assign(win, { focus: () => undefined, moveTo: () => 0, resizeTo: () => 0 });
  win.close = () => {
    closed = true;
    frame.remove();
  };
  return win;
}

function Nodes() {
  useAppKeyboardShortcuts();
  useHistoryControls();
  const nodes = useSheetStore(s => s.nodes);
  const at = {
    ...{ onDragStart: () => 0, onConnectionMouseDown: () => 0, onDelete: () => 0 },
    ...{ invalidPorts: new Set<string>(), spacePressed: false },
    ...{ hoveredPointId: null, activePortKey: null },
  };
  return nodes.map(node =>
    node.kind === 'input' ? (
      <InputNode key={node.id} {...at} nodeId={node.id} node={node} />
    ) : node.kind === 'input.list' ? (
      <ListInputNode key={node.id} {...at} nodeId={node.id} node={node} />
    ) : null
  );
}

const hexOf = (text: string) => Buffer.from(text, 'utf8').toString('hex');

function putText(source: string, text: string): void {
  const hex = hexOf(text);
  useSourceStore.getState().put(source, {
    ref: inlineRef(source, hexToBytes(hex), { mode: 'text', encoding: 'utf-8' }),
    state: 'ready',
    value: { hex },
    size: hex.length / 2,
  });
}

const sourceOf = (node: string) =>
  (useSheetStore.getState().nodes.find(n => n.id === node) as InputModel | ListModel).source;

/** The file dropped has its own name in it */
mockLoad.mockImplementation((node, name) => {
  const source = useSourceStore.getState().newId();
  putText(source, name);
  useSheetStore.getState().setSource(node, source);
});

function load(): { ids: Record<Id, string>; monitor: string; content: Content } {
  const viewport = { x: 0, y: 0, zoom: 1 };
  const empty = (id: string): DocSheet => ({
    ...{ id, displayName: id, nodes: [], edges: [], viewport, hideSpeedNotes: false, frames: [] },
  });
  useSourceStore.getState().reset();
  useSheetsStore.getState().loadAll([empty('s1')], 's1');
  const sheet = useSheetStore.getState();
  const ids = {
    input: sheet.addNode({ kind: 'input', mode: 'text' }, { x: 0, y: 0 }),
    list: sheet.addNode({ kind: 'input.list' }, { x: 0, y: 0 }),
  };
  const monitor = sheet.addNode({ kind: 'monitor.hex' }, { x: 0, y: 0 });
  const { nodes } = useSheetStore.getState();
  useSourceStore.getState().reset();
  const content = { s1: {}, s2: {} } as Content;
  const sheets = SHEETS.map(name => ({
    ...empty(name),
    nodes: nodes.map(node => {
      if (node.kind !== 'input' && node.kind !== 'input.list') return node;
      const source = `${name}-${node.id}`;
      const text = `${name} ${node.kind}`;
      putText(source, text);
      content[name][node.kind === 'input' ? 'input' : 'list'] = text;
      return { ...node, source };
    }),
  }));
  useSheetsStore.getState().loadAll(sheets, 's1');
  resetHistory();
  return { ids, monitor, content };
}

/** The document as the stores have it */
function stored(ids: Record<Id, string>): Content {
  const { activeId, held } = useSheetsStore.getState();
  const of = (name: Sheet) => {
    const nodes = name === activeId ? useSheetStore.getState().nodes : (held[name]?.nodes ?? []);
    return Object.fromEntries(
      (['input', 'list'] as const).flatMap(id => {
        const node = nodes.find(n => n.id === ids[id]) as InputModel | ListModel | undefined;
        const value = node && useSourceStore.getState().sources[node.source]?.value;
        return value ? [[id, Buffer.from((value as { hex: string }).hex, 'hex').toString()]] : [];
      })
    );
  };
  return { s1: of('s1'), s2: of('s2') };
}

/** One of `node`'s areas in each place it's drawn in */
function areas(node: string): Partial<Record<Place, HTMLTextAreaElement>> {
  const win = useSidebarWindow.getState().win?.document;
  const AREA = 'textarea[data-bm-input-text], textarea[data-bm-list-field], [data-bm-input-keys]';
  const find = (doc: Document | undefined, root: string) =>
    doc?.querySelector<HTMLElement>(root)?.querySelector<HTMLTextAreaElement>(AREA);
  const tab = `[data-monitor-sidebar-view="${node}"]`;
  const found: [Place, HTMLTextAreaElement | null | undefined][] = [
    ['node', find(document, `[data-node-canvas-node="${node}"]`)],
    ['panel', find(document, `[data-side-panel] ${tab}`)],
    ['window', find(win, tab)],
  ];
  return Object.fromEntries(found.filter(([, area]) => area));
}

/** A press where nothing takes the focus: the field typed in loses it */
function press(doc: Document): void {
  act(() => {
    fireEvent.pointerDown(doc.body);
    for (const other of [document, useSidebarWindow.getState().win?.document])
      (other?.activeElement as HTMLElement | null)?.blur();
  });
}

const settle = () => act(() => jest.advanceTimersByTimeAsync(0));

/** Gives how often a field was gone right after typing in it */
async function run(seed: number, events: number, seen: Set<string>): Promise<number> {
  let state = seed * 7919;
  const random = (n: number) => {
    state = (Math.imul(state, 48271) >>> 0) % 2147483647;
    return state % n;
  };
  const pick = <T,>(xs: readonly T[]): T => xs[random(xs.length)];
  Object.assign(windowTabs, newWindowTabs());
  let first!: ReturnType<typeof load>;
  act(() => {
    first = load();
    useBmSettings.getState().setSidebarSetting('open', false);
  });
  const { ids, monitor } = first;
  render(
    <MemoryRouter initialEntries={['/tools/bitsmixer']}>
      <NodeCanvasEngineProvider>
        <Nodes />
        <MonitorSidebar />
        <SidebarWindowHost />
      </NodeCanvasEngineProvider>
      <AppWindows />
    </MemoryRouter>
  );
  await settle();

  let content = first.content;
  let shown: Sheet = 's1';
  /** What each step undone or done again gives, with the sheet it was made on */
  const undos: { before: Content; after: Content; sheet: Sheet }[] = [];
  const redos: typeof undos = [];
  /** By a press, or with the focus left in the field: a shortcut, an agent's *show* */
  const pressOrNot = () => {
    if (random(2)) press(document);
  };
  /** The field whose typing the last step still takes in */
  let run: string | null = null;
  let left = 0;
  let typedIn: HTMLTextAreaElement | null = null;
  /** Typing that its own undo took back whole is no step */
  const endRun = () => {
    const last = undos.at(-1);
    if (run && last && JSON.stringify(last.before) === JSON.stringify(last.after)) undos.pop();
    run = null;
  };
  /** The texts each field's own undo and redo give */
  const own = new Map<HTMLTextAreaElement, Record<'now', string> & Record<Way, string[]>>();
  const step = (sheet: Sheet, id: Id, text: string | undefined) => {
    endRun();
    const after = { ...content, [sheet]: { ...content[sheet], [id]: text } };
    if (text === undefined) delete after[sheet][id];
    undos.push({ before: content, after, sheet });
    redos.length = 0;
    content = after;
  };

  for (let n = 0; n < events; n++) {
    const id = pick(['input', 'list'] as const);
    const node = ids[id];
    const there = content[shown][id] !== undefined;
    const roll = random(112);
    const where = areas(node);
    const live = (Object.keys(where) as Place[]).find(place => !where[place]?.readOnly);
    let event = 'nothing';
    let ends = true;
    let waits = false;
    const typed = (area: HTMLTextAreaElement, field: string, text: string) => {
      if (run === field) {
        content = { ...content, [shown]: { ...content[shown], [id]: text } };
        undos[undos.length - 1].after = content;
        redos.length = 0;
      } else step(shown, id, text);
      run = field;
      typedIn = area;
      waits = true;
    };
    /** The sheet's undo or redo of the step before what is typed now */
    const applied = (way: Way) => {
      endRun();
      const made = (way === 'undo' ? undos : redos).pop();
      if (!made) return;
      (way === 'undo' ? redos : undos).push(made);
      content = way === 'undo' ? made.before : made.after;
      shown = made.sheet;
    };
    if (roll >= 100 && there && live) {
      const area = where[live] as HTMLTextAreaElement;
      const way: Way = random(3) ? 'undo' : 'redo';
      const field = `${shown} ${id} ${live}`;
      const goesOn = run === field;
      if (!goesOn) press(area.ownerDocument);
      act(() => area.focus());
      const kept = own.get(area);
      const isOwn = !!kept && kept.now === area.value && kept.undo.length + kept.redo.length > 0;
      event = `${isOwn ? 'the field’s' : 'the sheet’s'} ${way} by its keys`;
      const letter = way === 'undo' ? 'z' : 'y';
      await act(async () => {
        fireEvent.keyDown(area, { key: letter, code: `Key${letter.toUpperCase()}`, ctrlKey: true });
        await Promise.resolve();
      });
      const text = isOwn ? kept[way].pop() : undefined;
      if (text !== undefined && kept) {
        kept[way === 'undo' ? 'redo' : 'undo'].push(kept.now);
        kept.now = text;
        typed(area, field, text);
      } else if (isOwn) {
        ends = !goesOn;
      } else {
        const sheet: Sheet = shown;
        applied(way);
        await settle();
        // Its field, or the one made afresh over another value, still has the focus
        const after = areas(node)[live];
        if (shown === sheet && after && !after.readOnly)
          expect(after.ownerDocument.activeElement).toBe(after);
      }
    } else if (roll < 30 && there && live) {
      // Typed at the end; now and then more than is committed at once
      const area = where[live] as HTMLTextAreaElement;
      const more = random(3) ? pick(['a', 'é', '\n', '😀', 'bc']) : 'long '.repeat(900);
      event = `type in the ${live}`;
      const field = `${shown} ${id} ${live}`;
      const goesOn = run === field;
      if (!goesOn) press(area.ownerDocument);
      await act(async () => {
        area.focus();
        fireEvent.input(area, { target: { value: area.value + more } });
        await Promise.resolve();
      });
      const was = content[shown][id] as string;
      const text = `${was}${more}`;
      const kept = own.get(area);
      const undo = kept?.now === was ? kept.undo : [];
      own.set(area, { now: text, undo: [...undo, was], redo: [] });
      typed(area, field, text);
    } else if (roll < 42 && there) {
      event = 'edit in the panel';
      act(() => editInSidebar(node));
      await settle();
      expect(areas(node).panel?.ownerDocument.activeElement).toBe(areas(node).panel);
    } else if (roll < 52 && there) {
      event = 'edit in the window';
      act(() => editInWindow(node));
      const { win, page } = useSidebarWindow.getState();
      if (!page)
        act(
          () =>
            void window.dispatchEvent(
              new MessageEvent('message', {
                data: READY,
                origin: location.origin,
                source: win as unknown as MessageEventSource,
              })
            )
        );
      await settle();
      expect(areas(node).window?.ownerDocument.activeElement).toBe(areas(node).window);
    } else if (roll < 60 && there) {
      const here = document.querySelector<HTMLElement>(
        `[data-node-canvas-node="${node}"] [data-bm-edit-here]`
      );
      if (here) {
        event = 'edit here';
        act(() => {
          fireEvent.pointerDown(here);
          here.click();
        });
        await settle();
        expect(document.activeElement).toBe(areas(node).node);
        for (const tabs of [sidebarTabs, windowTabs])
          expect(tabs.state.tabs.pinned).not.toContain(editorTab(node));
      }
    } else if (roll < 68) {
      const tabs = pick([sidebarTabs, windowTabs]);
      const { pinned, temporary } = tabs.state.tabs;
      const tab = pick([...pinned, temporary]);
      const way = pick(['activate', 'close'] as const);
      if (tab) {
        event = `${way} a tab`;
        pressOrNot();
        act(() => tabs[way](tab));
      }
    } else if (roll < 73) {
      event = 'select the monitor';
      pressOrNot();
      act(() => useSheetStore.getState().select(monitor, false));
    } else if (roll < 77) {
      event = 'the panel opened or closed';
      pressOrNot();
      act(() => {
        const { sidebar, setSidebarSetting } = useBmSettings.getState();
        setSidebarSetting('open', !sidebar.open);
      });
    } else if (roll < 80) {
      event = 'the window closed';
      act(() => sidebarWindow.close());
    } else if (roll < 84) {
      event = 'another sheet';
      pressOrNot();
      shown = shown === 's1' ? 's2' : 's1';
      act(() => useSheetsStore.getState().select(shown));
    } else if (roll < 91) {
      const way: Way = random(3) > 0 ? 'undo' : 'redo';
      event = way;
      press(document);
      act(() => void applyHistory(way));
      applied(way);
    } else if (roll < 93 && there) {
      event = 'delete';
      press(document);
      act(() => {
        useSheetStore.getState().removeNode(node);
        flushHistory();
      });
      step(shown, id, undefined);
    } else if (roll < 95 && there) {
      event = 'an agent’s edit';
      // It waits until nothing is typed (open.ts, `busy`)
      if (inputsWait()) await act(() => jest.advanceTimersByTimeAsync(600));
      const text = `agent ${n}`;
      act(() => {
        flushHistory();
        recordAgentStep(
          () => putText(sourceOf(node), text),
          () => 'Agent'
        );
      });
      step(shown, id, text);
    } else if (roll < 97 && there && id === 'input') {
      event = live === 'node' ? 'a file dropped' : 'a file dropped on a node edited elsewhere';
      press(document);
      const name = `file ${n}`;
      act(() => inputDrops.get(node)?.({ source: name, name }));
      step(shown, id, name);
    } else if (roll < 98) {
      event = 'a save';
      act(() => flushInputs());
      ends = false;
    } else {
      event = 'a while';
      await act(() => jest.advanceTimersByTimeAsync(600));
    }
    await settle();
    // A field whose text another change made forgets its steps
    for (const [area, { now }] of own)
      if (!area.isConnected || area.value !== now) own.delete(area);

    const said = `seed ${seed}, event ${n}: ${event} (${id})`;
    seen.add(event);
    if (waits) continue;
    // Gone from the field, what was typed is in the document at once, before anything asks for it
    const area = typedIn as HTMLTextAreaElement | null;
    if (area && (!area.isConnected || area.readOnly)) {
      left += 1;
      expect({ said, content: stored(ids) }).toEqual({ said, content });
    }
    typedIn = null;
    if (ends) {
      endRun();
      act(() => flushHistory());
    } else act(() => flushInputs());
    expect({ said, content: stored(ids), shown: useSheetsStore.getState().activeId }).toEqual({
      said,
      content,
      shown,
    });
    if (ends) {
      const { undo, redo } = historyStepIds();
      expect({ said, undo: undo.length, redo: redo.length }).toEqual({
        ...{ said, undo: undos.length, redo: redos.length },
      });
    }
    const isOpen = useSidebarWindow.getState().page > 0;
    for (const one of ['input', 'list'] as const) {
      const drawn = areas(ids[one]);
      const text = content[shown][one];
      const tab = editorTab(ids[one]);
      const at: Place[] = text === undefined ? [] : ['node'];
      if (useBmSettings.getState().sidebar.open && sidebarTabs.state.tabs.active === tab)
        at.push('panel');
      if (isOpen && windowTabs.state.tabs.active === tab) at.push('window');
      const typable = (Object.keys(drawn) as Place[]).filter(place => !drawn[place]?.readOnly);
      expect({ said, one, drawn: Object.keys(drawn), typable }).toEqual({
        said,
        one,
        drawn: at,
        typable: at.slice(-1),
      });
      for (const place of at)
        expect({ said, one, place, text: drawn[place]?.value }).toEqual({ said, one, place, text });
      const note = document
        .querySelector(`[data-node-canvas-node="${ids[one]}"] [data-bm-edited-in]`)
        ?.getAttribute('data-bm-edited-in');
      expect({ said, one, note }).toEqual({ said, one, note: at.slice(1).pop() });
    }
  }

  // Back to the start, a step at a time
  for (let step = undos.pop(); step; step = undos.pop()) {
    const { before } = step;
    act(() => void applyHistory('undo'));
    expect({ seed, left: undos.length, content: stored(ids) }).toEqual({
      ...{ seed, left: undos.length, content: before },
    });
  }
  expect(useHistoryStore.getState().undo).toBeUndefined();
  act(() => sidebarWindow.close());
  cleanup();
  return left;
}

it('holds over random events', async () => {
  jest.useFakeTimers();
  layOut(window);
  const open = jest.spyOn(window, 'open').mockImplementation(openWindow);
  try {
    const seen = new Set<string>();
    let left = 0;
    for (let seed = 1; seed <= 12; seed++) left += await run(seed, 60, seen);
    expect(left).toBeGreaterThan(20);
    expect([...seen].sort()).toEqual([
      'a file dropped',
      'a file dropped on a node edited elsewhere',
      'a save',
      'a while',
      'activate a tab',
      'an agent’s edit',
      'another sheet',
      'close a tab',
      'delete',
      'edit here',
      'edit in the panel',
      'edit in the window',
      'nothing',
      'redo',
      'select the monitor',
      'the field’s redo by its keys',
      'the field’s undo by its keys',
      'the panel opened or closed',
      'the sheet’s redo by its keys',
      'the sheet’s undo by its keys',
      'the window closed',
      'type in the node',
      'type in the panel',
      'type in the window',
      'undo',
    ]);
  } finally {
    open.mockRestore();
    jest.useRealTimers();
  }
}, 120_000);
