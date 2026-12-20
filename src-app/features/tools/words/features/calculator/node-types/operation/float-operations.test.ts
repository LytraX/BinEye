/**
 * The float operation nodes (FLOAT_OPERATION.md, "The test plan", T2): `compute` for each of the ten
 * arithmetic operations through the node, against T1's core (`@shared/utils/float/arith`) as the oracle,
 * the IEEE answers the body shows, the format resolution table and its invalid rules with port
 * ids, the tag on each result and `sameValue` with it, copy text, `create()`, the signs, ports,
 * flags, and the Number monitor's FLOAT row for a tagged bfloat16 value. No output goldens.
 */
import type { OperationFlag, StoredFloatFormat } from '@shared/format/words';
import { BitIntResolution, BitOperation, BitOperations } from '@shared/domain/blocks';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import {
  fabs,
  fadd,
  fdiv,
  ffma,
  fmax,
  fmin,
  fmul,
  fneg,
  fsqrt,
  fsub,
} from '@shared/utils/float/arith';
import { randomBits } from '@shared/utils/float/arith-test-utils';
import { FLOAT_FORMATS, FloatFormat, FloatFormatName } from '@shared/utils/float/formats';
import type { FloatResult, RoundingMode } from '@shared/utils/float/round';
import { ROUNDING_MODES } from '@shared/utils/float/round';
import {
  numberMonitorRows,
  numberMonitorRowText,
} from '@shared/tools/words/node-types/monitor-number/number-monitor-rows';
import { sameValue } from '../../hooks/sheet-values';
import type { ComputedValue } from '@shared/tools/words/node-values';
import type { ComputeContext, NodeInputs } from '@shared/tools/words/node-types/model-types';
import {
  floatFormatControlFor,
  floatInvalidDescriptions,
  operationCopyText,
  operationFlagLabelKey,
  operationFlagMark,
  OperationNode,
  operationModel,
} from '@shared/tools/words/node-types/operation/model';
import {
  FLOAT_ARITHMETIC_OPERATIONS,
  FLOAT_RAISABLE_FLAGS,
  FloatOperation,
  floatOperandPorts,
  hasRoundingRow,
  isFloatOperation,
} from '@shared/tools/words/node-types/operation/float-operations';
import { resolveFloatFormat } from '@shared/tools/words/node-types/operation/float-format';
import { flagsFor, mux, raisableFlags } from '@shared/tools/words/node-types/operation/operations';

type Value = NonNullable<ComputedValue>;

const NO_SHEETS: ComputeContext = { references: new Map() };

/** A value at a width, untagged (a Number's) or tagged with a float format (a float result's) */
const v = (value: bigint, bits: number, float?: FloatFormatName): Value => ({
  value,
  bits: bits as BitIntResolution,
  signed: false,
  ...(float !== undefined && { float }),
});

/** A float result as the node sends it: the format's width, unsigned, tagged */
const result = (pattern: bigint, format: FloatFormatName): Value =>
  v(pattern, FLOAT_FORMATS[format].bits, format);

function node(
  operation: BitOperation,
  fields: Partial<Pick<OperationNode, 'format' | 'rounding' | 'flags'>> = {}
): OperationNode {
  return { id: 'op', type: CalculatorNodeTypes.Operation, x: 0, y: 0, operation, ...fields };
}

/** Run the node the way the evaluator does; every port entry it emits */
function computeEntries(
  n: OperationNode,
  values: Record<string, ComputedValue>
): Map<string, ComputedValue> {
  const inputs: NodeInputs = { value: port => values[port] ?? null, source: () => undefined };
  return new Map(operationModel.compute(n, inputs, NO_SHEETS));
}

function invalidPorts(n: OperationNode, values: Record<string, ComputedValue>): string[] {
  if (!operationModel.invalidPorts) throw new Error('the operation model checks its ports');
  return operationModel.invalidPorts(n, {
    nodes: [],
    edges: [],
    portValues: new Map([['op', new Map(Object.entries(values))]]),
    nodeBitResolutions: new Map(),
    references: { has: () => false },
  });
}

// binary32 patterns
const ONE = 0x3f800000n;
const MINUS_ONE = 0xbf800000n;
const ZERO = 0n;
const POINT_1 = 0x3dcccccdn;
const POINT_2 = 0x3e4ccccdn;
const POSITIVE_INFINITY = 0x7f800000n;
const QUIET_NAN = 0x7fc00000n;

/** The core's answer for one node operation: the oracle the node must match */
function core(
  operation: (typeof FLOAT_ARITHMETIC_OPERATIONS)[number],
  [a, b, c]: bigint[],
  format: FloatFormat,
  mode: RoundingMode
): FloatResult {
  switch (operation) {
    case BitOperations.FloatAdd:
      return fadd(a, b, format, mode);
    case BitOperations.FloatSub:
      return fsub(a, b, format, mode);
    case BitOperations.FloatMul:
      return fmul(a, b, format, mode);
    case BitOperations.FloatDiv:
      return fdiv(a, b, format, mode);
    case BitOperations.FloatSqrt:
      return fsqrt(a, format, mode);
    case BitOperations.FloatFma:
      return ffma(a, b, c, format, mode);
    case BitOperations.FloatNegate:
      return fneg(a, format);
    case BitOperations.FloatAbsolute:
      return fabs(a, format);
    case BitOperations.FloatMin:
      return fmin(a, b, format);
    case BitOperations.FloatMax:
      return fmax(a, b, format);
  }
}

const FLAG_OF_CORE: Record<string, OperationFlag> = {
  invalid: 'invalid',
  divideByZero: 'divide-by-zero',
  overflow: 'overflow',
  underflow: 'underflow',
  inexact: 'inexact',
};

describe('the ten arithmetic operations through the node, against the core', () => {
  // seed written here (FLOAT_OPERATION.md, "Samples"); 40 cases per operation, format and mode
  const random = randomBits(0x94f10a7n);

  it.each(FLOAT_ARITHMETIC_OPERATIONS)(
    '%s: the core’s pattern and flags, tagged and unsigned',
    op => {
      const ports = floatOperandPorts(op);
      const flags = raisableFlags(op);
      for (const name of Object.keys(FLOAT_FORMATS) as FloatFormatName[]) {
        const format = FLOAT_FORMATS[name];
        const modes: readonly RoundingMode[] = hasRoundingRow(op)
          ? ROUNDING_MODES
          : ['nearest-even'];
        for (const mode of modes) {
          for (let i = 0; i < 40; i++) {
            const patterns = ports.map(() => random(format.bits));
            const values = Object.fromEntries(
              ports.map((port, k) => [port, v(patterns[k], format.bits)])
            );
            const n = node(op, {
              format: name,
              ...(mode !== 'nearest-even' && { rounding: mode }),
              flags: [...flags],
            });
            const out = computeEntries(n, values);
            const expected = core(op, [...patterns, 0n, 0n], format, mode);
            expect(out.get('output')).toEqual(result(expected.pattern, name));
            for (const [key, flag] of Object.entries(FLAG_OF_CORE)) {
              if (!flags.includes(flag)) continue;
              const on = expected.flags[key as keyof FloatResult['flags']];
              expect(out.get(flag)).toEqual({ value: on ? 1n : 0n, bits: 1, signed: false });
            }
          }
        }
      }
    }
  );

  it('a missing operand gives no value, and the flag ports carry nothing', () => {
    const out = computeEntries(node(BitOperations.FloatAdd, { flags: ['inexact'] }), {
      'input-a': v(ONE, 32),
    });
    expect(out.get('output')).toBeNull();
    expect(out.get('inexact')).toBeNull();
    // FMA needs its ADDEND
    expect(
      computeEntries(node(BitOperations.FloatFma), {
        'input-a': v(ONE, 32),
        'input-b': v(ONE, 32),
      }).get('output')
    ).toBeNull();
  });
});

describe('the answers the body shows (FLOAT_OPERATION.md, "The node body")', () => {
  it('FADD binary32: 0.1 + 0.2 is 0.3 with NX', () => {
    const out = computeEntries(node(BitOperations.FloatAdd, { flags: ['inexact', 'overflow'] }), {
      'input-a': v(POINT_1, 32),
      'input-b': v(POINT_2, 32),
    });
    expect(out.get('output')).toEqual(result(0x3e99999an, 'binary32'));
    expect(out.get('inexact')?.value).toBe(1n);
    expect(out.get('overflow')?.value).toBe(0n);
  });

  it('FDIV 1 / 0 is +Infinity with DZ; 0 / 0 is the positive quiet NaN with NV', () => {
    const flags: OperationFlag[] = ['invalid', 'divide-by-zero', 'overflow'];
    const byZero = computeEntries(node(BitOperations.FloatDiv, { flags }), {
      'input-a': v(ONE, 32),
      'input-b': v(ZERO, 32),
    });
    expect(byZero.get('output')).toEqual(result(POSITIVE_INFINITY, 'binary32'));
    expect(byZero.get('divide-by-zero')?.value).toBe(1n);
    expect(byZero.get('invalid')?.value).toBe(0n);
    expect(byZero.get('overflow')?.value).toBe(0n);
    const zeroByZero = computeEntries(node(BitOperations.FloatDiv, { flags }), {
      'input-a': v(ZERO, 32),
      'input-b': v(ZERO, 32),
    });
    expect(zeroByZero.get('output')).toEqual(result(QUIET_NAN, 'binary32'));
    expect(zeroByZero.get('invalid')?.value).toBe(1n);
    // DIV by zero is a red dot on the integer node; FDIV by zero is valid (an answer and a flag)
    expect(invalidPorts(node(BitOperations.FloatDiv), { 'input-b': v(ZERO, 32) })).toEqual([]);
  });

  it('FSQRT of -1 is NaN with NV', () => {
    const out = computeEntries(node(BitOperations.FloatSqrt, { flags: ['invalid'] }), {
      'input-a': v(MINUS_ONE, 32),
    });
    expect(out.get('output')).toEqual(result(QUIET_NAN, 'binary32'));
    expect(out.get('invalid')?.value).toBe(1n);
  });

  it('FMA rounds once: A × B + ADDEND differs from FMUL then FADD', () => {
    // binary64 (1 + 2^-52)² − (1 + 2^-51): exact 2^-104, which the separate product rounds away
    const a = 0x3ff0000000000001n;
    const c = 0xbff0000000000002n;
    const fused = computeEntries(node(BitOperations.FloatFma), {
      'input-a': v(a, 64),
      'input-b': v(a, 64),
      'input-c': v(c, 64),
    }).get('output');
    expect(fused).toEqual(result(0x3970000000000000n, 'binary64'));
    const product = computeEntries(node(BitOperations.FloatMul), {
      'input-a': v(a, 64),
      'input-b': v(a, 64),
    }).get('output');
    const twice = computeEntries(node(BitOperations.FloatAdd), {
      'input-a': product ?? null,
      'input-b': v(c, 64),
    }).get('output');
    expect(twice).toEqual(result(0n, 'binary64'));
  });

  it('the rounding row changes a result: 1 + 2^-24 in binary32 under up and toward zero', () => {
    const tiny = 0x33800000n; // 2^-24, half an ulp of 1
    const sum = (rounding?: RoundingMode) =>
      computeEntries(node(BitOperations.FloatAdd, rounding ? { rounding } : {}), {
        'input-a': v(ONE, 32),
        'input-b': v(tiny, 32),
      }).get('output');
    expect(sum()).toEqual(result(ONE, 'binary32')); // a tie, to even
    expect(sum('toward-zero')).toEqual(result(ONE, 'binary32'));
    expect(sum('up')).toEqual(result(ONE + 1n, 'binary32'));
  });

  it('FNEG and FABS flip and clear the sign bit, NaNs included, with no flag', () => {
    const signaling = 0x7f800001n;
    expect(
      computeEntries(node(BitOperations.FloatNegate), { 'input-a': v(signaling, 32) }).get('output')
    ).toEqual(result(0xff800001n, 'binary32'));
    expect(
      computeEntries(node(BitOperations.FloatAbsolute), { 'input-a': v(0xff800001n, 32) }).get(
        'output'
      )
    ).toEqual(result(signaling, 'binary32'));
    expect(raisableFlags(BitOperations.FloatNegate)).toEqual([]);
  });
});

describe('format and width (FLOAT_OPERATION.md, "Format and width", "Invalid and empty")', () => {
  const resolved = (
    values: Record<string, ComputedValue>,
    stored?: StoredFloatFormat,
    operation: FloatOperation = BitOperations.FloatAdd
  ) => resolveFloatFormat(operation, stored, new Map(Object.entries(values)));

  it('Auto follows A: its tag, else its width', () => {
    const table: [Value, FloatFormatName][] = [
      [v(0n, 8), 'e4m3'],
      [v(0n, 16), 'binary16'],
      [v(0n, 32), 'binary32'],
      [v(0n, 64), 'binary64'],
      [v(0n, 128), 'binary128'],
      [v(0n, 256), 'binary256'],
      [v(0n, 16, 'bfloat16'), 'bfloat16'],
      [v(0n, 8, 'e5m2'), 'e5m2'],
    ];
    for (const [a, format] of table) {
      const r = resolved({ 'input-a': a });
      expect(r.auto).toBe(true);
      expect(r.format?.name).toBe(format);
      expect(r.issues.size).toBe(0);
    }
  });

  it('Auto with A at 1, 512 or 1024 bits: A is red, "No float format has N bits", no result', () => {
    for (const bits of [1, 512, 1024]) {
      const values = { 'input-a': v(0n, bits), 'input-b': v(0n, bits) };
      expect(invalidPorts(node(BitOperations.FloatAdd), values)).toEqual(['input-a']);
      expect(computeEntries(node(BitOperations.FloatAdd), values).get('output')).toBeNull();
      expect([
        ...floatInvalidDescriptions(node(BitOperations.FloatAdd), new Map(Object.entries(values))),
      ]).toEqual([
        ['input-a', { key: 'tools.words.nodes.operationInvalid.noFormat', values: { bits } }],
      ]);
    }
  });

  it('no value at A: Auto is unresolved, nothing red, no result', () => {
    const values = { 'input-b': v(ONE, 32) };
    expect(resolved(values).format).toBeNull();
    expect(invalidPorts(node(BitOperations.FloatAdd), values)).toEqual([]);
    expect(computeEntries(node(BitOperations.FloatAdd), values).get('output')).toBeNull();
  });

  it('with Auto, B and ADDEND must match A: a wrong width is red with its port id', () => {
    const values = { 'input-a': v(ONE, 32), 'input-b': v(0n, 64), 'input-c': v(0n, 16) };
    const fma = node(BitOperations.FloatFma);
    expect(invalidPorts(fma, values)).toEqual(['input-b', 'input-c']);
    expect(computeEntries(fma, values).get('output')).toBeNull();
    expect(floatInvalidDescriptions(fma, new Map(Object.entries(values))).get('input-b')).toEqual({
      key: 'tools.words.nodes.operationInvalid.formatWidth',
      values: { bits: 64, format: 'binary32', formatBits: 32 },
    });
  });

  it('a stored format is the format, whatever arrives: FDIV binary32 on a 64-bit DIVISOR', () => {
    const n = node(BitOperations.FloatDiv, { format: 'binary32' });
    const values = { 'input-a': v(ONE, 32), 'input-b': v(0n, 64) };
    expect(invalidPorts(n, values)).toEqual(['input-b']);
    expect(computeEntries(n, values).get('output')).toBeNull();
    // and on a 64-bit DIVIDEND too: a stored format never follows A
    expect(invalidPorts(n, { 'input-a': v(0n, 64), 'input-b': v(ONE, 32) })).toEqual(['input-a']);
  });

  it('a value tagged with another format of the same width is red (question 2)', () => {
    const n = node(BitOperations.FloatAdd, { format: 'binary16' });
    const values = { 'input-a': v(0x3f80n, 16, 'bfloat16'), 'input-b': v(0x3c00n, 16) };
    expect(invalidPorts(n, values)).toEqual(['input-a']);
    expect(computeEntries(n, values).get('output')).toBeNull();
    expect(floatInvalidDescriptions(n, new Map(Object.entries(values))).get('input-a')).toEqual({
      key: 'tools.words.nodes.operationInvalid.formatTag',
      values: { tag: 'bfloat16', format: 'binary16' },
    });
    // Auto follows A's tag, so an untagged binary16-width B is read as bfloat16 and is fine,
    // and a B tagged binary16 is red
    const auto = node(BitOperations.FloatAdd);
    expect(invalidPorts(auto, values)).toEqual([]);
    expect(
      invalidPorts(auto, {
        'input-a': v(0x3f80n, 16, 'bfloat16'),
        'input-b': v(0n, 16, 'binary16'),
      })
    ).toEqual(['input-b']);
  });

  it('an integer result carries no tag, so routing through UNSIGNED reads the bits again', () => {
    const tagged = v(0x3f80n, 16, 'bfloat16');
    const unsigned = computeEntries(node(BitOperations.AsUnsigned), { 'input-a': tagged }).get(
      'output'
    );
    expect(unsigned).toEqual(v(0x3f80n, 16));
    const n = node(BitOperations.FloatAdd, { format: 'binary16' });
    expect(invalidPorts(n, { 'input-a': unsigned ?? null, 'input-b': v(0n, 16) })).toEqual([]);
    // the MUX routes the bits and their sign, not the tag
    expect(mux([tagged], v(0n, 1))).toEqual(v(0x3f80n, 16));
  });

  it('the format control: the stored format or Auto, what Auto resolves to, and A’s width', () => {
    const ports = (a: ComputedValue) => new Map([['input-a', a]]);
    expect(floatFormatControlFor(node(BitOperations.FloatAdd), ports(v(0n, 32)))).toEqual({
      stored: null,
      auto: 'binary32',
      autoNoneBits: null,
      aBits: 32,
    });
    expect(
      floatFormatControlFor(
        node(BitOperations.FloatAdd, { format: 'e5m2' }),
        ports(v(0n, 16, 'bfloat16'))
      )
    ).toEqual({ stored: 'e5m2', auto: 'bfloat16', autoNoneBits: null, aBits: 16 });
    expect(floatFormatControlFor(node(BitOperations.FloatAdd), undefined)).toEqual({
      stored: null,
      auto: null,
      autoNoneBits: null,
      aBits: null,
    });
    // an operation reading floats turns A red instead of naming the width in the control
    expect(floatFormatControlFor(node(BitOperations.FloatAdd), ports(v(0n, 1024)))).toMatchObject({
      auto: null,
      autoNoneBits: null,
    });
    expect(floatFormatControlFor(node(BitOperations.Add), undefined)).toBeNull();
  });
});

describe('the tag and the sign of each result', () => {
  it('every float result is unsigned and tagged with the node’s format; every flag is 1-bit unsigned', () => {
    for (const op of FLOAT_ARITHMETIC_OPERATIONS) {
      const values = Object.fromEntries(
        floatOperandPorts(op).map(port => [port, v(0x3f80n, 16, 'bfloat16')])
      );
      const out = computeEntries(node(op, { flags: [...raisableFlags(op)] }), values);
      const value = out.get('output');
      expect(value?.signed).toBe(false);
      expect(value?.float).toBe('bfloat16');
      expect(value?.bits).toBe(16);
      for (const flag of raisableFlags(op)) {
        expect(out.get(flag)?.bits).toBe(1);
        expect(out.get(flag)?.signed).toBe(false);
      }
    }
  });

  it('sameValue compares the tag: the same bits in another format are another value', () => {
    expect(sameValue(v(0n, 16, 'binary16'), v(0n, 16, 'binary16'))).toBe(true);
    expect(sameValue(v(0n, 16, 'binary16'), v(0n, 16, 'bfloat16'))).toBe(false);
    expect(sameValue(v(0n, 16, 'binary16'), v(0n, 16))).toBe(false);
    expect(sameValue(v(0n, 16), v(0n, 16))).toBe(true);
  });
});

describe('ports and flags (FLOAT_OPERATION.md, "Ports", "Flags")', () => {
  const ports = (operation: BitOperation, flags: OperationFlag[] = []) =>
    operationModel.ports(node(operation, { flags }));

  it('role labels where the order matters, letters where it doesn’t, ADDEND on FMA', () => {
    const labels = (operation: BitOperation) =>
      ports(operation)
        .filter(d => d.type === 'receiver')
        .map(d => [d.id, d.label, d.y]);
    expect(labels(BitOperations.FloatAdd)).toEqual([
      ['input-a', 'A', 0.35],
      ['input-b', 'B', 0.65],
    ]);
    expect(labels(BitOperations.FloatSub)).toEqual([
      ['input-a', 'VALUE', 0.35],
      ['input-b', 'MINUS', 0.65],
    ]);
    expect(labels(BitOperations.FloatDiv)).toEqual([
      ['input-a', 'DIVIDEND', 0.35],
      ['input-b', 'DIVISOR', 0.65],
    ]);
    const fma = labels(BitOperations.FloatFma);
    expect(fma.map(([id, label]) => [id, label])).toEqual([
      ['input-a', 'A'],
      ['input-b', 'B'],
      ['input-c', 'ADDEND'],
    ]);
    // spread as the full adder's dots
    expect(fma.map(([, , y]) => y)).toEqual([0.25, 0.55, 0.85].map(y => expect.closeTo(y)));
    expect(labels(BitOperations.FloatSqrt)).toEqual([['input-a', 'A', 0.5]]);
  });

  it('the tooltips of "Tooltips, per operation"', () => {
    const tip = (operation: BitOperation, id: string) =>
      ports(operation).find(d => d.id === id)?.description?.key;
    expect(tip(BitOperations.FloatAdd, 'output')).toBe('tools.words.nodes.operationPort.floatSum');
    expect(tip(BitOperations.FloatDiv, 'output')).toBe(
      'tools.words.nodes.operationPort.floatQuotient'
    );
    expect(tip(BitOperations.FloatFma, 'input-c')).toBe('tools.words.nodes.operationPort.addend');
    expect(tip(BitOperations.FloatFma, 'output')).toBe(
      'tools.words.nodes.operationPort.fusedResult'
    );
    expect(tip(BitOperations.FloatSub, 'input-a')).toBe('tools.words.nodes.operationPort.minuend');
    expect(tip(BitOperations.FloatMin, 'output')).toBe(
      'tools.words.nodes.operationPort.theSmaller'
    );
    expect(tip(BitOperations.FloatDiv, 'overflow')).toBeUndefined(); // not ticked, not a port
    expect(
      ports(BitOperations.FloatDiv, ['overflow']).find(d => d.id === 'overflow')?.description?.key
    ).toBe('tools.words.nodes.operationPort.floatOverflow');
    // the integer overflow keeps its own
    expect(
      operationModel
        .ports({ ...node(BitOperations.Add, { flags: ['overflow'] }), wrap: true })
        .find(d => d.id === 'overflow')?.description?.key
    ).toBe('tools.words.nodes.operationPort.resultDoesNotFit');
  });

  it('the rows each operation shows, in NV DZ OF UF NX order; FSQRT shows NV and NX only', () => {
    expect(FLOAT_RAISABLE_FLAGS[BitOperations.FloatDiv]).toEqual([
      'invalid',
      'divide-by-zero',
      'overflow',
      'underflow',
      'inexact',
    ]);
    expect(raisableFlags(BitOperations.FloatSqrt)).toEqual(['invalid', 'inexact']);
    expect(raisableFlags(BitOperations.FloatMin)).toEqual(['invalid']);
    expect(raisableFlags(BitOperations.FloatAbsolute)).toEqual([]);
  });

  it('the marks: OF on a float node, OV on an integer one; NV DZ UF NX', () => {
    expect(operationFlagMark('overflow', BitOperations.FloatAdd)).toBe('OF');
    expect(operationFlagMark('overflow', BitOperations.Add)).toBe('OV');
    expect(
      (['invalid', 'divide-by-zero', 'underflow', 'inexact'] as const).map(flag =>
        operationFlagMark(flag, BitOperations.FloatDiv)
      )
    ).toEqual(['NV', 'DZ', 'UF', 'NX']);
    expect(operationFlagLabelKey('divide-by-zero')).toBe(
      'tools.words.nodes.operationFlag.divideByZero'
    );
  });

  it('a float node exposes its ticked flags with no Wrap switch, each anchored to its row', () => {
    const n = node(BitOperations.FloatDiv, { flags: ['inexact', 'divide-by-zero'] });
    expect(flagsFor(n)).toEqual(['divide-by-zero', 'inexact']);
    const dz = operationModel.ports(n).find(d => d.id === 'divide-by-zero');
    expect(dz?.positionMode).toBe('anchor');
    expect(dz?.anchorId).toBe('flag-divide-by-zero');
    // a flag the operation can't raise is not exposed
    expect(flagsFor(node(BitOperations.FloatSqrt, { flags: ['overflow', 'invalid'] }))).toEqual([
      'invalid',
    ]);
  });
});

describe('create() and copy text', () => {
  it('a new float node is on Auto, rounds to nearest and exposes no flag', () => {
    for (const operation of FLOAT_ARITHMETIC_OPERATIONS) {
      const created = operationModel.create({ x: 1, y: 2 }, { operation });
      expect(created).toEqual({
        id: expect.any(String),
        type: CalculatorNodeTypes.Operation,
        x: 1,
        y: 2,
        operation,
      });
      expect(isFloatOperation(operation)).toBe(true);
    }
  });

  it('copies the text the body shows without the ≈, and one line per ticked flag', () => {
    const n = node(BitOperations.FloatAdd, { flags: ['overflow', 'inexact'] });
    const values = { 'input-a': v(POINT_1, 32), 'input-b': v(POINT_2, 32) };
    const ports = computeEntries(n, values);
    expect(operationCopyText(n, ports.get('output') ?? null, ports)).toBe(
      'Value: 0.3\nOverflow: 0\nInexact: 1'
    );
    const plain = node(BitOperations.FloatDiv);
    const quotient = computeEntries(plain, { 'input-a': v(ONE, 32), 'input-b': v(ZERO, 32) });
    expect(operationCopyText(plain, quotient.get('output') ?? null, quotient)).toBe(
      'Value: Infinity'
    );
    expect(operationCopyText(plain, null)).toBeNull();
  });
});

describe('the Number monitor’s FLOAT row reads the tag (FLOAT_OPERATION.md, "The format tag")', () => {
  const [floatRow] = numberMonitorRows(['FLOAT'], true).filter(row => row.type === 'float');

  it('a tagged bfloat16 value reads as bfloat16, and its chip says BF16', () => {
    // bfloat16 1.5 is 0x3FC0; read as binary16 the same bits are 1.9375
    expect(numberMonitorRowText(floatRow, 0x3fc0n, 16, 'bfloat16')).toEqual({
      label: 'BF16',
      value: '1.5',
    });
    expect(numberMonitorRowText(floatRow, 0x3fc0n, 16)).toEqual({
      label: 'FLOAT 16',
      value: '1.9375',
    });
  });

  it('a tagged E5M2 and E4M3 value name their format; IEEE keeps the FLOAT chip', () => {
    expect(numberMonitorRowText(floatRow, 0x3cn, 8, 'e5m2').label).toBe('E5M2');
    expect(numberMonitorRowText(floatRow, 0x38n, 8, 'e4m3').label).toBe('E4M3');
    expect(numberMonitorRowText(floatRow, ONE, 32, 'binary32')).toEqual({
      label: 'FLOAT 32',
      value: '1.0',
    });
    // an untagged 8-bit pattern reads E4M3, as today
    expect(numberMonitorRowText(floatRow, 0x38n, 8)).toEqual({ label: 'FLOAT 8', value: '1.0' });
  });
});
