import { allOps } from '@shared/tools/bitsmixer/ops';
import { isSigned, rangeOf, storedToBigInt } from '@shared/tools/bitsmixer/number-param';
import { paramValue } from './param-value';

const signed = allOps().flatMap(spec =>
  spec.params
    .filter(param => param.type === 'int' && isSigned(rangeOf(param)))
    .map(param => ({ name: `${spec.id} ${param.id}`, param }))
);

it('finds the parameters that take negatives', () => {
  expect(signed.map(({ name }) => name)).toEqual(
    expect.arrayContaining([
      'bytes.range.slice start',
      'generate.fill.counter step',
      'list.shape.item-at index',
      'list.shape.slice start',
    ])
  );
});

describe.each(signed)('$name', ({ param }) => {
  const range = rangeOf(param);
  const refused = { problem: 'range', min: String(range.min), max: String(range.max) };

  it.each([
    '18446744073709551626', // 2^64 + 10: 10 when cut to 64 bits
    '18446744073709551615', // 2^64 - 1: -1
    '9223372036854775808', // 2^63
    '-9223372036854775809', // -2^63 - 1
    '0x1000000000000000a', // past 64 bits
    '0b1' + '0'.repeat(63) + '1010',
    '0o2000000000000000000012',
  ])('refuses %s', given => {
    expect(paramValue(param, given)).toEqual(refused);
  });

  it('refuses the number on each side of its range', () => {
    expect(paramValue(param, String(range.max + 1n))).toEqual(refused);
    expect(paramValue(param, String(range.min - 1n))).toEqual(refused);
  });

  it('takes its bounds, small numbers and what a sheet stores', () => {
    for (const value of [range.min, -1n, 0n, range.max]) {
      for (const given of [String(value), `0x${BigInt.asUintN(64, value).toString(16)}`]) {
        const taken = paramValue(param, given);
        if (!('value' in taken)) throw new Error(`${given}: ${taken.problem}`);
        expect(storedToBigInt(taken.value, range)).toBe(value);
        // What the reply of describe_document gives can be given back
        expect(paramValue(param, taken.value)).toEqual(taken);
      }
    }
  });
});

it('leaves a parameter without negatives its whole unsigned range', () => {
  const seed = allOps()
    .find(({ id }) => id === 'generate.random.bytes')
    ?.params.find(({ id }) => id === 'seed');
  if (!seed) throw new Error('no seed');
  expect(paramValue(seed, '18446744073709551615')).toEqual({ value: '0xffffffffffffffff' });
  expect(paramValue(seed, '18446744073709551616')).toMatchObject({ problem: 'range' });
  expect(paramValue(seed, '-1')).toMatchObject({ problem: 'range' });
});
