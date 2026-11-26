/**
 * The Bit Range selector's model: ranges and their limits, ports, values and validity.
 * Spec: docs/en/architecture/sheets/calculator/nodes/SELECTOR.md §3.
 */
import { maskInt } from '@shared/format/common/int-value';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { Edge, portKey } from '@features/node-canvas/graph/edges';
import { getInvalidPorts } from '../helpers/connection-helpers';
import { computeNodeValues } from '../hooks/use-node-values';
import { NODE_MODELS } from './models';
import { bitRangeSelectorModel, BitRangeSelectorNode } from './selector-bit-range/model';
import {
  BitRange,
  bitRangeDescription,
  bitRangeLabel,
  bitRangeResolution,
  clampBitRange,
  nextBitRange,
} from './selector-bit-range/ranges';

function selector(ranges?: BitRange[]): BitRangeSelectorNode {
  const { ranges: _, ...node } = bitRangeSelectorModel.create({ x: 0, y: 0 });
  return { ...node, id: 'sel', ...(ranges ? { ranges } : {}) };
}

function number(value: bigint, bits: BitIntResolution): CalculatorNode {
  return {
    id: 'num',
    type: 'number',
    x: 0,
    y: 0,
    refId: null,
    int: maskInt(value, bits),
    intResolution: bits,
    signMap: {},
  };
}

const INPUT: Edge = { from: { node: 'num', port: 'output' }, to: { node: 'sel', port: 'input' } };

/** The selector's port values and invalid ports, fed by a Number (or nothing) */
function evaluate(node: BitRangeSelectorNode, input?: [bigint, BitIntResolution]) {
  const nodes: CalculatorNode[] = input ? [number(...input), node] : [node];
  const edges = input ? [INPUT] : [];
  const { ports, bitResolutionMap } = computeNodeValues(nodes, edges, new Map());
  const invalid = getInvalidPorts(nodes, edges, {
    portValues: ports,
    nodeBitResolutions: bitResolutionMap,
    references: new Map(),
  });
  return {
    value: (port: string) => ports.get('sel')?.get(port),
    invalidKeys: invalid,
  };
}

const range = (id: string, start: number, length: number): BitRange => ({ id, start, length });

describe('Bit Range: create', () => {
  it('starts with one range, bits 0–7, with its own id', () => {
    const create = () => NODE_MODELS['selector.bit-range'].create({ x: 1, y: 2 });
    const node = create();
    const [first] = node.ranges ?? [];
    expect(node).toEqual({
      id: node.id,
      type: 'selector',
      x: 1,
      y: 2,
      selectorType: 'bit-range',
      ranges: [{ id: first.id, start: 0, length: 8 }],
    });
    expect(first.id).not.toBe(node.id);
    expect(create().ranges?.[0].id).not.toBe(first.id);
  });
});

describe('Bit Range: limits and the next range', () => {
  it.each([
    [
      { start: 4, length: 8 },
      { start: 4, length: 8 },
    ],
    [
      { start: -3, length: 8 },
      { start: 0, length: 8 },
    ],
    [
      { start: 4, length: 0 },
      { start: 4, length: 1 },
    ],
    [
      { start: 0, length: 5000 },
      { start: 0, length: 1024 },
    ],
    // The start keeps its value; the length shrinks to end at bit 1023
    [
      { start: 1020, length: 8 },
      { start: 1020, length: 4 },
    ],
    [
      { start: 4000, length: 8 },
      { start: 1023, length: 1 },
    ],
  ])('clampBitRange(%p) is %p', (input, clamped) => {
    expect(clampBitRange(input)).toEqual(clamped);
  });

  it('a new range starts right after the last one, as long, within the limits', () => {
    expect(nextBitRange([])).toEqual({ start: 0, length: 8 });
    expect(nextBitRange([range('a', 0, 8)])).toEqual({ start: 8, length: 8 });
    expect(nextBitRange([range('a', 0, 8), range('b', 4, 3)])).toEqual({ start: 7, length: 3 });
    expect(nextBitRange([range('a', 1016, 8)])).toEqual({ start: 1023, length: 1 });
  });
});

describe('Bit Range: ports', () => {
  it('one output per range, its id the range id, labelled and anchored to its row', () => {
    const node = selector([range('a', 8, 8), range('b', 31, 1), range('c', 0, 20)]);
    const ports = bitRangeSelectorModel.ports(node);
    expect(ports[0]).toMatchObject({ id: 'input', type: 'receiver' });
    const outputs = ports.slice(1);
    expect(outputs.map(def => [def.id, def.label, def.bitResolution])).toEqual([
      ['a', '8–15', 8],
      ['b', '31', 8],
      ['c', '0–19', 32],
    ]);
    outputs.forEach((def, index) => {
      expect(def).toMatchObject({
        type: 'transmitter',
        x: 1,
        y: (index + 1) / 4,
        positionMode: 'anchor',
        anchorId: def.id,
        anchorAlign: null,
        anchorVerticalAlign: 'center',
      });
    });
    expect(outputs[0].description).toEqual({
      key: 'tools.words.nodes.bitRange.rangeDescription',
      values: { range: '8–15', length: 8 },
    });
    expect(outputs[1].description).toEqual({
      key: 'tools.words.nodes.bitRange.bitDescription',
      values: { bit: 31 },
    });
  });

  it('a stored selector without ranges has the input only', () => {
    expect(bitRangeSelectorModel.ports(selector()).map(def => def.id)).toEqual(['input']);
  });

  it.each([
    [1, 8],
    [8, 8],
    [9, 16],
    [20, 32],
    [33, 64],
    [1024, 1024],
  ])('a %i-bit range is %i bits wide', (length, bits) => {
    expect(bitRangeResolution(length)).toBe(bits);
  });

  it('labels and descriptions', () => {
    expect(bitRangeLabel({ start: 0, length: 1024 })).toBe('0–1023');
    expect(bitRangeDescription({ start: 0, length: 1024 })).toMatchObject({
      values: { range: '0–1023', length: 1024 },
    });
  });
});

describe('Bit Range: values', () => {
  const node = selector([
    range('low', 0, 8),
    range('nibbles', 4, 8),
    range('bit31', 31, 1),
    range('top', 24, 8),
    range('cross', 6, 4),
    range('all', 0, 32),
    range('bit0', 0, 1),
  ]);

  it('each range is (input >> start) & mask(length), as wide as the smallest resolution', () => {
    const { value } = evaluate(node, [0x12345678n, 32]);
    expect(value('low')).toEqual({ value: 0x78n, bits: 8, signed: false });
    expect(value('nibbles')).toEqual({ value: 0x67n, bits: 8, signed: false });
    expect(value('bit31')).toEqual({ value: 0n, bits: 8, signed: false });
    expect(value('top')).toEqual({ value: 0x12n, bits: 8, signed: false });
    // Bits 6–9 of 0x678 (0b0110_0111_1000) cross the byte boundary: 0b1001
    expect(value('cross')).toEqual({ value: 0b1001n, bits: 8, signed: false });
    expect(value('all')).toEqual({ value: 0x12345678n, bits: 32, signed: false });
    expect(value('bit0')).toEqual({ value: 0n, bits: 8, signed: false });
    expect(evaluate(node, [0x80000001n, 32]).value('bit31')).toEqual({
      value: 1n,
      bits: 8,
      signed: false,
    });
    expect(evaluate(node, [0x80000001n, 32]).value('bit0')).toEqual({
      value: 1n,
      bits: 8,
      signed: false,
    });
  });

  it('a range of a 1024-bit input', () => {
    const wide = selector([range('high', 1016, 8), range('full', 0, 1024)]);
    const input = (0xabn << 1016n) | 1n;
    const { value } = evaluate(wide, [input, 1024]);
    expect(value('high')).toEqual({ value: 0xabn, bits: 8, signed: false });
    expect(value('full')).toEqual({ value: input, bits: 1024, signed: false });
  });

  it('without an input, the ranges carry no value and nothing is invalid', () => {
    const { value, invalidKeys } = evaluate(node);
    expect(value('low')).toBeNull();
    expect(invalidKeys.size).toBe(0);
  });
});

describe('Bit Range: validity', () => {
  it('a range that ends past the input has no value and is invalid; widening restores it', () => {
    const node = selector([range('low', 0, 8), range('high', 8, 8), range('top', 24, 8)]);

    const narrow = evaluate(node, [0x1234n, 16]);
    expect(narrow.value('high')).toEqual({ value: 0x12n, bits: 8, signed: false });
    expect(narrow.value('top')).toBeNull();
    expect([...narrow.invalidKeys]).toEqual([portKey({ node: 'sel', port: 'top' })]);

    const tooNarrow = evaluate(node, [0x12n, 8]);
    expect([...tooNarrow.invalidKeys]).toEqual([
      portKey({ node: 'sel', port: 'high' }),
      portKey({ node: 'sel', port: 'top' }),
    ]);
    expect(tooNarrow.value('low')).toEqual({ value: 0x12n, bits: 8, signed: false });

    const wide = evaluate(node, [0x12345678n, 32]);
    expect(wide.invalidKeys.size).toBe(0);
    expect(wide.value('top')).toEqual({ value: 0x12n, bits: 8, signed: false });
  });
});
