import { renderHook } from '@testing-library/react';
import '@i18n';
import type { BitIntResolution } from '@shared/domain/blocks';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { portKey, type Edge } from '@shared/domain/edges';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useDocumentStore } from '@/words/stores/document-store';
import { createCalculatorSheet } from '@shared/tools/words/edit/sheets';
import {
  getInvalidPorts,
  getNodeConnectionDefinitions,
  isConnectionValid,
} from '@shared/tools/words/edit/connection-helpers';
import { computeNodeValues } from '@shared/tools/words/node-values';
import { useBitsMapperHandler } from '../../nodes/mapper/use-bits-mapper-handler';
import { useColor32MapperHandler } from '../../nodes/mapper/use-color32-mapper-handler';
import { getColor32MapperEditableChannels } from '@shared/tools/words/node-types/mapper-color32/model';
import { rerouteCarries, sourceEdges } from '@shared/tools/words/node-types/reroute/wires';

const node = (id: string, fields: object) => ({ id, x: 0, y: 0, ...fields }) as CalculatorNode;
const number = (id: string, int: bigint, intResolution: BitIntResolution, signMap = {}) =>
  node(id, { type: 'number', refId: null, int, intResolution, signMap });
const dot = (id: string) => node(id, { type: 'reroute', angleIn: 180, angleOut: 0 });
const op = (id: string, operation: string, fields = {}) =>
  node(id, { type: 'operation', operation, ...fields });
const monitor = (id: string) => node(id, { type: 'monitor', monitorType: 'number' });
const bits = (id: string) => node(id, { type: 'mapper', mapType: 'bits' });
const color = (id: string) => node(id, { type: 'mapper', mapType: 'color32' });

/** "n.output > r.in", one per wire */
const wires = (...list: string[]): Edge[] =>
  list.map(text => {
    const [from, to] = text.split(' > ').map(end => {
      const [id, ...port] = end.split('.');
      return { node: id, port: port.join('.') };
    });
    return { from, to };
  });

const NO_SHEETS = new Map();
const valuesOf = (nodes: CalculatorNode[], edges: Edge[]) =>
  computeNodeValues(nodes, edges, NO_SHEETS).ports;
function redPorts(nodes: CalculatorNode[], edges: Edge[]) {
  const { ports, bitResolutionMap } = computeNodeValues(nodes, edges, NO_SHEETS);
  return getInvalidPorts(nodes, edges, {
    portValues: ports,
    nodeBitResolutions: bitResolutionMap,
    references: NO_SHEETS,
  });
}
const key = (id: string, port: string) => portKey({ node: id, port });

function allowed(nodes: CalculatorNode[], edges: Edge[], text: string): boolean {
  const [{ from, to }] = wires(text);
  const point = (ref: typeof from) => {
    const of = nodes.find(n => n.id === ref.node) as CalculatorNode;
    const def = getNodeConnectionDefinitions(of).find(d => d.id === ref.port);
    if (!def) throw new Error(`${ref.node} has no port ${ref.port}`);
    return { ...def, nodeId: ref.node, absoluteX: 0, absoluteY: 0 };
  };
  return isConnectionValid(point(from), point(to), nodes, edges);
}

describe('a Reroute passes its input on', () => {
  it('value, width and sign, through three in a row', () => {
    const nodes = [number('n', 0xf0n, 8, { '0:8': true }), dot('a'), dot('b'), dot('c')];
    const ports = valuesOf(
      [...nodes, monitor('m')],
      wires('n.output > a.in', 'a.out > b.in', 'b.out > c.in', 'c.out > m.input')
    );
    const value = { value: 0xf0n, bits: 8, signed: true };
    for (const id of ['a', 'b', 'c']) {
      expect(ports.get(id)?.get('out')).toEqual(value);
    }
    expect(ports.get('m')?.get('input')).toEqual(value);
  });

  it('a float’s format', () => {
    const nodes = [number('n', 0x3f800000n, 32), op('neg', 'float-negate'), dot('r'), monitor('m')];
    const ports = valuesOf(
      nodes,
      wires('n.output > neg.input-a', 'neg.output > r.in', 'r.out > m.input')
    );
    expect(ports.get('neg')?.get('output')).toMatchObject({ float: 'binary32' });
    expect(ports.get('m')?.get('input')).toEqual(ports.get('neg')?.get('output'));
  });

  it('with nothing on it, what it feeds is as with a free input', () => {
    // ROL takes its amount from the node when its port is free, and nothing from one that waits
    const shift = op('rol', 'rotate-left', { amount: 1 });
    const nodes = [number('n', 1n, 8), dot('r'), dot('q'), shift];
    const free = valuesOf(nodes, wires('n.output > rol.input-a')).get('rol');
    const fed = valuesOf(
      nodes,
      wires('n.output > rol.input-a', 'r.out > q.in', 'q.out > rol.input-b')
    );
    expect(free?.get('output')).toMatchObject({ value: 2n });
    expect(fed.get('rol')).toEqual(free);
    expect([...(fed.get('q') ?? [])]).toEqual([]);
  });

  it('a source that has no value is still a source', () => {
    const nodes = [op('add', 'add'), dot('r'), monitor('m')];
    const ports = valuesOf(nodes, wires('add.output > r.in', 'r.out > m.input'));
    expect(ports.get('m')?.has('input')).toBe(true);
    expect(ports.get('m')?.get('input')).toBeNull();
  });

  it('the red of its source, on both its sockets and on what it feeds', () => {
    const nodes = [node('gone', { type: 'number', refId: 'nowhere' }), dot('a'), dot('b')];
    const red = redPorts(
      [...nodes, monitor('m'), monitor('other')],
      wires('gone.output > a.in', 'a.out > b.in', 'b.out > m.input')
    );
    for (const [id, port] of [
      ['a', 'in'],
      ['a', 'out'],
      ['b', 'in'],
      ['b', 'out'],
      ['m', 'input'],
    ]) {
      expect(red).toContain(key(id, port));
    }
    expect(red).not.toContain(key('other', 'input'));
  });

  it('in a loop, only a file has one, there is no value and the loop’s wires are red', () => {
    const nodes = [dot('a'), dot('b'), op('not', 'bitwise-not'), monitor('m')];
    const only = wires('a.out > b.in', 'b.out > a.in', 'a.out > m.input');
    expect(valuesOf(nodes, only).get('m')?.get('input')).toBeNull();
    expect([...redPorts(nodes, only)].sort()).toEqual([key('a', 'in'), key('b', 'in')]);
    const through = wires('not.output > a.in', 'a.out > not.input-a');
    expect(valuesOf(nodes, through).get('not')?.get('output')).toBeNull();
    expect([...redPorts(nodes, through)].sort()).toEqual([key('a', 'in'), key('not', 'input-a')]);
    expect(rerouteCarries(nodes, only, 'a')).toBe('number');
  });
});

describe('what a Reroute carries', () => {
  const nodes = [
    number('n', 1n, 8),
    node('s', { type: 'switch', on: true }),
    dot('a'),
    dot('b'),
    dot('c'),
    monitor('m'),
    bits('bits'),
  ];
  const carries = (id: string, ...list: string[]) => rerouteCarries(nodes, wires(...list), id);

  it('its source decides', () => {
    expect(carries('b', 'n.output > a.in', 'a.out > b.in')).toBe('number');
    expect(carries('b', 'n.mapper-a > a.in', 'a.out > b.in')).toBe('mapper');
    expect(carries('a', 's.output > a.in', 'a.out > m.input')).toBe('bit');
  });

  it('with none, what it feeds does, through other Reroutes and beside it', () => {
    expect(carries('a', 'a.out > b.in', 'b.out > bits.input-mapper')).toBe('mapper');
    // `c` feeds nothing, but a wire into `a` would feed the mapper as well
    expect(carries('c', 'a.out > b.in', 'a.out > c.in', 'b.out > bits.input-mapper')).toBe(
      'mapper'
    );
  });

  it('with neither, either', () => {
    expect(carries('a')).toBeNull();
    expect(carries('b', 'a.out > b.in')).toBeNull();
    expect(allowed(nodes, [], 'n.output > a.in')).toBe(true);
    expect(allowed(nodes, [], 'n.mapper-a > a.in')).toBe(true);
    expect(allowed(nodes, [], 'a.out > m.input')).toBe(true);
    expect(allowed(nodes, [], 'a.out > bits.input-mapper')).toBe(true);
  });

  it('a wire that would mix the two is refused, wherever the Reroutes are', () => {
    const toMapper = wires('a.out > b.in', 'b.out > bits.input-mapper');
    expect(allowed(nodes, toMapper, 'n.output > a.in')).toBe(false);
    expect(allowed(nodes, toMapper, 'n.mapper-a > a.in')).toBe(true);
    expect(allowed(nodes, toMapper, 'b.out > m.input')).toBe(false);
    expect(allowed(nodes, toMapper, 'a.out > m.input')).toBe(false);
    const fromNumber = wires('n.output > a.in', 'a.out > b.in');
    expect(allowed(nodes, fromNumber, 'b.out > bits.input-mapper')).toBe(false);
    expect(allowed(nodes, fromNumber, 'b.out > m.input')).toBe(true);
    // Its own wire would be replaced, and it feeds nothing: what it carried doesn't count
    expect(allowed(nodes, fromNumber, 'n.mapper-a > b.in')).toBe(true);
    expect(allowed(nodes, fromNumber, 'b.out > a.in')).toBe(false);
  });
});

describe('a mapper through Reroutes', () => {
  const at = (source: CalculatorNode) => [source, dot('a'), dot('b'), color('c'), bits('bits')];
  const c32 = wires('n.mapper-a > a.in', 'a.out > b.in', 'b.out > c.input-color32');

  it('its width is judged by the Number at the other end', () => {
    expect(redPorts(at(number('n', 1n, 32)), c32).size).toBe(0);
    expect([...redPorts(at(number('n', 1n, 16)), c32)]).toEqual([key('c', 'input-color32')]);
  });

  it('a C32 and a channel conflict only when the C32 really has a source', () => {
    const nodes = [number('n', 1n, 8), ...at(number('r', 1n, 32)).slice(1)];
    const channel = wires('n.mapper-a > c.input-r', 'b.out > c.input-color32');
    expect(redPorts(nodes, channel).size).toBe(0);
    const channels = getColor32MapperEditableChannels(
      nodes[3],
      sourceEdges(nodes, channel),
      new Set()
    );
    expect(channels).toEqual({ r: true, g: false, b: false, a: false });
    expect(
      redPorts([...nodes, number('w', 1n, 32)], [...channel, ...wires('w.mapper-a > b.in')])
    ).toContain(key('c', 'input-r'));
  });

  it('edits the Number at the other end', () => {
    const nodes = at(number('n', 1n, 32));
    const edges = [...c32, ...wires('b.out > bits.input-mapper')];
    useDocumentStore.getState().reset();
    useDocumentStore
      .getState()
      .addSheet({ ...createCalculatorSheet('calc', 'Calculator A'), nodes, edges });
    useCalculatorStore.getState().reset();
    useCalculatorStore.getState().setSheet('calc');
    const stored = () => {
      const sheet = useDocumentStore.getState().sheets.calc;
      return sheet.type === 'calculator' ? (sheet.nodes[0] as { int: bigint }).int : null;
    };
    const sources = sourceEdges(nodes, edges);
    const value = { value: 1n, bits: 32 as const, signed: false };

    const { result: mapper } = renderHook(() =>
      useBitsMapperHandler({ node: nodes[4], edges: sources, value })
    );
    mapper.current.handleBitsValueChange(5n);
    expect(stored()).toBe(5n);

    const all = { r: true, g: true, b: true, a: true };
    const { result: channels } = renderHook(() =>
      useColor32MapperHandler({ node: nodes[3], edges: sources, value, editableChannels: all })
    );
    channels.current.handleColor32ComponentChange(1)(0xff);
    expect(stored()).toBe(0xff01n);
  });
});

describe('sourceEdges', () => {
  it('is the sheet’s own list without a Reroute, and the same one while only nodes move', () => {
    const edges = wires('n.output > m.input');
    const nodes = [number('n', 1n, 8), monitor('m')];
    expect(sourceEdges(nodes, edges)).toBe(edges);
    const bent = wires('n.output > r.in', 'r.out > m.input');
    const first = sourceEdges([...nodes, dot('r')], bent);
    expect(first).toEqual(wires('n.output > r.in', 'n.output > m.input'));
    expect(sourceEdges([...nodes, { ...dot('r'), x: 50 }], bent)).toBe(first);
  });
});
