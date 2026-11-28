/**
 * The engine never sees a Reroute (task 160): a sheet with reroutes in its wires projects to the
 * exact graph the same sheet without them does, and the diff between the two has no edits.
 */
import type { BmGraph, BmInputValue } from '@shared/tools/bitsmixer/client/types';
import type { BmSheet } from '@/bitsmixer/stores/types';
import { diffGraphs, engineEndOf, projectGraph as project } from './graph-glue';

const VALUES: Record<string, BmInputValue> = { s1: { file: 'f1' } };
const projectGraph = (s: BmSheet) => project(s, id => (id ? (VALUES[id] ?? null) : null));

const B64 = 'encode.base64.decode';

function plain(): BmSheet {
  return {
    nodes: [
      { id: 'f', x: 0, y: 0, kind: 'file', source: 's1' },
      { id: 'b', x: 0, y: 0, kind: 'op', op: B64, params: { alphabet: 'standard' } },
      { id: 'm', x: 0, y: 0, kind: 'monitor.hex', width: 1, height: 1 },
    ],
    edges: [
      { from: { node: 'f', port: 'out' }, to: { node: 'b', port: 'in' } },
      { from: { node: 'b', port: 'out' }, to: { node: 'm', port: 'in' } },
    ],
  };
}

/** the same sheet, its two wires split through reroutes: f → r1 → r2 → b, and b → r3 → m */
function withReroutes(): BmSheet {
  const s = plain();
  s.nodes.push(
    { id: 'r1', x: 0, y: 0, kind: 'reroute', sideIn: 'left', sideOut: 'right' },
    { id: 'r2', x: 0, y: 0, kind: 'reroute', sideIn: 'top', sideOut: 'bottom' },
    { id: 'r3', x: 0, y: 0, kind: 'reroute', sideIn: 'left', sideOut: 'left' }
  );
  return {
    nodes: s.nodes,
    edges: [
      { from: { node: 'f', port: 'out' }, to: { node: 'r1', port: 'in' } },
      { from: { node: 'r1', port: 'out' }, to: { node: 'r2', port: 'in' } },
      { from: { node: 'r2', port: 'out' }, to: { node: 'b', port: 'in' } },
      { from: { node: 'b', port: 'out' }, to: { node: 'r3', port: 'in' } },
      { from: { node: 'r3', port: 'out' }, to: { node: 'm', port: 'in' } },
    ],
  };
}

describe('the engine graph with reroutes (task 160)', () => {
  it('is the exact same graph as the sheet without them', () => {
    const a = projectGraph(plain());
    const b = projectGraph(withReroutes());
    expect(b).toEqual(a);
    // and the diff between the two projects nothing: no edit at all
    expect(diffGraphs(a, b)).toEqual([]);
    expect(diffGraphs(b, a)).toEqual([]);
  });

  it('fans out from the reroute’s source, as the same wire wired from the source itself', () => {
    const fan = withReroutes();
    fan.nodes.push({
      id: 'b2',
      x: 0,
      y: 0,
      kind: 'op',
      op: B64,
      params: { alphabet: 'standard' },
    });
    fan.edges.push({ from: { node: 'r1', port: 'out' }, to: { node: 'b2', port: 'in' } });
    // the same sheet without reroutes, the second op wired straight from the file
    const plain2 = plain();
    plain2.nodes.push({
      id: 'b2',
      x: 0,
      y: 0,
      kind: 'op',
      op: B64,
      params: { alphabet: 'standard' },
    });
    plain2.edges.push({ from: { node: 'f', port: 'out' }, to: { node: 'b2', port: 'in' } });
    // the fan-out reads as the file's own second wire, nothing else changed
    expect(projectGraph(fan)).toEqual(projectGraph(plain2));
  });

  it('resolves an end through the reroutes, and gives nothing for an unwired one', () => {
    const s = withReroutes();
    expect(engineEndOf(s, { node: 'r2', port: 'out' })).toEqual({ node: 'f', port: 'out' });
    expect(engineEndOf(s, { node: 'r3', port: 'out' })).toEqual({ node: 'b', port: 'out' });
    // a reroute with nothing on its input has no engine end
    const s2 = plain();
    s2.nodes.push({ id: 'r', x: 0, y: 0, kind: 'reroute', sideIn: 'left', sideOut: 'right' });
    expect(engineEndOf(s2, { node: 'r', port: 'out' })).toBeNull();
    // and a wire through it is skipped, not sent as a wire from nowhere
    s2.edges.push({ from: { node: 'r', port: 'out' }, to: { node: 'm', port: 'in' } });
    const g: BmGraph = projectGraph(s2);
    expect(g.wires ?? []).not.toContainEqual({ from: 'r.out', to: 'm.in' });
  });
});
