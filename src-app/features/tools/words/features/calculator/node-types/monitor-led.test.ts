/**
 * The LED monitor: lit and unlit, the chip under the light, its colour, and its copy text.
 * Spec: docs/en/architecture/sheets/calculator/nodes/MONITOR.md, "LED Monitor".
 */
import { maskInt } from '@shared/format/common/int-value';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { Edge } from '@features/node-canvas/graph/edges';
import { ComputedValue, computeNodeValues } from '../hooks/use-node-values';
import { NODE_MODELS } from './models';
import {
  isLedLit,
  ledChip,
  ledColorOf,
  ledMonitorCopyText,
  ledMonitorModel,
  LedMonitorNode,
} from './monitor-led/model';
import { monitorEmptyState } from './monitor-number/model';

const value = (v: bigint, bits: BitIntResolution, signed = false): ComputedValue => ({
  value: v,
  bits,
  signed,
});

const led: LedMonitorNode = { id: 'led', type: 'monitor', x: 0, y: 0, monitorType: 'led' };

function number(id: string, int: bigint, bits: 8 | 16 | 32 | 1024, signed = false): CalculatorNode {
  return {
    id,
    type: 'number',
    x: 0,
    y: 0,
    refId: null,
    int: maskInt(int, bits),
    intResolution: bits,
    signMap: signed ? { [`0:${bits}`]: true } : {},
  };
}

const edge = (from: string, to: string, port = 'input'): Edge => ({
  from: { node: from, port: 'output' },
  to: { node: to, port },
});

/** The value an LED fed by `nodes` / `edges` shows */
function ledValue(nodes: CalculatorNode[], edges: Edge[]): ComputedValue {
  const ports = computeNodeValues([...nodes, led], edges, new Map()).ports;
  return ledMonitorModel.value(led, ports.get('led'));
}

describe('LED monitor: lit when the value is non-zero', () => {
  it.each([1, 8, 1024] as const)('at %i bits: 0 is unlit, 1 and the top bit are lit', bits => {
    expect(isLedLit(value(0n, bits))).toBe(false);
    expect(isLedLit(value(1n, bits))).toBe(true);
    expect(isLedLit(value(1n << BigInt(bits - 1), bits))).toBe(true);
  });

  it('a signed value lights by its bits: -1 and the minimum are lit, 0 is not', () => {
    expect(isLedLit(value(maskInt(-1n, 8), 8, true))).toBe(true);
    expect(isLedLit(value(0x80n, 8, true))).toBe(true);
    expect(isLedLit(value(0n, 8, true))).toBe(false);
  });

  it('no value is unlit', () => {
    expect(isLedLit(null)).toBe(false);
  });

  it('an LT result and an 8-bit value reach it through the graph', () => {
    const lt = {
      ...NODE_MODELS.operation.create({ x: 0, y: 0 }, { operation: 'less-than' }),
      id: 'lt',
    };
    const below = ledValue(
      [number('a', 3n, 8), number('b', 5n, 8), lt],
      [edge('a', 'lt', 'input-a'), edge('b', 'lt', 'input-b'), edge('lt', 'led')]
    );
    expect(below).toEqual(value(1n, 1));
    expect(isLedLit(below)).toBe(true);

    const above = ledValue(
      [number('a', 5n, 8), number('b', 3n, 8), lt],
      [edge('a', 'lt', 'input-a'), edge('b', 'lt', 'input-b'), edge('lt', 'led')]
    );
    expect(isLedLit(above)).toBe(false);

    expect(isLedLit(ledValue([number('n', 42n, 8)], [edge('n', 'led')]))).toBe(true);
    expect(isLedLit(ledValue([number('n', 0n, 8)], [edge('n', 'led')]))).toBe(false);
  });

  it('unconnected, it has no value, and no empty-state text (the body shows `?`)', () => {
    expect(ledValue([], [])).toBeNull();
    expect(ledChip(null)).toBeNull();
    // the shared rule still says "no value": the LED body draws it as an unlit lens and `?`
    expect(monitorEmptyState('monitor.led', null)).toBe('noValue');
  });
});

describe('LED monitor: the chip under the light', () => {
  it('shows the width and the value', () => {
    expect(ledChip(value(1n, 1))).toEqual({ bits: '1 BIT', value: '1' });
    expect(ledChip(value(0n, 1))).toEqual({ bits: '1 BIT', value: '0' });
    expect(ledChip(value(42n, 8))).toEqual({ bits: '8 BIT', value: '42' });
    expect(ledChip(value(1n << 1023n, 1024))?.bits).toBe('1024 BIT');
  });

  it('reads the value by its own sign', () => {
    expect(ledChip(value(0xffn, 8, true))).toEqual({ bits: '8 BIT', value: '-1' });
    expect(ledChip(value(0xffn, 8, false))).toEqual({ bits: '8 BIT', value: '255' });
    // a signed Number on the wire keeps its sign
    expect(ledChip(ledValue([number('n', -16n, 16, true)], [edge('n', 'led')]))).toEqual({
      bits: '16 BIT',
      value: '-16',
    });
  });
});

describe('LED monitor: colour', () => {
  it('absent is green; a known colour is its own', () => {
    expect(ledColorOf(led)).toBe('green');
    for (const ledColor of ['green', 'red', 'amber', 'blue'] as const) {
      expect(ledColorOf({ ...led, ledColor })).toBe(ledColor);
    }
  });

  it('a colour this version does not know reads as green', () => {
    expect(ledColorOf({ ledColor: 'white' })).toBe('green');
  });
});

describe('LED monitor: copy text', () => {
  it('copies `Value: <v>` as the chip shows it, and null without a value', () => {
    expect(ledMonitorCopyText(led, value(1n, 1))).toBe('Value: 1');
    expect(ledMonitorCopyText(led, value(0n, 1))).toBe('Value: 0');
    expect(ledMonitorCopyText(led, value(42n, 8))).toBe('Value: 42');
    expect(ledMonitorCopyText(led, value(0xffn, 8, true))).toBe('Value: -1');
    expect(ledMonitorCopyText(led, null)).toBeNull();
  });
});
