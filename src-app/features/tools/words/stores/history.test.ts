/** What each change of a document is to Words' undo: its step, its name, its sheet and its nodes */
import '@i18n';
import { serializeDocument, type CalculatorSheetV2 } from '@shared/format/words';
import { useBitsStore } from './bits-store';
import { useCalculatorStore } from './calculator-store';
import { useDocumentStore } from './document-store';
import {
  applyHistory,
  flushHistory,
  historyActionLabel,
  historySnapshot,
  holdHistory,
  onHistoryRestore,
  useHistoryStore,
} from './history';
import { ACTIONS, loadHistorySheets, type ActionRow } from './history-test-utils';
import './persistence';
import {
  addSheet,
  closeDocument,
  markSaved,
  newDocument,
  openDocument,
  removeSheet,
  setActiveSheet,
  setNumberResolution,
} from './sheet-actions';
import { useViewStateStore } from './view-state-store';

const FILE = { name: 'Steps.words.bineye', path: 'C:\\Steps.words.bineye' };
const doc = () => useDocumentStore.getState();
const view = () => useViewStateStore.getState();
const steps = () => useHistoryStore.getState();
const text = () => serializeDocument(doc().getDocument());
const tick = () => new Promise<void>(resolve => queueMicrotask(() => queueMicrotask(resolve)));
const calculator = (id = 'ca') => doc().sheets[id] as CalculatorSheetV2;
/** The undo's name, as its button says it */
const undoName = () => {
  flushHistory();
  const { undo } = steps();
  return undo && historyActionLabel(undo.name);
};

beforeEach(() => {
  loadHistorySheets();
  openDocument(doc().getDocument(), FILE);
  setActiveSheet('ca');
  flushHistory();
});

describe('every action of the document store', () => {
  const actions = Object.entries(useDocumentStore.getState())
    .filter(([, value]) => typeof value === 'function')
    .map(([name]) => name);

  it('has a row', () => {
    expect(Object.keys(ACTIONS).sort()).toEqual(actions.sort());
  });

  it.each(
    Object.entries(ACTIONS).flatMap(([name, row]) => (row ? [[name, row as ActionRow]] : []))
  )('%s is one step, undone and redone to the same document', async (_name, row) => {
    const before = text();
    const id = row.on === 'number' ? 'nb' : 'ca';
    row.change(id, 1);
    const after = text();
    expect(after === before).toBe(false);
    await tick();
    expect(undoName()).toMatch(/^[A-Z]/);

    expect(applyHistory('undo')).toBe(true);
    expect(text()).toBe(before);
    expect(steps().undo).toBeUndefined();
    expect(view().isUnsaved).toBe(false);

    expect(applyHistory('redo')).toBe(true);
    expect(text()).toBe(after);
    expect(steps().redo).toBeUndefined();
    expect(view().isUnsaved).toBe(true);
  });

  it('a pan and a zoom are no step, and an undo leaves them', () => {
    doc().moveNode('ca', 'add', 1, 1);
    flushHistory();
    doc().setViewport('ca', 2, { x: 40, y: 50 });
    flushHistory();
    expect(undoName()).toBe('Move ADD');
    applyHistory('undo');
    expect(calculator()).toMatchObject({ zoom: 2, pan: { x: 40, y: 50 } });
  });

  it('a change back to what was is no step, and leaves the file saved', () => {
    const release = holdHistory();
    doc().moveNode('ca', 'add', 1, 1);
    expect(view().isUnsaved).toBe(true);
    doc().moveNode('ca', 'add', 300, 0);
    release();
    expect(steps().undo).toBeUndefined();
    expect(view().isUnsaved).toBe(false);
  });
});

it('undoing a link gives the Number its name back', () => {
  doc().setNodeName('ca', 'value', 'Key');
  flushHistory();
  const named = text();
  doc().linkNumberNode('ca', 'value', 'nb');
  flushHistory();
  expect(text()).not.toContain('"Key"');
  applyHistory('undo');
  expect(text()).toBe(named);
  expect(named).toContain('"Key"');
});

describe('a step’s name', () => {
  it.each<[string, () => void]>([
    ['Move ADD', () => doc().moveNode('ca', 'add', 9, 9)],
    ['Delete ADD', () => doc().removeNode('ca', 'add')],
    ['Edit Number', () => doc().setNumberNodeValue('ca', 'value', { int: 9n })],
    ['Rename Key', () => doc().setNodeName('ca', 'value', 'Key')],
    ['Link "Number B"', () => doc().linkNumberNode('ca', 'value', 'nb')],
    [
      'Unlink Number',
      () => doc().unlinkNumberNode('ca', 'link', { int: 1n, intResolution: 8, signMap: {} }),
    ],
    ['Turn Reroute', () => doc().turnReroutes('ca', ['dot'])],
    ['Toggle Switch', () => doc().setSwitchNodeOn('ca', 'switch', true)],
    ['Change inputs of ADD', () => doc().setInputCount('ca', 'add', 3)],
    ['Disconnect', () => doc().disconnectPort('ca', { node: 'link', port: 'output' })],
    [
      'Connect',
      () =>
        doc().connect('ca', { node: 'switch', port: 'output' }, { node: 'shift', port: 'input-a' }),
    ],
    ['Change resolution of Number A', () => doc().setNumberResolution('na', 16)],
    ['Edit Number A', () => doc().setNumberValue('na', 1n)],
    ['Change sign in Number A', () => doc().toggleNumberSign('na', 8, 0)],
    ['Rename First', () => doc().renameSheet('na', 'First')],
    ['Reorder sheets', () => doc().moveSheet('na', 2)],
    ['Close Number A', () => removeSheet('na')],
    ['Add Number C', () => void addSheet('number')],
  ])('%s', (name, change) => {
    change();
    expect(undoName()).toBe(name);
  });
});

describe('where a step happened', () => {
  it('is the sheet shown, not the one changed: a Number Link edited on a calculator', () => {
    doc().setNumberValue('na', 7n);
    flushHistory();
    setActiveSheet('na');
    const shown: (readonly string[])[] = [];
    const off = onHistoryRestore(ids => shown.push(ids));
    applyHistory('undo');
    off();
    expect(view().activeSheetId).toBe('ca');
    // The link that shows the value is what there is to see
    expect(shown).toEqual([['link']]);
  });

  it('is gone back to from another sheet, and forward again', () => {
    doc().moveNode('ca', 'add', 1, 1);
    flushHistory();
    setActiveSheet('cb');
    doc().moveNode('cb', 'add', 2, 2);
    flushHistory();
    applyHistory('undo');
    expect(view().activeSheetId).toBe('cb');
    applyHistory('undo');
    expect(view().activeSheetId).toBe('ca');
    applyHistory('redo');
    expect(view().activeSheetId).toBe('ca');
    applyHistory('redo');
    expect(view().activeSheetId).toBe('cb');
  });

  it('keeps the sheet on the screen as it is: the nodes’ order, the number view', () => {
    const { bringNodeToFront } = useCalculatorStore.getState();
    doc().removeNode('ca', 'words');
    flushHistory();
    bringNodeToFront('value');
    applyHistory('undo');
    expect(useCalculatorStore.getState().nodeZIndexStack.slice(-2)).toEqual(['value', 'words']);

    setActiveSheet('na');
    doc().setNumberValue('na', 1n);
    flushHistory();
    const { shown } = useBitsStore.getState();
    applyHistory('undo');
    expect(useBitsStore.getState().shown).toBe(shown);
  });
});

describe('a closed sheet', () => {
  it('comes back in its place with its nodes and view, and its Number Links read it again', () => {
    setActiveSheet('na');
    view().setFocusedBlock('na', { type: 'integer', bits: 8, index: 3 });
    view().setVerticalScroll('na', 320);
    const before = text();
    const seen = view().sheets.na;
    removeSheet('na');
    flushHistory();
    applyHistory('undo');
    expect(text()).toBe(before);
    expect(view().sheets.na).toEqual(seen);
    expect(view().activeSheetId).toBe('na');
  });

  it('comes back as it was last seen, also when that was after the step', () => {
    doc().setViewport('ca', 1.5, { x: 1, y: 2 });
    removeSheet('ca');
    flushHistory();
    applyHistory('undo');
    expect(calculator()).toMatchObject({ zoom: 1.5, pan: { x: 1, y: 2 } });
    doc().setViewport('ca', 2, { x: 3, y: 4 });
    applyHistory('redo');
    applyHistory('undo');
    expect(calculator()).toMatchObject({ zoom: 2, pan: { x: 3, y: 4 } });
  });
});

describe('what was open closes with what it was for', () => {
  it('a node’s menu and a port’s hover', () => {
    const store = () => useCalculatorStore.getState();
    useDocumentStore.getState().addNode('ca', { id: 'new', type: 'switch', on: false, x: 0, y: 0 });
    flushHistory();
    const open = (id: string) => {
      const node = calculator().nodes.find(n => n.id === id);
      store().showMoreMenu(document.createElement('button'), node as never);
      store().setHoveredPointId(`${id}::output`);
    };
    open('new');
    applyHistory('undo');
    expect(store().moreMenu.node).toBeNull();
    expect(store().hoveredPointId).toBeNull();

    open('value');
    applyHistory('redo');
    expect(store().moreMenu.node).toMatchObject({ id: 'value' });
    expect(store().hoveredPointId).toBe('value::output');
  });

  it('the focus of a word its sheet no longer has, and of no other', () => {
    setActiveSheet('na');
    setNumberResolution('na', 128);
    flushHistory();
    view().setFocusedBlock('na', { type: 'integer', bits: 64, index: 1 });
    applyHistory('undo');
    expect(view().sheets.na.focusedBlock).toBeNull();

    view().setFocusedBlock('na', { type: 'integer', bits: 8, index: 1 });
    applyHistory('redo');
    expect(view().sheets.na.focusedBlock).toMatchObject({ bits: 8, index: 1 });
  });
});

describe('the unsaved mark', () => {
  it('follows the steps around a save, which keeps them', () => {
    doc().moveNode('ca', 'add', 1, 1);
    flushHistory();
    markSaved(FILE);
    doc().moveNode('ca', 'add', 2, 2);
    flushHistory();
    const marks = (['undo', 'undo', 'redo', 'redo'] as const).map(direction => {
      applyHistory(direction);
      return view().isUnsaved;
    });
    expect(marks).toEqual([false, true, false, true]);
  });

  it('stays for an edit made while the file was written', () => {
    doc().moveNode('ca', 'add', 1, 1);
    const content = historySnapshot();
    doc().moveNode('ca', 'add', 2, 2);
    markSaved(FILE, content);
    expect(view().isUnsaved).toBe(true);
    flushHistory();
    applyHistory('undo');
    expect(view().isUnsaved).toBe(false);
  });

  it('a new document has none until a change, and none again once it’s undone', () => {
    newDocument();
    flushHistory();
    expect(steps().undo).toBeUndefined();
    expect(view().isUnsaved).toBe(false);
    doc().renameSheet(doc().sheetOrder[0], 'New');
    flushHistory();
    expect(view().isUnsaved).toBe(true);
    applyHistory('undo');
    expect(view().isUnsaved).toBe(false);
    applyHistory('redo');
    markSaved(FILE);
    expect(view().isUnsaved).toBe(false);
  });
});

it('opening, closing and making a document empty the history', () => {
  for (const leave of [
    () => openDocument(doc().getDocument(), FILE),
    () => closeDocument(),
    () => newDocument(),
  ]) {
    loadHistorySheets();
    openDocument(doc().getDocument(), FILE);
    doc().moveNode('ca', 'add', 1, 1);
    flushHistory();
    doc().moveNode('ca', 'add', 2, 2);
    flushHistory();
    applyHistory('undo');
    leave();
    flushHistory();
    expect(steps()).toMatchObject({ undo: undefined, redo: undefined });
  }
});

describe('the selection', () => {
  const store = () => useCalculatorStore.getState();
  const selected = () => [...store().selected].sort();
  const ids = () => calculator().nodes.map(node => node.id);

  it('several nodes deleted are one step, their wires with them, undone and redone at once', () => {
    const before = text();
    const wires = calculator().edges.length;
    store().select('value', false);
    store().select('add', true);
    store().select('dot', true);
    store().removeNodes(store().selected);
    const after = text();
    expect(undoName()).toBe('Delete');
    expect(ids()).not.toEqual(expect.arrayContaining(['value']));
    expect(calculator().edges.length).toBeLessThan(wires);
    const left = new Set(ids());
    expect(calculator().edges.every(e => left.has(e.from.node) && left.has(e.to.node))).toBe(true);
    expect(selected()).toEqual([]);

    applyHistory('undo');
    expect(text()).toBe(before);
    expect(steps().undo).toBeUndefined();
    expect(selected()).toEqual(['add', 'dot', 'value']);
    applyHistory('redo');
    expect(selected()).toEqual([]);
    expect(text()).toBe(after);
    expect(steps().redo).toBeUndefined();
  });

  it('a Reroute deleted with others carries its wire through to what is left', () => {
    doc().addNode('ca', { id: 'dot2', type: 'reroute', angleIn: 180, angleOut: 0, x: 9, y: 9 });
    doc().addNode('ca', { id: 'sum', type: 'operation', operation: 'add', x: 20, y: 9 });
    doc().connect('ca', { node: 'value', port: 'output' }, { node: 'dot2', port: 'in' });
    doc().connect('ca', { node: 'dot2', port: 'out' }, { node: 'sum', port: 'input-b' });
    store().removeNodes(['dot2', 'add']);
    expect(calculator().edges.find(e => e.to.node === 'sum')).toMatchObject({
      from: { node: 'value', port: 'output' },
      to: { node: 'sum', port: 'input-b' },
    });
  });

  it('is no edit: no step, no unsaved mark', () => {
    store().select('add', false);
    store().select('dot', true);
    store().clearSelection();
    expect(undoName()).toBeUndefined();
    expect(view().isUnsaved).toBe(false);
  });

  it('several Reroutes turn in one step', () => {
    doc().addNode('ca', { id: 'dot2', type: 'reroute', angleIn: 180, angleOut: 0, x: 9, y: 9 });
    flushHistory();
    const before = text();
    store().turnReroutes(['dot', 'dot2']);
    expect(undoName()).toBe('Turn');
    const angles = calculator().nodes.flatMap(node => ('angleIn' in node ? [node.angleIn] : []));
    expect(angles).toEqual([270, 270]);
    applyHistory('undo');
    expect(text()).toBe(before);
  });

  it('a new Reroute in a wire is selected, as the shortcut and the menu are for it', () => {
    store().splitEdge(calculator().edges[0].to, { x: 5, y: 5 });
    expect(selected()).toEqual([calculator().nodes.at(-1)?.id]);
  });

  it('loses a node that goes, and all of it with another sheet or another document', () => {
    store().select('add', false);
    store().select('dot', true);
    doc().removeNode('ca', 'add');
    expect(selected()).toEqual(['dot']);
    // The calculator stays the store's behind a bits sheet, also when that one is closed
    setActiveSheet('na');
    expect(selected()).toEqual([]);
    setActiveSheet('ca');
    expect(selected()).toEqual([]);
    store().select('dot', false);
    setActiveSheet('cb');
    expect(selected()).toEqual([]);
    setActiveSheet('ca');
    store().select('dot', false);
    openDocument(doc().getDocument(), FILE);
    expect(selected()).toEqual([]);
  });

  it('is the nodes of the step undone', () => {
    doc().moveNode('ca', 'add', 1, 1);
    flushHistory();
    store().select('dot', false);
    applyHistory('undo');
    expect(selected()).toEqual(['add']);
  });

  it('is not the nodes whose wires alone the step changed, though the sheet shows them', () => {
    const shown: string[][] = [];
    const stop = onHistoryRestore(ids => shown.push([...ids].sort()));
    const wire = calculator().edges[0];
    const ends = [wire.from.node, wire.to.node].sort();
    doc().disconnectReceiver('ca', wire.to);
    flushHistory();
    for (const direction of ['undo', 'redo'] as const) {
      store().select('shift', false);
      applyHistory(direction);
      expect(selected()).toEqual([]);
    }
    expect(shown).toEqual([ends, ends]);
    applyHistory('undo');
    store().removeNodes([wire.from.node]);
    flushHistory();
    applyHistory('undo');
    expect(selected()).toEqual([wire.from.node]);
    applyHistory('redo');
    expect(selected()).toEqual([]);
    stop();
  });

  it('is the number whose own sheet a step changed, once', () => {
    doc().setNumberValue('na', 9n);
    flushHistory();
    applyHistory('undo');
    expect(store().selected).toEqual(['link']);
  });
});
