import '@i18n';
import { project } from './chain-test-utils';
import {
  collapse,
  duplicateChain,
  expand,
  renameChain,
  setCard,
  setInterfaceOrder,
  setPair,
  showOnChain,
  stopShowing,
} from './chain-actions';
import { useChainsStore } from './chains';
import {
  applyHistory,
  finishHistoryTyping,
  flushHistory,
  historyDirty,
  historySnapshot,
  historyTyping,
  markHistorySaved,
  resetHistory,
  sameHistoryContent,
  useHistoryStore,
} from './history';
import { goTo, openInstance, useOpenChain } from './open-chain';
import { useSheetStore, type NewNode } from './sheet-store';
import { allSheets, useSheetsStore } from './sheets-store';
import { useSourceStore } from './source-store';
import { insertParseJson } from '@/bitsmixer/features/sheets/bitsmixer-sheet/insert-parse';
import { useBmSettings } from './bm-settings';

const xy = { x: 0, y: 0 };
const viewport = { ...xy, zoom: 1 };
const sheet = useSheetStore.getState;
const tabs = useSheetsStore.getState;
const sources = useSourceStore.getState;
const add = (node: NewNode) => sheet().addNode(node, xy);
const edge = (from: string, to: string) => ({
  from: { node: from, port: 'out' },
  to: { node: to, port: 'in' },
});

beforeEach(() => {
  useChainsStore.getState().reset();
  sources().reset();
  tabs().loadAll(
    [{ id: 'a', displayName: 'First', nodes: [], edges: [], viewport, hideSpeedNotes: false }],
    'a'
  );
});

function state() {
  const snapshot = historySnapshot();
  return { snapshot, graphs: allSheets().map(sheet => project(sheet, snapshot.chains.versions)) };
}

function check(expected: ReturnType<typeof state>) {
  const actual = state();
  expect(sameHistoryContent(actual.snapshot, expected.snapshot)).toBe(true);
  expect(actual.graphs).toEqual(expected.graphs);
}

function roundTrip(action: () => void) {
  const before = state();
  action();
  const after = state();
  expect(sameHistoryContent(before.snapshot, after.snapshot)).toBe(false);
  expect(applyHistory('undo')).toBe(true);
  check(before);
  expect(applyHistory('redo')).toBe(true);
  check(after);
}

it('captures sheet mutations and direct writes with the same projection on restore', () => {
  const input = add({ kind: 'input' });
  const list = add({ kind: 'input.list' });
  const op = add({ kind: 'op', op: 'bits.logic.xor' });
  const hex = add({ kind: 'monitor.hex' });
  resetHistory();
  roundTrip(() => {
    add({ kind: 'file' });
  });
  roundTrip(() => sheet().moveNode(op, 15, 20));
  roundTrip(() => sheet().resizeNode(hex, 800, 900));
  roundTrip(() => sheet().setParam(op, 'key', { hex: '0a' }));
  roundTrip(() => sheet().setAdvanced(op, true));
  roundTrip(() => sheet().setBytesForm(op, 'key', 'text'));
  roundTrip(() => sheet().setInputFields(list, { itemType: 'number' }));
  roundTrip(() => sheet().setBypass([op], true));
  roundTrip(() => sheet().setBypass([op], false));
  const first = edge(input, op);
  roundTrip(() => {
    sheet().connect(first.from, first.to);
  });
  roundTrip(() => sheet().setRepeat([op], { pass: 3 }));
  const second = edge(op, hex);
  roundTrip(() => {
    sheet().connect(second.from, second.to);
  });
  roundTrip(() => {
    sheet().splitEdge(hex + '::in', { x: 50, y: 50 });
  });
  roundTrip(() => sheet().disconnect(second.to));
  roundTrip(() => sheet().removeNode(op));
  roundTrip(() => useSheetStore.setState({ hideSpeedNotes: true }));
});

it('round trips check rows, pins, view controls, reroute sockets and source values', () => {
  const checkNode = add({ kind: 'monitor.check' });
  const tree = add({ kind: 'monitor.tree' });
  const entropy = add({ kind: 'monitor.entropy' });
  const text = add({ kind: 'monitor.text' });
  const input = add({ kind: 'input' });
  const relay = add({ kind: 'reroute' });
  const op = add({ kind: 'op', op: 'bytes.order.reverse' });
  const file = add({ kind: 'file' });
  const source = (
    sheet().nodes.find(n => n.kind === 'input' && n.id === input) as { source: string }
  ).source;
  const row = {
    what: { input: 'a', prop: 'value' },
    test: 'gt',
    against: { kind: 'typed', text: '1' },
  } as const;
  resetHistory();
  let pin = '';
  roundTrip(() => {
    pin = sheet().addPin(tree, { name: 'key', path: '$.key', type: 'text' });
  });
  roundTrip(() => sheet().updatePin(tree, pin, { name: 'other' }));
  roundTrip(() => sheet().removePin(tree, pin));
  let first = '';
  let second = '';
  roundTrip(() => {
    first = sheet().addCheckRow(checkNode, row) ?? '';
  });
  roundTrip(() => {
    second = sheet().duplicateCheckRow(checkNode, first) ?? '';
  });
  roundTrip(() => sheet().updateCheckRow(checkNode, second, { name: 'other' }));
  roundTrip(() => sheet().moveCheckRow(checkNode, second, 0));
  roundTrip(() => sheet().removeCheckRow(checkNode, second));
  roundTrip(() => sheet().setEntropyView(entropy, { blockSize: 1024 }));
  roundTrip(() => sheet().setMonitorEncoding(text, 'utf-16le'));
  roundTrip(() => sheet().setNumberBase(op, 'unit', 16));
  roundTrip(() => sheet().rotateReroutes([relay]));
  roundTrip(() => sheet().setRerouteDirections(relay, { angleIn: 40 }));
  roundTrip(() => sheet().setSource(file, source));
  roundTrip(() =>
    sources().patch(source, {
      ref: { id: source, kind: 'data', kindVersion: 1, mode: 'inline', form: 'hex', value: '01' },
      value: { hex: '01' },
      size: 1,
    })
  );
  roundTrip(() => sheet().setHideSpeedNotes(true));
});

it('takes parser insertion and converter tidy-up in their original steps', () => {
  const input = add({ kind: 'input' });
  const tree = add({ kind: 'monitor.tree' });
  const decode = add({ kind: 'op', op: 'text.encoding.decode' });
  const base64 = add({ kind: 'op', op: 'encode.base64.encode' });
  const engine = {
    getNodeRect: () => null,
    getContainerRect: () => null,
    getViewport: () => viewport,
  };
  useBmSettings.getState().setSheetSetting('insertConverters', true);
  resetHistory();
  roundTrip(() => {
    expect(insertParseJson(engine, { node: input, port: 'out' }, tree)).toBeTruthy();
  });
  const wire = edge(decode, base64);
  roundTrip(() => {
    expect(sheet().connect(wire.from, wire.to)).toBe(true);
  });
  roundTrip(() => sheet().setConverterParam(wire.to, 'encoding', 'utf-16le'));
  roundTrip(() => sheet().disconnect(wire.to));
});

it('restores tab order, closed sources, and untouched array references', () => {
  const input = add({ kind: 'input' });
  flushHistory();
  let extra = '';
  roundTrip(() => {
    extra = tabs().add();
  });
  roundTrip(() => tabs().rename(extra, 'Second'));
  roundTrip(() => useSheetsStore.setState({ tabs: tabs().tabs.slice().reverse() }));
  const root = historySnapshot().sheets.a;
  roundTrip(() => {
    add({ kind: 'monitor.hex' });
  });
  expect(historySnapshot().sheets.a.nodes).toBe(root.nodes);
  expect(historySnapshot().sheets.a.edges).toBe(root.edges);
  roundTrip(() => tabs().close('a'));
  expect(applyHistory('undo')).toBe(true);
  expect(allSheets().find(s => s.id === 'a')?.nodes[0].id).toBe(input);
  expect(sheet().selected).toEqual([input]);
  expect(Object.values(sources().sources)).toHaveLength(1);
});

it('undoes a chain definition from the tab and removes the version made by the edit', () => {
  const input = add({ kind: 'input' });
  const op = add({ kind: 'op', op: 'bits.logic.xor' });
  const hex = add({ kind: 'monitor.hex' });
  for (const { from, to } of [edge(input, op), edge(op, hex)]) sheet().connect(from, to);
  flushHistory();
  roundTrip(() => {
    expect(collapse([op])).toBe(true);
  });
  const instance = sheet().nodes.find(n => n.kind === 'chain');
  if (!instance) throw new Error('The chain instance is missing');
  expect(openInstance(instance.id)).toBe(true);
  flushHistory();
  const old = useOpenChain.getState().levels[0].chain;
  const previous = state();
  sheet().setParam(op, 'key', { hex: '42' });
  const after = state();
  const changed = useOpenChain.getState().levels[0].chain;
  expect(changed.hash).not.toBe(old.hash);
  goTo(0);
  expect(applyHistory('undo')).toBe(true);
  expect(useOpenChain.getState().levels[0].chain).toEqual(old);
  expect(useChainsStore.getState().versions.some(v => v.hash === changed.hash)).toBe(false);
  check(previous);
  expect(applyHistory('redo')).toBe(true);
  check(after);
  roundTrip(() => {
    expect(showOnChain(op, 'key', 'Key')).toBe(true);
  });
  roundTrip(() => {
    expect(stopShowing(op, 'key')).toBe(true);
  });
  const port = sheet().nodes.find(node => node.kind === 'chainInput');
  if (!port) throw new Error('The chain input is missing');
  roundTrip(() => sheet().setBoundary(port.id, { name: 'Source' }));
  let added = '';
  roundTrip(() => {
    added = add({ kind: 'chainOutput' });
  });
  const outlets = sheet()
    .nodes.filter(node => node.kind === 'chainOutput')
    .map(node => node.raw.port);
  roundTrip(() => {
    expect(setInterfaceOrder('outputs', outlets.slice().reverse())).toBe(true);
  });
  expect(added).toBeTruthy();
  roundTrip(() => {
    expect(setPair({ from: 'i1', to: outlets[0] })).toBe(true);
  });
  let constant = '';
  roundTrip(() => {
    constant = add({ kind: 'input' });
  });
  const constantNode = sheet().nodes.find(
    node => node.kind === 'input' && node.id === constant
  ) as { source: string };
  roundTrip(() => {
    const id = constantNode.source;
    sources().patch(id, {
      ref: { id, kind: 'data', kindVersion: 1, mode: 'inline', form: 'hex', value: '12' },
      value: { hex: '12' },
      size: 1,
    });
  });
  goTo(0);
  flushHistory();
  const version = useChainsStore.getState().versions[0];
  roundTrip(() => {
    expect(renameChain(version, 'Renamed')).toBe(true);
  });
  roundTrip(() => {
    expect(setCard(version, { name: 'Renamed', description: 'A chain' })).toBe(true);
  });
  roundTrip(() => {
    expect(duplicateChain(useChainsStore.getState().versions[0])).toBe(true);
  });
  goTo(0);
  flushHistory();
  roundTrip(() => {
    expect(expand(instance.id)).toBe(true);
  });
});

it('groups typing by idle, blur and Enter and ignores view changes and no-ops', () => {
  jest.useFakeTimers();
  try {
    const op = add({ kind: 'op', op: 'text.encoding.encode' });
    flushHistory();
    resetHistory();
    const field = new EventTarget();
    for (const [i, value] of [...'secret'].entries()) {
      historyTyping(field);
      sheet().setParam(op, 'encoding', 'secret'.slice(0, i) + value);
      jest.advanceTimersByTime(40);
    }
    expect(useHistoryStore.getState().undo).toBeUndefined();
    jest.advanceTimersByTime(500);
    expect(applyHistory('undo')).toBe(true);
    expect(applyHistory('undo')).toBe(false);
    expect(applyHistory('redo')).toBe(true);
    for (const key of ['blur', 'Enter']) {
      historyTyping(field);
      sheet().setParam(op, 'encoding', key);
      finishHistoryTyping(field);
      jest.runAllTicks();
      expect(useHistoryStore.getState().undo?.name.action).toBe('setParam');
    }
    const last = useHistoryStore.getState().undo;
    sheet().select(op, false);
    sheet().setViewport({ x: 40, y: 50, zoom: 1.5 });
    sheet().setParam(op, 'encoding', 'Enter');
    flushHistory();
    expect(useHistoryStore.getState().undo).toBe(last);
    expect(applyHistory('undo')).toBe(true);
    expect(sheet().viewport).toEqual({ x: 40, y: 50, zoom: 1.5 });
    expect(sheet().selected).toEqual([op]);
  } finally {
    jest.useRealTimers();
  }
});

it('keeps the save point and clears the redo branch after a new edit', () => {
  const id = add({ kind: 'monitor.hex' });
  markHistorySaved(historySnapshot());
  expect(historyDirty()).toBe(false);
  sheet().moveNode(id, 20, 20);
  flushHistory();
  expect(historyDirty()).toBe(true);
  expect(applyHistory('undo')).toBe(true);
  expect(historyDirty()).toBe(false);
  expect(applyHistory('redo')).toBe(true);
  expect(historyDirty()).toBe(true);
  expect(applyHistory('undo')).toBe(true);
  sheet().moveNode(id, 30, 30);
  expect(applyHistory('redo')).toBe(false);
  expect(historyDirty()).toBe(true);
});

it('round trips the newest 200 of 500 seeded changes across tabs and a definition', () => {
  const inside = add({ kind: 'op', op: 'encode.base64.encode' });
  expect(collapse([inside])).toBe(true);
  goTo(0);
  const instance = sheet().nodes.find(n => n.kind === 'chain');
  if (!instance) throw new Error('The chain instance is missing');
  const side = tabs().add();
  const other = add({ kind: 'monitor.hex' });
  resetHistory();
  const records = [state()];
  let seed = 179;
  for (let i = 0; i < 500; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    if (seed % 3 === 0) {
      tabs().select(side);
      flushHistory();
      sheet().moveNode(other, i + 1, seed % 100);
    } else {
      tabs().select('a');
      if (seed % 3 === 1) {
        goTo(0);
        flushHistory();
        sheet().moveNode(instance.id, i + 1, seed % 100);
      } else {
        if (!useOpenChain.getState().levels.length) expect(openInstance(instance.id)).toBe(true);
        flushHistory();
        sheet().moveNode(inside, i + 1, seed % 100);
      }
    }
    records.push(state());
  }
  for (let i = 499; i >= 300; i--) {
    expect(applyHistory('undo')).toBe(true);
    check(records[i]);
  }
  expect(applyHistory('undo')).toBe(false);
  for (let i = 301; i <= 500; i++) {
    expect(applyHistory('redo')).toBe(true);
    check(records[i]);
  }
  expect(applyHistory('redo')).toBe(false);
});
