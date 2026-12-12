/**
 * The sockets an edge uses: `connect` puts a wire on the sockets given, moves the same wire to
 * other sockets keeping its other fields, and a receiver keeps one wire whichever socket it is on.
 */
import { connect, socketsOf, withSockets, type Edge, type SocketEdge } from './edges';

const from = { node: 'a', port: 'out' };
const to = { node: 'b', port: 'in' };

describe('the sockets of an edge', () => {
  it('connects on the side sockets by default, and on the twins asked for', () => {
    expect(connect([], from, to)).toEqual([{ from, to }]);
    expect(connect([], from, to, { fromTwin: true })).toEqual([{ from, to, fromTwin: true }]);
    expect(connect([], from, to, { toTwin: true, fromTwin: true })).toEqual([
      { from, to, fromTwin: true, toTwin: true },
    ]);
  });

  it('returns the same list for the same wire on the same sockets', () => {
    const edges = connect([], from, to, { toTwin: true });
    expect(connect(edges, from, to, { toTwin: true })).toBe(edges);
    const side = connect([], from, to);
    expect(connect(side, from, to)).toBe(side);
  });

  it('moves the same wire to other sockets, its other fields kept', () => {
    const edges: (SocketEdge & { converter?: unknown })[] = [
      { from, to, converter: { op: 'x', params: { a: 1 } } },
    ];
    const moved = connect(edges, from, to, { toTwin: true });
    expect(moved).toEqual([{ from, to, toTwin: true, converter: { op: 'x', params: { a: 1 } } }]);
    const back = connect(moved, from, to);
    expect(back).toEqual([{ from, to, converter: { op: 'x', params: { a: 1 } } }]);
    expect(back[0]).not.toHaveProperty('toTwin');
  });

  it('replaces the wire into a receiver whichever socket either is on', () => {
    const other = { node: 'c', port: 'out' };
    const edges = connect([], from, to, { toTwin: true });
    expect(connect(edges, other, to)).toEqual([{ from: other, to }]);
  });

  it('keeps only the twins in a socket choice', () => {
    expect(socketsOf(undefined)).toEqual({});
    expect(socketsOf({ fromTwin: undefined, toTwin: true })).toEqual({ toTwin: true });
    const edge: SocketEdge = { from, to, fromTwin: true };
    expect(withSockets<Edge>(edge, {})).toEqual({ from, to });
  });
});
