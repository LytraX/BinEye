/**
 * The Endianness Converter's model: the byte swap, the hex rows, the copy text and the values.
 * Spec: docs/en/architecture/sheets/calculator/nodes/CONVERTER.md, Endianness Converter.
 */
import '@shared/i18n/init';
import { maskInt } from '@shared/format/common/int-value';
import { BitIntResolution } from '@shared/domain/blocks';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { Edge } from '@shared/domain/edges';
import { computeNodeValues } from '@shared/tools/words/node-values';
import {
  endiannessConverterModel,
  EndiannessConverterNode,
  endiannessCopyText,
  endiannessRows,
  swapBytes,
} from './converter-endianness/model';

const RESOLUTIONS: BitIntResolution[] = [8, 16, 32, 64, 128, 256, 512, 1024];

/** A value of `bits` whose byte `i` (from the least significant end) is `i + 1` */
function counting(bits: BitIntResolution): bigint {
  let value = 0n;
  for (let i = 0; i < bits / 8; i++) value |= BigInt((i + 1) & 0xff) << BigInt(8 * i);
  return value;
}

function converter(id = 'swap'): EndiannessConverterNode {
  return { ...endiannessConverterModel.create({ x: 0, y: 0 }), id };
}

function number(id: string, value: bigint, bits: BitIntResolution): CalculatorNode {
  return {
    id,
    type: 'number',
    x: 0,
    y: 0,
    refId: null,
    int: maskInt(value, bits),
    intResolution: bits,
    signMap: {},
  };
}

function edge(from: string, to: string): Edge {
  return { from: { node: from, port: 'output' }, to: { node: to, port: 'input' } };
}

describe('swapBytes', () => {
  it('8 bits: unchanged', () => {
    expect(swapBytes({ value: 0xa5n, bits: 8, signed: false })).toEqual({
      value: 0xa5n,
      bits: 8,
      signed: false,
    });
  });

  it('16 bits: 0x1234 gives 0x3412', () => {
    expect(swapBytes({ value: 0x1234n, bits: 16, signed: false })).toEqual({
      value: 0x3412n,
      bits: 16,
      signed: false,
    });
  });

  it('32 bits: 0x12345678 gives 0x78563412', () => {
    expect(swapBytes({ value: 0x12345678n, bits: 32, signed: false })).toEqual({
      value: 0x78563412n,
      bits: 32,
      signed: false,
    });
  });

  it('64 bits', () => {
    expect(swapBytes({ value: 0x0123456789abcdefn, bits: 64, signed: false })).toEqual({
      value: 0xefcdab8967452301n,
      bits: 64,
      signed: false,
    });
  });

  it('keeps the width: leading zero bytes become trailing ones', () => {
    expect(swapBytes({ value: 0x56n, bits: 32, signed: false })).toEqual({
      value: 0x56000000n,
      bits: 32,
      signed: false,
    });
  });

  it('1024 bits: byte i becomes byte 127 − i', () => {
    const swapped = swapBytes({ value: counting(1024), bits: 1024, signed: false });
    expect(swapped?.bits).toBe(1024);
    const value = swapped?.value ?? 0n;
    for (let i = 0; i < 128; i++) {
      const byte = Number((value >> BigInt(8 * (127 - i))) & 0xffn);
      expect(byte).toBe((i + 1) & 0xff);
    }
  });

  it.each(RESOLUTIONS)('converting twice gives the input back (%i bits)', bits => {
    const input = { value: counting(bits), bits, signed: false };
    expect(swapBytes(swapBytes(input))).toEqual(input);
  });

  it('no input, or a width that is not whole bytes: no value', () => {
    expect(swapBytes(null)).toBeNull();
    expect(swapBytes({ value: 1n, bits: 12 as BitIntResolution, signed: false })).toBeNull();
  });
});

describe('endiannessRows', () => {
  it('bytes in upper-case hex, most significant first, with leading zeros', () => {
    expect(endiannessRows({ value: 0x12345678n, bits: 32, signed: false })).toEqual([
      '12 34 56 78',
    ]);
    expect(endiannessRows({ value: 0xabn, bits: 16, signed: false })).toEqual(['00 AB']);
    expect(endiannessRows({ value: 0x0an, bits: 8, signed: false })).toEqual(['0A']);
  });

  it('8 bytes per line: 64 bits is one line, 1024 bits 16', () => {
    expect(endiannessRows({ value: 0x0123456789abcdefn, bits: 64, signed: false })).toEqual([
      '01 23 45 67 89 AB CD EF',
    ]);
    const rows = endiannessRows({ value: counting(1024), bits: 1024, signed: false });
    expect(rows).toHaveLength(16);
    expect(rows[0]).toBe('80 7F 7E 7D 7C 7B 7A 79');
    expect(rows[15]).toBe('08 07 06 05 04 03 02 01');
  });
});

describe('copy text', () => {
  it('the width, then the input and output rows', () => {
    expect(endiannessCopyText(converter(), { value: 0x12345678n, bits: 32, signed: false })).toBe(
      ['32 bits', 'In: 12 34 56 78', 'Out: 78 56 34 12'].join('\n')
    );
  });

  it('each row on one line whatever the wrapping', () => {
    const text = endiannessCopyText(converter(), {
      value: counting(1024),
      bits: 1024,
      signed: false,
    });
    const lines = text?.split('\n') ?? [];
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('1024 bits');
    expect(lines[1].split(' ')).toHaveLength(1 + 128);
    expect(lines[1].startsWith('In: 80 7F')).toBe(true);
    expect(lines[2].startsWith('Out: 01 02')).toBe(true);
  });

  it('is null without an input value', () => {
    expect(endiannessCopyText(converter(), null)).toBeNull();
  });
});

describe('values', () => {
  it('ports: input on the left, output on the right, at mid-height', () => {
    expect(
      endiannessConverterModel.ports(converter()).map(({ id, type, x, y }) => ({ id, type, x, y }))
    ).toEqual([
      { id: 'input', type: 'receiver', x: 0, y: 0.5 },
      { id: 'output', type: 'transmitter', x: 1, y: 0.5 },
    ]);
  });

  it('sends the swapped input at its width; shows the input', () => {
    const nodes = [number('n', 0x12345678n, 32), converter()];
    const { ports } = computeNodeValues(nodes, [edge('n', 'swap')], new Map());
    expect(ports.get('swap')?.get('output')).toEqual({
      value: 0x78563412n,
      bits: 32,
      signed: false,
    });
    expect(endiannessConverterModel.value(converter(), ports.get('swap'))).toEqual({
      value: 0x12345678n,
      bits: 32,
      signed: false,
    });
  });

  it('two converters in a row give the input back', () => {
    const nodes = [number('n', 0x1234n, 16), converter('a'), converter('b')];
    const { ports } = computeNodeValues(nodes, [edge('n', 'a'), edge('a', 'b')], new Map());
    expect(ports.get('a')?.get('output')).toEqual({ value: 0x3412n, bits: 16, signed: false });
    expect(ports.get('b')?.get('output')).toEqual({ value: 0x1234n, bits: 16, signed: false });
  });

  it('no input: no value', () => {
    const { ports } = computeNodeValues([converter()], [], new Map());
    expect(ports.get('swap')?.get('output') ?? null).toBeNull();
    expect(endiannessConverterModel.value(converter(), ports.get('swap'))).toBeNull();
  });
});
