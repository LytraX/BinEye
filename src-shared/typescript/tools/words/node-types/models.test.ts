import { DefaultIntConverters } from '@shared/domain/blocks';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { isKind, kindName, kindOf, modelOf, NODE_MODELS, NodeKind } from './models';
import type { NodeKindModel } from './model-types';

const AT = { x: 12, y: 34 };

/** Every kind's model, typed loosely (each `create` takes its own options) */
const MODELS = Object.values(NODE_MODELS) as NodeKindModel[];

/** A node of every kind, with the options the toolbar uses */
function createAll(): CalculatorNode[] {
  return MODELS.map(model =>
    model.create(AT, model.kind === 'number' ? { refId: null } : { operation: 'bitwise-and' })
  );
}

describe('kindOf', () => {
  it.each([
    [{ type: 'number', refId: null }, 'number'],
    [{ type: 'number', refId: 'sheetA' }, 'number'],
    [{ type: 'operation', operation: 'shift-left' }, 'operation'],
    [{ type: 'mapper', mapType: 'bits' }, 'mapper.bits'],
    [{ type: 'mapper', mapType: 'color32' }, 'mapper.color32'],
    [{ type: 'selector', selectorType: 'integer-words' }, 'selector.integer-words'],
    [{ type: 'selector', selectorType: 'color-rgba' }, 'selector.color-rgba'],
    [{ type: 'selector', selectorType: 'bit-range' }, 'selector.bit-range'],
    [{ type: 'composer', composerType: 'integer-words' }, 'composer.integer-words'],
    [{ type: 'composer', composerType: 'color-rgba' }, 'composer.color-rgba'],
    [{ type: 'converter', converterType: 'endianness' }, 'converter.endianness'],
    [{ type: 'monitor', monitorType: 'number' }, 'monitor.number'],
    [{ type: 'monitor', monitorType: 'color' }, 'monitor.color'],
    [{ type: 'monitor', monitorType: 'bits' }, 'monitor.bits'],
    [{ type: 'monitor', monitorType: 'led' }, 'monitor.led'],
    [{ type: 'switch', on: false }, 'switch'],
    [{ type: 'reroute', angleIn: 180, angleOut: 0 }, 'reroute'],
  ])('%p is %s', (node, kind) => {
    expect(kindOf(node)).toBe(kind);
  });

  it.each([
    [{ type: 'composer' }, 'composer'],
    [{ type: 'converter' }, 'converter'],
    [{ type: 'monitor', monitorType: 'graph' }, 'monitor.graph'],
    [{ type: 'selector', selectorType: 'nibbles' }, 'selector.nibbles'],
    [{ type: 'composer', composerType: 'nibbles' }, 'composer.nibbles'],
    [{ type: 'converter', converterType: 'byte-order' }, 'converter.byte-order'],
    // The operation is data; only an unknown one shows in the name (`mul-wide` is nobody's
    // operation: it is not in the 34 ids the spec lists)
    [{ type: 'operation', operation: 'mul-wide' }, 'operation.mul-wide'],
    // Without a subtype field: the bare type, not `mapper.undefined`
    [{ type: 'mapper' }, 'mapper'],
  ])('%p is unknown (named %s)', (node, name) => {
    expect(kindOf(node)).toBeNull();
    expect(modelOf(node)).toBeNull();
    expect(kindName(node)).toBe(name);
  });

  it('every model is registered under its own kind', () => {
    for (const [kind, model] of Object.entries(NODE_MODELS)) {
      expect(model.kind).toBe(kind);
    }
  });

  it('a created node is of its model kind', () => {
    const nodes = createAll();
    expect(nodes.map(kindOf)).toEqual(MODELS.map(model => model.kind));
    nodes.forEach((node, i) => expect(isKind(node, MODELS[i].kind as NodeKind)).toBe(true));
  });
});

describe('create: the defaults the toolbar, menus and drag-drop used', () => {
  it('gives every node a new id and the position', () => {
    const nodes = createAll();
    expect(new Set(nodes.map(node => node.id)).size).toBe(nodes.length);
    for (const node of nodes) {
      expect({ x: node.x, y: node.y }).toEqual(AT);
    }
  });

  it('Number: 0 at 8 bits, an empty sign map; Number Link: the sheet only', () => {
    const number = NODE_MODELS.number.create(AT, { refId: null });
    // The value is plain data (document v2), not BitInt/SignMap
    expect(Object.keys(number)).toEqual([
      'id',
      'type',
      'x',
      'y',
      'refId',
      'int',
      'intResolution',
      'signMap',
    ]);
    expect(number).toMatchObject({ int: 0n, intResolution: 8, signMap: {} });

    const link = NODE_MODELS.number.create(AT, { refId: 'sheetA' });
    expect(link).toEqual({ id: link.id, type: 'number', ...AT, refId: 'sheetA' });
  });

  it('Operation: AND/OR/XOR start with 2 inputs, shifts and rotates with amount 1, bit-test 0', () => {
    for (const operation of ['bitwise-and', 'bitwise-or', 'bitwise-xor'] as const) {
      const node = NODE_MODELS.operation.create(AT, { operation });
      expect(node).toEqual({ id: node.id, type: 'operation', ...AT, operation, inputCount: 2 });
    }
    // A new shift or rotate is a shift, not a no-op; a new bit-test reads the lowest bit
    for (const operation of [
      'shift-left',
      'shift-right',
      'shift-right-unsigned',
      'rotate-left',
      'rotate-right',
    ] as const) {
      const node = NODE_MODELS.operation.create(AT, { operation });
      expect(node).toEqual({ id: node.id, type: 'operation', ...AT, operation, amount: 1 });
    }
    {
      const operation = 'bit-test' as const;
      const node = NODE_MODELS.operation.create(AT, { operation });
      expect(node).toEqual({ id: node.id, type: 'operation', ...AT, operation, amount: 0 });
    }
    // the rest carry neither an input count, flags, nor an amount; a created node is never
    // given an `amount` the reader would have to guess (2.0 nodes keep none)
    for (const operation of [
      'bitwise-not',
      'add',
      'sub',
      'mul',
      'div',
      'mod',
      'negate',
      'absolute',
      'min',
      'max',
      'popcount',
      'leading-zeros',
      'trailing-zeros',
      'highest-bit',
      'parity',
    ] as const) {
      const node = NODE_MODELS.operation.create(AT, { operation });
      expect(node).toEqual({ id: node.id, type: 'operation', ...AT, operation });
    }
  });

  it('Mappers, selectors, composers, converters: their subtype; Integer Words with no selections', () => {
    const create = (
      kind:
        | 'mapper.bits'
        | 'mapper.color32'
        | 'selector.color-rgba'
        | 'composer.color-rgba'
        | 'converter.endianness'
    ) => {
      const node = NODE_MODELS[kind].create(AT);
      return { ...node, id: undefined };
    };
    expect(create('mapper.bits')).toEqual({
      id: undefined,
      type: 'mapper',
      ...AT,
      mapType: 'bits',
    });
    expect(create('mapper.color32')).toEqual({
      id: undefined,
      type: 'mapper',
      ...AT,
      mapType: 'color32',
    });
    expect(create('selector.color-rgba')).toEqual({
      id: undefined,
      type: 'selector',
      ...AT,
      selectorType: 'color-rgba',
    });
    expect(create('composer.color-rgba')).toEqual({
      id: undefined,
      type: 'composer',
      ...AT,
      composerType: 'color-rgba',
    });
    expect(create('converter.endianness')).toEqual({
      id: undefined,
      type: 'converter',
      ...AT,
      converterType: 'endianness',
    });
    const join = NODE_MODELS['composer.integer-words'].create(AT);
    expect(join).toEqual({
      id: join.id,
      type: 'composer',
      ...AT,
      composerType: 'integer-words',
      wordBits: 32,
      wordCount: 2,
    });
    const words = NODE_MODELS['selector.integer-words'].create(AT);
    expect(words).toEqual({
      id: words.id,
      type: 'selector',
      ...AT,
      selectorType: 'integer-words',
      selections: [],
    });
  });

  it('Switch: off, and nothing else', () => {
    const node = NODE_MODELS.switch.create(AT);
    expect(node).toEqual({ id: node.id, type: 'switch', ...AT, on: false });
  });

  it('Monitors: every monitor kind gets the default formats and signed; an LED no colour', () => {
    for (const kind of [
      'monitor.number',
      'monitor.color',
      'monitor.bits',
      'monitor.led',
    ] as const) {
      const node = NODE_MODELS[kind].create(AT);
      expect(node).toEqual({
        id: node.id,
        type: 'monitor',
        ...AT,
        monitorType: kind.slice('monitor.'.length),
        converters: DefaultIntConverters,
        signed: true,
      });
    }
  });
});

describe('ports', () => {
  it('port ids are unique within a node', () => {
    for (const node of createAll()) {
      const ids = (modelOf(node)?.ports(node) ?? []).map(port => port.id);
      expect(ids.length).toBeGreaterThan(0);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('an unknown kind has no model, so no ports', () => {
    expect(modelOf({ type: 'monitor', monitorType: 'graph' } as unknown as CalculatorNode)).toBe(
      null
    );
  });
});
