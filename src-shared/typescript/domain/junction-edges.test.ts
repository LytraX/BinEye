/**
 * Dissolving a junction: the wires that passed through carry on, on their own sockets; a junction
 * with nothing in takes its own wires with it; a graph without one comes back as it was. Making one
 * in a wire, and finding a wire's real start through them.
 */
import type { Edge, EdgeSockets } from '@shared/domain/edges';
import {
  dissolveNodeEdges,
  edgesThroughJunctions,
  junctionCornerAt,
  sourceThroughJunctions,
  splitEdgeAt,
} from '@shared/domain/junction-edges';

const E = (
  from: string,
  fromPort: string,
  to: string,
  toPort: string,
  sockets: EdgeSockets = {}
): Edge => ({
  from: { node: from, port: fromPort },
  to: { node: to, port: toPort },
  ...sockets,
});

describe('dissolveNodeEdges', () => {
  it('carries the wire into the junction on to every wire it fed', () => {
    const edges = [E('a', 'out', 'r', 'in'), E('r', 'out', 'b', 'in'), E('r', 'out', 'c', 'in')];
    expect(dissolveNodeEdges(edges, 'r')).toEqual([
      E('a', 'out', 'b', 'in'),
      E('a', 'out', 'c', 'in'),
    ]);
  });

  it('drops the outgoing wires when nothing entered it', () => {
    const edges = [E('r', 'out', 'b', 'in'), E('x', 'out', 'y', 'in')];
    expect(dissolveNodeEdges(edges, 'r')).toEqual([E('x', 'out', 'y', 'in')]);
  });

  it('leaves a graph without one as it was, a new array untouched in its contents', () => {
    const edges = [E('a', 'out', 'b', 'in')];
    const out = dissolveNodeEdges(edges, 'r');
    expect(out).toEqual(edges);
    expect(out).not.toBe(edges);
  });

  it('does not touch wires between other nodes that share a port name', () => {
    const edges = [
      E('a', 'out', 'p', 'in'),
      E('p', 'out', 'q', 'in'),
      E('r', 'out', 'q', 'in'),
      E('a2', 'out', 'r', 'in'),
    ];
    expect(dissolveNodeEdges(edges, 'r')).toEqual([
      E('a', 'out', 'p', 'in'),
      E('p', 'out', 'q', 'in'),
      E('a2', 'out', 'q', 'in'),
    ]);
  });

  it('keeps the socket each wire had at its far end', () => {
    const edges = [
      E('a', 'out', 'r', 'in', { fromTwin: true }),
      E('r', 'out', 'b', 'in', { toTwin: true }),
      E('r', 'out', 'c', 'in'),
    ];
    expect(dissolveNodeEdges(edges, 'r')).toEqual([
      E('a', 'out', 'b', 'in', { fromTwin: true, toTwin: true }),
      E('a', 'out', 'c', 'in', { fromTwin: true }),
    ]);
  });
});

describe('splitEdgeAt', () => {
  it('runs the wire through the junction, and dissolving it gives the wire back', () => {
    const wire = E('a', 'out', 'b', 'in', { fromTwin: true, toTwin: true });
    const other = E('a', 'out', 'c', 'in');
    const split = splitEdgeAt([wire, other], wire, 'r');
    expect(split).toEqual([
      other,
      E('a', 'out', 'r', 'in', { fromTwin: true }),
      E('r', 'out', 'b', 'in', { toTwin: true }),
    ]);
    expect(dissolveNodeEdges(split, 'r')).toEqual([other, wire]);
  });

  it('puts the junction’s middle on the point', () => {
    expect(junctionCornerAt({ x: 100.4, y: 50 })).toEqual({ x: 84, y: 34 });
  });
});

describe('a wire’s real start', () => {
  const isJunction = (id: string) => id.startsWith('r');
  const edges = [
    E('a', 'sum', 'r1', 'in', { fromTwin: true }),
    E('r1', 'out', 'r2', 'in'),
    E('r2', 'out', 'b', 'in'),
    E('r3', 'out', 'c', 'in'),
    E('a', 'sum', 'd', 'in'),
  ];
  const start = (list: Edge[], node: string) =>
    sourceThroughJunctions(list, { node, port: 'out' }, isJunction);

  it('is found through any number of junctions; one with nothing in has none', () => {
    expect(start(edges, 'r2')).toEqual({ node: 'a', port: 'sum' });
    expect(start(edges, 'a')).toEqual({ node: 'a', port: 'out' });
    expect(start(edges, 'r3')).toBeNull();
  });

  it('junctions in a circle end the walk where it began', () => {
    const circle = [E('r1', 'out', 'r2', 'in'), E('r2', 'out', 'r1', 'in')];
    expect(start(circle, 'r1')).toEqual({ node: 'r1', port: 'out' });
  });

  it('the wires without their junctions: each input from its start, none for one without', () => {
    expect(edgesThroughJunctions(edges, isJunction)).toEqual([
      E('a', 'sum', 'r1', 'in'),
      E('a', 'sum', 'r2', 'in'),
      E('a', 'sum', 'b', 'in'),
      E('a', 'sum', 'd', 'in'),
    ]);
  });
});
