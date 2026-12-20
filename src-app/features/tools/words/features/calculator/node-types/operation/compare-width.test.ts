/**
 * The four comparisons and the six width and sign operations, each against an
 * independent reference. The references read a pattern with `BigInt.asIntN` / `BigInt.asUintN`,
 * never with the operation module's own `operandValue` or `widen`. The target-width control's
 * state, the ports, `create`, the copy text and the sheet's value identity are tested here too.
 * Spec: docs/en/architecture/sheets/calculator/nodes/OPERATION.md, "Compare", "Width and sign".
 */
import { CalculatorSheetV2, NodeV2, Resolution } from '@shared/format/words';
import { BitIntResolution, BitOperation, BitOperations } from '@shared/domain/blocks';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import type { DocumentData } from '@/words/stores/document-store';
import type { ComputedValue, PortValues } from '@shared/tools/words/node-values';
import { selectSheetValues } from '../../hooks/sheet-values';
import { NODE_MODELS } from '@shared/tools/words/node-types/models';
import type { NodeInputs } from '@shared/tools/words/node-types/model-types';
import {
  operationCopyText,
  OperationNode,
  operationModel,
  targetWidthControlFor,
} from '@shared/tools/words/node-types/operation/model';
import {
  changeWidth,
  compare,
  CompareOperation,
  createTargetBits,
  isTargetWidthOperation,
  reinterpret,
  TARGET_WIDTHS,
  TargetWidthOperation,
  targetWidthOf,
} from '@shared/tools/words/node-types/operation/operations';

type Value = NonNullable<ComputedValue>;
const v = (value: bigint, bits: number, signed = false): Value => ({
  value,
  bits: bits as BitIntResolution,
  signed,
});

/** Every value width the app has (1 is a value width only) */
const WIDTHS: readonly number[] = [1, 8, 16, 32, 64, 128, 256, 512, 1024];

/** The reference reading: the integer a pattern stands for under its sign */
const refRead = (x: Value) =>
  x.signed ? BigInt.asIntN(x.bits, x.value) : BigInt.asUintN(x.bits, x.value);

/** Patterns that probe each width: zero, one, the top bit, all ones, the top bit's neighbours */
function probes(bits: number): bigint[] {
  const b = BigInt(bits);
  const all = (1n << b) - 1n;
  const top = 1n << (b - 1n);
  const set = new Set<bigint>([0n, 1n & all, top, all, (top - 1n) & all, (top + 1n) & all]);
  // a mixed pattern, the same idea at every width: 0x5A repeated
  let mixed = 0n;
  for (let i = 0n; i < b; i += 8n) mixed |= 0x5an << i;
  set.add(mixed & all);
  return [...set];
}

/** Every operand: each width, each probe, both readings */
const OPERANDS: Value[] = WIDTHS.flatMap(bits =>
  probes(bits).flatMap(p => [v(p, bits, false), v(p, bits, true)])
);

const COMPARES: CompareOperation[] = [
  BitOperations.Equals,
  BitOperations.NotEquals,
  BitOperations.LessThan,
  BitOperations.LessOrEqual,
];

const bit = (x: ComputedValue) => {
  if (x === null) throw new Error('expected a value');
  expect(x.bits).toBe(1);
  expect(x.signed).toBe(false);
  return x.value;
};

describe('compare (T4): by value, 1-bit unsigned', () => {
  it('the brief: signed 0xFF against unsigned 1 — LT is 1, EQ is 0, and B < A is 0', () => {
    const a = v(0xffn, 8, true);
    const b = v(1n, 8);
    expect(compare(BitOperations.LessThan, a, b)).toEqual({ value: 1n, bits: 1, signed: false });
    expect(compare(BitOperations.Equals, a, b)).toEqual({ value: 0n, bits: 1, signed: false });
    expect(bit(compare(BitOperations.LessThan, b, a))).toBe(0n);
    expect(bit(compare(BitOperations.NotEquals, a, b))).toBe(1n);
    expect(bit(compare(BitOperations.LessOrEqual, a, b))).toBe(1n);
    // the same two patterns read unsigned are 255 and 1
    expect(bit(compare(BitOperations.LessThan, v(0xffn, 8), b))).toBe(0n);
  });

  it(
    'every pair of widths (1 to 1024) and readings: exactly one of A < B, A = B, B < A is 1, ' +
      '<= is < or =, != is not =, and each matches the reference',
    () => {
      let pairs = 0;
      for (const a of OPERANDS) {
        for (const b of OPERANDS) {
          const lt = bit(compare(BitOperations.LessThan, a, b));
          const eq = bit(compare(BitOperations.Equals, a, b));
          const gt = bit(compare(BitOperations.LessThan, b, a));
          const le = bit(compare(BitOperations.LessOrEqual, a, b));
          const ne = bit(compare(BitOperations.NotEquals, a, b));
          expect(lt + eq + gt).toBe(1n);
          expect(le).toBe(lt | eq);
          expect(ne).toBe(1n - eq);
          const [ra, rb] = [refRead(a), refRead(b)];
          expect(lt).toBe(ra < rb ? 1n : 0n);
          expect(eq).toBe(ra === rb ? 1n : 0n);
          pairs++;
        }
      }
      // 9 widths x up to 7 probes x 2 readings, squared
      expect(pairs).toBeGreaterThan(9000);
    }
  );

  it('widths never matter on their own: 1 at 8 bits equals 1 at 1024 bits; -1 equals -1', () => {
    expect(bit(compare(BitOperations.Equals, v(1n, 8), v(1n, 1024)))).toBe(1n);
    expect(
      bit(compare(BitOperations.Equals, v(1n, 1, true), v((1n << 1024n) - 1n, 1024, true)))
    ).toBe(1n);
    // the same pattern, two readings: 0x80 signed is -128, unsigned 128
    expect(bit(compare(BitOperations.Equals, v(0x80n, 8, true), v(0x80n, 8)))).toBe(0n);
  });

  it('a missing operand gives no value', () => {
    for (const operation of COMPARES) {
      expect(compare(operation, null, v(1n, 8))).toBeNull();
      expect(compare(operation, v(1n, 8), null)).toBeNull();
    }
  });
});

/** The reference for each width operation: patterns through asIntN / asUintN only */
function reference(operation: TargetWidthOperation, a: Value, target: number): Value {
  const t = target as BitIntResolution;
  const asSigned = BigInt.asUintN(target, BigInt.asIntN(a.bits, a.value));
  const asUnsigned = BigInt.asUintN(target, BigInt.asUintN(a.bits, a.value));
  switch (operation) {
    case BitOperations.SignExtend:
      return v(asSigned, t, true);
    case BitOperations.ZeroExtend:
      return v(asUnsigned, t, false);
    case BitOperations.Truncate:
      return v(asUnsigned, t, a.signed);
    case BitOperations.Resize:
      return v(a.signed ? asSigned : asUnsigned, t, a.signed);
  }
}

const WIDTH_OPS: TargetWidthOperation[] = [
  BitOperations.SignExtend,
  BitOperations.ZeroExtend,
  BitOperations.Truncate,
  BitOperations.Resize,
];

describe('width (T4): sign-extend, zero-extend, truncate, resize', () => {
  it('every operand against every target, against the reference', () => {
    for (const operation of WIDTH_OPS) {
      for (const a of OPERANDS) {
        for (const target of TARGET_WIDTHS) {
          expect(changeWidth(operation, a, target)).toEqual(reference(operation, a, target));
        }
      }
    }
  });

  it(
    'narrower than A, the four agree bit for bit — A widths 1, 2, 3, 8, 16, 64, 1024 against ' +
      'every target',
    () => {
      let narrower = 0;
      for (const bits of [1, 2, 3, 8, 16, 64, 1024]) {
        for (const p of probes(bits)) {
          for (const signed of [false, true]) {
            const a = v(p, bits, signed);
            for (const target of TARGET_WIDTHS) {
              const results = WIDTH_OPS.map(operation => changeWidth(operation, a, target));
              for (const result of results) expect(result?.bits).toBe(target);
              if (target >= bits) continue;
              narrower++;
              const low = BigInt.asUintN(target, p);
              for (const result of results) expect(result?.value).toBe(low);
            }
          }
        }
      }
      // only 16, 64 and 1024 have narrower targets (1, 2 and 3 are below every stored width)
      expect(narrower).toBeGreaterThan(0);
    }
  );

  it('growing: the spec examples at 8 -> 16', () => {
    const a = v(0x80n, 8);
    expect(changeWidth(BitOperations.SignExtend, a, 16)).toEqual(v(0xff80n, 16, true));
    expect(changeWidth(BitOperations.ZeroExtend, a, 16)).toEqual(v(0x0080n, 16, false));
    expect(changeWidth(BitOperations.Truncate, a, 16)).toEqual(v(0x0080n, 16, false));
    expect(changeWidth(BitOperations.Resize, a, 16)).toEqual(v(0x0080n, 16, false));
    // resize grows by the value's own sign, so a signed -128 stays -128
    expect(changeWidth(BitOperations.Resize, v(0x80n, 8, true), 16)).toEqual(v(0xff80n, 16, true));
    // an equal target passes the bits through; sext and zext still set their sign
    expect(changeWidth(BitOperations.SignExtend, a, 8)).toEqual(v(0x80n, 8, true));
    expect(changeWidth(BitOperations.ZeroExtend, v(0x80n, 8, true), 8)).toEqual(v(0x80n, 8));
  });

  it('resize round-trips a signed number through a wider width and back', () => {
    for (const p of probes(16)) {
      const a = v(p, 16, true);
      const wide = changeWidth(BitOperations.Resize, a, 1024);
      expect(changeWidth(BitOperations.Resize, wide, 16)).toEqual(a);
    }
  });

  it('a missing or invalid target gives no value, and nothing is defaulted', () => {
    const a = v(0x80n, 8, true);
    for (const operation of WIDTH_OPS) {
      for (const target of [undefined, null, 1, 4, 12, 2048, 0, -8, 16.5]) {
        expect(changeWidth(operation, a, target)).toBeNull();
      }
      expect(changeWidth(operation, null, 16)).toBeNull();
    }
  });

  it('targetWidthOf accepts the stored widths only; there is no 1-bit target', () => {
    expect(TARGET_WIDTHS).toEqual([8, 16, 32, 64, 128, 256, 512, 1024]);
    for (const width of TARGET_WIDTHS) expect(targetWidthOf(width)).toBe(width);
    for (const width of [1, 2, 12, 2048, undefined, null]) expect(targetWidthOf(width)).toBeNull();
  });
});

describe('sign (T4): as-signed, as-unsigned', () => {
  it('the same bits at the same width, read the other way', () => {
    for (const a of OPERANDS) {
      expect(reinterpret(a, true)).toEqual(v(BigInt.asUintN(a.bits, a.value), a.bits, true));
      expect(reinterpret(a, false)).toEqual(v(BigInt.asUintN(a.bits, a.value), a.bits, false));
    }
    expect(reinterpret(null, true)).toBeNull();
  });

  it('as-signed on a value that is already signed is legal and changes nothing', () => {
    const a = v(0x80n, 8, true);
    expect(reinterpret(a, true)).toEqual(a);
  });
});

/** Run an operation the way the evaluator does */
function compute(
  operation: BitOperation,
  values: Record<string, ComputedValue>,
  extra: Partial<OperationNode> = {}
): ComputedValue {
  const node: OperationNode = {
    id: 'op',
    type: CalculatorNodeTypes.Operation,
    x: 0,
    y: 0,
    operation,
    ...extra,
  };
  const inputs: NodeInputs = { value: port => values[port] ?? null, source: () => undefined };
  return operationModel.compute(node, inputs, { references: new Map() })[0][1];
}

describe('the model (T4)', () => {
  it('compute dispatches each comparison and reads targetBits from the node', () => {
    const a = { 'input-a': v(0xffn, 8, true), 'input-b': v(1n, 8) };
    expect(compute(BitOperations.LessThan, a)).toEqual(v(1n, 1));
    expect(compute(BitOperations.Equals, a)).toEqual(v(0n, 1));
    expect(compute(BitOperations.NotEquals, a)).toEqual(v(1n, 1));
    expect(compute(BitOperations.LessOrEqual, a)).toEqual(v(1n, 1));
    const x = { 'input-a': v(0x80n, 8) };
    expect(compute(BitOperations.SignExtend, x, { targetBits: 32 })).toEqual(
      v(0xffffff80n, 32, true)
    );
    expect(compute(BitOperations.SignExtend, x)).toBeNull();
    expect(compute(BitOperations.SignExtend, x, { targetBits: 12 as Resolution })).toBeNull();
    expect(compute(BitOperations.AsSigned, x)).toEqual(v(0x80n, 8, true));
    expect(compute(BitOperations.AsUnsigned, { 'input-a': v(0x80n, 8, true) })).toEqual(
      v(0x80n, 8)
    );
  });

  it('ports: A and B on the comparisons, one A on width and sign, with the spec tooltips', () => {
    const portsOf = (operation: BitOperation) =>
      operationModel.ports({
        id: 'op',
        type: CalculatorNodeTypes.Operation,
        x: 0,
        y: 0,
        operation,
      });
    for (const operation of COMPARES) {
      const defs = portsOf(operation);
      expect(defs.map(d => [d.id, d.label, d.description?.key])).toEqual([
        ['output', undefined, 'tools.words.nodes.operationPort.oneOrZero'],
        ['input-a', 'A', 'tools.words.nodes.operationPort.leftValue'],
        ['input-b', 'B', 'tools.words.nodes.operationPort.rightValue'],
      ]);
    }
    for (const operation of WIDTH_OPS) {
      expect(portsOf(operation).map(d => [d.id, d.label, d.description?.key])).toEqual([
        ['output', undefined, 'tools.words.nodes.operationPort.atTargetWidth'],
        ['input-a', 'A', 'tools.words.nodes.operationPort.valueToResize'],
      ]);
    }
    for (const operation of [BitOperations.AsSigned, BitOperations.AsUnsigned]) {
      expect(portsOf(operation).map(d => [d.id, d.label, d.description?.key])).toEqual([
        ['output', undefined, 'tools.words.nodes.operationPort.otherReading'],
        ['input-a', 'A', 'tools.words.nodes.operationPort.value'],
      ]);
    }
  });

  it('create writes 16 for sext, zext and resize, 8 for truncate, and nothing elsewhere', () => {
    const at = { x: 1, y: 2 };
    const created = (operation: BitOperation) => NODE_MODELS.operation.create(at, { operation });
    for (const operation of [
      BitOperations.SignExtend,
      BitOperations.ZeroExtend,
      BitOperations.Resize,
    ]) {
      const node = created(operation);
      expect(node).toEqual({ id: node.id, type: 'operation', ...at, operation, targetBits: 16 });
    }
    const trunc = created(BitOperations.Truncate);
    expect(trunc).toEqual({
      id: trunc.id,
      type: 'operation',
      ...at,
      operation: 'truncate',
      targetBits: 8,
    });
    for (const operation of [...COMPARES, BitOperations.AsSigned, BitOperations.AsUnsigned]) {
      const node = created(operation);
      expect(node).toEqual({ id: node.id, type: 'operation', ...at, operation });
    }
    expect(createTargetBits(BitOperations.Add)).toBeNull();
    expect(isTargetWidthOperation(BitOperations.AsSigned)).toBe(false);
  });

  it('the target-width control: set, unset, A width marked, and absent elsewhere', () => {
    const node = (operation: BitOperation, targetBits?: number): OperationNode => ({
      id: 'op',
      type: CalculatorNodeTypes.Operation,
      x: 0,
      y: 0,
      operation,
      ...(targetBits !== undefined && { targetBits: targetBits as Resolution }),
    });
    const ports: PortValues = new Map([['input-a', v(0x80n, 8)]]);
    expect(targetWidthControlFor(node(BitOperations.SignExtend, 16), ports)).toEqual({
      target: 16,
      aBits: 8,
    });
    expect(targetWidthControlFor(node(BitOperations.Resize), ports)).toEqual({
      target: null,
      aBits: 8,
    });
    expect(targetWidthControlFor(node(BitOperations.Truncate, 12), undefined)).toEqual({
      target: null,
      aBits: null,
    });
    expect(targetWidthControlFor(node(BitOperations.AsSigned), ports)).toBeNull();
    expect(targetWidthControlFor(node(BitOperations.Equals), ports)).toBeNull();
  });

  it('copy text: one line, the value as the body shows it', () => {
    const node = (operation: BitOperation): OperationNode => ({
      id: 'op',
      type: CalculatorNodeTypes.Operation,
      x: 0,
      y: 0,
      operation,
    });
    expect(operationCopyText(node(BitOperations.LessThan), v(1n, 1))).toBe('Value: 1');
    expect(operationCopyText(node(BitOperations.Equals), v(0n, 1))).toBe('Value: 0');
    expect(operationCopyText(node(BitOperations.SignExtend), v(0xff80n, 16, true))).toBe(
      'Value: -128'
    );
    expect(operationCopyText(node(BitOperations.ZeroExtend), v(0x80n, 16))).toBe('Value: 128');
    expect(operationCopyText(node(BitOperations.AsSigned), v(0xffn, 8, true))).toBe('Value: -1');
    expect(operationCopyText(node(BitOperations.AsUnsigned), v(0xffn, 8))).toBe('Value: 255');
    expect(operationCopyText(node(BitOperations.Resize), null)).toBeNull();
  });
});

describe("the sheet's values: a sign-only change is a new value (sameValue compares the sign)", () => {
  const number: NodeV2 = {
    id: 'n',
    type: 'number',
    x: 0,
    y: 0,
    refId: null,
    int: 0x80n,
    intResolution: 8,
    signMap: { '0:8': true },
  };
  const sheet = (operation: BitOperation): CalculatorSheetV2 => ({
    id: 's',
    displayName: 'S',
    type: 'calculator',
    zoom: 1,
    pan: { x: 0, y: 0 },
    nodes: [number, { id: 'op', type: 'operation', x: 300, y: 0, operation }],
    edges: [{ from: { node: 'n', port: 'output' }, to: { node: 'op', port: 'input-a' } }],
  });
  const state = (s: CalculatorSheetV2): DocumentData => ({ sheets: { s }, sheetOrder: ['s'] });

  it('as-signed then as-unsigned on the same bits: the node gets a new value', () => {
    const signed = selectSheetValues(state(sheet(BitOperations.AsSigned)), 's').nodeValues.get(
      'op'
    );
    expect(signed).toEqual(v(0x80n, 8, true));
    const unsigned = selectSheetValues(state(sheet(BitOperations.AsUnsigned)), 's').nodeValues.get(
      'op'
    );
    expect(unsigned).toEqual(v(0x80n, 8, false));
    expect(unsigned).not.toBe(signed);
    // as-signed of an already signed value: the same value, and the same object kept
    const again = selectSheetValues(state(sheet(BitOperations.AsSigned)), 's').nodeValues.get('op');
    const back = selectSheetValues(state(sheet(BitOperations.AsSigned)), 's').nodeValues.get('op');
    expect(back).toBe(again);
  });
});
