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
  applyHistoryStep,
  finishHistoryTyping,
  flushHistory,
  HISTORY_BYTES,
  historyActionLabel,
  historyDirty,
  historyOnlyBytes,
  historySnapshot,
  historyStanding,
  historyTyping,
  historyTypingTarget,
  markHistorySaved,
  onHistoryChange,
  recordRestoreStep,
  resetHistory,
  loadKeepingSavedSteps,
  sameHistoryContent,
  setHistoryByteLimit,
  useHistoryStore,
} from './history';
import { installHistoryGestureGuards } from '@/bitsmixer/features/document/history-controls';
import { goTo, openInstance, useOpenChain } from './open-chain';
import { useSheetStore } from './sheet-store';
import { type NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import { allSheets, useSheetsStore } from './sheets-store';
import { useSourceStore } from './source-store';
import {
  insertParseJson,
  showPixels,
} from '@/bitsmixer/features/sheets/bitsmixer-sheet/insert-parse';
import { useBmSettings } from './bm-settings';
import { promotedParams } from '@shared/tools/bitsmixer/chain-texts';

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

it('restores a stored seed and time together and leaves a wired time alone', () => {
  const uuid = add({ kind: 'op', op: 'generate.uuid.make' });
  const now = add({ kind: 'op', op: 'date.clock.now' });
  const target = { node: uuid, port: 'time' };
  const time = '2024-12-01T04:05:06.789Z';
  const params = () => sheet().nodes.find(n => n.id === uuid && n.kind === 'op');
  expect(params()).toMatchObject({ params: { name: { hex: '' } } });
  sheet().setParam(uuid, 'version', 'v7');
  resetHistory();
  roundTrip(() => sheet().fillParams(uuid, 'seed', { seed: '01'.repeat(16), time }));
  expect(params()).toMatchObject({ params: { time, seed: '01'.repeat(16) } });

  sheet().connect({ node: now, port: 'out' }, target);
  roundTrip(() =>
    sheet().fillParams(uuid, 'seed', { seed: '02'.repeat(16), time: '2024-12-01T05:06:07.890Z' })
  );
  expect(params()).toMatchObject({ params: { time, seed: '02'.repeat(16) } });
});

it.each([
  ['date.clock.now', ['time']],
  ['generate.uuid.make', ['seed', 'time']],
  ['generate.uuid.make', ['seed']],
] as const)('fills the promoted fields on %s with %j in one edit', (opId, fields) => {
  const op = add({ kind: 'op', op: opId });
  if (opId === 'generate.uuid.make') sheet().setParam(op, 'version', 'v7');
  const monitor = add({ kind: 'monitor.text' });
  const { from, to } = edge(op, monitor);
  sheet().connect(from, to);
  expect(collapse([op])).toBe(true);
  for (const field of fields) expect(showOnChain(op, field, `Promoted ${field}`)).toBe(true);
  goTo(0);
  const instance = sheet().nodes.find(n => n.kind === 'chain');
  if (!instance) throw new Error('The chain instance is missing');
  const promoted = promotedParams(instance.definition);
  const [primary, time] = promoted;
  expect(primary.param.actionFills ?? {}).toEqual(time ? { [time.id]: 'now' } : {});
  const instant = '2024-12-01T04:05:06.789Z';
  const values = {
    [primary.id]: primary.param.action === 'now' ? instant : '01'.repeat(16),
    ...(time ? { [time.id]: instant } : {}),
  };
  resetHistory();
  roundTrip(() => sheet().fillParams(instance.id, primary.id, values));
  expect(sheet().nodes.find(n => n.id === instance.id)).toMatchObject({ params: values });
});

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

it('puts Decode image before an Image view of a file in one step, or uses the one there is', () => {
  const engine = {
    getNodeRect: () => null,
    getContainerRect: () => null,
    getViewport: () => viewport,
  };
  const file = add({ kind: 'input' });
  const [view, second, other] = Array.from({ length: 3 }, () => add({ kind: 'monitor.image' }));
  for (const id of [view, second]) sheet().connect(edge(file, id).from, edge(file, id).to);
  resetHistory();
  let made: string | null = null;
  roundTrip(() => {
    made = showPixels(engine, view);
  });
  const into = (id: string) => sheet().edges.find(e => e.to.node === id)?.from;
  const decoders = () => sheet().nodes.filter(n => n.kind === 'op' && n.op === 'image.file.decode');
  expect(into(view)).toEqual({ node: made, port: 'image' });
  expect(into(made ?? '')).toEqual({ node: file, port: 'out' });
  expect(decoders()).toHaveLength(1);

  // The same file's second view, through a Reroute: the Decode image there is
  const dot = add({ kind: 'reroute' });
  sheet().connect(edge(file, dot).from, edge(file, dot).to);
  sheet().connect(edge(dot, second).from, edge(dot, second).to);
  flushHistory();
  roundTrip(() => expect(showPixels(engine, second)).toBe(made));
  expect(into(second)).toEqual({ node: made, port: 'image' });
  expect(decoders()).toHaveLength(1);
  expect(showPixels(engine, other)).toBeNull();
});

it('restores tab order, closed sources, and untouched array references', () => {
  const input = add({ kind: 'input' });
  flushHistory();
  let extra = '';
  roundTrip(() => {
    extra = tabs().add();
  });
  roundTrip(() => tabs().rename(extra, 'Second'));
  roundTrip(() => tabs().move(extra, 0));
  const { name } = useHistoryStore.getState().undo ?? {};
  expect(name && historyActionLabel(name)).toBe('Reorder sheets');
  const root = historySnapshot().sheets.a;
  roundTrip(() => {
    add({ kind: 'monitor.hex' });
  });
  expect(historySnapshot().sheets.a.nodes).toBe(root.nodes);
  expect(historySnapshot().sheets.a.edges).toBe(root.edges);
  roundTrip(() => tabs().close('a'));
  expect(applyHistory('undo')).toBe(true);
  expect(allSheets().find(s => s.id === 'a')?.nodes[0].id).toBe(input);
  expect(sheet().selected).toEqual([]);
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
    const opened = useHistoryStore.getState().undo;
    expect(opened).toBeDefined();
    jest.advanceTimersByTime(500);
    expect(useHistoryStore.getState().undo).toBe(opened);
    expect(opened?.nodes).toEqual([op]);
    expect(applyHistory('undo')).toBe(true);
    expect(applyHistory('undo')).toBe(false);
    expect(applyHistory('redo')).toBe(true);
    for (const key of ['blur', 'Enter']) {
      historyTyping(field);
      sheet().setParam(op, 'encoding', key);
      finishHistoryTyping(field);
      jest.runAllTicks();
      expect(useHistoryStore.getState().undo?.name.action).toBe('edit');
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

it('round trips the newest 200 of 500 seeded changes across tabs, their order and a definition', () => {
  const inside = add({ kind: 'op', op: 'encode.base64.encode' });
  expect(collapse([inside])).toBe(true);
  goTo(0);
  const instance = sheet().nodes.find(n => n.kind === 'chain');
  if (!instance) throw new Error('The chain instance is missing');
  const side = tabs().add();
  const other = add({ kind: 'monitor.hex' });
  resetHistory();
  const records = [state()];
  let seed = 24301;
  for (let i = 0; i < 500; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    if (seed % 7 === 0) {
      flushHistory();
      tabs().move(side, tabs().tabs[0].id === side ? 1 : 0);
      flushHistory();
    } else if (seed % 3 === 0) {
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

describe('what the host is told and can ask for', () => {
  const field = () => document.createElement('input');

  it('opens a typing step with the first key and keeps its number when the field commits', () => {
    jest.useFakeTimers();
    try {
      const op = add({ kind: 'op', op: 'text.encoding.encode' });
      flushHistory();
      resetHistory();
      const seen: number[] = [];
      const off = onHistoryChange(step => step && seen.push(step.id));
      const target = field();
      historyTyping(target);
      expect(seen).toHaveLength(1);
      sheet().setParam(op, 'encoding', 's');
      historyTyping(target);
      sheet().setParam(op, 'encoding', 'se');
      jest.advanceTimersByTime(500);
      expect(seen).toHaveLength(1);
      expect(useHistoryStore.getState().undo?.id).toBe(seen[0]);
      expect(applyHistoryStep('undo', seen[0])).toBe('applied');
      off();
    } finally {
      jest.useRealTimers();
    }
  });

  it('answers a request for typing that changed nothing without a step', () => {
    jest.useFakeTimers();
    try {
      const op = add({ kind: 'op', op: 'text.encoding.encode' });
      flushHistory();
      resetHistory();
      const first = sheet().nodes.find(n => n.id === op) as unknown as {
        params: { encoding: string };
      };
      const original = first.params.encoding;
      const target = field();
      historyTyping(target);
      const opened = useHistoryStore.getState().undo?.id as number;
      sheet().setParam(op, 'encoding', 'x');
      sheet().setParam(op, 'encoding', original);
      jest.advanceTimersByTime(500);
      expect(useHistoryStore.getState().undo).toBeUndefined();
      expect(applyHistoryStep('undo', opened)).toBe('skipped');
      expect(applyHistoryStep('redo', opened)).toBe('skipped');
      expect(applyHistoryStep('undo', opened + 1)).toBe('missing');
    } finally {
      jest.useRealTimers();
    }
  });

  it('refuses a request for another step than the top one, and a request with nothing to do', () => {
    const id = add({ kind: 'monitor.hex' });
    flushHistory();
    resetHistory();
    sheet().moveNode(id, 10, 10);
    flushHistory();
    sheet().moveNode(id, 20, 20);
    flushHistory();
    const top = useHistoryStore.getState().undo?.id as number;
    expect(applyHistoryStep('undo', top - 1)).toBe('mismatch');
    expect(applyHistoryStep('undo', top)).toBe('applied');
    expect(applyHistoryStep('redo', top)).toBe('applied');
    expect(applyHistoryStep('redo', top)).toBe('missing');
  });

  it('ends the typing before an action that is not typing', () => {
    jest.useFakeTimers();
    const off = installHistoryGestureGuards();
    try {
      const op = add({ kind: 'op', op: 'text.encoding.encode' });
      const other = add({ kind: 'monitor.hex' });
      flushHistory();
      resetHistory();
      const target = field();
      document.body.append(target);
      historyTyping(target);
      sheet().setParam(op, 'encoding', 'typed');
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'g', ctrlKey: true, bubbles: true })
      );
      expect(historyTypingTarget()).toBeUndefined();
      sheet().moveNode(other, 99, 99);
      jest.advanceTimersByTime(500);
      flushHistory();
      expect(useHistoryStore.getState().undo?.name.action).toBe('moveNode');
      expect(applyHistory('undo')).toBe(true);
      expect(useHistoryStore.getState().undo?.nodes).toEqual([op]);
      target.remove();
    } finally {
      off();
      jest.useRealTimers();
    }
  });

  it('ends the typing at a press elsewhere but not at a text-editing chord', () => {
    const off = installHistoryGestureGuards();
    try {
      const op = add({ kind: 'op', op: 'text.encoding.encode' });
      flushHistory();
      resetHistory();
      const target = field();
      const elsewhere = document.createElement('button');
      document.body.append(target, elsewhere);
      historyTyping(target);
      sheet().setParam(op, 'encoding', 'typed');
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true })
      );
      expect(historyTypingTarget()).toBe(target);
      elsewhere.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      expect(historyTypingTarget()).toBeUndefined();
      target.remove();
      elsewhere.remove();
    } finally {
      off();
    }
  });
});

describe('steps made inside a read-only definition', () => {
  it('leave the older steps undoable', () => {
    const moved = add({ kind: 'monitor.hex' });
    const second = tabs().add();
    tabs().select('a');
    flushHistory();
    resetHistory();
    sheet().moveNode(moved, 5, 5);
    flushHistory();
    const levels = useOpenChain.getState().levels;
    useOpenChain.setState({
      levels: [
        { chain: { id: 'text.fixture.chain' }, instance: null, sourceIds: new Map() },
      ] as never,
    });
    try {
      tabs().rename(second, 'Renamed');
      flushHistory();
      const step = useHistoryStore.getState().undo;
      expect(step?.name.action).toBe('renameTab');
      expect(step?.from.levels).toEqual([]);
      expect(step?.to.levels).toEqual([]);
    } finally {
      useOpenChain.setState({ levels });
    }
    expect(applyHistory('undo')).toBe(true);
    expect(applyHistory('undo')).toBe(true);
    expect(sheet().nodes.find(n => n.id === moved)).toMatchObject({ x: 0, y: 0 });
  });
});

describe('a revert and a restore', () => {
  it('keeps the steps up to the save and drops the rest when the file is loaded again', async () => {
    const id = add({ kind: 'monitor.hex' });
    flushHistory();
    resetHistory();
    sheet().moveNode(id, 10, 10);
    flushHistory();
    sheet().moveNode(id, 20, 20);
    flushHistory();
    const savedAt = useHistoryStore.getState().undo?.id as number;
    const checkpoint = historySnapshot();
    markHistorySaved(checkpoint);
    sheet().moveNode(id, 30, 30);
    flushHistory();
    sheet().moveNode(id, 40, 40);
    flushHistory();
    expect(applyHistory('undo')).toBe(true);
    const file = tabs().tabs.map(tab => ({
      id: tab.id,
      displayName: tab.displayName,
      nodes: checkpoint.sheets[tab.id].nodes,
      edges: checkpoint.sheets[tab.id].edges,
      viewport,
      hideSpeedNotes: false,
      frames: [],
    }));
    await loadKeepingSavedSteps(() => Promise.resolve(tabs().loadAll(file, 'a')));
    expect(useHistoryStore.getState().undo?.id).toBe(savedAt);
    expect(useHistoryStore.getState().redo).toBeUndefined();
    expect(historyDirty()).toBe(false);
    expect(applyHistoryStep('undo', savedAt)).toBe('applied');
    expect(sheet().nodes.find(n => n.id === id)).toMatchObject({ x: 10, y: 10 });
    expect(historyDirty()).toBe(true);
  });

  it('stands at the save point after undos below it, with the steps up to it in the list', async () => {
    const id = add({ kind: 'monitor.hex' });
    flushHistory();
    resetHistory();
    sheet().moveNode(id, 10, 10);
    flushHistory();
    const first = useHistoryStore.getState().undo?.id as number;
    sheet().moveNode(id, 20, 20);
    flushHistory();
    const second = useHistoryStore.getState().undo?.id as number;
    const checkpoint = historySnapshot();
    markHistorySaved(checkpoint);
    expect(applyHistoryStep('undo', second)).toBe('applied');
    expect(applyHistoryStep('undo', first)).toBe('applied');
    const file = tabs().tabs.map(tab => ({
      id: tab.id,
      displayName: tab.displayName,
      nodes: checkpoint.sheets[tab.id].nodes,
      edges: checkpoint.sheets[tab.id].edges,
      viewport,
      hideSpeedNotes: false,
      frames: [],
    }));
    await loadKeepingSavedSteps(() => Promise.resolve(tabs().loadAll(file, 'a')));
    expect(useHistoryStore.getState().undo?.id).toBe(second);
    expect(useHistoryStore.getState().redo).toBeUndefined();
    expect(historyDirty()).toBe(false);
    const at = () => sheet().nodes.find(n => n.id === id);
    expect(at()).toMatchObject({ x: 20, y: 20 });
    expect(applyHistoryStep('undo', second)).toBe('applied');
    expect(at()).toMatchObject({ x: 10, y: 10 });
    expect(applyHistoryStep('undo', first)).toBe('applied');
    expect(at()).toMatchObject({ x: 0, y: 0 });
    expect(applyHistoryStep('redo', first)).toBe('applied');
    expect(applyHistoryStep('redo', second)).toBe('applied');
    expect(at()).toMatchObject({ x: 20, y: 20 });
    expect(historyDirty()).toBe(false);
  });

  it('stands before the dropped steps when none was saved, and on the next one made', async () => {
    const id = add({ kind: 'monitor.hex' });
    flushHistory();
    resetHistory();
    const opened = historyStanding().standing;
    const file = tabs().tabs.map(tab => ({
      id: tab.id,
      displayName: tab.displayName,
      nodes: historySnapshot().sheets[tab.id].nodes,
      edges: historySnapshot().sheets[tab.id].edges,
      viewport,
      hideSpeedNotes: false,
      frames: [],
    }));
    sheet().moveNode(id, 10, 10);
    flushHistory();
    await loadKeepingSavedSteps(() => Promise.resolve(tabs().loadAll(file, 'a')));
    expect(historyStanding().standing).toBe(opened);
    expect(historyDirty()).toBe(false);
    sheet().moveNode(id, 20, 20);
    flushHistory();
    const next = useHistoryStore.getState().undo?.id as number;
    expect(historyStanding().standing).toBe(next);
    expect(applyHistoryStep('undo', next)).toBe('applied');
    expect(historyDirty()).toBe(false);
  });

  it('leaves the next load a plain one when the load that keeps the steps fails first', async () => {
    const id = add({ kind: 'monitor.hex' });
    flushHistory();
    resetHistory();
    sheet().moveNode(id, 10, 10);
    flushHistory();
    markHistorySaved(historySnapshot());
    await expect(
      loadKeepingSavedSteps(() => Promise.reject(new Error('the file could not be read')))
    ).rejects.toThrow();
    tabs().loadAll(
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
    expect(useHistoryStore.getState().undo).toBeUndefined();
  });

  it('starts a plain load with no steps', () => {
    const id = add({ kind: 'monitor.hex' });
    flushHistory();
    resetHistory();
    sheet().moveNode(id, 10, 10);
    flushHistory();
    tabs().loadAll(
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
    expect(useHistoryStore.getState().undo).toBeUndefined();
  });

  it('makes a restored document a step over the file’s content', () => {
    const fileContent = historySnapshot();
    const id = add({ kind: 'monitor.hex' });
    flushHistory();
    resetHistory();
    const step = recordRestoreStep(fileContent);
    expect(historyDirty()).toBe(true);
    expect(applyHistoryStep('undo', step.id)).toBe('applied');
    expect(sheet().nodes.find(n => n.id === id)).toBeUndefined();
    expect(historyDirty()).toBe(false);
    expect(applyHistoryStep('redo', step.id)).toBe('applied');
    expect(sheet().nodes.find(n => n.id === id)).toBeDefined();
    expect(historyDirty()).toBe(true);
  });
});

describe('the bytes the history keeps', () => {
  const embedded = (entry: string, size: number) => ({
    ref: {
      id: 'big',
      kind: 'file',
      kindVersion: 1,
      mode: 'embedded',
      name: 'big.bin',
      size,
      entry,
      masking: null,
    } as never,
    state: 'ready' as never,
    value: null,
    size,
  });

  it('drops the oldest steps once the entries only they refer to pass the limit', () => {
    setHistoryByteLimit(2500);
    try {
      sources().put('big', embedded('sources/big/1.bin', 1000));
      flushHistory();
      resetHistory();
      for (let n = 2; n <= 7; n++) {
        sources().put('big', embedded(`sources/big/${n}.bin`, 1000));
        flushHistory();
      }
      expect(historyOnlyBytes()).toBeLessThanOrEqual(2500);
      expect(useHistoryStore.getState().undo).toBeDefined();
      let steps = 0;
      while (applyHistory('undo')) steps++;
      expect(steps).toBeLessThan(6);
      expect(steps).toBeGreaterThanOrEqual(2);
    } finally {
      setHistoryByteLimit(HISTORY_BYTES);
    }
  });

  it('says where undo stops once steps were dropped for the bytes', () => {
    setHistoryByteLimit(1500);
    try {
      sources().put('big', embedded('sources/big/1.bin', 1000));
      flushHistory();
      resetHistory();
      for (let n = 2; n <= 5; n++) {
        sources().put('big', embedded(`sources/big/${n}.bin`, 1000));
        flushHistory();
      }
      expect(useHistoryStore.getState().limited).toBe(true);
      expect(applyHistory('undo')).toBe(true);
      expect(useHistoryStore.getState().limited).toBe(false);
    } finally {
      setHistoryByteLimit(HISTORY_BYTES);
    }
  });

  it('counts the stored entry and the patch text, not the patched value', () => {
    const patch = [{ at: 0, delete: 0, hex: 'aa'.repeat(16) }];
    const patched = {
      ref: {
        id: 'p',
        kind: 'data',
        kindVersion: 2,
        mode: 'embedded',
        size: 1016,
        entry: 'sources/p/1.bin',
        masking: null,
        patch,
      } as never,
      state: 'ready' as never,
      value: null,
      size: 1016,
    };
    sources().put('p', patched);
    flushHistory();
    resetHistory();
    sources().put('p', embedded('sources/p/2.bin', 50));
    flushHistory();
    expect(historyOnlyBytes()).toBe(1000 + 32);
  });
});

it('a sheet moved is one step, the sheet shown stays, and the same place is none', () => {
  tabs().add();
  const last = tabs().add();
  tabs().select('a');
  resetHistory();
  const order = () => allSheets().map(({ id }) => id);
  const first = order();
  const kept = tabs().tabs;
  for (const [id, index] of [
    ['a', 0],
    ['a', -1],
    [last, 9],
    ['none', 1],
  ] as const) {
    tabs().move(id, index);
    flushHistory();
  }
  expect(useHistoryStore.getState().undo).toBeUndefined();
  expect(tabs().tabs).toBe(kept);
  tabs().move('a', 9);
  flushHistory();
  const moved = [first[1], last, 'a'];
  expect([order(), tabs().activeId]).toEqual([moved, 'a']);
  expect(applyHistory('undo')).toBe(true);
  expect([order(), tabs().activeId]).toEqual([first, 'a']);
  expect(applyHistory('undo')).toBe(false);
  expect(applyHistory('redo')).toBe(true);
  expect(order()).toEqual(moved);
});
