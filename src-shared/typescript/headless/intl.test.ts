/**
 * @jest-environment node
 */
import { EnglishPluralRules, localeNumber } from './intl';

// Node's own Intl says what each has to be
describe('numbers with separators', () => {
  it.each([
    ...[0, -0, 1, 999, 1000, 1234567, -1234567, 0.5, 0.0005, 0.0004, 1.0005, 1.0015, 2.5],
    ...[
      1234.5678,
      999999.9995,
      0.1 + 0.2,
      1e21,
      1.5e300,
      5e-324,
      2 ** 53,
      Infinity,
      -Infinity,
      NaN,
    ],
  ])('%d', value => {
    expect(localeNumber(value)).toBe(value.toLocaleString('en-US'));
  });

  it('thousands of others', () => {
    let seed = 7;
    const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let i = 0; i < 5000; i++) {
      const value = (next() - 0.5) * 10 ** Math.floor(next() * 30 - 6);
      expect(localeNumber(value)).toBe(value.toLocaleString('en-US'));
      // Where a half is rounded
      const half = Math.floor(next() * 100_000) / 10_000;
      expect(localeNumber(half)).toBe(half.toLocaleString('en-US'));
    }
  });

  it.each([0n, 999n, -1000n, 2n ** 200n])('a BigInt: %s', value => {
    expect(localeNumber(value)).toBe(value.toLocaleString('en-US'));
  });
});

describe('plural forms', () => {
  it.each(['cardinal', 'ordinal'] as const)('%s', type => {
    const own = new EnglishPluralRules('en', { type });
    const node = new Intl.PluralRules('en', { type });
    for (let n = 0; n < 1200; n++) expect(own.select(n)).toBe(node.select(n));
    for (const n of [0.5, 1.5]) expect(own.select(n)).toBe(node.select(n));
    expect([...own.resolvedOptions().pluralCategories].sort()).toEqual(
      [...node.resolvedOptions().pluralCategories].sort()
    );
  });
});
