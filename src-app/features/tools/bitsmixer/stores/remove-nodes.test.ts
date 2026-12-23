/** Several nodes deleted at once, as one step of the history */
import '@i18n';
import type { NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import { applyHistory, flushHistory, historyActionLabel, useHistoryStore } from './history';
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
  useSheetsStore
    .getState()
    .loadAll(
      [{ id: 'a', displayName: 'First', nodes: [], edges: [], viewport, hideSpeedNotes: false }],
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
  expect(sheet().selected).toEqual(expect.arrayContaining([input, op]));
  applyHistory('redo');
  expect([ids(), wires(), sources()]).toEqual([[dot, view], [], []]);
  expect(useHistoryStore.getState().redo).toBeUndefined();
});

it('a Reroute among them is only a bend: the wire goes on to the node that stays', () => {
  const { input, dot, op, view } = chain();
  sheet().removeNodes([dot, view]);
  expect([ids(), wires()]).toEqual([[input, op], [`${input}>${op}`]]);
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
