import '@i18n';
import { BitOperations } from '@shared/domain/blocks';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { Edge } from '@shared/domain/edges';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useDocumentStore } from '@/words/stores/document-store';
import { createCalculatorSheet, createNumberSheet } from '@shared/tools/words/edit/sheets';
import { modelOf, NODE_MODELS } from '@shared/tools/words/node-types/models';
import { integerWordsPortId } from '@shared/tools/words/node-types/selector-integer-words/ports';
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
    expect(hover('and', 'input-a')).toBe(
      'Comes from an invalid port\nA: a number in. Wired from Number Link.\nValue'
    );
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

describe('why a port is invalid, first in its hover', () => {
  const wide = (id: string, intResolution: number, int = 1n) =>
    node(id, { type: 'number', refId: null, int, intResolution, signMap: {} });
  const gone = (id: string) => node(id, { type: 'number', refId: 'no-such-sheet' });
  const dot = (id: string) => node(id, { type: 'reroute', angleIn: 180, angleOut: 0 });
  const color32 = node('map', { type: 'mapper', mapType: 'color32' });
  const reason = (hover: ReturnType<typeof show>, id: string, port: string) =>
    hover(id, port)?.split('\n')[0];

  it('every kind with a rule of its own has the words for it', () => {
    for (const model of Object.values(NODE_MODELS) as { kind: string }[]) {
      expect([model.kind, 'invalidReason' in model]).toEqual([model.kind, 'invalidPorts' in model]);
    }
  });

  it('comes before what the port carries and its description', () => {
    const hover = show(
      [wide('a', 8), wide('zero', 8, 0n), operation('div', BitOperations.Div)],
      [edge('a', 'output', 'div', 'input-a'), edge('zero', 'output', 'div', 'input-b')]
    );
    expect(hover('div', 'input-b')).toBe(
      'Division by zero\nDIVISOR: a number in. Wired from Number.\nDivisor'
    );
    expect(hover('div', 'input-a')).not.toContain('Division');
  });

  it('a float operand says the value’s width and the format’s', () => {
    const hover = show(
      [wide('a', 16), operation('fadd', BitOperations.FloatAdd, { format: 'binary32' })],
      [edge('a', 'output', 'fadd', 'input-a')]
    );
    expect(reason(hover, 'fadd', 'input-a')).toBe('A 16-bit value; binary32 is 32 bits');
  });

  it('a wrong width: the Color RGBA selector, the composers, the Color32 mapper', () => {
    const hover = show(
      [
        wide('n', 16),
        node('rgba', { type: 'selector', selectorType: 'color-rgba' }),
        node('color', { type: 'composer', composerType: 'color-rgba' }),
        node('words', {
          type: 'composer',
          composerType: 'integer-words',
          wordBits: 8,
          wordCount: 2,
        }),
        color32,
        node('map2', { type: 'mapper', mapType: 'color32' }),
      ],
      [
        edge('n', 'output', 'rgba', 'input'),
        edge('n', 'output', 'color', 'input-g'),
        edge('n', 'output', 'words', 'input-0'),
        edge('n', 'mapper-a', 'map', 'input-color32'),
        edge('n', 'mapper-a', 'map2', 'input-b'),
      ]
    );
    expect(reason(hover, 'rgba', 'input')).toBe('Takes 32 bits, not 16');
    expect(reason(hover, 'color', 'input-g')).toBe('Takes up to 8 bits, not 16');
    expect(reason(hover, 'words', 'input-0')).toBe('Takes up to 8 bits, not 16');
    expect(reason(hover, 'map', 'input-color32')).toBe('Takes 32 bits, not 16');
    expect(reason(hover, 'map2', 'input-b')).toBe('Takes 8 bits, not 16');
  });

  it('a Color32 mapper’s channel beside C32', () => {
    const hover = show(
      [wide('n', 32), wide('r', 8), color32],
      [edge('n', 'mapper-a', 'map', 'input-color32'), edge('r', 'mapper-a', 'map', 'input-r')]
    );
    expect(reason(hover, 'map', 'input-r')).toBe('C32 is wired too, and it has all four channels');
    expect(reason(hover, 'map', 'input-color32')).toMatch(/^C32: a mapper link in/);
  });

  it('selector outputs past the input', () => {
    const hover = show(
      [
        wide('n', 16),
        node('bits', {
          type: 'selector',
          selectorType: 'bit-range',
          ranges: [
            { id: 'range-in', start: 0, length: 8 },
            { id: 'range-past', start: 12, length: 8 },
          ],
        }),
        node('words', {
          type: 'selector',
          selectorType: 'integer-words',
          selections: [{ bits: 8, index: 3 }],
        }),
      ],
      [edge('n', 'output', 'bits', 'input'), edge('n', 'output', 'words', 'input')]
    );
    expect(reason(hover, 'bits', 'range-past')).toBe('Ends past the 16-bit input');
    expect(reason(hover, 'bits', 'range-in')).not.toContain('past');
    expect(reason(hover, 'words', integerWordsPortId({ bits: 8, index: 3 }))).toBe(
      'The 16-bit input has no such word'
    );
  });

  it('a Number Link without its sheet, and what it feeds, whose own rule it wins over', () => {
    const hover = show(
      [gone('link'), wide('n', 32), operation('div', BitOperations.Div), color32],
      [
        edge('link', 'output', 'div', 'input-b'),
        edge('n', 'mapper-a', 'map', 'input-color32'),
        edge('link', 'mapper-a', 'map', 'input-r'),
      ]
    );
    expect(reason(hover, 'link', 'output')).toBe('The linked number sheet is gone');
    expect(reason(hover, 'link', 'mapper-a')).toBe('The linked number sheet is gone');
    expect(reason(hover, 'div', 'input-b')).toBe('Comes from an invalid port');
    expect(reason(hover, 'map', 'input-r')).toBe('Comes from an invalid port');
  });

  it('passes through Reroutes, and a port’s own rule sees the value past them', () => {
    const hover = show(
      [
        gone('link'),
        wide('zero', 8, 0n),
        dot('a'),
        dot('b'),
        dot('c'),
        operation('and', BitOperations.BitwiseAnd),
        operation('mod', BitOperations.Mod),
      ],
      [
        edge('link', 'output', 'a', 'in'),
        edge('a', 'out', 'b', 'in'),
        edge('b', 'out', 'and', 'input-a'),
        edge('zero', 'output', 'c', 'in'),
        edge('c', 'out', 'mod', 'input-b'),
      ]
    );
    for (const [id, port] of [
      ['a', 'in'],
      ['a', 'out'],
      ['b', 'in'],
      ['b', 'out'],
      ['and', 'input-a'],
    ]) {
      expect([id, port, reason(hover, id, port)]).toEqual([id, port, 'Comes from an invalid port']);
    }
    expect(reason(hover, 'mod', 'input-b')).toBe('Division by zero');
    expect(reason(hover, 'c', 'out')).toBe('A number out. Wired to MOD.');
  });

  it('a loop, which only a file has', () => {
    const hover = show(
      [operation('x', BitOperations.BitwiseNot), operation('div', BitOperations.Div)],
      [edge('x', 'output', 'div', 'input-b'), edge('div', 'output', 'x', 'input-a')]
    );
    expect(reason(hover, 'div', 'input-b')).toBe('Its wire is part of a loop');
    expect(reason(hover, 'x', 'input-a')).toBe('Its wire is part of a loop');
  });
});
