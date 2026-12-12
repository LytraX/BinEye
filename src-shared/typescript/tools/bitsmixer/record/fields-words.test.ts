import {
  decodeFieldTables,
  fieldIntegerWords,
  fieldTablesNeed,
  type FieldTable,
} from './fields-text';

/** A block's names and tables as `record/fields.h` lays them out */
function block(tables: { flags: boolean; entries: [bigint, string][] }[]) {
  const names: string[] = [];
  const nameAt = new Map<string, [number, number]>();
  let size = 0;
  const enc = new TextEncoder();
  const nameOf = (n: string) => {
    const q = JSON.stringify(n);
    const had = nameAt.get(q);
    if (had) return had;
    const at: [number, number] = [size, enc.encode(q).length];
    nameAt.set(q, at);
    names.push(q);
    size += at[1];
    return at;
  };
  const bodies: number[][] = [];
  for (const t of tables) {
    const b = new Uint8Array(8 + 16 * t.entries.length);
    const v = new DataView(b.buffer);
    b[0] = t.flags ? 1 : 0;
    v.setUint32(4, t.entries.length, true);
    t.entries.forEach(([value, name], k) => {
      const [off, len] = nameOf(name);
      v.setBigUint64(8 + 16 * k, value, true);
      v.setUint32(16 + 16 * k, off, true);
      v.setUint32(20 + 16 * k, len, true);
    });
    bodies.push([...b]);
  }
  const dir: number[] = [];
  let at = 4 * tables.length;
  for (const b of bodies) {
    dir.push(at & 0xff, (at >> 8) & 0xff, (at >> 16) & 0xff, at >>> 24);
    at += b.length;
  }
  return {
    tables: new Uint8Array([...dir, ...bodies.flat(), 0xaa, 0xbb]),
    names: enc.encode(names.join('')),
  };
}

const methods: FieldTable = {
  flags: false,
  entries: [
    { value: 0n, name: 'stored' },
    { value: 8n, name: 'deflate' },
  ],
};
const bits: FieldTable = {
  flags: true,
  entries: [
    { value: 2n, name: 'executable_image' },
    { value: 0x20n, name: 'large_address_aware' },
  ],
};

it('gives an integer its hex from 10 up, an enum its name, flags their names', () => {
  expect(fieldIntegerWords(6592n, 2, null)).toBe('6592 (0x19c0)');
  expect(fieldIntegerWords(9n, 1, null)).toBe('9');
  expect(fieldIntegerWords(10n, 1, null)).toBe('10 (0xa)');
  expect(fieldIntegerWords(-5n, 4, null)).toBe('-5');
  expect(fieldIntegerWords(18446744073709551615n, 8, null)).toBe(
    '18446744073709551615 (0xffffffffffffffff)'
  );
  expect(fieldIntegerWords(8n, 2, methods)).toBe('0x8 (deflate)');
  expect(fieldIntegerWords(0n, 2, methods)).toBe('0x0 (stored)');
  expect(fieldIntegerWords(0x1234n, 2, methods)).toBe('0x1234 (unknown)');
  // A signed field's enum value read unsigned at its width
  expect(fieldIntegerWords(-1n, 1, methods)).toBe('0xff (unknown)');
  expect(fieldIntegerWords(0x22n, 2, bits)).toBe('0x22 (executable_image | large_address_aware)');
  expect(fieldIntegerWords(0x62n, 2, bits)).toBe(
    '0x62 (executable_image | large_address_aware | 0x40)'
  );
  expect(fieldIntegerWords(0n, 2, bits)).toBe('0x0');
  // The table not read yet: the hex alone
  expect(fieldIntegerWords(8n, 2, undefined)).toBe('0x8');
});

it("reads a block's tables in steps, as their directory and heads say", () => {
  const { tables, names } = block([
    {
      flags: false,
      entries: [
        [0n, 'stored'],
        [8n, 'deflate'],
      ],
    },
    {
      flags: true,
      entries: [
        [1n, 'encrypted'],
        [8n, 'data "descriptor"'],
      ],
    },
  ]);
  const whole = tables.length - 2;
  // Nothing read: the directory; the directory: the heads; the heads: the whole
  expect(fieldTablesNeed(new Uint8Array(0), 2)).toBe(8);
  const heads = fieldTablesNeed(tables.subarray(0, 8), 2);
  expect(heads).toBeGreaterThan(8);
  expect(fieldTablesNeed(tables.subarray(0, heads), 2)).toBe(whole);
  expect(fieldTablesNeed(tables, 2)).toBe(whole);
  expect(decodeFieldTables(tables.subarray(0, whole), 2, names)).toEqual([
    {
      flags: false,
      entries: [
        { value: 0n, name: 'stored' },
        { value: 8n, name: 'deflate' },
      ],
    },
    {
      flags: true,
      entries: [
        { value: 1n, name: 'encrypted' },
        { value: 8n, name: 'data "descriptor"' },
      ],
    },
  ]);
  // Names cut short: the entries stay, unnamed
  expect(decodeFieldTables(tables, 2, new Uint8Array(0))[0].entries[1]).toEqual({
    value: 8n,
    name: '',
  });
});
