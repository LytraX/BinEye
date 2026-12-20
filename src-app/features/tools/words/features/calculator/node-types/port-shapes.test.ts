/**
 * Every port of every kind and operation, by its shape. A new kind, operation or port without a row
 * here fails: its shape is a choice to make, not a default to fall into.
 */
import { type BitOperation, BitOperations } from '@shared/domain/blocks';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { ConnectionPointDefinition, PortGlyph } from '@features/node-canvas/geometry/ports';
import type { NodeInputs, NodeKindModel } from './model-types';
import { modelOf, NODE_MODELS, type NodeKind } from './models';
import { operationModel, type OperationNode } from './operation/model';
import { raisableFlags } from './operation/operations';
import { shapedPorts } from './port-shapes';

type Shapes = Partial<Record<'circle' | 'diamond' | 'square', string>>;

const KINDS: Record<Exclude<NodeKind, 'operation'>, Shapes> = {
  number: { circle: 'output', square: 'mapper-a' },
  'mapper.bits': { square: 'input-mapper' },
  'mapper.color32': { square: 'input-color32 input-r input-g input-b input-a' },
  'selector.integer-words': { circle: 'input output-8-0' },
  'selector.color-rgba': { circle: 'input output-r output-g output-b output-a' },
  'selector.bit-range': { circle: 'input range-a' },
  'composer.integer-words': { circle: 'input-0 input-1 output' },
  'composer.color-rgba': { circle: 'input-r input-g input-b input-a output' },
  'converter.endianness': { circle: 'input output' },
  'monitor.number': { circle: 'input' },
  'monitor.color': { circle: 'input' },
  'monitor.bits': { circle: 'input' },
  'monitor.led': { circle: 'input' },
  switch: { diamond: 'output' },
  // A circle whatever its wire carries: its hover says that
  reroute: { circle: 'in out' },
};

/** With every flag on and the most inputs */
const OPERATIONS: Record<BitOperation, Shapes> = {
  'bitwise-not': { circle: 'output input-a' },
  'bitwise-and': { circle: 'output input-a input-b input-c input-d input-e input-f' },
  'bitwise-or': { circle: 'output input-a input-b input-c input-d input-e input-f' },
  'bitwise-xor': { circle: 'output input-a input-b input-c input-d input-e input-f' },
  'shift-left': { circle: 'output input-a input-b', diamond: 'carry' },
  'shift-right': { circle: 'output input-a input-b', diamond: 'carry' },
  'shift-right-unsigned': { circle: 'output input-a input-b', diamond: 'carry' },
  add: { circle: 'output input-a input-b', diamond: 'carry overflow' },
  sub: { circle: 'output input-a input-b', diamond: 'borrow overflow' },
  mul: { circle: 'output input-a input-b', diamond: 'carry overflow' },
  div: { circle: 'output input-a input-b', diamond: 'overflow' },
  mod: { circle: 'output input-a input-b' },
  negate: { circle: 'output input-a', diamond: 'overflow' },
  absolute: { circle: 'output input-a', diamond: 'overflow' },
  min: { circle: 'output input-a input-b' },
  max: { circle: 'output input-a input-b' },
  'rotate-left': { circle: 'output input-a input-b', diamond: 'carry' },
  'rotate-right': { circle: 'output input-a input-b', diamond: 'carry' },
  popcount: { circle: 'output input-a' },
  'leading-zeros': { circle: 'output input-a' },
  'trailing-zeros': { circle: 'output input-a' },
  'highest-bit': { circle: 'output input-a' },
  parity: { circle: 'input-a', diamond: 'output' },
  'bit-test': { circle: 'input-a input-b', diamond: 'output' },
  equals: { circle: 'input-a input-b', diamond: 'output' },
  'not-equals': { circle: 'input-a input-b', diamond: 'output' },
  'less-than': { circle: 'input-a input-b', diamond: 'output' },
  'less-or-equal': { circle: 'input-a input-b', diamond: 'output' },
  'sign-extend': { circle: 'output input-a' },
  'zero-extend': { circle: 'output input-a' },
  truncate: { circle: 'output input-a' },
  resize: { circle: 'output input-a' },
  'as-signed': { circle: 'output input-a' },
  'as-unsigned': { circle: 'output input-a' },
  'bitwise-nand': { circle: 'output input-a input-b input-c input-d input-e input-f' },
  'bitwise-nor': { circle: 'output input-a input-b input-c input-d input-e input-f' },
  'bitwise-xnor': { circle: 'output input-a input-b input-c input-d input-e input-f' },
  'half-adder': { circle: 'output carry-out input-a input-b' },
  'full-adder': { circle: 'output carry-out input-a input-b carry-in' },
  mux: { circle: 'output input-a input-b input-c input-d input-e input-f select' },
  'float-add': { circle: 'output input-a input-b', diamond: 'overflow invalid underflow inexact' },
  'float-sub': { circle: 'output input-a input-b', diamond: 'overflow invalid underflow inexact' },
  'float-mul': { circle: 'output input-a input-b', diamond: 'overflow invalid underflow inexact' },
  'float-div': {
    circle: 'output input-a input-b',
    diamond: 'overflow invalid divide-by-zero underflow inexact',
  },
  'float-sqrt': { circle: 'output input-a', diamond: 'invalid inexact' },
  'float-fma': {
    circle: 'output input-a input-b input-c',
    diamond: 'overflow invalid underflow inexact',
  },
  'float-negate': { circle: 'output input-a' },
  'float-absolute': { circle: 'output input-a' },
  'float-min': { circle: 'output input-a input-b', diamond: 'invalid' },
  'float-max': { circle: 'output input-a input-b', diamond: 'invalid' },
  'float-equals': { circle: 'input-a input-b', diamond: 'output invalid' },
  'float-less-than': { circle: 'input-a input-b', diamond: 'output invalid' },
  'float-less-or-equal': { circle: 'input-a input-b', diamond: 'output invalid' },
  'float-unordered': { circle: 'input-a input-b', diamond: 'output invalid' },
  'int-to-float': { circle: 'output input-a', diamond: 'overflow inexact' },
  'float-to-int': { circle: 'output input-a', diamond: 'invalid inexact' },
  'float-convert': { circle: 'output input-a', diamond: 'overflow invalid underflow inexact' },
};

const AT = { x: 0, y: 0 };

/** The ports' ids by shape, as the tables write them */
function byShape(ports: readonly ConnectionPointDefinition[]): Shapes {
  const shapes: Partial<Record<PortGlyph, string>> = {};
  for (const { id, glyph } of ports) {
    if (!glyph) throw new Error(`${id} has no shape`);
    shapes[glyph] = shapes[glyph] ? `${shapes[glyph]} ${id}` : id;
  }
  return shapes as Shapes;
}

/** A node of the kind with at least one of every port it can have */
function nodeOf(kind: NodeKind): CalculatorNode {
  const node = (NODE_MODELS[kind] as NodeKindModel).create(AT, { refId: null });
  if (kind === 'selector.integer-words') {
    return { ...node, selections: [{ bits: 8, index: 0 }] } as CalculatorNode;
  }
  if (kind === 'selector.bit-range') {
    return { ...node, ranges: [{ id: 'range-a', start: 0, length: 1 }] } as CalculatorNode;
  }
  return node;
}

function operationNode(operation: BitOperation): OperationNode {
  return {
    ...operationModel.create(AT, { operation }),
    inputCount: 6,
    wrap: true,
    flags: [...raisableFlags(operation)],
  };
}

const portsOf = (operation: BitOperation) =>
  shapedPorts('operation', operation, operationModel.ports(operationNode(operation)));

describe('the ports’ shapes', () => {
  it.each(Object.keys(KINDS) as (keyof typeof KINDS)[])('%s', kind => {
    const node = nodeOf(kind);
    expect(byShape(shapedPorts(kind, undefined, modelOf(node)?.ports(node) ?? []))).toEqual(
      KINDS[kind]
    );
  });

  it.each(Object.values(BitOperations))('%s', operation => {
    expect(byShape(portsOf(operation))).toEqual(OPERATIONS[operation]);
  });

  it('covers every kind', () => {
    expect([...Object.keys(KINDS), 'operation'].sort()).toEqual(Object.keys(NODE_MODELS).sort());
  });

  // The diamond says "one bit", so an output that has it sends 1 bit whatever arrives
  it.each(Object.values(BitOperations))('%s: a diamond output sends one bit', operation => {
    const arrives = { value: 3n, bits: 32 as const, signed: false };
    const source = nodeOf('number');
    const inputs: NodeInputs = { value: () => arrives, source: () => source };
    const sent = new Map(
      operationModel.compute(operationNode(operation), inputs, { references: new Map() })
    );
    for (const port of portsOf(operation)) {
      if (port.type !== 'transmitter' || port.glyph !== 'diamond') continue;
      expect([port.id, sent.get(port.id)?.bits]).toEqual([port.id, 1]);
    }
  });
});
