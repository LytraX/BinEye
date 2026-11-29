import type { BmSheet, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { projectAlone } from './graph-glue';

const xy = { x: 0, y: 0 };

it('gives a list Chain input its test value on its own, every wire from it kept', () => {
  const sheet: BmSheet = {
    nodes: [
      {
        id: 'c1',
        ...xy,
        kind: 'chainInput',
        raw: {
          id: 'c1',
          ...xy,
          type: 'chainInput',
          port: 'i1',
          name: 'Items',
          order: 0,
          valueType: 'list<text>',
          test: { form: 'list', value: 'alpha\nbeta' },
        },
      } as BmUiNode,
      { id: 'r1', ...xy, kind: 'reroute', angleIn: 180, angleOut: 0 },
      { id: 'n1', ...xy, kind: 'op', op: 'list.order.reverse', params: {} },
    ],
    edges: [
      { from: { node: 'c1', port: 'out' }, to: { node: 'r1', port: 'in' } },
      { from: { node: 'r1', port: 'out' }, to: { node: 'n1', port: 'in' } },
    ],
  };
  const graph = projectAlone(sheet, () => null);
  // The list's producer is the Chain input itself; the wire through the reroute reads it
  expect(graph.nodes.c1).toMatchObject({ type: 'op', op: 'list.make.lines' });
  expect(graph.wires).toContainEqual({ from: 'c1.out', to: 'n1.in' });
  expect(graph.wires?.filter(w => w.to === 'n1.in')).toHaveLength(1);
});
