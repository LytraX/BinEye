/** A frame's edits as the document hears them, on a sheet and in a chain's definition */
import '@i18n';
import {
  chainWith,
  instanceOf,
  openInStores,
  parsed,
  sheetWith,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import { FRAME_BAR_HEIGHT, frameAround, framesInFrame, nodesInFrame } from '@shared/domain/frames';
import type { Rect } from '@shared/domain/placement';
import { createManifest, hashChain } from '@shared/format/bitsmixer';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import {
  applyHistoryStep,
  flushHistory,
  historyActionLabel,
  historyDirty,
  useHistoryStore,
} from './history';
import { collapse, expand } from './chain-actions';
import { useChainsStore } from './chains';
import { sheetNodeRect } from './node-size';
import { goTo, onChainViewChanged, openInstance, shownReadOnly, useOpenChain } from './open-chain';
import { useSheetStore } from './sheet-store';

const sheet = useSheetStore.getState;
const PLACE = { x: -50, y: -80, width: 500, height: 300 };
const label = () => {
  const { undo } = useHistoryStore.getState();
  return undo && historyActionLabel(undo.name);
};
const builtIn = (() => {
  const card = { name: 'Hex', category: 'encode', colour: null };
  const chain = { ...chainWith(), id: 'encode.fixture.hex', card };
  const frames = [{ id: 'f1', title: 'Steps', colour: 'c2', ...PLACE }];
  const framed = { ...chain, sheet: { ...chain.sheet, frames } } as unknown as ChainDoc;
  return { ...framed, hash: hashChain(framed) };
})();

beforeEach(() => {
  goTo(0);
  const chain = chainWith();
  const uses = [
    instanceOf(chain, { id: 'one' }),
    instanceOf(chain, { id: 'two', x: 900 }),
    instanceOf(builtIn, { id: 'own', x: 1800 }),
  ];
  openInStores(sheetWith(uses, [], [chain, builtIn]));
});

it('is a change of its own, noticed without another', () => {
  jest.useFakeTimers();
  expect(historyDirty()).toBe(false);
  sheet().addFrame(PLACE);
  jest.advanceTimersByTime(2000);
  jest.useRealTimers();
  expect(historyDirty()).toBe(true);
  expect(label()).toBe('Add frame');
});

it('in a chain used twice is in the chain, once, and changes no version', () => {
  const { hash } = useChainsStore.getState().versions[0];
  let viewed = 0;
  const off = onChainViewChanged(() => viewed++);
  openInstance('one');
  const id = sheet().addFrame(PLACE) ?? '';
  flushHistory();
  sheet().changeFrame(id, 'renameFrame', { title: 'Encoding' });
  flushHistory();
  // An edit of the chain, not a pan of its view
  expect(viewed).toBe(0);
  off();
  goTo(0);
  openInstance('two');
  expect(sheet().frames).toEqual([{ id, title: 'Encoding', colour: 'c1', ...PLACE }]);
  const { versions } = useChainsStore.getState();
  expect(versions.filter(one => one.id !== builtIn.id)).toHaveLength(1);
  expect(versions[0].hash).toBe(hash);
  expect(historyDirty()).toBe(true);
  applyHistoryStep('undo');
  applyHistoryStep('undo');
  expect(historyDirty()).toBe(false);
  goTo(0);
  openInstance('one');
  expect(sheet().frames).toEqual([]);
});

it('around Inputs is around the Chain inputs they become, and around Inputs again after Expand', () => {
  const input = (id: string, x: number, y: number) => ({ id, type: 'input', source: id, x, y });
  const text = { kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'abc' };
  const nodes = [
    ...[input('a', 0, 0), input('b', 0, 130), input('alone', 0, 700)],
    { id: 'join', type: 'op', op: 'bytes.join.concat', opVersion: 1, params: {}, x: 900, y: 0 },
  ];
  const base = createManifest('doc-inputs');
  const sources = ['a', 'b', 'alone'].map(id => ({ ...text, id }));
  openInStores(parsed({ ...base, sheets: [{ ...base.sheets[0], nodes }], sources }));
  sheet().addNode({ kind: 'op', op: 'encode.hex.encode' }, { x: 900, y: 700 });
  const wire = (from: string, node: string, port: string) =>
    sheet().connect({ node: from, port: 'out' }, { node, port });
  wire('a', 'join', 'a');
  wire('b', 'join', 'b');
  const inIt = () => {
    const rects = new Map(sheet().nodes.map(node => [node.id, sheetNodeRect(node)]));
    return sheet().frames.map(frame => nodesInFrame(frame, rects));
  };
  const rects = new Map(sheet().nodes.map(node => [node.id, sheetNodeRect(node)]));
  sheet().addFrame(frameAround(['a', 'b'], rects, [])?.place as Rect);
  flushHistory();
  const before = sheet();
  expect(collapse(before.nodes.map(({ id }) => id))).toBe(true);
  expect(sheet().nodes.filter(({ kind }) => kind === 'chainInput')).toHaveLength(3);
  expect(inIt()).toEqual([['a', 'b']]);
  goTo(0);
  expect(sheet().frames).toEqual([]);
  flushHistory();
  const [chain] = sheet().nodes;
  expect(expand(chain.id)).toBe(true);
  const [frame] = sheet().frames;
  const places = (all: typeof before, { x, y }: Rect) =>
    all.nodes.flatMap(n => (n.kind === 'input' ? [[n.x - x, n.y - y]] : [])).slice(0, 2);
  expect(inIt()[0]).toHaveLength(2);
  expect(places(sheet(), frame)).toEqual(places(before, before.frames[0]));
  expect([frame.width, frame.height]).toEqual([before.frames[0].width, before.frames[0].height]);
  // Where it was: nothing that stands left of it is covered
  expect([frame.x, frame.y]).toEqual([before.frames[0].x, before.frames[0].y]);

  // Also with a value wired into the port, which then makes no Input
  flushHistory();
  applyHistoryStep('undo');
  const { x, y } = before.frames[0];
  sheet().addNode({ kind: 'input', mode: 'text' }, { x: -900, y: 0 });
  const other = sheet().nodes.find(n => n.kind === 'input');
  const wired = sheet().nodes.find(n => n.kind === 'chain');
  if (other?.kind !== 'input' || wired?.kind !== 'chain') throw new Error('no such nodes');
  for (const port of ['i1', 'i2']) wire(other.id, wired.id, port);
  expect(sheet().edges.filter(({ to }) => to.node === wired.id)).toHaveLength(2);
  expect(expand(wired.id)).toBe(true);
  expect(sheet().frames).toMatchObject([{ x, y }]);
});

it('that had a chain has all of its nodes after Expand, under its own title', () => {
  const op = (x: number, y: number) =>
    sheet().addNode({ kind: 'op', op: 'encode.hex.encode' }, { x, y });
  const rects = () => new Map(sheet().nodes.map(node => [node.id, sheetNodeRect(node)]));
  const frame = (ids: string[]) =>
    sheet().addFrame(frameAround(ids, rects(), sheet().frames)?.place as Rect);
  const [beside, first, second, far] = [
    op(0, 3000),
    op(2000, 3000),
    op(2000, 3400),
    op(6000, 3000),
  ];
  frame([first, second]);
  flushHistory();
  const before = new Set(sheet().nodes.map(({ id }) => id));
  expect(collapse([first, second])).toBe(true);
  goTo(0);
  const chain = sheet().nodes.find(({ id }) => !before.has(id))?.id as string;
  frame([beside, chain]);
  flushHistory();
  expect(expand(chain)).toBe(true);
  const [around, inner] = sheet().frames;
  const made = sheet().selected;
  expect(made).toHaveLength(2);
  expect(nodesInFrame(around, rects()).sort()).toEqual([beside, ...made].sort());
  expect(nodesInFrame(around, rects())).not.toContain(far);
  expect(framesInFrame(around, [inner])).toEqual([inner]);
  expect(inner.y - around.y).toBeGreaterThanOrEqual(FRAME_BAR_HEIGHT);
  flushHistory();
  applyHistoryStep('undo');
  expect(sheet().frames).toHaveLength(1);
});

it('in a built-in chain is shown, and isn’t changed', () => {
  openInstance('own');
  expect(useOpenChain.getState().levels).toHaveLength(1);
  expect(shownReadOnly()).toBe(true);
  const { frames, nodes } = sheet();
  expect(frames).toMatchObject([{ id: 'f1', title: 'Steps', ...PLACE }]);
  expect(sheet().addFrame(PLACE)).toBeNull();
  sheet().changeFrame('f1', 'renameFrame', { title: 'Mine' });
  sheet().moveFrames([{ id: 'f1', x: 0, y: 0 }], [{ id: 'hex', x: 9, y: 9 }]);
  sheet().removeFrame('f1');
  expect(sheet().frames).toEqual(frames);
  expect(sheet().nodes).toEqual(nodes);
  flushHistory();
  expect(historyDirty()).toBe(false);
  sheet().selectFrame('f1');
  expect(sheet().selectedFrame).toBe('f1');
});
