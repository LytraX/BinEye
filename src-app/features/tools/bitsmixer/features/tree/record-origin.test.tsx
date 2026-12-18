/**
 * Where a record comes from (UI.md, "A built record"): a Tree view on a record an op
 * built about its input (Parse media's) says the record's own size, what it was built from and
 * which values the op wrote; on a parser's record (Parse JSON's) it says none of that.
 */
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { i18n } from '@i18n';
import {
  decodeTrailer,
  FORMAT,
  ITEM_SIZE,
  TRAILER_SCATTERED,
  TRAILER_SIZE,
} from '@shared/tools/bitsmixer/record/record';
import { recordJsonId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { outputTypeOf } from '@shared/tools/bitsmixer/edit/wires';
import { useHighlight } from '@/bitsmixer/stores/highlight';
import type {
  BmUiNode,
  TreeMonitorNode as TreeMonitorModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import { recordChipText, recordLineText } from '@/bitsmixer/features/nodes/record-in-view';
import { recordFactsOf } from '@shared/tools/bitsmixer/record/record-facts';
import { TreeMonitorNode } from '@/bitsmixer/features/nodes/tree-monitor-node/tree-monitor-node';
import { TreeMonitorView } from '@/bitsmixer/features/nodes/tree-monitor-node/tree-monitor-view';
import {
  archiveFormatName,
  isBuiltRecord,
  madeByOp,
  mediaFormatName,
  recordOrigin,
} from './record-origin';

void i18n;

/** What the engine gives a window of each `node.port` */
const VALUES: Record<string, Uint8Array> = {};
/** A value's size, when its window shouldn't say its bytes (the JSON's) */
const SIZES: Record<string, number> = {};
jest.mock('@/bitsmixer/engine/runtime', () => ({
  ...jest.requireActual('@/bitsmixer/engine/runtime'),
  runtime: new Proxy(
    {},
    {
      get: (_t, k) =>
        k === 'ensureClient'
          ? () =>
              Promise.resolve({
                request: (node: string, port: string | undefined, offset: number, n: number) => {
                  const key = `${node}.${port ?? ''}`;
                  const bytes = VALUES[key];
                  return {
                    result: bytes
                      ? Promise.resolve({
                          bytes: bytes.slice(offset, offset + n),
                          size: SIZES[key] ?? bytes.length,
                        })
                      : new Promise(() => undefined),
                    cancel: () => undefined,
                  };
                },
              })
          : () => undefined,
    }
  ),
}));
jest.mock('@/bitsmixer/features/nodes/status/source-status', () => ({
  SourceStatus: () => null,
}));
jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));
jest.mock('@features/node-canvas/nodes/base-node', () => ({
  BaseNode: (p: { children: React.ReactNode }) => <div>{p.children}</div>,
}));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
  useNodeLayout: () => null,
}));

const enc = new TextEncoder();
const highlight = () => useHighlight.getState();
const K = { string: 4, array: 5, object: 6, number: 3 };

interface Item {
  kind: number;
  offset: number;
  length: number;
  count?: number;
  first?: number;
  /** The name's bytes: where its quotes start, and their length */
  key?: { offset: number; length: number };
}

/** A record by record.h's layout: `source` (the input and the block), items, a trailer */
function record(source: Uint8Array, items: Item[], flags: number) {
  const out = new Uint8Array(source.length + items.length * ITEM_SIZE + TRAILER_SIZE);
  out.set(source);
  const v = new DataView(out.buffer);
  items.forEach((it, i) => {
    const at = source.length + i * ITEM_SIZE;
    out[at] = it.kind;
    v.setUint32(at + 2, it.offset, true);
    v.setUint32(at + 8, it.length, true);
    v.setUint32(at + 16, it.count ?? 0, true);
    v.setUint32(at + 20, it.first ?? 0, true);
    if (it.key) {
      v.setUint32(at + 24, it.offset - it.key.offset, true);
      v.setUint32(at + 28, it.key.length, true);
    }
  });
  const t = source.length + items.length * ITEM_SIZE;
  out.set(enc.encode('BMR1'), t);
  v.setUint16(t + 4, 1, true);
  v.setUint16(t + 6, FORMAT.json, true);
  v.setBigUint64(t + 8, BigInt(items.length), true);
  v.setBigUint64(t + 16, BigInt(items.length - 1), true);
  v.setBigUint64(t + 24, BigInt(source.length), true);
  v.setUint32(t + 32, 2, true);
  v.setUint32(t + 36, flags, true);
  return out;
}

/**
 * Parse media's record of a 197-byte JPEG, as tree_record.h writes it: the input, then the block
 * (`"format":"jpeg"`, `"warnings":[{}]`, `"structure":[…]`), the items, the root last. A warning
 * has no range in the input (two bytes of the block); a structure node's range is in the input
 */
const INPUT = 197;
function mediaRecord() {
  const block = '"format":"jpeg""warnings":[]{}"structure":[]';
  const source = new Uint8Array(INPUT + block.length);
  source[0] = 0xff;
  source[1] = 0xd8;
  source.set(enc.encode(block), INPUT);
  const at = (s: string) => INPUT + block.indexOf(s);
  const items: Item[] = [
    // 0..2: the root's members
    {
      kind: K.string,
      offset: at('"jpeg"'),
      length: 6,
      key: { offset: at('"format"'), length: 8 },
    },
    {
      kind: K.array,
      offset: at('[]{}'),
      length: 2,
      count: 1,
      first: 3,
      key: { offset: at('"warnings"'), length: 10 },
    },
    {
      kind: K.array,
      offset: INPUT + block.lastIndexOf('[]'),
      length: 2,
      count: 1,
      first: 4,
      key: { offset: at('"structure"'), length: 11 },
    },
    // 3: the warning, 4: a structure node (an APP0 marker at 2, 10 bytes)
    { kind: K.object, offset: at('{}'), length: 2 },
    { kind: K.object, offset: 2, length: 10 },
    // 5: the root, the whole input
    { kind: K.object, offset: 0, length: INPUT, count: 3, first: 0 },
  ];
  return record(source, items, TRAILER_SCATTERED);
}

/** Parse JSON's record of `{"a":1}` */
function jsonRecord() {
  const source = enc.encode('{"a":1}');
  return record(
    source,
    [
      { kind: K.number, offset: 5, length: 1, key: { offset: 1, length: 3 } },
      { kind: K.object, offset: 0, length: 7, count: 1, first: 0 },
    ],
    0
  );
}

beforeAll(() => {
  registerOpTexts();
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

beforeEach(() => {
  for (const k of Object.keys(VALUES)) delete VALUES[k];
  for (const k of Object.keys(SIZES)) delete SIZES[k];
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  useSourceStore.getState().reset();
  useHighlight.getState().setRange(null);
});

const add = (node: Parameters<ReturnType<typeof useSheetStore.getState>['addNode']>[0]) =>
  useSheetStore.getState().addNode(node, { x: 0, y: 0 });
const wire = (from: string, fromPort: string, to: string, toPort: string) =>
  expect(
    useSheetStore.getState().connect({ node: from, port: fromPort }, { node: to, port: toPort })
  ).toBe(true);
const done = (id: string, bytes: Uint8Array) =>
  useEngineStore.getState().setResult(id, {
    head: bytes.slice(0, 16),
    size: bytes.length,
    known: bytes.length,
    state: 'done',
  });

function renderTree(id: string) {
  function Live() {
    const node = useSheetStore(s => s.nodes.find(n => n.id === id)) as BmUiNode;
    return (
      <TreeMonitorNode
        {...({
          node,
          spacePressed: false,
          hoveredPointId: null,
          activePortKey: null,
          invalidPorts: new Set(),
          onDragStart: () => undefined,
          onConnectionMouseDown: () => undefined,
        } as unknown as React.ComponentProps<typeof TreeMonitorNode>)}
      />
    );
  }
  return render(<Live />);
}

const settle = async () => {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

/** Parse media on an Input, a Tree view on its Media; the engine's values for each */
function mediaSheet() {
  const input = add({ kind: 'input' });
  const media = add({ kind: 'op', op: 'parse.media.parse' });
  const tree = add({ kind: 'monitor.tree' });
  wire(input, 'out', media, 'in');
  wire(media, 'media', tree, 'in');
  const rec = mediaRecord();
  const file = new Uint8Array(INPUT);
  VALUES[`${input}.out`] = file;
  done(input, file);
  VALUES[`${media}.media`] = rec;
  done(media, rec);
  VALUES[`${media}.formatName`] = enc.encode('jpeg');
  // The record as JSON: 6.1 KiB, as its port says
  VALUES[`${recordJsonId(media, 'media')}.out`] = enc.encode('{"format":"jpeg"}');
  SIZES[`${recordJsonId(media, 'media')}.out`] = 6250;
  // The engine names each value by a key; a view asks once its key is known
  useEngineStore.getState().setKeys({ [recordJsonId(media, 'media')]: 'json-1' });
  return { input, media, tree, rec };
}

describe('how a built record is known', () => {
  it('by the trailer’s scattered flag: a builder’s record, not a parser’s', () => {
    const t = (b: Uint8Array) => decodeTrailer(b.subarray(b.length - TRAILER_SIZE));
    expect(isBuiltRecord(t(mediaRecord()))).toBe(true);
    expect(isBuiltRecord(t(jsonRecord()))).toBe(false);
    expect(recordFactsOf(mediaRecord(), mediaRecord().length, false)?.built).toBe(true);
    expect(recordFactsOf(jsonRecord(), jsonRecord().length, false)?.built).toBeUndefined();
  });

  it('a value past the input is the op’s; one in the input is the input’s', () => {
    expect(madeByOp({ offset: 0x48b, length: 2 }, 197)).toBe(true);
    expect(madeByOp({ offset: 2, length: 10 }, 197)).toBe(false);
    expect(madeByOp({ offset: 0, length: 197 }, 197)).toBe(false);
    // Not known yet: nothing is said
    expect(madeByOp({ offset: 0x48b, length: 2 }, null)).toBe(false);
  });

  it('finds the op through a Query and a pin', () => {
    const { input, media, tree } = mediaSheet();
    const query = add({ kind: 'op', op: 'record.path.query' });
    wire(media, 'media', query, 'in');
    const s = useSheetStore.getState();
    const typeOf = (f: { node: string; port: string }) => outputTypeOf(s, f);
    const want = { node: media, op: 'parse.media.parse', inputText: false };
    expect(recordOrigin(s, { node: media, port: 'media' }, typeOf)).toMatchObject(want);
    expect(recordOrigin(s, { node: query, port: 'out' }, typeOf)).toMatchObject(want);
    expect(recordOrigin(s, { node: tree, port: 'pin1' }, typeOf)).toMatchObject(want);
    expect(recordOrigin(s, { node: media, port: 'media' }, typeOf)?.input?.node).toBe(input);
  });

  it('names the formats as the ops do', () => {
    expect(mediaFormatName('jpeg')).toBe('JPEG');
    expect(mediaFormatName('webp')).toBe('WebP');
    expect(mediaFormatName('heic')).toBe('HEIC');
    // Audio, by the Format values' labels, and mp4
    expect(mediaFormatName('mp3')).toBe('MP3');
    expect(mediaFormatName('ogg')).toBe('Ogg');
    expect(mediaFormatName('m4a')).toBe('M4A');
    expect(mediaFormatName('mp4')).toBe('MP4');
    // Video, by the Format values' labels, and 3GP's words
    expect(mediaFormatName('mov')).toBe('MOV');
    expect(mediaFormatName('mkv')).toBe('Matroska');
    expect(mediaFormatName('webm')).toBe('WebM');
    expect(mediaFormatName('avi')).toBe('AVI');
    expect(mediaFormatName('flv')).toBe('FLV');
    expect(mediaFormatName('3gp')).toBe('3GP');
    expect(mediaFormatName('3g2')).toBe('3G2');
    // ASF, WMV and WMA, by the Format values' labels
    expect(mediaFormatName('asf')).toBe('ASF');
    expect(mediaFormatName('wmv')).toBe('WMV');
    expect(mediaFormatName('wma')).toBe('WMA');
    expect(mediaFormatName('<x>')).toBeNull();
    expect(archiveFormatName('sevenZip')).toBe('7z');
    expect(archiveFormatName('detect')).toBeNull();
  });

  it('the record chip says a record, not JSON, for a built one', () => {
    const b = recordFactsOf(mediaRecord(), mediaRecord().length, false);
    const j = recordFactsOf(jsonRecord(), jsonRecord().length, false);
    expect(b && recordChipText(b).text).toBe('Record · 6 items');
    expect(b && recordChipText(b).hint).not.toMatch(/of text/);
    expect(b && recordLineText(b)).toBe('A tree an op built about its input: 6 items');
    expect(j && recordChipText(j).text).toBe('JSON · 2 items');
    expect(j && recordChipText(j).hint).toBe('7 B of text, 135 B in all');
  });
});

describe('the Tree view’s bar and footer', () => {
  it('sizes its sidebar rows from the laid-out body when its height changes', async () => {
    const { tree } = mediaSheet();
    const node = useSheetStore.getState().nodes.find(n => n.id === tree) as TreeMonitorModel;
    let height = 367.5;
    const rect = jest
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute('data-bm-tree-monitor')
          ? new DOMRect(0, 0, 480, height)
          : new DOMRect();
      });
    const originalObserver = window.ResizeObserver;
    let resize: () => void = () => undefined;
    window.ResizeObserver = class implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resize = () => callback([], this);
      }
      observe = () => undefined;
      unobserve = () => undefined;
      disconnect = () => undefined;
    };

    try {
      const { container } = render(
        <TreeMonitorView
          node={node}
          place="sidebar"
          size={{ width: 480, height: 400, resizing: false }}
        />
      );
      await settle();
      const rows = container.querySelector<HTMLElement>('[data-bm-tree-view]');
      expect(rows?.style.height).toBe('311.5px');
      expect(rows?.style.width).toBe('480px');
      height = 312;
      act(resize);
      expect(rows?.style.height).toBe('256px');
    } finally {
      window.ResizeObserver = originalObserver;
      rect.mockRestore();
    }
  });

  it('a built record: the op, its own size and what it was built from', async () => {
    const { tree } = mediaSheet();
    const view = renderTree(tree);
    await settle();
    const q = (sel: string) => view.container.querySelector<HTMLElement>(sel);
    expect(q('[data-bm-tree-format]')?.textContent).toBe('Parse media');
    expect(q('[data-bm-tree-format]')?.dataset.bmTreeFormat).toBe('built');
    // Its JSON's size (the port's number), never the input's
    expect(q('[data-bm-tree-size]')?.textContent).toBe('6.1 KiB');
    expect(q('[data-bm-tree-source]')?.textContent).toBe('from 197 B of JPEG');
  });

  it('a warning the op wrote: not in the input, and nothing marked', async () => {
    const { tree, input } = mediaSheet();
    const view = renderTree(tree);
    await settle();
    const row = (path: string) =>
      view.container.querySelector<HTMLElement>(`[data-bm-tree-path="${path}"]`) as HTMLElement;
    const range = () => view.container.querySelector<HTMLElement>('[data-bm-tree-range]');
    // The warnings' array, then its first warning
    fireEvent.doubleClick(row('1'));
    await settle();
    fireEvent.mouseDown(row('1/0'));
    await settle();
    expect(range()?.dataset.bmTreeRange).toBe('made');
    expect(range()?.textContent).toBe('Not in the input: Parse media wrote it');
    expect(highlight().range).toBeNull();
    // A structure node, whose bytes are the input's: its range, and marked in the input
    fireEvent.doubleClick(row('2'));
    await settle();
    fireEvent.mouseDown(row('2/0'));
    await settle();
    expect(range()?.dataset.bmTreeRange).toBe('true');
    expect(range()?.textContent).toBe('Its bytes: 10 B at 0x2');
    expect(highlight().range).toMatchObject({ offset: 2, length: 10 });
    expect(highlight().range?.values).toContain(input);
    // Back to a made value: the mark goes
    fireEvent.mouseDown(row('0'));
    await settle();
    expect(range()?.dataset.bmTreeRange).toBe('made');
    expect(highlight().range).toBeNull();
  });

  it('Parse JSON’s record: as before', async () => {
    const input = add({ kind: 'input' });
    const parse = add({ kind: 'op', op: 'parse.json.parse' });
    const tree = add({ kind: 'monitor.tree' });
    wire(input, 'out', parse, 'in');
    wire(parse, 'out', tree, 'in');
    const rec = jsonRecord();
    VALUES[`${parse}.out`] = rec;
    done(parse, rec);
    const view = renderTree(tree);
    await settle();
    const q = (sel: string) => view.container.querySelector<HTMLElement>(sel);
    expect(q('[data-bm-tree-format]')?.textContent).toBe('JSON');
    expect(q('[data-bm-tree-format]')?.dataset.bmTreeFormat).toBe('true');
    expect(q('[data-bm-tree-size]')?.textContent).toBe('7 B');
    expect(q('[data-bm-tree-source]')).toBeNull();
    fireEvent.mouseDown(q('[data-bm-tree-path="0"]') as HTMLElement);
    await settle();
    expect(q('[data-bm-tree-range]')?.textContent).toBe('Its bytes: 1 B at 0x5');
  });
});
