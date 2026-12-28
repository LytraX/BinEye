import '@i18n';
import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { nodeSchemaOf } from '@shared/format/bitsmixer';
import { nodeFromDoc } from '@shared/tools/bitsmixer/projection/document-sheet';
import { nodeToDoc, sheetFromDoc, sheetToDoc } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { projectGraph as project } from '@/bitsmixer/engine/graph-glue';
import { DEFAULT_JUNCTION_DIRECTIONS } from '@shared/format/common/junction';
import { FREQUENCY_OP } from '@shared/tools/bitsmixer/projection/graph';
import { portsOf } from '@shared/tools/bitsmixer/edit/wires';
import { viewTitle } from '@/bitsmixer/features/nodes/node-look';
import type {
  BmSheet,
  BmUiNode,
  EntropyMonitorNode,
} from '@shared/tools/bitsmixer/projection/sheet';
import {
  blockAt,
  blockRange,
  blocksAt,
  blocksOfSize,
  byteName,
  columnsOf,
  itemsOfSize,
  parseBlockSize,
  readEntropies,
} from '@shared/tools/bitsmixer/entropy/entropy-model';

// The Entropy view, its numbers from the engine's ops, read as they stream

/** A Per block list's bytes as Entropy writes them: 12-byte float numbers, then the trailer */
function perBlock(values: number[]): Uint8Array {
  const b = new Uint8Array(values.length * 12 + 64);
  const v = new DataView(b.buffer);
  values.forEach((x, k) => {
    b.set([1, 1, 64, 0], k * 12);
    v.setFloat64(k * 12 + 4, x, true);
  });
  b.set([0x42, 0x4d, 0x4c, 0x31], values.length * 12);
  return b;
}

describe('the Entropy view’s model', () => {
  it('reads Per block’s numbers as they stream, and stops at the trailer', () => {
    const bytes = perBlock([0, 4.5, 7.98]);
    expect(readEntropies(bytes)).toEqual([0, 4.5, 7.98]);
    // A window that ends inside an item leaves it for the next
    expect(readEntropies(bytes.subarray(0, 30))).toEqual([0, 4.5]);
    // Once the size is known, at most its items
    expect(itemsOfSize(bytes.byteLength)).toBe(3);
    expect(readEntropies(bytes, 2)).toEqual([0, 4.5]);
    expect(itemsOfSize(64)).toBe(0);
  });

  it('draws blocks wider than a pixel by each column’s least and greatest', () => {
    // 1,000 blocks over 10 columns, one spike of 8 in the middle of column 3
    const values = new Float64Array(1000).fill(4);
    values[355] = 8;
    values[870] = 0.5;
    const c = columnsOf(values, 1000, 1000, 10);
    expect(c.max[3]).toBe(8);
    expect(c.min[3]).toBe(4);
    expect(c.min[8]).toBe(0.5);
    expect(c.max[0]).toBe(4);
    expect([...c.first]).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800, 900]);
  });

  it('draws fewer blocks than columns several columns wide, and leaves what isn’t read', () => {
    const c = columnsOf([1, 2, 3], 3, 6, 6);
    expect([...c.max]).toEqual([1, 2, 3, NaN, NaN, NaN]);
    const wide = columnsOf([5, 6], 2, 2, 4);
    expect([...wide.max]).toEqual([5, 5, 6, 6]);
  });

  it('finds the block under the pointer, and a column’s blocks', () => {
    expect(blockAt(0, 100, 50)).toBe(0);
    expect(blockAt(99, 100, 50)).toBe(49);
    expect(blockAt(50, 100, 1000)).toBe(500);
    expect(blocksAt(5, 10, 1000)).toEqual([500, 599]);
    expect(blocksAt(5, 100, 10)).toEqual([0, 0]);
  });

  it('gives a block’s bytes, the last one as long as it is', () => {
    expect(blockRange(0, 4096, 10000)).toEqual({ offset: 0, length: 4096 });
    expect(blockRange(2, 4096, 10000)).toEqual({ offset: 8192, length: 1808 });
    expect(blockRange(1, 4096, null)).toEqual({ offset: 4096, length: 4096 });
    expect(blocksOfSize(10000, 4096)).toBe(3);
    expect(blocksOfSize(0, 4096)).toBe(0);
  });

  it('reads a Block size in bytes, hex or k and m, 16 to 16 MiB', () => {
    expect(parseBlockSize('4096')).toBe(4096);
    expect(parseBlockSize('4k')).toBe(4096);
    expect(parseBlockSize('64 KiB')).toBe(65536);
    expect(parseBlockSize('1m')).toBe(1048576);
    expect(parseBlockSize('16m')).toBe(16777216);
    expect(parseBlockSize('0x1000')).toBe(4096);
    expect(parseBlockSize('1,024')).toBe(1024);
    expect(parseBlockSize('15')).toBeNull();
    expect(parseBlockSize('17m')).toBeNull();
    expect(parseBlockSize('1.5k')).toBe(1536);
    expect(parseBlockSize('abc')).toBeNull();
  });

  it('names a byte value with its character when it has one', () => {
    expect(byteName(0x41)).toEqual({ hex: '0x41', char: " 'A'" });
    expect(byteName(0x0a)).toEqual({ hex: '0x0A', char: '' });
    expect(byteName(0x20)).toEqual({ hex: '0x20', char: '' });
  });
});

const VALUES: Record<string, BmInputValue> = { s1: { file: 'f1' } };
const projectGraph = (s: BmSheet) => project(s, id => (id ? (VALUES[id] ?? null) : null));

function sheet(mode: 'entropy' | 'frequency', blockSize = 4096): BmSheet {
  const view: EntropyMonitorNode = {
    id: 'v',
    x: 0,
    y: 0,
    kind: 'monitor.entropy',
    width: 560,
    height: 260,
    blockSize,
    mode,
  };
  return {
    nodes: [{ id: 'f', x: 0, y: 0, kind: 'file', source: 's1' }, view],
    edges: [{ from: { node: 'f', port: 'out' }, to: { node: 'v', port: 'in' } }],
  };
}

describe('the Entropy view in the engine’s graph', () => {
  it('adds its mode’s op, hidden, wired from the value it shows', () => {
    const g = projectGraph(sheet('entropy', 1024));
    expect(g.nodes['v~entropy']).toMatchObject({
      type: 'op',
      op: 'analyse.bytes.entropy',
      params: { blockSize: 1024 },
    });
    expect(g.wires).toContainEqual({ from: 'f.out', to: 'v~entropy.in' });
    expect(g.nodes['v~freq']).toBeUndefined();
    const f = projectGraph(sheet('frequency'));
    expect(f.nodes['v~freq']).toMatchObject({ op: 'analyse.bytes.frequency' });
    expect(f.nodes['v~entropy']).toBeUndefined();
    // The view itself isn't the engine's
    expect(f.nodes.v).toBeUndefined();
  });

  it('adds nothing with no value wired', () => {
    const s = sheet('entropy');
    s.edges = [];
    expect(projectGraph(s).nodes['v~entropy']).toBeUndefined();
  });

  it('measures one item of a list: a hidden Item at with the item shown, wired before its op', () => {
    const s = sheet('entropy');
    s.nodes[0] = { id: 'p', x: 0, y: 0, kind: 'op', op: 'parse.media.parse', params: {} };
    s.nodes.unshift({ id: 'f', x: 0, y: 0, kind: 'file', source: 's1' });
    s.edges = [
      { from: { node: 'f', port: 'out' }, to: { node: 'p', port: 'in' } },
      { from: { node: 'p', port: 'pictures' }, to: { node: 'v', port: 'in' } },
    ];
    const g = project(s, id => (id ? (VALUES[id] ?? null) : null), {}, {}, {}, {}, { v: 1 });
    expect(g.nodes['v~item']).toMatchObject({
      type: 'op',
      op: 'list.shape.item-at',
      params: { index: 1 },
    });
    expect(g.wires).toContainEqual({ from: 'p.pictures', to: 'v~item.in' });
    expect(g.wires).toContainEqual({ from: 'v~item.out', to: 'v~entropy.in' });
    expect(g.wires).not.toContainEqual({ from: 'p.pictures', to: 'v~entropy.in' });
    // A step measures again: the item's index is the view's
    const first = project(s, id => (id ? (VALUES[id] ?? null) : null), {}, {}, {}, {}, {});
    expect(first.nodes['v~item']).toMatchObject({ params: { index: 0 } });
    // A value that isn't a list has no Item at
    expect(projectGraph(sheet('entropy')).nodes['v~item']).toBeUndefined();
  });

  it('takes bytes on its one port, or a list of counts', () => {
    expect(portsOf(sheet('entropy').nodes[1])).toEqual([
      { id: 'in', direction: 'in', type: 'bytes', accepts: ['list<number>'] },
    ]);
  });

  it('runs nothing for a list of counts, and keeps its mode for bytes', () => {
    const s = sheet('entropy', 1024);
    const bytes = projectGraph(s).nodes;
    const counted: BmSheet = {
      nodes: [
        ...s.nodes,
        { id: 'q', x: 0, y: 0, kind: 'op', op: 'analyse.bytes.frequency', params: {} },
      ],
      edges: [
        { from: { node: 'f', port: 'out' }, to: { node: 'q', port: 'in' } },
        { from: { node: 'q', port: 'counts' }, to: { node: 'v', port: 'in' } },
      ],
    };
    expect(Object.keys(projectGraph(counted).nodes).sort()).toEqual(['f', 'q']);
    expect(viewTitle(counted.nodes[1], 'list<number>')).toBe('Histogram view');
    expect(viewTitle(counted.nodes[1], 'list<bytes>')).toBe('Entropy view');
    const named = Object.assign({}, counted.nodes[1], { name: 'Red' });
    expect(viewTitle(named, 'list<number>')).toBe('Red');
    // The wire goes back to the file: as before
    expect(projectGraph({ nodes: counted.nodes, edges: s.edges }).nodes).toMatchObject(bytes);
  });
});

describe('the Entropy view in a document', () => {
  it('saves its Block size and mode only when they aren’t the defaults, and reads them back', () => {
    const plain = sheet('entropy').nodes[1];
    const doc = nodeToDoc(plain) as Record<string, unknown>;
    expect(doc).toEqual({
      id: 'v',
      type: 'monitor',
      monitorType: 'entropy',
      kindVersion: 1,
      x: 0,
      y: 0,
      width: 560,
      height: 260,
    });
    expect(nodeSchemaOf(doc)?.safeParse(doc).success).toBe(true);
    expect(nodeFromDoc(doc as never)).toEqual(plain);
    const set = sheet('frequency', 65536).nodes[1];
    const doc2 = nodeToDoc(set) as Record<string, unknown>;
    expect(doc2).toMatchObject({ blockSize: 65536, mode: 'frequency' });
    expect(nodeFromDoc(doc2 as never)).toEqual(set);
  });

  it('reads a Block size out of range as the default, and keeps a newer one opaque', () => {
    const doc = { ...(nodeToDoc(sheet('entropy').nodes[1]) as object), blockSize: 3 };
    expect(nodeFromDoc(doc as never)).toMatchObject({ blockSize: 4096 });
    expect(nodeSchemaOf({ type: 'monitor', monitorType: 'entropy', kindVersion: 3 })).toBeNull();
  });

  it('is version 2 only while a list of counts is wired in, through a Reroute too', () => {
    const view = sheet('frequency', 65536).nodes[1];
    const nodes: BmUiNode[] = [
      { id: 'f', kind: 'op', x: 0, y: 0, op: FREQUENCY_OP, params: {} },
      { id: 'r', kind: 'reroute', x: 0, y: 0, ...DEFAULT_JUNCTION_DIRECTIONS },
      { id: 'b', kind: 'op', x: 0, y: 0, op: 'encode.base64.decode', params: {} },
      view,
    ];
    const saved = (from: string, port: string) => {
      const edges = [
        { id: 'e1', from: { node: from, port }, to: { node: 'r', port: 'in' } },
        { id: 'e2', from: { node: 'r', port: 'out' }, to: { node: 'v', port: 'in' } },
      ];
      const viewport = { x: 0, y: 0, zoom: 1 };
      const shown = { id: 's', displayName: 'S', viewport, hideSpeedNotes: false, frames: [] };
      return sheetToDoc({ ...shown, nodes, edges }, undefined);
    };
    expect(saved('b', 'out').nodes[3]).toMatchObject({ kindVersion: 1 });
    const doc = saved('f', 'counts');
    expect(doc.nodes[3]).toMatchObject({ kindVersion: 2, blockSize: 65536, mode: 'frequency' });
    const read = sheetFromDoc(doc);
    expect(read.nodes[3]).toEqual(view);
    expect(sheetToDoc({ ...read, id: 's', displayName: 'S' }, doc)).toEqual(doc);
  });
});
