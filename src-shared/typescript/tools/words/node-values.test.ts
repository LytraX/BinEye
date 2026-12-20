import { normalizeNumberDefinitions, NumberSheetV2, Resolution } from '@shared/format/words';
import { maskInt } from '@shared/format/common/int-value';
import { BitIntResolution, BitOperations } from '@shared/domain/blocks';
import {
  CalculatorNode,
  CalculatorNodeMapperTypes,
  CalculatorNodeMonitorTypes,
  CalculatorNodeSelectorTypes,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import { computeNodeValues, getNodeValue } from './node-values';
import { shiftValue } from '@shared/tools/words/node-types/operation/operations';
import { connect as graphConnect, Edge, PortRef } from '@shared/domain/edges';
import {
  parseIntegerWordsPortId,
  sameSelection,
} from '@shared/tools/words/node-types/selector-integer-words/ports';

const base = { x: 0, y: 0 };

function signMapOf(bits: BitIntResolution, signed: boolean): Record<string, boolean> {
  return signed ? { [`0:${bits}`]: true } : {};
}

function number(id: string, value: bigint, bits: BitIntResolution, signed = false): CalculatorNode {
  return {
    ...base,
    id,
    type: CalculatorNodeTypes.Number,
    refId: null,
    int: maskInt(value, bits),
    // these tests store file widths (8..1024), never the 1-bit value width
    intResolution: bits as Resolution,
    signMap: signMapOf(bits, signed),
  };
}

function numberLink(id: string, refId: string): CalculatorNode {
  return { ...base, id, type: CalculatorNodeTypes.Number, refId };
}

function reference(
  id: string,
  value: bigint,
  bits: BitIntResolution,
  signed = false
): NumberSheetV2 {
  return {
    id,
    displayName: id,
    type: 'number',
    int: maskInt(value, bits),
    // sheets store file widths (8..1024), never the 1-bit value width
    intResolution: bits as Resolution,
    signMap: signMapOf(bits, signed),
    numberDefinitions: normalizeNumberDefinitions(bits as Resolution, []),
  };
}

function operation(id: string, op: string, inputCount?: number): CalculatorNode {
  return {
    ...base,
    id,
    type: CalculatorNodeTypes.Operation,
    operation: op as (typeof BitOperations)[keyof typeof BitOperations],
    ...(inputCount !== undefined && { inputCount }),
  };
}

function mapper(
  id: string,
  mapType: (typeof CalculatorNodeMapperTypes)[keyof typeof CalculatorNodeMapperTypes]
): CalculatorNode {
  return { ...base, id, type: CalculatorNodeTypes.Mapper, mapType };
}

function selector(
  id: string,
  selectorType: (typeof CalculatorNodeSelectorTypes)[keyof typeof CalculatorNodeSelectorTypes]
): CalculatorNode {
  return (
    selectorType === CalculatorNodeSelectorTypes.IntegerWords
      ? { ...base, id, type: CalculatorNodeTypes.Selector, selectorType, selections: [] }
      : { ...base, id, type: CalculatorNodeTypes.Selector, selectorType }
  ) as CalculatorNode;
}

function monitor(id: string): CalculatorNode {
  return {
    ...base,
    id,
    type: CalculatorNodeTypes.Monitor,
    monitorType: CalculatorNodeMonitorTypes.Number,
    converters: [],
    signed: false,
  };
}

/** The edges of each test graph (node arrays are built up in place) */
const graphEdges = new WeakMap<CalculatorNode[], Edge[]>();
const edgesOf = (nodes: CalculatorNode[]) => graphEdges.get(nodes) ?? [];

function ref(portRef: string): PortRef {
  const [node, port] = portRef.split(':');
  return { node, port };
}

/** Connect as the store does (graph.connect); an Integer Words port is selected first */
function connect(nodes: CalculatorNode[], from: string, to: string) {
  const fromRef = ref(from);
  const fromNode = nodes.find(n => n.id === fromRef.node) as CalculatorNode;
  const selection = parseIntegerWordsPortId(fromRef.port);
  if (fromNode.type === CalculatorNodeTypes.Selector && 'selections' in fromNode && selection) {
    const selections = fromNode.selections;
    if (!selections.some(s => sameSelection(s, selection))) {
      fromNode.selections = [...selections, selection];
    }
  }
  graphEdges.set(nodes, graphConnect(edgesOf(nodes), fromRef, ref(to)));
}

/** Per-port values, read as each node shows them (`valueCache`), plus the Number resolutions */
function evaluate(nodes: CalculatorNode[], sheets: Map<string, NumberSheetV2>) {
  const { ports, bitResolutionMap } = computeNodeValues(nodes, edgesOf(nodes), sheets);
  const valueCache = new Map(nodes.map(node => [node.id, getNodeValue(node, ports.get(node.id))]));
  return { valueCache, bitResolutionMap };
}

function values(nodes: CalculatorNode[], sheets = new Map<string, NumberSheetV2>()) {
  return evaluate(nodes, sheets).valueCache;
}

const mask = (bits: number) => (1n << BigInt(bits)) - 1n;

describe('Number nodes', () => {
  it('atomic: its value and resolution', () => {
    const result = evaluate([number('n', 0x1234n, 16)], new Map());
    expect(result.valueCache.get('n')).toEqual({ value: 0x1234n, bits: 16, signed: false });
    expect(result.bitResolutionMap.get('n')).toBe(16);
  });

  it('signed: the value carries the sign of the top word, its own or the sheet’s', () => {
    expect(values([number('n', 0x80n, 8, true)]).get('n')).toEqual({
      value: 0x80n,
      bits: 8,
      signed: true,
    });
    expect(values([number('n', 0x80n, 8)]).get('n')).toEqual({
      value: 0x80n,
      bits: 8,
      signed: false,
    });

    const sheets = new Map([['s', reference('s', 0x8000n, 16, true)]]);
    expect(values([numberLink('l', 's')], sheets).get('l')).toEqual({
      value: 0x8000n,
      bits: 16,
      signed: true,
    });
  });

  it('linked: the referenced sheet value and resolution', () => {
    const sheets = new Map([['sheet-1', reference('sheet-1', 0xdeadbeefn, 32)]]);
    const result = evaluate([numberLink('l', 'sheet-1')], sheets);
    expect(result.valueCache.get('l')).toEqual({ value: 0xdeadbeefn, bits: 32, signed: false });
    expect(result.bitResolutionMap.get('l')).toBe(32);
  });

  it('linked with a missing sheet: no value, no resolution, and nothing downstream', () => {
    const nodes = [
      numberLink('l', 'gone'),
      operation('not', BitOperations.BitwiseNot),
      monitor('m'),
    ];
    connect(nodes, 'l:output', 'not:input-a');
    connect(nodes, 'not:output', 'm:input');

    const result = evaluate(nodes, new Map());
    expect(result.valueCache.get('l')).toBeNull();
    expect(result.bitResolutionMap.has('l')).toBe(false);
    expect(result.valueCache.get('not')).toBeNull();
    expect(result.valueCache.get('m')).toBeNull();
  });

  it('a monitor shows its source value', () => {
    const nodes = [number('n', 0x2an, 8), monitor('m')];
    connect(nodes, 'n:output', 'm:input');
    expect(values(nodes).get('m')).toEqual({ value: 0x2an, bits: 8, signed: false });
  });
});

describe('AND / OR / XOR', () => {
  // Mixed widths; the result takes the widest input's width
  const inputs: [bigint, BitIntResolution][] = [
    [0xffn, 8],
    [0x0f0fn, 16],
    [0x12345678n, 32],
    [0xf0n, 8],
    [0x3cn, 8],
    [0xffffffffffffffffn, 64],
  ];
  const labels = ['a', 'b', 'c', 'd', 'e', 'f'];
  const fold = {
    [BitOperations.BitwiseAnd]: (x: bigint, y: bigint) => x & y,
    [BitOperations.BitwiseOr]: (x: bigint, y: bigint) => x | y,
    [BitOperations.BitwiseXor]: (x: bigint, y: bigint) => x ^ y,
  };

  const cases = Object.keys(fold).flatMap(op => [2, 3, 4, 5, 6].map(count => [op, count] as const));

  it.each(cases)('%s with %i inputs', (op, count) => {
    const nodes = [operation('op', op, count)];
    inputs.slice(0, count).forEach(([value, bits], i) => {
      nodes.push(number(`n${i}`, value, bits));
      connect(nodes, `n${i}:output`, `op:input-${labels[i]}`);
    });

    const used = inputs.slice(0, count);
    const bits = Math.max(...used.map(([, b]) => b));
    const expected = used.map(([v]) => v).reduce(fold[op as keyof typeof fold]) & mask(bits);

    expect(values(nodes).get('op')).toEqual({ value: expected, bits, signed: false });
  });

  it.each([
    [BitOperations.BitwiseAnd, 0x0fn],
    [BitOperations.BitwiseOr, 0x0fffn],
    [BitOperations.BitwiseXor, 0x0ff0n],
  ])('%s of 8-bit 0xFF and 16-bit 0x0F0F', (op, expected) => {
    const nodes = [operation('op', op, 2), number('a', 0xffn, 8), number('b', 0x0f0fn, 16)];
    connect(nodes, 'a:output', 'op:input-a');
    connect(nodes, 'b:output', 'op:input-b');
    expect(values(nodes).get('op')).toEqual({ value: expected, bits: 16, signed: false });
  });

  it('results are unsigned: signed operands are not sign-extended', () => {
    const nodes = [
      operation('op', BitOperations.BitwiseOr, 2),
      number('a', 0xf0n, 8, true),
      number('b', 0x0001n, 16),
    ];
    connect(nodes, 'a:output', 'op:input-a');
    connect(nodes, 'b:output', 'op:input-b');
    expect(values(nodes).get('op')).toEqual({ value: 0xf1n, bits: 16, signed: false });
  });

  it('computes with the connected inputs only; fewer than two gives no value', () => {
    const nodes = [operation('op', BitOperations.BitwiseXor, 3), number('a', 0x0fn, 8)];
    connect(nodes, 'a:output', 'op:input-a');
    expect(values(nodes).get('op')).toBeNull();

    nodes.push(number('c', 0xffn, 8));
    connect(nodes, 'c:output', 'op:input-c');
    expect(values(nodes).get('op')).toEqual({ value: 0xf0n, bits: 8, signed: false });
  });
});

describe('NOT', () => {
  it.each([
    [0x0fn, 8, 0xf0n],
    [0n, 32, 0xffffffffn],
    [0x1234n, 16, 0xedcbn],
  ] as const)('NOT %s (%i-bit)', (value, bits, expected) => {
    const nodes = [operation('not', BitOperations.BitwiseNot), number('a', value, bits)];
    connect(nodes, 'a:output', 'not:input-a');
    expect(values(nodes).get('not')).toEqual({ value: expected, bits, signed: false });
  });

  it('without an input gives no value', () => {
    expect(values([operation('not', BitOperations.BitwiseNot)]).get('not')).toBeNull();
  });
});

describe('shifts', () => {
  /** A has its top bit and bit 0 set; B is a 64-bit amount */
  function shift(op: string, bits: BitIntResolution, amount: bigint, signed: boolean) {
    const a = (1n << BigInt(bits - 1)) | 1n;
    const nodes = [operation('op', op), number('a', a, bits, signed), number('b', amount, 64)];
    connect(nodes, 'a:output', 'op:input-a');
    connect(nodes, 'b:output', 'op:input-b');
    return values(nodes).get('op');
  }

  const widths: BitIntResolution[] = [8, 16, 32, 64];
  const amounts = (w: number) => [0n, 1n, BigInt(w - 1), BigInt(w), BigInt(w + 1), 2n ** 40n];

  /** Expected result for A = top bit | 1 */
  function expected(op: string, w: number, amount: bigint, signed: boolean): bigint {
    const top = 1n << BigInt(w - 1);
    const a = top | 1n;
    const n = Number(amount);
    if (amount === 0n) return a;
    if (op === BitOperations.ShiftLeft) {
      if (n === 1) return 0b10n;
      if (n === w - 1) return top;
      return 0n;
    }
    if (op === BitOperations.ShiftRight && signed) {
      if (n === 1) return top | (top >> 1n);
      return mask(w);
    }
    // >>> and unsigned >>
    if (n === 1) return top >> 1n;
    if (n === w - 1) return 1n;
    return 0n;
  }

  const cases = [
    BitOperations.ShiftLeft,
    BitOperations.ShiftRight,
    BitOperations.ShiftRightUnsigned,
  ]
    .flatMap(op => [false, true].map(signed => [op, signed] as const))
    .flatMap(([op, signed]) =>
      widths.flatMap(w => amounts(w).map(amount => [op, signed, w, amount] as const))
    );

  // 4.1 (T4): `<<` and `>>` carry A's sign, `>>>` is unsigned
  it.each(cases)('%s signed=%s, %i-bit A, amount %s', (op, signed, w, amount) => {
    expect(shift(op, w, amount, signed)).toEqual({
      value: expected(op, w, amount, signed),
      bits: w,
      signed: op !== BitOperations.ShiftRightUnsigned && signed,
    });
  });

  it('signed 8-bit -16 >> 2 is -4 (0xFC), signed; >>> 2 is 60, unsigned', () => {
    const run = (op: string) => {
      const nodes = [operation('op', op), number('a', 0xf0n, 8, true), number('b', 2n, 8)];
      connect(nodes, 'a:output', 'op:input-a');
      connect(nodes, 'b:output', 'op:input-b');
      return values(nodes).get('op');
    };
    expect(run(BitOperations.ShiftRight)).toEqual({ value: 0xfcn, bits: 8, signed: true });
    expect(run(BitOperations.ShiftRightUnsigned)).toEqual({ value: 60n, bits: 8, signed: false });
  });

  it('a signed but positive A shifts in zeros with >>', () => {
    expect(shiftValue(BitOperations.ShiftRight, 0x71n, 8, 1n, true)).toBe(0x38n);
    expect(shiftValue(BitOperations.ShiftRight, 0x71n, 8, 8n, true)).toBe(0n);
  });

  it('a linked A uses the reference sign map', () => {
    const sheets = new Map([['s', reference('s', 0x8000n, 16, true)]]);
    const nodes = [
      operation('op', BitOperations.ShiftRight),
      numberLink('a', 's'),
      number('b', 4n, 8),
    ];
    connect(nodes, 'a:output', 'op:input-a');
    connect(nodes, 'b:output', 'op:input-b');
    expect(values(nodes, sheets).get('op')).toEqual({ value: 0xf800n, bits: 16, signed: true });

    sheets.set('s', reference('s', 0x8000n, 16, false));
    expect(values(nodes, sheets).get('op')).toEqual({ value: 0x0800n, bits: 16, signed: false });
  });

  it('an A from NOT is unsigned (logic is forced unsigned), so >> fills zeros', () => {
    // NOT 0x0F = 0xF0 (top bit set), then >> 2
    const nodes = [
      number('n', 0x0fn, 8, true),
      operation('not', BitOperations.BitwiseNot),
      operation('op', BitOperations.ShiftRight),
      number('b', 2n, 8),
    ];
    connect(nodes, 'n:output', 'not:input-a');
    connect(nodes, 'not:output', 'op:input-a');
    connect(nodes, 'b:output', 'op:input-b');
    expect(values(nodes).get('op')).toEqual({ value: 0x3cn, bits: 8, signed: false });
  });

  it('the sign travels along a chain: the two graphs of the spec whose number changes (T4)', () => {
    // signed -128 >> 1 >> 1: 0xC0 then 0xE0, -32 (2.0: 0x60, 96)
    const twice = [
      number('n', 0x80n, 8, true),
      operation('r1', BitOperations.ShiftRight),
      operation('r2', BitOperations.ShiftRight),
      number('one', 1n, 8),
    ];
    connect(twice, 'n:output', 'r1:input-a');
    connect(twice, 'one:output', 'r1:input-b');
    connect(twice, 'r1:output', 'r2:input-a');
    connect(twice, 'one:output', 'r2:input-b');
    const v1 = values(twice);
    expect(v1.get('r1')).toEqual({ value: 0xc0n, bits: 8, signed: true });
    expect(v1.get('r2')).toEqual({ value: 0xe0n, bits: 8, signed: true });

    // signed -64 << 1 >> 1: 0x80 then 0xC0, -64 (2.0: 0x40, 64)
    const there = [
      number('n', 0xc0n, 8, true),
      operation('l', BitOperations.ShiftLeft),
      operation('r', BitOperations.ShiftRight),
      number('one', 1n, 8),
    ];
    connect(there, 'n:output', 'l:input-a');
    connect(there, 'one:output', 'l:input-b');
    connect(there, 'l:output', 'r:input-a');
    connect(there, 'one:output', 'r:input-b');
    const v2 = values(there);
    expect(v2.get('l')).toEqual({ value: 0x80n, bits: 8, signed: true });
    expect(v2.get('r')).toEqual({ value: 0xc0n, bits: 8, signed: true });
  });

  it('a huge amount on a wide A does not throw', () => {
    expect(() => shiftValue(BitOperations.ShiftLeft, 1n, 1024, 2n ** 40n, false)).not.toThrow();
    expect(shiftValue(BitOperations.ShiftLeft, 1n, 1024, 2n ** 40n, false)).toBe(0n);
    expect(shiftValue(BitOperations.ShiftRight, mask(1024), 1024, 2n ** 40n, true)).toBe(
      mask(1024)
    );
  });

  it('with only one input gives no value', () => {
    const nodes = [operation('op', BitOperations.ShiftLeft), number('a', 1n, 8)];
    connect(nodes, 'a:output', 'op:input-a');
    expect(values(nodes).get('op')).toBeNull();
  });
});

describe('Bits mapper', () => {
  it('shows its source value', () => {
    const nodes = [number('n', 0xabcdn, 16), mapper('m', CalculatorNodeMapperTypes.Bits)];
    connect(nodes, 'n:mapper-a', 'm:input-mapper');
    expect(values(nodes).get('m')).toEqual({ value: 0xabcdn, bits: 16, signed: false });
  });

  it('without a source has no value', () => {
    expect(values([mapper('m', CalculatorNodeMapperTypes.Bits)]).get('m')).toBeNull();
  });
});

describe('Color32 mapper', () => {
  const color32 = () => mapper('m', CalculatorNodeMapperTypes.Color32);

  it('valid C32 source: its 32-bit value', () => {
    const nodes = [color32(), number('c', 0xaabbccddn, 32)];
    connect(nodes, 'c:mapper-a', 'm:input-color32');
    expect(values(nodes).get('m')).toEqual({ value: 0xaabbccddn, bits: 32, signed: false });
  });

  it('linked C32 source: the reference value', () => {
    const sheets = new Map([['s', reference('s', 0xff0000ffn, 32)]]);
    const nodes = [color32(), numberLink('c', 's')];
    connect(nodes, 'c:mapper-a', 'm:input-color32');
    expect(values(nodes, sheets).get('m')).toEqual({ value: 0xff0000ffn, bits: 32, signed: false });
  });

  it.each([
    ['64-bit', number('c', 0x1122334455667788n, 64)],
    ['8-bit', number('c', 0x12n, 8)],
    ['dead link', numberLink('c', 'gone')],
  ])('invalid C32 source (%s): null', (_, source) => {
    const nodes = [color32(), source];
    connect(nodes, 'c:mapper-a', 'm:input-color32');
    expect(values(nodes).get('m')).toBeNull();
  });

  it('with C32 connected the channels are ignored', () => {
    const nodes = [color32(), number('c', 0x11223344n, 32), number('r', 0xffn, 8)];
    connect(nodes, 'c:mapper-a', 'm:input-color32');
    connect(nodes, 'r:mapper-a', 'm:input-r');
    expect(values(nodes).get('m')).toEqual({ value: 0x11223344n, bits: 32, signed: false });
  });

  it('composes R = bits 0-7, G = 8-15, B = 16-23, A = 24-31', () => {
    const nodes = [
      color32(),
      number('r', 0x11n, 8),
      number('g', 0x22n, 8),
      number('b', 0x33n, 8),
      number('a', 0x44n, 8),
    ];
    for (const ch of ['r', 'g', 'b', 'a']) connect(nodes, `${ch}:mapper-a`, `m:input-${ch}`);
    expect(values(nodes).get('m')).toEqual({ value: 0x44332211n, bits: 32, signed: false });
  });

  it('missing and invalid channels are 0', () => {
    const nodes = [color32(), number('g', 0x22n, 8), number('a', 0x4444n, 16)];
    connect(nodes, 'g:mapper-a', 'm:input-g');
    connect(nodes, 'a:mapper-a', 'm:input-a');
    expect(values(nodes).get('m')).toEqual({ value: 0x00002200n, bits: 32, signed: false });
  });

  it('no valid source at all: null', () => {
    expect(values([color32()]).get('m')).toBeNull();

    const nodes = [color32(), number('r', 0x1234n, 16)];
    connect(nodes, 'r:mapper-a', 'm:input-r');
    expect(values(nodes).get('m')).toBeNull();
  });
});

describe('Integer Words selector', () => {
  it.each([
    ['output-32-1', 0x11223344n, 32],
    ['output-32-0', 0x55667788n, 32],
    ['output-16-0', 0x7788n, 16],
    ['output-16-3', 0x1122n, 16],
    ['output-8-7', 0x11n, 8],
  ] as const)('64-bit 0x1122334455667788 %s', (pointId, value, bits) => {
    const nodes = [
      number('n', 0x1122334455667788n, 64),
      selector('s', CalculatorNodeSelectorTypes.IntegerWords),
      monitor('m'),
    ];
    connect(nodes, 'n:output', 's:input');
    connect(nodes, `s:${pointId}`, 'm:input');
    expect(values(nodes).get('m')).toEqual({ value, bits, signed: false });
  });

  it('4-bit words of an 8-bit input come out as 8-bit values', () => {
    const nodes = [
      number('n', 0xabn, 8),
      selector('s', CalculatorNodeSelectorTypes.IntegerWords),
      monitor('lo'),
      monitor('hi'),
    ];
    connect(nodes, 'n:output', 's:input');
    connect(nodes, 's:output-4-0', 'lo:input');
    connect(nodes, 's:output-4-1', 'hi:input');
    const result = values(nodes);
    expect(result.get('lo')).toEqual({ value: 0xbn, bits: 8, signed: false });
    expect(result.get('hi')).toEqual({ value: 0xan, bits: 8, signed: false });
  });
});

describe('Color RGBA selector', () => {
  it.each([
    ['output-r', 0xddn],
    ['output-g', 0xccn],
    ['output-b', 0xbbn],
    ['output-a', 0xaan],
  ] as const)('32-bit 0xAABBCCDD %s', (pointId, value) => {
    const nodes = [
      number('n', 0xaabbccddn, 32),
      selector('s', CalculatorNodeSelectorTypes.ColorRGBA),
      monitor('m'),
    ];
    connect(nodes, 'n:output', 's:input');
    connect(nodes, `s:${pointId}`, 'm:input');
    expect(values(nodes).get('m')).toEqual({ value, bits: 8, signed: false });
  });
});
