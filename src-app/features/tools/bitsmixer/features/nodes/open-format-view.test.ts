import '@i18n';
import { allOps } from '@shared/tools/bitsmixer/ops';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import {
  applyHistory,
  flushHistory,
  historySnapshot,
  resetHistory,
  sameHistoryContent,
  useHistoryStore,
} from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { sheetNodeRect } from '@/bitsmixer/stores/node-size';
import { FORMAT_READ, formatViewParams, openFormatView } from './open-format-view';

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const viewport = { x: 0, y: 0, zoom: 1 };
/** Read format's height as the page draws it */
const DRAWN_READER = 226;
const sheet = useSheetStore.getState;

beforeEach(() => {
  useChainsStore.getState().reset();
  useSourceStore.getState().reset();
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

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** An engine whose drawn nodes have the given rects; the rest are estimated */
function engineWith(rects: Map<string, Rect>, container = { width: 1600, height: 900 }) {
  return {
    getNodeRect: (id: string) => rects.get(id) ?? null,
    getContainerRect: () => container as DOMRect,
    getViewport: () => viewport,
  } as unknown as Parameters<typeof openFormatView>[0];
}

function rectOf(rects: Map<string, Rect>, id: string): Rect {
  const n = sheet().nodes.find(x => x.id === id);
  if (!n) throw new Error('no node ' + id);
  return rects.get(id) ?? sheetNodeRect(n);
}

it("gives Read format's value for the nearest format that has a description", () => {
  const ops = allOps();
  expect(formatViewParams(ops, ['zip'])).toEqual({ format: 'zip' });
  expect(formatViewParams(ops, ['7z', 'zip'])).toEqual({ format: 'zip' });
  expect(formatViewParams(ops, ['png'])).toEqual({ format: 'png' });
  expect(formatViewParams(ops, ['gzip'])).toEqual({ format: 'gzip' });
  expect(formatViewParams(ops, ['tar'])).toEqual({ format: 'tar' });
  expect(formatViewParams(ops, ['7z'])).toBeNull();
  expect(formatViewParams(ops, [])).toBeNull();
});

it('opens each executable id with the description that reads it, and a Java class with none', () => {
  const ops = allOps();
  expect(formatViewParams(ops, ['pe32'])).toEqual({ format: 'pe' });
  expect(formatViewParams(ops, ['pe32+'])).toEqual({ format: 'pe' });
  expect(formatViewParams(ops, ['elf32'])).toEqual({ format: 'elf' });
  expect(formatViewParams(ops, ['elf64'])).toEqual({ format: 'elf' });
  expect(formatViewParams(ops, ['macho32'])).toEqual({ format: 'macho' });
  expect(formatViewParams(ops, ['macho64'])).toEqual({ format: 'macho' });
  expect(formatViewParams(ops, ['macho-fat'])).toEqual({ format: 'macho' });
  // CAFEBABE: the catalog's Java class shares a fat Mach-O's magic, and no description reads it
  expect(formatViewParams(ops, ['class'])).toBeNull();
  // An executable the catalog refines (an MZ stub's PE): the PE's description
  expect(formatViewParams(ops, ['pe32+', 'mz'])).toEqual({ format: 'pe' });
});

it('adds Read format set to the format and a Tree view, wired, clear of every node, as one step', () => {
  const file = sheet().addNode({ kind: 'file' }, { x: 0, y: 0 });
  // A tall node right of the File node, and a wide one under it: both where the new ones would go
  const tall = sheet().addNode({ kind: 'monitor.hex' }, { x: 300, y: -200 });
  const wide = sheet().addNode({ kind: 'monitor.text' }, { x: 0, y: 260 });
  const rects = new Map<string, Rect>([
    [file, { x: 0, y: 0, width: 240, height: 120 }],
    [tall, { x: 300, y: -200, width: 320, height: 1000 }],
    [wide, { x: 0, y: 260, width: 1400, height: 200 }],
  ]);
  resetHistory();
  const before = historySnapshot();
  const treeId = openFormatView(engineWith(rects), { node: file, port: 'out' }, { format: 'zip' });
  if (!treeId) throw new Error('no Tree view');
  const nodes = sheet().nodes;
  const reader = nodes.find(n => n.kind === 'op' && n.op === FORMAT_READ);
  if (!reader) throw new Error('no Read format');
  const tree = nodes.find(n => n.id === treeId);
  expect(reader).toMatchObject({ kind: 'op', params: { format: 'zip' } });
  expect(tree?.kind).toBe('monitor.tree');
  expect(sheet().edges).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        from: expect.objectContaining({ node: file, port: 'out' }),
        to: expect.objectContaining({ node: reader.id, port: 'in' }),
      }),
      expect.objectContaining({
        from: expect.objectContaining({ node: reader.id, port: 'fields' }),
        to: expect.objectContaining({ node: treeId, port: 'in' }),
      }),
    ])
  );
  // Neither overlaps a node that was there, nor the other (Read format at its drawn height)
  const added = [{ ...rectOf(rects, reader.id), height: DRAWN_READER }, rectOf(rects, treeId)];
  for (const a of added)
    for (const id of [file, tall, wide]) expect(overlaps(a, rectOf(rects, id))).toBe(false);
  expect(overlaps(added[0], added[1])).toBe(false);

  flushHistory();
  expect(useHistoryStore.getState().undo?.name.action).toBe('openFormatView');
  expect(applyHistory('undo')).toBe(true);
  expect(sameHistoryContent(historySnapshot(), before)).toBe(true);
  expect(
    sheet()
      .nodes.map(n => n.id)
      .sort()
  ).toEqual([file, tall, wide].sort());
  expect(applyHistory('redo')).toBe(true);
  expect(sheet().nodes).toHaveLength(5);
});

it('keeps the Tree view off Read format when both go under the source', () => {
  // A sheet with a format view open already: the room to the right is taken
  const file = sheet().addNode({ kind: 'file' }, { x: 134, y: 171 });
  const hex = sheet().addNode({ kind: 'monitor.hex' }, { x: 494, y: 49 });
  const reader = sheet().addNode({ kind: 'op', op: FORMAT_READ, params: {} }, { x: 494, y: 451 });
  const tree = sheet().addNode({ kind: 'monitor.tree' }, { x: 854, y: 451 });
  const text = sheet().addNode(
    { kind: 'op', op: 'bridge.number.to-text', params: {} },
    { x: 1024, y: 969 }
  );
  const rects = new Map<string, Rect>([
    [file, { x: 134, y: 171, width: 300, height: 134 }],
    [hex, { x: 494, y: 49, width: 600, height: 346 }],
    [reader, { x: 494, y: 451, width: 300, height: DRAWN_READER }],
    [tree, { x: 854, y: 451, width: 460, height: 446 }],
    [text, { x: 1024, y: 969, width: 300, height: DRAWN_READER }],
  ]);
  const engine = engineWith(rects, { width: 1358, height: 938 });
  const treeId = openFormatView(engine, { node: file, port: 'out' }, { format: 'zip' });
  if (!treeId) throw new Error('no Tree view');
  const added = sheet().nodes.filter(n => !rects.has(n.id));
  expect(added).toHaveLength(2);
  const readerNew = added.find(n => n.id !== treeId);
  if (!readerNew) throw new Error('no Read format');
  const a = { ...rectOf(rects, readerNew.id), height: DRAWN_READER };
  const b = rectOf(rects, treeId);
  expect(overlaps(a, b)).toBe(false);
  for (const id of rects.keys()) {
    expect(overlaps(a, rectOf(rects, id))).toBe(false);
    expect(overlaps(b, rectOf(rects, id))).toBe(false);
  }
});
