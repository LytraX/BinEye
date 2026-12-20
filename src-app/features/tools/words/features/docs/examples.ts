/**
 * An example or two for every entry of the calculator's sidebar, for its page in the documentation:
 * the values on its inputs, its settings and the results it must give. The results are worked out by
 * hand or with another implementation, never copied from the calculator; `examples.test.ts` computes
 * each one with the app's evaluator. What an example says in words is in
 * src-app/i18n/languages/en/docs-words.ts.
 *
 * Plain data: an entry of the sidebar without an example here doesn't compile.
 */
import type { BitIntResolution, BitOperation } from '@shared/domain/blocks';
import type { FloatFormatName } from '@shared/utils/float/formats';
import type { NodeKind } from '@shared/tools/words/node-types/models';

/** An entry of the sidebar, by its key there (`PaletteEntry.key`) */
export type EntryKey = Exclude<NodeKind, 'operation'> | 'number.link' | `operation.${BitOperation}`;

/** A value as a wire carries it */
export interface Word {
  /** Read by its sign; a float's is its bits */
  value: bigint;
  bits: BitIntResolution;
  signed: boolean;
  /** The float the bits stand for, as the app writes it */
  float?: { text: string; format: FloatFormatName };
  /** A second row under the decimal one */
  also?: 'hex' | 'binary';
}

export interface NodeExample {
  /** In its caption's key and its document's name */
  id: string;
  /** What is wired to the inputs, by their ports */
  inputs?: Readonly<Record<string, Word>>;
  /** The value a Number, a Number Link's sheet or a Switch holds */
  holds?: Word;
  /** The node's own fields that differ from a new one's */
  settings?: Readonly<Record<string, unknown>>;
  /** What the outputs give, by their ports */
  results?: Readonly<Record<string, Word>>;
  /** What a node without outputs shows, as its *Copy All Values* writes it, or its value */
  shows?: { text: string } | { value: Word };
}

const unsigned = (value: number, bits: BitIntResolution = 8): Word => ({
  value: BigInt(value),
  bits,
  signed: false,
});
const signed = (value: number, bits: BitIntResolution = 8): Word => ({
  ...unsigned(value, bits),
  signed: true,
});
const hex = (value: number, bits: BitIntResolution = 8): Word => ({
  ...unsigned(value, bits),
  also: 'hex',
});
const binary = (value: number, bits: BitIntResolution = 8): Word => ({
  ...unsigned(value, bits),
  also: 'binary',
});
const bit = (value: 0 | 1): Word => unsigned(value, 1);
const float =
  (format: FloatFormatName, bits: BitIntResolution) =>
  (text: string, pattern: bigint): Word => ({
    value: pattern,
    bits,
    signed: false,
    float: { text, format },
  });
const f16 = float('binary16', 16);
const f32 = float('binary32', 32);
const f64 = float('binary64', 64);

/** Orange as a 32-bit color: red 255, green 128, blue 0, alpha 255, red in the lowest byte */
const ORANGE = hex(0xff0080ff, 32);

export const EXAMPLES = {
  number: [
    {
      id: 'negative',
      holds: { ...signed(-2), also: 'hex' },
      results: { output: { ...signed(-2), also: 'hex' } },
    },
  ],
  'number.link': [
    { id: 'sheet', holds: unsigned(1000, 64), results: { output: unsigned(1000, 64) } },
  ],
  switch: [{ id: 'on', holds: bit(1), results: { output: bit(1) } }],
  reroute: [{ id: 'same', inputs: { in: signed(-5, 16) }, results: { out: signed(-5, 16) } }],
  'mapper.bits': [
    { id: 'grid', inputs: { 'input-mapper': unsigned(5) }, shows: { value: binary(5) } },
  ],
  'mapper.color32': [
    { id: 'orange', inputs: { 'input-color32': ORANGE }, shows: { value: ORANGE } },
  ],
  'selector.integer-words': [
    {
      id: 'halves',
      inputs: { input: hex(0x12345678, 32) },
      settings: {
        selections: [
          { bits: 16, index: 0 },
          { bits: 16, index: 1 },
        ],
      },
      results: { 'output-16-0': hex(0x5678, 16), 'output-16-1': hex(0x1234, 16) },
    },
  ],
  'selector.color-rgba': [
    {
      id: 'orange',
      inputs: { input: ORANGE },
      results: {
        'output-r': unsigned(255),
        'output-g': unsigned(128),
        'output-b': unsigned(0),
        'output-a': unsigned(255),
      },
    },
  ],
  'selector.bit-range': [
    {
      id: 'rgb565',
      inputs: { input: hex(0xfd20, 16) },
      settings: {
        ranges: [
          { id: 'red', start: 11, length: 5 },
          { id: 'green', start: 5, length: 6 },
          { id: 'blue', start: 0, length: 5 },
        ],
      },
      results: { red: unsigned(31), green: unsigned(41), blue: unsigned(0) },
    },
  ],
  'composer.integer-words': [
    {
      id: 'bytes',
      inputs: { 'input-0': hex(0x34), 'input-1': hex(0x12) },
      settings: { wordBits: 8, wordCount: 2 },
      results: { output: hex(0x1234, 16) },
    },
  ],
  'composer.color-rgba': [
    {
      id: 'orange',
      inputs: {
        'input-r': unsigned(255),
        'input-g': unsigned(128),
        'input-b': unsigned(0),
        'input-a': unsigned(255),
      },
      results: { output: ORANGE },
    },
  ],
  'converter.endianness': [
    { id: 'swap', inputs: { input: hex(0x1234, 16) }, results: { output: hex(0x3412, 16) } },
    {
      id: 'wide',
      inputs: { input: hex(0x1234, 32) },
      results: { output: hex(0x34120000, 32) },
    },
  ],
  'monitor.number': [
    {
      id: 'signed',
      inputs: { input: unsigned(255) },
      settings: { converters: ['A2', 'A16'], signed: true },
      shows: { text: '8 BIT SIGNED: -1\nBASE 2: 11111111\nBASE 16: FF' },
    },
  ],
  'monitor.color': [
    {
      id: 'orange',
      inputs: { input: ORANGE },
      shows: { text: '#ff8000ff\nR: 255\nG: 128\nB: 0\nA: 255' },
    },
  ],
  'monitor.bits': [
    { id: 'five', inputs: { input: unsigned(5) }, shows: { text: '8 bits: 00000101' } },
  ],
  'monitor.led': [{ id: 'lit', inputs: { input: unsigned(4) }, shows: { text: 'Value: 4' } }],

  // Logic
  'operation.bitwise-and': [
    {
      id: 'mask',
      inputs: { 'input-a': hex(0xc5), 'input-b': hex(0x0f) },
      results: { output: hex(0x05) },
    },
  ],
  'operation.bitwise-or': [
    {
      id: 'join',
      inputs: { 'input-a': hex(0xc0), 'input-b': hex(0x05) },
      results: { output: hex(0xc5) },
    },
  ],
  'operation.bitwise-xor': [
    {
      id: 'differ',
      inputs: { 'input-a': binary(0b1100), 'input-b': binary(0b1010) },
      results: { output: binary(0b0110) },
    },
  ],
  'operation.bitwise-not': [
    { id: 'byte', inputs: { 'input-a': hex(0x0f) }, results: { output: hex(0xf0) } },
    { id: 'wide', inputs: { 'input-a': hex(0x0f, 16) }, results: { output: hex(0xfff0, 16) } },
  ],
  'operation.bitwise-nand': [
    {
      id: 'both',
      inputs: { 'input-a': binary(0b1100), 'input-b': binary(0b1010) },
      results: { output: binary(0b11110111) },
    },
  ],
  'operation.bitwise-nor': [
    {
      id: 'none',
      inputs: { 'input-a': binary(0b1100), 'input-b': binary(0b1010) },
      results: { output: binary(0b11110001) },
    },
  ],
  'operation.bitwise-xnor': [
    {
      id: 'same',
      inputs: { 'input-a': binary(0b1100), 'input-b': binary(0b1010) },
      results: { output: binary(0b11111001) },
    },
  ],
  'operation.half-adder': [
    {
      id: 'bits',
      inputs: { 'input-a': bit(1), 'input-b': bit(1) },
      results: { output: bit(0), 'carry-out': bit(1) },
    },
    {
      id: 'places',
      inputs: { 'input-a': binary(6), 'input-b': binary(3) },
      results: { output: binary(5), 'carry-out': binary(2) },
    },
  ],
  'operation.full-adder': [
    {
      id: 'bits',
      inputs: { 'input-a': bit(1), 'input-b': bit(1), 'carry-in': bit(1) },
      results: { output: bit(1), 'carry-out': bit(1) },
    },
    {
      id: 'places',
      inputs: { 'input-a': binary(6), 'input-b': binary(3), 'carry-in': binary(1) },
      results: { output: binary(4), 'carry-out': binary(3) },
    },
  ],
  'operation.mux': [
    {
      id: 'second',
      inputs: { 'input-a': unsigned(10), 'input-b': unsigned(20), select: bit(1) },
      results: { output: unsigned(20) },
    },
  ],

  // Math
  'operation.add': [
    {
      id: 'grow',
      inputs: { 'input-a': unsigned(200), 'input-b': unsigned(100) },
      results: { output: unsigned(300, 16) },
    },
    {
      id: 'wrap',
      inputs: { 'input-a': unsigned(200), 'input-b': unsigned(100) },
      settings: { wrap: true, flags: ['carry'] },
      results: { output: unsigned(44), carry: bit(1) },
    },
  ],
  'operation.sub': [
    {
      id: 'negative',
      inputs: { 'input-a': unsigned(1), 'input-b': unsigned(2) },
      results: { output: signed(-1) },
    },
    {
      id: 'wrap',
      inputs: { 'input-a': unsigned(1), 'input-b': unsigned(2) },
      settings: { wrap: true, flags: ['borrow'] },
      results: { output: unsigned(255), borrow: bit(1) },
    },
  ],
  'operation.mul': [
    {
      id: 'grow',
      inputs: { 'input-a': unsigned(200), 'input-b': unsigned(200) },
      results: { output: unsigned(40000, 16) },
    },
    {
      id: 'wrap',
      inputs: { 'input-a': unsigned(200), 'input-b': unsigned(200) },
      settings: { wrap: true, flags: ['carry'] },
      results: { output: unsigned(64), carry: bit(1) },
    },
  ],
  'operation.div': [
    {
      id: 'fraction',
      inputs: { 'input-a': unsigned(17), 'input-b': unsigned(5) },
      results: { output: unsigned(3) },
    },
    {
      id: 'negative',
      inputs: { 'input-a': signed(-7), 'input-b': signed(2) },
      results: { output: signed(-3) },
    },
  ],
  'operation.mod': [
    {
      id: 'rest',
      inputs: { 'input-a': unsigned(17), 'input-b': unsigned(5) },
      results: { output: unsigned(2) },
    },
    {
      id: 'negative',
      inputs: { 'input-a': signed(-7), 'input-b': signed(2) },
      results: { output: signed(-1) },
    },
  ],
  'operation.negate': [
    { id: 'sign', inputs: { 'input-a': unsigned(5) }, results: { output: signed(-5) } },
    { id: 'least', inputs: { 'input-a': signed(-128) }, results: { output: signed(128, 16) } },
  ],
  'operation.absolute': [
    { id: 'sign', inputs: { 'input-a': signed(-5) }, results: { output: signed(5) } },
    {
      id: 'least',
      inputs: { 'input-a': signed(-128) },
      settings: { wrap: true, flags: ['overflow'] },
      results: { output: signed(-128), overflow: bit(1) },
    },
  ],
  'operation.min': [
    {
      id: 'unsigned',
      inputs: { 'input-a': unsigned(255), 'input-b': unsigned(1) },
      results: { output: unsigned(1) },
    },
    {
      id: 'signed',
      inputs: { 'input-a': signed(-1), 'input-b': signed(1) },
      results: { output: signed(-1) },
    },
  ],
  'operation.max': [
    {
      id: 'larger',
      inputs: { 'input-a': unsigned(7), 'input-b': unsigned(12) },
      results: { output: unsigned(12) },
    },
    {
      id: 'mixed',
      inputs: { 'input-a': unsigned(255), 'input-b': signed(5) },
      results: { output: signed(255, 16) },
    },
  ],

  // Bits
  'operation.shift-left': [
    {
      id: 'times',
      inputs: { 'input-a': binary(5) },
      settings: { amount: 2 },
      results: { output: binary(20) },
    },
    {
      id: 'lost',
      inputs: { 'input-a': hex(0xc1) },
      settings: { amount: 1, flags: ['carry'] },
      results: { output: hex(0x82), carry: bit(1) },
    },
  ],
  'operation.shift-right': [
    {
      id: 'signed',
      inputs: { 'input-a': { ...signed(-8), also: 'binary' } },
      settings: { amount: 1 },
      results: { output: { ...signed(-4), also: 'binary' } },
    },
    {
      id: 'unsigned',
      inputs: { 'input-a': binary(248) },
      settings: { amount: 1 },
      results: { output: binary(124) },
    },
  ],
  'operation.shift-right-unsigned': [
    {
      id: 'signed',
      inputs: { 'input-a': { ...signed(-8), also: 'binary' } },
      settings: { amount: 1 },
      results: { output: binary(124) },
    },
  ],
  'operation.rotate-left': [
    {
      id: 'byte',
      inputs: { 'input-a': hex(0x81) },
      settings: { amount: 1 },
      results: { output: hex(0x03) },
    },
    {
      id: 'wide',
      inputs: { 'input-a': hex(0x81, 16) },
      settings: { amount: 1 },
      results: { output: hex(0x0102, 16) },
    },
  ],
  'operation.rotate-right': [
    {
      id: 'byte',
      inputs: { 'input-a': hex(0x81) },
      settings: { amount: 1, flags: ['carry'] },
      results: { output: hex(0xc0), carry: bit(1) },
    },
  ],
  'operation.popcount': [
    { id: 'ones', inputs: { 'input-a': binary(0b10110010) }, results: { output: unsigned(4) } },
    {
      id: 'negative',
      inputs: { 'input-a': signed(-1, 16) },
      results: { output: unsigned(16, 16) },
    },
  ],
  'operation.leading-zeros': [
    { id: 'one', inputs: { 'input-a': binary(1) }, results: { output: unsigned(7) } },
    { id: 'zero', inputs: { 'input-a': binary(0) }, results: { output: unsigned(8) } },
  ],
  'operation.trailing-zeros': [
    { id: 'eight', inputs: { 'input-a': binary(8) }, results: { output: unsigned(3) } },
  ],
  'operation.highest-bit': [
    { id: 'top', inputs: { 'input-a': binary(128) }, results: { output: unsigned(7) } },
  ],
  'operation.parity': [
    { id: 'odd', inputs: { 'input-a': binary(7) }, results: { output: bit(1) } },
    { id: 'even', inputs: { 'input-a': binary(5) }, results: { output: bit(0) } },
  ],
  'operation.bit-test': [
    {
      id: 'set',
      inputs: { 'input-a': binary(0b100), 'input-b': unsigned(2) },
      results: { output: bit(1) },
    },
  ],

  // Compare
  'operation.equals': [
    {
      id: 'widths',
      inputs: { 'input-a': unsigned(200), 'input-b': unsigned(200, 16) },
      results: { output: bit(1) },
    },
    {
      id: 'signs',
      inputs: { 'input-a': signed(-1), 'input-b': unsigned(255) },
      results: { output: bit(0) },
    },
  ],
  'operation.not-equals': [
    {
      id: 'signs',
      inputs: { 'input-a': signed(-1), 'input-b': unsigned(255) },
      results: { output: bit(1) },
    },
  ],
  'operation.less-than': [
    {
      id: 'signed',
      inputs: { 'input-a': signed(-1), 'input-b': unsigned(1) },
      results: { output: bit(1) },
    },
    {
      id: 'unsigned',
      inputs: { 'input-a': unsigned(255), 'input-b': unsigned(1) },
      results: { output: bit(0) },
    },
  ],
  'operation.less-or-equal': [
    {
      id: 'same',
      inputs: { 'input-a': unsigned(5), 'input-b': unsigned(5) },
      results: { output: bit(1) },
    },
  ],

  // Width
  'operation.sign-extend': [
    {
      id: 'negative',
      inputs: { 'input-a': hex(0x80) },
      settings: { targetBits: 16 },
      results: { output: { ...signed(-128, 16), also: 'hex' } },
    },
  ],
  'operation.zero-extend': [
    {
      id: 'negative',
      inputs: { 'input-a': { ...signed(-1), also: 'hex' } },
      settings: { targetBits: 16 },
      results: { output: hex(0xff, 16) },
    },
  ],
  'operation.truncate': [
    {
      id: 'low',
      inputs: { 'input-a': hex(0x1234, 16) },
      settings: { targetBits: 8 },
      results: { output: hex(0x34) },
    },
    {
      id: 'signed',
      inputs: { 'input-a': signed(200, 16) },
      settings: { targetBits: 8 },
      results: { output: signed(-56) },
    },
  ],
  'operation.resize': [
    {
      id: 'wider',
      inputs: { 'input-a': { ...signed(-5), also: 'hex' } },
      settings: { targetBits: 16 },
      results: { output: { ...signed(-5, 16), also: 'hex' } },
    },
    {
      id: 'narrower',
      inputs: { 'input-a': unsigned(300, 16) },
      settings: { targetBits: 8 },
      results: { output: unsigned(44) },
    },
  ],
  'operation.as-signed': [
    { id: 'byte', inputs: { 'input-a': unsigned(255) }, results: { output: signed(-1) } },
  ],
  'operation.as-unsigned': [
    { id: 'byte', inputs: { 'input-a': signed(-1) }, results: { output: unsigned(255) } },
  ],

  // Float
  'operation.float-add': [
    {
      id: 'exact',
      inputs: { 'input-a': f32('1.5', 0x3fc00000n), 'input-b': f32('2.25', 0x40100000n) },
      results: { output: f32('3.75', 0x40700000n) },
    },
    {
      id: 'rounded',
      inputs: {
        'input-a': f64('0.1', 0x3fb999999999999an),
        'input-b': f64('0.2', 0x3fc999999999999an),
      },
      settings: { flags: ['inexact'] },
      results: { output: f64('0.30000000000000004', 0x3fd3333333333334n), inexact: bit(1) },
    },
  ],
  'operation.float-sub': [
    {
      id: 'exact',
      inputs: { 'input-a': f32('5.5', 0x40b00000n), 'input-b': f32('2.0', 0x40000000n) },
      results: { output: f32('3.5', 0x40600000n) },
    },
    {
      id: 'infinities',
      inputs: {
        'input-a': f32('Infinity', 0x7f800000n),
        'input-b': f32('Infinity', 0x7f800000n),
      },
      settings: { flags: ['invalid'] },
      results: { output: f32('NaN', 0x7fc00000n), invalid: bit(1) },
    },
  ],
  'operation.float-mul': [
    {
      id: 'exact',
      inputs: { 'input-a': f32('1.5', 0x3fc00000n), 'input-b': f32('-2.0', 0xc0000000n) },
      results: { output: f32('-3.0', 0xc0400000n) },
    },
  ],
  'operation.float-div': [
    {
      id: 'third',
      inputs: { 'input-a': f32('1.0', 0x3f800000n), 'input-b': f32('3.0', 0x40400000n) },
      results: { output: f32('0.33333334', 0x3eaaaaabn) },
    },
    {
      id: 'zero',
      inputs: { 'input-a': f32('1.0', 0x3f800000n), 'input-b': f32('0.0', 0n) },
      settings: { flags: ['divide-by-zero'] },
      results: { output: f32('Infinity', 0x7f800000n), 'divide-by-zero': bit(1) },
    },
    {
      id: 'nan',
      inputs: { 'input-a': f32('0.0', 0n), 'input-b': f32('0.0', 0n) },
      settings: { flags: ['invalid'] },
      results: { output: f32('NaN', 0x7fc00000n), invalid: bit(1) },
    },
  ],
  'operation.float-sqrt': [
    {
      id: 'two',
      inputs: { 'input-a': f32('2.0', 0x40000000n) },
      results: { output: f32('1.4142135', 0x3fb504f3n) },
    },
    {
      id: 'negative',
      inputs: { 'input-a': f32('-1.0', 0xbf800000n) },
      results: { output: f32('NaN', 0x7fc00000n) },
    },
  ],
  'operation.float-fma': [
    {
      id: 'once',
      inputs: {
        'input-a': f64('0.1', 0x3fb999999999999an),
        'input-b': f64('10.0', 0x4024000000000000n),
        'input-c': f64('-1.0', 0xbff0000000000000n),
      },
      results: { output: f64('5.551115123125783e-17', 0x3c90000000000000n) },
    },
  ],
  'operation.float-negate': [
    {
      id: 'zero',
      inputs: { 'input-a': f32('0.0', 0n) },
      results: { output: f32('-0.0', 0x80000000n) },
    },
  ],
  'operation.float-absolute': [
    {
      id: 'negative',
      inputs: { 'input-a': f32('-2.5', 0xc0200000n) },
      results: { output: f32('2.5', 0x40200000n) },
    },
  ],
  'operation.float-min': [
    {
      id: 'smaller',
      inputs: { 'input-a': f32('2.5', 0x40200000n), 'input-b': f32('-1.0', 0xbf800000n) },
      results: { output: f32('-1.0', 0xbf800000n) },
    },
    {
      id: 'nan',
      inputs: { 'input-a': f32('1.0', 0x3f800000n), 'input-b': f32('NaN', 0x7fc00000n) },
      results: { output: f32('NaN', 0x7fc00000n) },
    },
  ],
  'operation.float-max': [
    {
      id: 'larger',
      inputs: { 'input-a': f32('2.5', 0x40200000n), 'input-b': f32('-1.0', 0xbf800000n) },
      results: { output: f32('2.5', 0x40200000n) },
    },
  ],
  'operation.float-equals': [
    {
      id: 'zeros',
      inputs: { 'input-a': f32('0.0', 0n), 'input-b': f32('-0.0', 0x80000000n) },
      results: { output: bit(1) },
    },
    {
      id: 'nan',
      inputs: { 'input-a': f32('NaN', 0x7fc00000n), 'input-b': f32('NaN', 0x7fc00000n) },
      results: { output: bit(0) },
    },
  ],
  'operation.float-less-than': [
    {
      id: 'below',
      inputs: { 'input-a': f32('-1.5', 0xbfc00000n), 'input-b': f32('0.5', 0x3f000000n) },
      results: { output: bit(1) },
    },
  ],
  'operation.float-less-or-equal': [
    {
      id: 'same',
      inputs: { 'input-a': f32('2.5', 0x40200000n), 'input-b': f32('2.5', 0x40200000n) },
      results: { output: bit(1) },
    },
  ],
  'operation.float-unordered': [
    {
      id: 'nan',
      inputs: { 'input-a': f32('NaN', 0x7fc00000n), 'input-b': f32('1.0', 0x3f800000n) },
      results: { output: bit(1) },
    },
  ],
  'operation.int-to-float': [
    {
      id: 'five',
      inputs: { 'input-a': unsigned(5, 32) },
      results: { output: f32('5.0', 0x40a00000n) },
    },
    {
      id: 'large',
      inputs: { 'input-a': unsigned(16777217, 32) },
      settings: { flags: ['inexact'] },
      results: { output: f32('16777216.0', 0x4b800000n), inexact: bit(1) },
    },
  ],
  'operation.float-to-int': [
    {
      id: 'fraction',
      inputs: { 'input-a': f32('-1.9', 0xbff33333n) },
      settings: { targetBits: 32 },
      results: { output: signed(-1, 32) },
    },
    {
      id: 'large',
      inputs: { 'input-a': f32('10000000000.0', 0x501502f9n) },
      settings: { targetBits: 32, flags: ['invalid'] },
      results: { output: signed(2147483647, 32), invalid: bit(1) },
    },
  ],
  'operation.float-convert': [
    {
      id: 'wider',
      inputs: { 'input-a': f32('0.1', 0x3dcccccdn) },
      settings: { targetFormat: 'binary64' },
      results: { output: f64('0.10000000149011612', 0x3fb99999a0000000n) },
    },
    {
      id: 'narrower',
      inputs: { 'input-a': f32('100000.0', 0x47c35000n) },
      settings: { targetFormat: 'binary16', flags: ['overflow'] },
      results: { output: f16('Infinity', 0x7c00n), overflow: bit(1) },
    },
  ],
} as const satisfies Record<EntryKey, readonly [NodeExample, ...NodeExample[]]>;

export type ExampleId<Key extends EntryKey> = (typeof EXAMPLES)[Key][number]['id'];
