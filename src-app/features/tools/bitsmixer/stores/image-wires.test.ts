/**
 * An image on the sheet: what its wire goes into, the Pixels to bytes and Decode image chips, what
 * refuses it and in which words, a list that would give pictures, a chain's port, and the hidden
 * ops its views read.
 */
import '@i18n';
import i18n from 'i18next';
import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { constantFits } from '@shared/format/bitsmixer/schema';
import { converterOf, wiredSource } from '@shared/tools/bitsmixer/edit/wires';
import { dropHintText, type Say } from '@shared/tools/bitsmixer/edit/wire-words';
import {
  converterId,
  DECODE_IMAGE,
  DECODE_TEXT,
  FORMAT_JSON,
  PIXELS_TO_BYTES,
} from '@shared/tools/bitsmixer/projection/converters';
import {
  entropyId,
  IMAGE_OPS,
  imageOpId,
  viewItemId,
  type ImageOp,
} from '@shared/tools/bitsmixer/projection/hidden-ids';
import { reportViews } from '@shared/tools/bitsmixer/projection/report-view-options';
import { projectGraph } from '@/bitsmixer/engine/graph-glue';
import { sidebarViews } from '@/bitsmixer/features/sidebar/show-in-sidebar';
import { useBmSettings } from './bm-settings';
import { useEngineStore } from './engine-store';
import { dropRefusal } from './ports';
import { useSheetStore } from './sheet-store';
import { useSourceStore } from './source-store';

const VALUE: BmInputValue = { hex: '00' };
const sheet = () => useSheetStore.getState();
const graph = () => projectGraph(sheet(), id => (id ? VALUE : null), {}, {}, {}, {}, {});
const add = (node: Parameters<ReturnType<typeof useSheetStore.getState>['addNode']>[0]) =>
  sheet().addNode(node, { x: 0, y: 0 });
const op = (id: string) => add({ kind: 'op', op: id });
const to = (node: string, port = 'in') => ({ node, port });
const image = (node: string) => ({ node, port: 'image' });
const words = (from: { node: string; port: string }, into: { node: string; port: string }) => {
  const refusal = dropRefusal(sheet(), from, into);
  return refusal && dropHintText(i18n.t.bind(i18n) as Say, refusal, '');
};

let make: string;
beforeEach(() => {
  useBmSettings.getState().setSheetSetting('insertConverters', true);
  sheet().reset();
  useEngineStore.getState().reset();
  useSourceStore.getState().reset();
  make = op('image.raw.make');
});

it('goes into an Image view, a Save to file and a Hex view as it is', () => {
  for (const kind of ['monitor.image', 'monitor.save', 'monitor.hex'] as const) {
    const view = add({ kind });
    expect(sheet().connect(image(make), to(view))).toBe(true);
    const wire = sheet().edges.find(e => e.to.node === view);
    expect(wire && converterOf(sheet(), wire)).toBeNull();
    expect(wiredSource(sheet(), to(view))?.type).toBe('image');
  }
});

it('gets a Pixels to bytes chip into a port that takes bytes', () => {
  const digest = op('hash.sha2.digest');
  expect(sheet().connect(image(make), to(digest))).toBe(true);
  const [wire] = sheet().edges;
  expect(converterOf(sheet(), wire)).toMatchObject({ op: PIXELS_TO_BYTES, isDefault: true });
  const { nodes, wires } = graph();
  const chip = converterId(to(digest));
  expect(nodes[chip]).toMatchObject({ type: 'op', op: PIXELS_TO_BYTES, params: {} });
  expect(wires).toContainEqual({ from: `${make}.image`, to: `${chip}.in` });
  expect(wires).toContainEqual({ from: `${chip}.out`, to: `${digest}.in` });
});

it('is decoded on the wire from the bytes of a file into a port that takes an image', () => {
  const file = op('encode.hex.decode');
  const encode = op('image.file.encode');
  expect(sheet().connect({ node: file, port: 'out' }, to(encode))).toBe(true);
  const [wire] = sheet().edges;
  expect(converterOf(sheet(), wire)).toMatchObject({ op: DECODE_IMAGE, isDefault: true });
  const chip = converterId(to(encode));
  const { nodes, wires } = graph();
  expect(nodes[chip]).toMatchObject({ type: 'op', op: DECODE_IMAGE, params: {} });
  expect(wires).toContainEqual({ from: `${file}.out`, to: `${chip}.in` });
  expect(wires).toContainEqual({ from: `${chip}.image`, to: `${encode}.in` });
  sheet().setConverterParam(to(encode), 'frame', 3);
  expect(graph().nodes[chip]).toMatchObject({ params: { frame: 3 } });
});

it('leaves a file wired into an Image view as it is', () => {
  const file = op('encode.hex.decode');
  const view = add({ kind: 'monitor.image' });
  expect(sheet().connect({ node: file, port: 'out' }, to(view))).toBe(true);
  expect(converterOf(sheet(), sheet().edges[0])).toBeNull();
});

it('says what takes a picture where one is refused', () => {
  const refused = { kind: 'pixels' };
  const text = add({ kind: 'monitor.text' });
  const tree = add({ kind: 'monitor.tree' });
  const diff = add({ kind: 'monitor.diff' });
  const lines = op('text.lines.sort');
  for (const [node, port] of [
    [text, 'in'],
    [tree, 'in'],
    [diff, 'a'],
  ]) {
    expect(sheet().connect(image(make), to(node, port))).toBe(false);
    expect(dropRefusal(sheet(), image(make), to(node, port))).toEqual(refused);
  }
  expect(words(image(make), to(text))).toContain('Image view');
  expect(sheet().connect(image(make), to(lines))).toBe(false);
  // Text isn't a picture file: the types say so
  const encode = op('image.file.encode');
  expect(words({ node: op(DECODE_TEXT), port: 'out' }, to(encode))).toBe(
    'This takes an image; this wire carries text'
  );
});

it('says so where the converters on wires are off', () => {
  useBmSettings.getState().setSheetSetting('insertConverters', false);
  const digest = op('hash.sha2.digest');
  expect(sheet().connect(image(make), to(digest))).toBe(false);
  expect(dropRefusal(sheet(), image(make), to(digest))).toEqual({ kind: 'pixels' });
});

it('gives a list of pictures for a list, which only an Image view and a Hex view show', () => {
  const split = op('list.split.chunk');
  expect(sheet().connect({ node: split, port: 'out' }, to(make))).toBe(true);
  for (const kind of ['monitor.image', 'monitor.hex'] as const)
    expect(sheet().connect(image(make), to(add({ kind })))).toBe(true);
  for (const kind of ['monitor.text', 'monitor.tree'] as const) {
    const view = add({ kind });
    expect(dropRefusal(sheet(), image(make), to(view))).toEqual({ kind: 'pixels' });
  }
  const digest = op('hash.sha2.digest');
  expect(sheet().connect(image(make), to(digest))).toBe(true);
  const wire = sheet().edges.find(e => e.to.node === digest);
  expect(wire && converterOf(sheet(), wire)).toMatchObject({ op: PIXELS_TO_BYTES });
  const sort = op('list.choose.sort');
  expect(words(image(make), to(sort))).toBe(
    'This takes a list of bytes, texts, numbers or bools; this wire carries a list of images'
  );
  expect(words(image(make), to(op('list.join.join')))).toBe(
    'This takes a list of bytes or texts; this wire carries a list of images'
  );
});

it('is shown in an Image view first, a list of them too', () => {
  for (const type of ['image', 'list<image>']) {
    expect(sidebarViews(type)).toEqual({
      view: 'monitor.image',
      others: ['monitor.hex', 'monitor.entropy'],
    });
  }
  expect(reportViews('list<image>')).toEqual(['hex']);
});

it('puts the hidden ops its views read on each image, once', () => {
  const view = add({ kind: 'monitor.image' });
  sheet().connect(image(make), to(view));
  const { nodes, wires } = graph();
  for (const [kind, id] of Object.entries(IMAGE_OPS)) {
    const node = imageOpId(kind as ImageOp, make, 'image');
    expect(nodes[node]).toMatchObject({ type: 'op', op: id });
    expect(wires?.filter(w => w.to === `${node}.in`)).toEqual([
      { from: `${make}.image`, to: `${node}.in` },
    ]);
  }
  expect(Object.keys(nodes)).toHaveLength(1 + Object.keys(IMAGE_OPS).length);
});

it.each([
  ['an Image view', 'monitor.image'],
  ['a Hex view', 'monitor.hex'],
  ['an Entropy view', 'monitor.entropy'],
] as const)('gives %s one picture of a list, by an Item at of its own', (_name, kind) => {
  sheet().connect({ node: op('list.split.chunk'), port: 'out' }, to(make));
  const view = add({ kind });
  expect(sheet().connect(image(make), to(view))).toBe(true);
  const { nodes, wires } = projectGraph(
    sheet(),
    id => (id ? VALUE : null),
    {},
    {},
    {},
    {},
    { [view]: 2 }
  );
  const item = viewItemId(view);
  expect(nodes[item]).toMatchObject({ op: 'list.shape.item-at', params: { index: 2 } });
  expect(wires).toContainEqual({ from: `${make}.image`, to: `${item}.in` });
  const kinds = Object.keys(IMAGE_OPS) as ImageOp[];
  for (const id of kinds)
    expect(wires).toContainEqual({
      from: `${item}.out`,
      to: `${imageOpId(id, item, 'out')}.in`,
    });
  if (kind === 'monitor.entropy')
    expect(wires).toContainEqual({
      from: `${imageOpId('pixels', item, 'out')}.out`,
      to: `${entropyId(view)}.in`,
    });
  // None on the list itself
  expect(nodes[imageOpId('fit', make, 'image')]).toBeUndefined();
});

it('is a chain’s port, with no value typed in', () => {
  const value = { form: 'hex', value: '00' } as never;
  expect(constantFits('image', value)).toBe(false);
  expect(constantFits('bytes', value)).toBe(true);
});

it.each([
  ['an image', 'image.raw.make', 'image', 'hash.sha2.digest', 'in', PIXELS_TO_BYTES, 'bytes'],
  ['a record', 'parse.json.parse', 'out', 'encode.hex.encode', 'in', FORMAT_JSON, 'text'],
  ['bytes', 'encode.hex.decode', 'out', 'text.case.change', 'in', DECODE_TEXT, 'text'],
  ['a file', 'encode.hex.decode', 'out', 'image.file.encode', 'in', DECODE_IMAGE, 'image'],
] as const)(
  'reads the converter’s value of %s, behind a Reroute too',
  (_what, from, out, into, port, chip, type) => {
    const value = type === 'image' ? 'image' : 'out';
    const source = op(from);
    const dot = add({ kind: 'reroute' });
    const node = op(into);
    const direct = op(into);
    expect(sheet().connect({ node: source, port: out }, to(dot))).toBe(true);
    expect(sheet().connect({ node: dot, port: 'out' }, to(node, port))).toBe(true);
    expect(sheet().connect({ node: source, port: out }, to(direct, port))).toBe(true);
    const wire = sheet().edges.find(e => e.to.node === node);
    expect(wire && converterOf(sheet(), wire)).toMatchObject({ op: chip });
    const read = wiredSource(sheet(), to(node, port));
    expect(read).toMatchObject({ resultId: converterId(to(node, port)), port: value, type });
    expect(read?.type).toBe(wiredSource(sheet(), to(direct, port))?.type);
  }
);
