import '@i18n';
import { BitOperations } from '@shared/domain/blocks';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { Edge } from '@features/node-canvas/graph/edges';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useDocumentStore } from '@/words/stores/document-store';
import { createCalculatorSheet, createNumberSheet } from '@/words/stores/document/sheets';
import { modelOf } from '../node-types/models';
import { calculatorPortHover } from './port-hover';

const node = (id: string, fields: object) => ({ id, x: 0, y: 0, ...fields }) as CalculatorNode;
const number = (id: string) =>
  node(id, { type: 'number', refId: null, int: 1n, intResolution: 8, signMap: {} });
const operation = (id: string, op: string, fields: object = {}) =>
  node(id, { type: 'operation', operation: op, ...fields });
const edge = (from: string, fromPort: string, to: string, toPort: string): Edge => ({
  from: { node: from, port: fromPort },
  to: { node: to, port: toPort },
});

function show(nodes: CalculatorNode[], edges: Edge[] = []) {
  useDocumentStore.getState().addSheet({
    ...createCalculatorSheet('calc', 'Calculator A'),
    nodes,
    edges,
  });
  useCalculatorStore.getState().reset();
  useCalculatorStore.getState().setSheet('calc');
  return (id: string, port: string) => {
    const of = nodes.find(n => n.id === id) as CalculatorNode;
    const definition = modelOf(of)
      ?.ports(of)
      .find(p => p.id === port);
    if (!definition) throw new Error(`${id} has no port ${port}`);
    return calculatorPortHover(id, definition);
  };
}

beforeEach(() => useDocumentStore.getState().reset());

describe('a calculator port’s hover', () => {
  it('a free port: what it carries, its side, not wired, then its own description', () => {
    const hover = show([
      operation('div', BitOperations.Div),
      operation('mux', BitOperations.Mux, { inputCount: 4 }),
      node('led', { type: 'monitor', monitorType: 'led' }),
      node('switch', { type: 'switch', on: false }),
      node('bits', { type: 'mapper', mapType: 'bits' }),
    ]);
    expect(hover('div', 'input-b')).toBe('DIVISOR: a number in. Not wired.\nDivisor');
    expect(hover('mux', 'select')).toBe(
      'SEL: a number in. Not wired.\nWhich input to send on, 0 is the top one'
    );
    expect(hover('led', 'input')).toBe('A number in. Not wired.');
    expect(hover('switch', 'output')).toBe('One bit: yes or no, out. Not wired.');
    expect(hover('bits', 'input-mapper')).toBe('A mapper link in. Not wired.');
  });

  it('a wired port: from or to which nodes, by their titles', () => {
    useDocumentStore.getState().addSheet(createNumberSheet('sheet-1', 'Mask'));
    const hover = show(
      [
        number('n'),
        node('link', { type: 'number', refId: 'sheet-1' }),
        node('gone', { type: 'number', refId: 'no-such-sheet' }),
        operation('add', BitOperations.Add, { wrap: true, flags: ['carry'] }),
        operation('and', BitOperations.BitwiseAnd),
        node('led', { type: 'monitor', monitorType: 'led' }),
        node('bits', { type: 'mapper', mapType: 'bits' }),
      ],
      [
        edge('n', 'output', 'add', 'input-a'),
        edge('link', 'output', 'add', 'input-b'),
        edge('gone', 'output', 'and', 'input-a'),
        edge('n', 'output', 'and', 'input-b'),
        edge('add', 'carry', 'led', 'input'),
        edge('n', 'mapper-a', 'bits', 'input-mapper'),
      ]
    );
    expect(hover('add', 'input-b')).toBe('B: a number in. Wired from "Mask".\nSecond value');
    expect(hover('and', 'input-a')).toBe('A: a number in. Wired from Number Link.\nValue');
    expect(hover('add', 'carry')).toBe('One bit: yes or no, out. Wired to LED Monitor.\nCarry out');
    expect(hover('n', 'output')).toBe('A number out. Wired to ADD and AND.');
    expect(hover('n', 'mapper-a')).toBe('A mapper link out. Wired to Bits Mapper.');
    expect(hover('bits', 'input-mapper')).toBe('A mapper link in. Wired from Number.');
  });

  it('a Reroute’s: what its wire carries, or that either will do', () => {
    const dot = (id: string) => node(id, { type: 'reroute', angleIn: 180, angleOut: 0 });
    const hover = show(
      [
        number('n'),
        node('switch', { type: 'switch', on: false }),
        node('bits', { type: 'mapper', mapType: 'bits' }),
        dot('a'),
        dot('b'),
        dot('c'),
        dot('free'),
      ],
      [
        edge('n', 'mapper-a', 'a', 'in'),
        edge('a', 'out', 'b', 'in'),
        edge('b', 'out', 'bits', 'input-mapper'),
        edge('switch', 'output', 'c', 'in'),
      ]
    );
    expect(hover('a', 'in')).toBe('A mapper link in. Wired from Number.');
    expect(hover('b', 'out')).toBe('A mapper link out. Wired to Bits Mapper.');
    expect(hover('b', 'in')).toBe('A mapper link in. Wired from Reroute.');
    expect(hover('c', 'out')).toBe('One bit: yes or no, out. Not wired.');
    expect(hover('free', 'in')).toBe('A number or a mapper link in. Not wired.');
  });

  it('past three targets the rest are counted', () => {
    const monitors = [1, 2, 3, 4].map(i =>
      node(`m${i}`, { type: 'monitor', monitorType: 'number' })
    );
    const hover = show(
      [number('n'), ...monitors],
      monitors.map(m => edge('n', 'output', m.id, 'input'))
    );
    expect(hover('n', 'output')).toBe(
      'A number out. Wired to Number Monitor, Number Monitor and 2 more.'
    );
  });
});
