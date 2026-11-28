/**
 * Dissolving a junction (task 160): the wires that passed through carry on; a junction with
 * nothing in takes its own wires with it; a graph without one comes back as it was.
 */
import type { Edge } from './edges';
import { dissolveNodeEdges } from './junction';

const E = (from: string, fromPort: string, to: string, toPort: string): Edge => ({
  from: { node: from, port: fromPort },
  to: { node: to, port: toPort },
});

describe('dissolveNodeEdges (task 160)', () => {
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
});
