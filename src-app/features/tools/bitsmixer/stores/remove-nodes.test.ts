/** Several nodes deleted at once, as one step of the history */
import '@i18n';
import type { NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import {
  applyHistory,
  flushHistory,
  historyActionLabel,
  onHistoryRestore,
  useHistoryStore,
} from './history';
import { newChain } from './open-chain';
import { setEditGuard, useSheetStore } from './sheet-store';
import { useSheetsStore } from './sheets-store';
import { useSourceStore } from './source-store';

const sheet = useSheetStore.getState;
const sources = () => Object.keys(useSourceStore.getState().sources);
const add = (node: NewNode) => sheet().addNode(node, { x: 0, y: 0 });
const connect = (from: string, to: string) =>
  sheet().connect({ node: from, port: 'out' }, { node: to, port: 'in' });
const sourceOf = (id: string) =>
  (sheet().nodes.find(node => node.id === id) as { source: string }).source;
const ids = () => sheet().nodes.map(node => node.id);
const wires = () => sheet().edges.map(({ from, to }) => `${from.node}>${to.node}`);

beforeEach(() => {
  useSourceStore.getState().reset();
  const viewport = { x: 0, y: 0, zoom: 1 };
  useSheetsStore.getState().loadAll(
    [
      {
        id: 'a',
        displayName: 'First',
        nodes: [],
        edges: [],
        viewport,
        hideSpeedNotes: false,
        frames: [],
      },
    ],
    'a'
  );
});

function chain() {
  const input = add({ kind: 'input' });
  const dot = add({ kind: 'reroute' });
  const op = add({ kind: 'op', op: 'encode.base64.encode' });
  const view = add({ kind: 'monitor.text' });
  connect(input, dot);
  connect(dot, op);
  connect(op, view);
  flushHistory();
  return { input, dot, op, view };
}

it('takes the nodes, the wires between them and those to others; one undo, one redo', () => {
  const { input, dot, op, view } = chain();
  const before = { ids: ids(), wires: wires(), sources: sources() };
  expect(before.wires).toHaveLength(3);
  const step = useHistoryStore.getState().undo?.id;
  sheet().select(input, false);
  sheet().select(op, true);
  sheet().removeNodes(sheet().selected);
  flushHistory();
  expect([ids(), wires(), sources(), sheet().selected]).toEqual([[dot, view], [], [], []]);
  const { undo } = useHistoryStore.getState();
  expect(undo && historyActionLabel(undo.name)).toBe('Delete');

  applyHistory('undo');
  expect({ ids: ids(), wires: wires(), sources: sources() }).toEqual(before);
  expect(useHistoryStore.getState().undo?.id).toBe(step);
  expect(sheet().selected).toEqual([input, op]);
  applyHistory('redo');
  expect(sheet().selected).toEqual([]);
  expect([ids(), wires(), sources()]).toEqual([[dot, view], [], []]);
  expect(useHistoryStore.getState().redo).toBeUndefined();
});

it('a Reroute among them is only a bend: the wire goes on to the node that stays', () => {
  const { input, dot, op, view } = chain();
  sheet().removeNodes([dot, view]);
  expect([ids(), wires()]).toEqual([[input, op], [`${input}>${op}`]]);
});

it('an undo or a redo of a wire selects neither end, and still shows both', () => {
  const { op, view } = chain();
  const shown: string[][] = [];
  const stop = onHistoryRestore(ids => shown.push([...ids]));
  sheet().disconnect({ node: view, port: 'in' });
  flushHistory();
  for (const direction of ['undo', 'redo'] as const) {
    sheet().select(op, false);
    applyHistory(direction);
    expect(sheet().selected).toEqual([]);
  }
  expect(shown).toEqual([
    [op, view],
    [op, view],
  ]);
  stop();
});

it('a Check whose inputs follow its wires is not selected with them, but by its own edit', () => {
  const input = add({ kind: 'input' });
  const check = add({ kind: 'monitor.check' });
  flushHistory();
  const inputs = () => sheet().nodes.find(node => node.id === check);
  const without = inputs();
  sheet().connect({ node: input, port: 'out' }, { node: check, port: 'a' });
  flushHistory();
  expect(inputs()).not.toEqual(without);
  applyHistory('undo');
  expect(sheet().selected).toEqual([]);
  applyHistory('redo');
  expect(sheet().selected).toEqual([]);
  sheet().removeNodes([input]);
  flushHistory();
  applyHistory('undo');
  expect(sheet().selected).toEqual([input]);
  sheet().moveNode(check, 50, 50);
  flushHistory();
  applyHistory('undo');
  expect(sheet().selected).toEqual([check]);
});

it('an undo of a new chain or of a closed sheet selects none of the sheet it shows again', () => {
  const { input, dot, op, view } = chain();
  newChain();
  flushHistory();
  applyHistory('undo');
  expect(ids()).toEqual([input, dot, op, view]);
  expect(sheet().selected).toEqual([]);

  const first = useSheetsStore.getState().activeId;
  useSheetsStore.getState().add();
  flushHistory();
  useSheetsStore.getState().close(first);
  flushHistory();
  applyHistory('undo');
  expect(ids()).toEqual([input, dot, op, view]);
  expect(sheet().selected).toEqual([]);
});

it('a source goes with the last of the nodes that read it', () => {
  const one = add({ kind: 'input' });
  const two = add({ kind: 'input' });
  sheet().setSource(two, sourceOf(one));
  const shared = sourceOf(one);
  expect(sources()).toEqual([shared]);
  flushHistory();
  sheet().removeNodes([one]);
  expect(sources()).toEqual([shared]);
  flushHistory();
  applyHistory('undo');
  sheet().removeNodes([one, two]);
  expect(sources()).toEqual([]);
  flushHistory();
  applyHistory('undo');
  expect(sources()).toEqual([shared]);
  expect([sourceOf(one), sourceOf(two)]).toEqual([shared, shared]);
});

it('a sheet that takes no edits refuses them all, once', () => {
  const { input, op } = chain();
  const before = sheet().nodes;
  sheet().select(input, false);
  const guard = jest.fn(() => false);
  setEditGuard(guard);
  sheet().removeNodes([input, op]);
  setEditGuard(() => true);
  expect(guard).toHaveBeenCalledTimes(1);
  expect(sheet().nodes).toBe(before);
  expect(sheet().selected).toEqual([input]);
});
