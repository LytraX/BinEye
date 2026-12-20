/**
 * The 1-bit value width, consumer by consumer: one test per row of the table in
 * docs/en/architecture/sheets/calculator/nodes/OPERATION.md ("1-bit values"). Each consumer,
 * fed a 1-bit `ComputedValue`, prints it, refuses it, or widens it to 8 - and nothing throws.
 * Values only: a file still cannot store 1 bit (`ResolutionSchema` keeps it out).
 */
import { BitInt } from '@shared/tools/words/bitint';
import { CalculatorNodeSelectorTypes, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { pickResolution } from '@shared/utils/compact-number';
import { printToBase, integerSignAdjust } from '@shared/utils/integer/convert';
import { printToFloat } from '@shared/utils/float/convert';
import type { ComputedValue, PortValues } from './node-values';
import type { NodeInputs, ValidityContext } from '@shared/tools/words/node-types/model-types';
import {
  bitsMonitorCopyText,
  BitsMonitorNode,
} from '@shared/tools/words/node-types/monitor-bits/model';
import {
  numberMonitorCopyText,
  NumberMonitorNode,
} from '@shared/tools/words/node-types/monitor-number/model';
import {
  bitRangeResolution,
  bitRangeValue,
} from '@shared/tools/words/node-types/selector-bit-range/ranges';
import {
  integerWordsSelectorModel,
  IntegerWordsSelectorNode,
} from '@shared/tools/words/node-types/selector-integer-words/model';
import { swapBytes } from '@shared/tools/words/node-types/converter-endianness/model';
import { computeColor32MapperValue } from '@shared/tools/words/node-types/mapper-color32/model';
import {
  colorRGBASelectorModel,
  ColorRGBASelectorNode,
} from '@shared/tools/words/node-types/selector-color-rgba/model';
import {
  COLOR_RGBA_COMPOSER_INPUTS,
  colorRGBAComposerModel,
  ColorRGBAComposerNode,
} from '@shared/tools/words/node-types/composer-color-rgba/model';
import { COMPOSER_OUTPUT_PORT, composeParts } from '@shared/tools/words/node-types/composer-parts';
import { compactNumberLabels, compactNumberText } from '@shared/utils/compact-number';

/** A 1-bit value: what T2-T4's flags, compares and bit results will carry */
const bit = (value: 0 | 1, signed = false): NonNullable<ComputedValue> => ({
  value: BigInt(value),
  bits: 1,
  signed,
});

function inputsOf(values: Record<string, ComputedValue>): NodeInputs {
  return {
    value: port => values[port] ?? null,
    source: port => (values[port] ? ({ id: port, type: 'number' } as never) : undefined),
  };
}

function validityContext(nodeId: string, input: ComputedValue): ValidityContext {
  const portValues = new Map<string, PortValues>([[nodeId, new Map([['input', input]])]]);
  return {
    nodes: [],
    edges: [],
    portValues,
    nodeBitResolutions: new Map(),
    references: { has: () => false },
  };
}

/** A model's optional invalid-ports hook, present on every selector and composer model here */
function invalidPortsOf<N>(
  model: { invalidPorts?(node: N, ctx: ValidityContext): string[] },
  node: N,
  ctx: ValidityContext
): string[] {
  if (!model.invalidPorts) {
    throw new Error('this model defines invalidPorts');
  }
  return model.invalidPorts(node, ctx);
}

describe('the compact number view', () => {
  it('prints a 1-bit value and labels it "1 BIT"', () => {
    expect(
      compactNumberText({ type: 'integer', base: 2, intValue: 1n, bits: 1, signed: false })
    ).toBe('1');
    expect(
      compactNumberText({ type: 'integer', base: 10, intValue: 0n, bits: 1, signed: false })
    ).toBe('0');
    expect(
      compactNumberLabels({
        type: 'integer',
        base: 10,
        bits: 1,
        signed: false,
        showBits: true,
        showBase: true,
        showSign: true,
      }).bits
    ).toBe('1 BIT');
  });

  it('reads signed 1 bit as 0 and -1', () => {
    expect(
      compactNumberText({ type: 'integer', base: 10, intValue: 1n, bits: 1, signed: true })
    ).toBe('-1');
    expect(
      compactNumberText({ type: 'integer', base: 10, intValue: 0n, bits: 1, signed: true })
    ).toBe('0');
  });
});

describe('printToBase and integerSignAdjust', () => {
  it('the sign bit of 1 bit is bit 0: signed 1 reads -1, signed 0 reads 0', () => {
    expect(printToBase({ value: 1n, base: 10, bits: 1, signed: true })).toBe('-1');
    expect(printToBase({ value: 0n, base: 10, bits: 1, signed: true })).toBe('0');
    expect(printToBase({ value: 1n, base: 2, bits: 1, signed: false })).toBe('1');
    expect(integerSignAdjust({ value: 1n, bits: 1, signed: true })).toBe(-1n);
    expect(integerSignAdjust({ value: 1n, bits: 1, signed: false })).toBe(1n);
  });
});

describe('the Number monitor’s float rows', () => {
  it('1 bit is no float format: it shows NaN, as 512 and 1024 do, and never throws', () => {
    expect(printToFloat(1n, 1, 'IEEE754')).toBe('NaN');
    expect(printToFloat(0n, 1, 'IEEE754')).toBe('NaN');
    expect(
      compactNumberText({ type: 'float', base: 10, intValue: 0n, bits: 1, signed: true })
    ).toBe('NaN');
  });
});

describe('the Bits monitor', () => {
  const bitsMonitor: BitsMonitorNode = {
    id: 'b',
    type: 'monitor',
    x: 0,
    y: 0,
    monitorType: 'bits',
  };

  it('copies a 1-bit value as "1 bits: 1"', () => {
    expect(bitsMonitorCopyText(bitsMonitor, bit(1))).toBe('1 bits: 1');
    expect(bitsMonitorCopyText(bitsMonitor, bit(0))).toBe('1 bits: 0');
  });
});

describe('the Bit Range selector', () => {
  it('takes bit 0 of a 1-bit input and hands out 8 bits, never 1', () => {
    expect(bitRangeResolution(1)).toBe(8);
    expect(bitRangeValue(bit(1), { start: 0, length: 1 })).toEqual({
      value: 1n,
      bits: 8,
      signed: false,
    });
    // only bit 0 of the input is a valid range
    expect(bitRangeValue(bit(1), { start: 1, length: 1 })).toBeNull();
  });
});

describe('the Integer Words selector', () => {
  const selector = (): IntegerWordsSelectorNode => ({
    id: 'sel',
    type: CalculatorNodeTypes.Selector,
    x: 0,
    y: 0,
    selectorType: CalculatorNodeSelectorTypes.IntegerWords,
    selections: [{ bits: 8, index: 0 }],
  });

  it('every word starts past a 1-bit input: no outputs, no wrong value', () => {
    expect(
      integerWordsSelectorModel.compute(selector(), inputsOf({ input: bit(1) }), {
        references: new Map(),
      })
    ).toEqual([['output-8-0', null]]);
  });

  it('marks those outputs invalid for a 1-bit input', () => {
    expect(
      invalidPortsOf(integerWordsSelectorModel, selector(), validityContext('sel', bit(1)))
    ).toEqual(['output-8-0']);
  });
});

describe('the Endianness converter', () => {
  it('refuses a 1-bit input visibly (a width that is not whole bytes)', () => {
    expect(swapBytes(bit(1))).toBeNull();
  });
});

describe('the color kinds', () => {
  const colorSelector: ColorRGBASelectorNode = {
    id: 'cs',
    type: CalculatorNodeTypes.Selector,
    x: 0,
    y: 0,
    selectorType: CalculatorNodeSelectorTypes.ColorRGBA,
  };

  it('the Color32 mapper refuses a 1-bit source on C32 and on a channel', () => {
    expect(computeColor32MapperValue(new Map([['input-color32', bit(1)]]))).toBeNull();
    expect(computeColor32MapperValue(new Map([['input-r', bit(1)]]))).toBeNull();
  });

  it('the Color RGBA selector refuses a 1-bit input: no outputs, the input is invalid', () => {
    const outputs = colorRGBASelectorModel.compute(colorSelector, inputsOf({ input: bit(1) }), {
      references: new Map(),
    });
    expect(outputs.map(([port, value]) => [port, value])).toEqual([
      ['output-r', null],
      ['output-g', null],
      ['output-b', null],
      ['output-a', null],
    ]);
    expect(
      invalidPortsOf(colorRGBASelectorModel, colorSelector, validityContext('cs', bit(1)))
    ).toEqual(['input']);
  });

  it('the Color RGBA composer keeps its 32-bit output: a 1-bit channel is widened, never emitted as 1 bit', () => {
    const composer: ColorRGBAComposerNode = {
      id: 'comp',
      type: CalculatorNodeTypes.Composer,
      x: 0,
      y: 0,
      composerType: 'color-rgba',
    };
    const output = colorRGBAComposerModel
      .ports(composer)
      .find(port => port.id === COMPOSER_OUTPUT_PORT.id);
    expect(output?.bitResolution).toBe(32);
    // composing R from a 1-bit channel: the byte holds 0 or 1, the value stays 32-bit
    expect(composeParts(inputsOf({ 'input-r': bit(1) }), COLOR_RGBA_COMPOSER_INPUTS, 8)).toEqual({
      value: 1n,
      bits: 32,
      signed: false,
    });
  });
});

describe('the resolution pickers', () => {
  it('both copies of pickResolution floor at 8: a 1-bit value comes back 8 bits, pattern kept', () => {
    expect(pickResolution(1)).toBe(8);
    // the compact number view’s copy and BitInt’s private one pick the same width for the same value
    expect(new BitInt(1n).getResolution()).toBe(8);
    const widened = new BitInt(1n);
    expect(widened.getValue()).toBe(1n);
  });

  it('BitInt accepts 1 bit as a value width; its byte and word helpers refuse indexes past it', () => {
    // not on a calculator path (a ComputedValue is plain data), but the table says: throws, not wrong
    const one = new BitInt(1n, 1);
    expect(one.getValue()).toBe(1n);
    expect(() => one.getWordOf(0, 8)).toThrow();
    expect(() => one.setWordOf(0, 8, 0n)).toThrow();
  });
});

describe('the Number monitor and the export', () => {
  const numberMonitor: NumberMonitorNode = {
    id: 'mon',
    type: 'monitor',
    x: 0,
    y: 0,
    monitorType: 'number',
  };

  // The export draws the text the node already shows (EXPORT.md), so a working copy text is the
  // unit-level stand-in for "the export follows the node"
  it('shows and copies a 1-bit value like any other', () => {
    const text = numberMonitorCopyText(numberMonitor, bit(1));
    expect(text).not.toBeNull();
    expect(text).toContain('1');
  });
});
