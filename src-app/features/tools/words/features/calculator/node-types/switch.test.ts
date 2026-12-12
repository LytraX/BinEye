/**
 * The Switch: its value both ways, its copy text, and the value on a wire into a gate and a
 * monitor. Spec: docs/en/architecture/sheets/calculator/nodes/OPERATION.md, "The Switch node".
 */
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { Edge } from '@features/node-canvas/graph/edges';
import { computeNodeValues } from '../hooks/use-node-values';
import { NODE_MODELS } from './models';
import { switchCopyText, switchModel, SwitchNode } from './switch/model';

const toggle = (on: boolean, id = 'sw'): SwitchNode => ({ id, type: 'switch', x: 0, y: 0, on });

const edge = (from: string, to: string, port = 'input'): Edge => ({
  from: { node: from, port: 'output' },
  to: { node: to, port },
});

function values(nodes: CalculatorNode[], edges: Edge[]) {
  return computeNodeValues(nodes, edges, new Map()).ports;
}

describe('Switch', () => {
  it('sends 1 when on and 0 when off: one bit, unsigned', () => {
    const inputs = { value: () => null, source: () => undefined };
    expect(switchModel.compute(toggle(true), inputs, { references: new Map() })).toEqual([
      ['output', { value: 1n, bits: 1, signed: false }],
    ]);
    expect(switchModel.compute(toggle(false), inputs, { references: new Map() })).toEqual([
      ['output', { value: 0n, bits: 1, signed: false }],
    ]);
  });

  it('has one transmitter, `output`, at the Number output position, and no receiver', () => {
    expect(switchModel.ports(toggle(false))).toEqual([
      { id: 'output', type: 'transmitter', x: 1, y: 0.5, dataType: 'number' },
    ]);
  });

  it('shows the value it sends', () => {
    const ports = values([toggle(true)], []);
    expect(switchModel.value(toggle(true), ports.get('sw'))).toEqual({
      value: 1n,
      bits: 1,
      signed: false,
    });
  });

  it('copies `Value: 1` and `Value: 0`, never null', () => {
    expect(switchCopyText(toggle(true))).toBe('Value: 1');
    expect(switchCopyText(toggle(false))).toBe('Value: 0');
  });

  it('drives a gate and a monitor', () => {
    const and = {
      ...NODE_MODELS.operation.create({ x: 0, y: 0 }, { operation: 'bitwise-and' }),
      id: 'and',
    };
    const mon = { ...NODE_MODELS['monitor.bits'].create({ x: 0, y: 0 }), id: 'mon' };
    const edges = [edge('a', 'and', 'input-a'), edge('b', 'and', 'input-b'), edge('and', 'mon')];
    const run = (a: boolean, b: boolean) =>
      values([toggle(a, 'a'), toggle(b, 'b'), and, mon], edges)
        .get('mon')
        ?.get('input');

    expect(run(true, true)).toEqual({ value: 1n, bits: 1, signed: false });
    expect(run(true, false)).toEqual({ value: 0n, bits: 1, signed: false });
    expect(run(false, false)).toEqual({ value: 0n, bits: 1, signed: false });
  });
});
