import { normalizeNumberDefinitions, NumberSheetV2 } from '@shared/format/words';
import { maskInt } from '@shared/format/common/int-value';
import { BitIntResolution, BitOperations } from '@shared/domain/blocks';
import {
  CalculatorNode,
  CalculatorNodeMapperTypes,
  CalculatorNodeMonitorTypes,
  CalculatorNodeSelectorTypes,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import { computeNodeValues, getNodeValue } from '@shared/tools/words/node-values';
import { canReach, disconnectReceiver, getNodeLoops } from '@shared/domain/edges';
import { isIntegerWordsOutputValid } from '@shared/tools/words/node-types/selector-integer-words/ports';
import { getInvalidPorts, isConnectionValid } from './connection-helpers';
import { ConnectionPoint } from '@shared/domain/ports';
import { getColor32MapperEditableChannels } from '@shared/tools/words/node-types/mapper-color32/model';
import { connect as graphConnect, Edge, PortRef } from '@shared/domain/edges';
import {
  parseIntegerWordsPortId,
  sameSelection,
  Selection,
} from '@shared/tools/words/node-types/selector-integer-words/ports';

const base = { x: 0, y: 0 };

function number(id: string, value: bigint, bits: BitIntResolution): CalculatorNode {
  return {
    ...base,
    id,
    type: CalculatorNodeTypes.Number,
    refId: null,
    int: maskInt(value, bits),
    intResolution: bits,
    signMap: {},
  };
}

function numberLink(id: string, refId: string): CalculatorNode {
  return { ...base, id, type: CalculatorNodeTypes.Number, refId };
}

function selector(
  id: string,
  selectorType: (typeof CalculatorNodeSelectorTypes)[keyof typeof CalculatorNodeSelectorTypes],
  outputs: string[] = []
): CalculatorNode {
  return {
    ...base,
    id,
    type: CalculatorNodeTypes.Selector,
    selectorType,
    selections: outputs.map(output => parseIntegerWordsPortId(output) as Selection),
  } as CalculatorNode;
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

function operation(id: string, op: string): CalculatorNode {
  return {
    ...base,
    id,
    type: CalculatorNodeTypes.Operation,
    operation: op as (typeof BitOperations)[keyof typeof BitOperations],
  };
}

function color32Mapper(id: string): CalculatorNode {
  return {
    ...base,
    id,
    type: CalculatorNodeTypes.Mapper,
    mapType: CalculatorNodeMapperTypes.Color32,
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
  if (fromNode.type === CalculatorNodeTypes.Selector && selection) {
    const selections = 'selections' in fromNode ? fromNode.selections : [];
    if (!selections.some(s => sameSelection(s, selection))) {
      (fromNode as { selections: Selection[] }).selections = [...selections, selection];
    }
  }
  graphEdges.set(nodes, graphConnect(edgesOf(nodes), fromRef, ref(to)));
}

function evaluate(nodes: CalculatorNode[], sheets = new Map<string, NumberSheetV2>()) {
  const edges = edgesOf(nodes);
  const { ports, bitResolutionMap } = computeNodeValues(nodes, edges, sheets);
  const invalidPorts = getInvalidPorts(nodes, edges, {
    portValues: ports,
    nodeBitResolutions: bitResolutionMap,
    references: sheets,
  });
  const values = new Map(nodes.map(node => [node.id, getNodeValue(node, ports.get(node.id))]));
  return { values, invalidPorts };
}

function point(nodeId: string, id: string, type: 'transmitter' | 'receiver'): ConnectionPoint {
  return { nodeId, id, type, x: 0, y: 0, absoluteX: 0, absoluteY: 0, dataType: 'number' };
}

describe('isIntegerWordsOutputValid', () => {
  it.each([
    ['output-32-1', 64, true],
    ['output-32-1', 32, false],
    ['output-32-0', 32, true],
    ['output-64-0', 32, false],
    ['output-16-3', 64, true],
    ['output-16-3', 32, false],
    ['output-16-1', 32, true],
    ['output-8-7', 64, true],
    ['output-8-7', 32, false],
    ['output-4-1', 8, true],
    ['output-4-2', 8, false],
  ])('%s with a %i-bit input -> %s', (pointId, bits, expected) => {
    expect(isIntegerWordsOutputValid(pointId, bits)).toBe(expected);
  });
});

describe('Integer Words outputs vs input width', () => {
  function setup(bits: BitIntResolution, value: bigint) {
    const nodes = [
      number('n', value, bits),
      selector('s', CalculatorNodeSelectorTypes.IntegerWords, ['output-16-0']),
      monitor('m32'),
      monitor('m16'),
      monitor('m8'),
    ];
    connect(nodes, 'n:output', 's:input');
    connect(nodes, 's:output-32-1', 'm32:input');
    connect(nodes, 's:output-16-3', 'm16:input');
    connect(nodes, 's:output-8-7', 'm8:input');
    return nodes;
  }

  it('marks outputs that do not exist for a 32-bit input, and their receivers', () => {
    const { values, invalidPorts } = evaluate(setup(32, 0x11223344n));
    expect([...invalidPorts].sort()).toEqual([
      'm16::input',
      'm32::input',
      'm8::input',
      's::output-16-3',
      's::output-32-1',
      's::output-8-7',
    ]);
    expect(values.get('m32')).toBeNull();
    expect(values.get('m16')).toBeNull();
    expect(values.get('m8')).toBeNull();
  });

  it('makes the same connections valid again with a 64-bit input', () => {
    const { values, invalidPorts } = evaluate(setup(64, 0x1122334455667788n));
    expect(invalidPorts.size).toBe(0);
    expect(values.get('m32')).toEqual({ value: 0x11223344n, bits: 32, signed: false });
    expect(values.get('m16')).toEqual({ value: 0x1122n, bits: 16, signed: false });
    expect(values.get('m8')).toEqual({ value: 0x11n, bits: 8, signed: false });
  });

  it('does not mark outputs when the selector has no input', () => {
    const nodes = setup(32, 0n);
    graphEdges.set(nodes, disconnectReceiver(edgesOf(nodes), ref('s:input')));
    const { values, invalidPorts } = evaluate(nodes);
    expect(invalidPorts.size).toBe(0);
    expect(values.get('m32')).toBeNull();
  });
});

describe('Color RGBA selector input width', () => {
  function setup(bits: BitIntResolution, value: bigint) {
    const nodes = [
      number('n', value, bits),
      selector('s', CalculatorNodeSelectorTypes.ColorRGBA),
      monitor('m'),
    ];
    connect(nodes, 'n:output', 's:input');
    connect(nodes, 's:output-g', 'm:input');
    return nodes;
  }

  it.each([8, 16, 64] as BitIntResolution[])(
    'marks a %i-bit input invalid; outputs carry nothing',
    bits => {
      const { values, invalidPorts } = evaluate(setup(bits, 0x12n));
      expect([...invalidPorts]).toEqual(['s::input']);
      expect(values.get('m')).toBeNull();
    }
  );

  it('accepts a 32-bit input', () => {
    const { values, invalidPorts } = evaluate(setup(32, 0xaabbccddn));
    expect(invalidPorts.size).toBe(0);
    expect(values.get('m')).toEqual({ value: 0xccn, bits: 8, signed: false });
  });
});

describe('loops', () => {
  it('refuses a connection that would close a loop (NOT -> AND -> NOT)', () => {
    const nodes = [
      operation('not', BitOperations.BitwiseNot),
      operation('and', BitOperations.BitwiseAnd),
    ];
    connect(nodes, 'not:output', 'and:input-a');
    expect(canReach(edgesOf(nodes), 'not', 'and')).toBe(true);
    expect(
      isConnectionValid(
        point('and', 'output', 'transmitter'),
        point('not', 'input-a', 'receiver'),
        nodes,
        edgesOf(nodes)
      )
    ).toBe(false);
  });

  it('refuses closing a loop through 3+ nodes, allows the same link without the loop', () => {
    const nodes = [
      operation('a', BitOperations.BitwiseNot),
      operation('b', BitOperations.BitwiseNot),
      operation('c', BitOperations.BitwiseNot),
      operation('d', BitOperations.BitwiseNot),
    ];
    connect(nodes, 'a:output', 'b:input-a');
    connect(nodes, 'b:output', 'c:input-a');
    connect(nodes, 'c:output', 'd:input-a');
    expect(
      isConnectionValid(
        point('d', 'output', 'transmitter'),
        point('a', 'input-a', 'receiver'),
        nodes,
        edgesOf(nodes)
      )
    ).toBe(false);
    // a -> d skips nodes but closes no loop
    expect(
      isConnectionValid(
        point('a', 'output', 'transmitter'),
        point('d', 'input-a', 'receiver'),
        nodes,
        edgesOf(nodes)
      )
    ).toBe(true);
  });

  it('marks every connection of an existing loop invalid and gives its nodes no value', () => {
    // n -> xor.a; c -> xor.b; xor -> not1 -> not2 -> xor.c (loop xor, not1, not2); not2 -> m
    const nodes = [
      number('n', 1n, 8),
      number('c', 2n, 8),
      { ...operation('xor', BitOperations.BitwiseXor), inputCount: 3 } as CalculatorNode,
      operation('not1', BitOperations.BitwiseNot),
      operation('not2', BitOperations.BitwiseNot),
      monitor('m'),
    ];
    connect(nodes, 'n:output', 'xor:input-a');
    connect(nodes, 'c:output', 'xor:input-b');
    connect(nodes, 'xor:output', 'not1:input-a');
    connect(nodes, 'not1:output', 'not2:input-a');
    connect(nodes, 'not2:output', 'xor:input-c');
    connect(nodes, 'not2:output', 'm:input');

    expect([...getNodeLoops(edgesOf(nodes)).keys()].sort()).toEqual(['not1', 'not2', 'xor']);

    const { values, invalidPorts } = evaluate(nodes);
    expect([...invalidPorts].sort()).toEqual(['not1::input-a', 'not2::input-a', 'xor::input-c']);
    expect(values.get('xor')).toBeNull();
    expect(values.get('not1')).toBeNull();
    expect(values.get('not2')).toBeNull();
    expect(values.get('m')).toBeNull();
    expect(values.get('n')).toEqual({ value: 1n, bits: 8, signed: false });
  });

  it('finds a node connected to itself', () => {
    const nodes = [operation('not', BitOperations.BitwiseNot)];
    connect(nodes, 'not:output', 'not:input-a');
    const { invalidPorts } = evaluate(nodes);
    expect([...invalidPorts]).toEqual(['not::input-a']);
  });
});

describe('Number Link with a missing sheet', () => {
  function setup() {
    const nodes = [numberLink('link', 'sheet-1'), monitor('m'), color32Mapper('map')];
    connect(nodes, 'link:output', 'm:input');
    connect(nodes, 'link:mapper-a', 'map:input-color32');
    return nodes;
  }

  it('marks its outputs and every connection from it invalid; the mapper is read-only', () => {
    const nodes = setup();
    const { values, invalidPorts } = evaluate(nodes);
    expect([...invalidPorts].sort()).toEqual([
      'link::mapper-a',
      'link::output',
      'm::input',
      'map::input-color32',
    ]);
    expect(values.get('link')).toBeNull();
    expect(values.get('m')).toBeNull();
    expect(getColor32MapperEditableChannels(nodes[2], edgesOf(nodes), invalidPorts)).toEqual({
      r: false,
      g: false,
      b: false,
      a: false,
    });
  });

  it('is valid while its sheet exists', () => {
    const sheets = new Map<string, NumberSheetV2>([
      [
        'sheet-1',
        {
          id: 'sheet-1',
          type: 'number',
          int: 0xff0000ffn,
          intResolution: 32,
          displayName: 'A',
          signMap: {},
          numberDefinitions: normalizeNumberDefinitions(32, []),
        },
      ],
    ]);
    const { values, invalidPorts } = evaluate(setup(), sheets);
    expect(invalidPorts.size).toBe(0);
    expect(values.get('m')).toEqual({ value: 0xff0000ffn, bits: 32, signed: false });
  });
});
