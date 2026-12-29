/**
 * Wires of a document made elsewhere whose types don't hold: a list's is left out of the engine's
 * graph, and the node it goes into says why, as the engine says it of a single value's.
 */
import { opSpecs } from 'virtual:bitsmixer-ops';
import type { BmGraph } from '../client/types';
import { graphProjection } from './graph';
import { imageOpId } from './hidden-ids';
import type { BmEdge, BmSheet, BmUiNode } from './sheet';

const specs = new Map(opSpecs.map(spec => [spec.id, spec]));
const { projectGraph } = graphProjection(id => specs.get(id));

const at = { x: 0, y: 0 };
const list = (id: string, itemType: string) => ({
  id,
  ...at,
  kind: 'input.list',
  itemType,
  source: 's',
});
const op = (id: string, name: string) => ({
  id,
  ...at,
  kind: 'op',
  op: name,
  params: {},
  forms: {},
});
const wire = (from: string, to: string): BmEdge => {
  const [[node, port], [reader, input]] = [from.split('.'), to.split('.')];
  return { from: { node, port }, to: { node: reader, port: input } };
};

function graphOf(nodes: object[], edges: BmEdge[]): BmGraph {
  const sheet = { nodes: nodes as BmUiNode[], edges } as unknown as BmSheet;
  return projectGraph(sheet, source => (source === null ? null : { text: 'a' }));
}

const listOfLists = (node: string) => ({
  error: 'listOfLists',
  values: { node, op: 'list.split.split' },
});

it('says that a wire would give a list of lists, and leaves its reader wired', () => {
  const { nodes, wires } = graphOf(
    [list('l', 'text'), op('split', 'list.split.split'), op('join', 'list.join.join')],
    [wire('l.out', 'split.in'), wire('split.out', 'join.in')]
  );
  expect(nodes.split).toMatchObject({ noValue: ['in'], refused: listOfLists('split') });
  expect(nodes.join).not.toHaveProperty('refused');
  expect(wires).toContainEqual({ from: 'split.out', to: 'join.in' });
  expect(wires).not.toContainEqual(expect.objectContaining({ to: 'split.in' }));
});

it('and of a wire into a parameter, and from a node that is refused itself', () => {
  const { nodes, wires } = graphOf(
    [
      list('l', 'text'),
      list('n', 'number'),
      op('split', 'list.split.split'),
      op('again', 'list.split.split'),
      op('limited', 'list.split.split'),
    ],
    [
      wire('l.out', 'split.in'),
      wire('split.out', 'again.in'),
      wire('split.out', 'limited.in'),
      wire('n.out', 'limited.limit'),
    ]
  );
  expect(nodes.again).toMatchObject({ noValue: ['in'], refused: listOfLists('again') });
  expect(nodes.limited).toMatchObject({ refused: listOfLists('limited') });
  expect(wires?.filter(({ to }) => /^(again|limited|split)\./.test(to))).toEqual([]);
});

it('says which list goes where another is taken', () => {
  const { nodes } = graphOf(
    [list('l', 'text'), op('sum', 'list.reduce.numbers')],
    [wire('l.out', 'sum.in')]
  );
  expect(nodes.sum).toMatchObject({
    noValue: ['in'],
    refused: {
      error: 'graphTypeMismatch',
      values: { from: 'l.out', fromType: 'list<text>', to: 'sum.in', toType: 'list<number>' },
    },
  });
});

it('says nothing of a list that never comes: its reader waits for it', () => {
  const { nodes } = graphOf(
    [{ ...list('l', 'text'), source: null }, op('split', 'list.split.split')],
    [wire('l.out', 'split.in')]
  );
  expect(nodes.split).toMatchObject({ noValue: ['in'] });
  expect(nodes.split).not.toHaveProperty('refused');
});

it('makes the PNG files of a list of images that a Save to file writes, once for two of them', () => {
  const save = (id: string) => ({ id, ...at, kind: 'monitor.save' });
  const { nodes, wires } = graphOf(
    [list('l', 'bytes'), op('decode', 'image.file.decode'), save('a'), save('b'), save('c')],
    [
      wire('l.out', 'decode.in'),
      ...['a', 'b'].map(id => wire('decode.image', `${id}.in`)),
      wire('l.out', 'c.in'),
    ]
  );
  const png = imageOpId('png', 'decode', 'image');
  expect(nodes[png]).toMatchObject({ type: 'op' });
  expect(wires?.filter(one => one.to === `${png}.in`)).toEqual([
    { from: 'decode.image', to: `${png}.in` },
  ]);
  expect(Object.keys(nodes).filter(id => nodes[id] !== nodes[png] && /png/.test(id))).toEqual([]);
});
