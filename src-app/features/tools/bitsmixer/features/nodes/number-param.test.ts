/**
 * A `number` parameter (number-param.ts): its range from the spec, a value out of range kept
 * pending and never stored, the largest seed stored exactly, a negative step from the compact
 * number input's two's complement, and the base kept in the node's forms through a save.
 */
import { createManifest, parseManifest, serializeManifest } from '@shared/format/bitsmixer';
import { nodeFromDoc } from '@shared/tools/bitsmixer/projection/document-sheet';
import { nodeToDoc } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  MAX_EXACT,
  baseOf,
  commit,
  fromCommitted,
  inRange,
  isSigned,
  rangeOf,
  storedToBigInt,
  toStored,
} from '@shared/tools/bitsmixer/number-param';

const param = (op: string, id: string) => {
  const p = specOf(op)?.params.find(q => q.id === id);
  if (!p) throw new Error(`${op} has no ${id}`);
  return p;
};

describe('a number parameter', () => {
  it('takes its range from the spec', () => {
    // Past 2^53 the spec writes a bound as a string: exact
    expect(rangeOf(param('generate.random.bytes', 'seed'))).toEqual({
      min: 0n,
      max: 2n ** 64n - 1n,
    });
    expect(rangeOf(param('generate.random.bytes', 'size'))).toEqual({
      min: 0n,
      max: 1073741824n,
    });
    expect(rangeOf(param('generate.fill.counter', 'step'))).toEqual({
      min: -(2n ** 63n),
      max: 2n ** 63n - 1n,
    });
    // No range in the spec: an int's is int64's (the engine's); a number's what a JSON number
    // holds exactly
    expect(rangeOf({ type: 'int' })).toEqual({ min: -(2n ** 63n), max: 2n ** 63n - 1n });
    expect(rangeOf({ type: 'number' })).toEqual({ min: -MAX_EXACT, max: MAX_EXACT });
  });

  it('is signed only when its range has negatives', () => {
    expect(isSigned(rangeOf(param('generate.fill.counter', 'step')))).toBe(true);
    // Slice's Offset counts from the end when negative
    expect(isSigned(rangeOf(param('bytes.range.slice', 'start')))).toBe(true);
    expect(isSigned(rangeOf(param('generate.fill.zeros', 'size')))).toBe(false);
    expect(isSigned(rangeOf(param('cipher.rc4.crypt', 'drop')))).toBe(false);
  });

  it('keeps a value out of range pending, and stores one in range', () => {
    const size = rangeOf(param('generate.fill.zeros', 'size'));
    expect(commit(1073741824n, size)).toEqual({ store: 1073741824 });
    expect(commit(1073741825n, size)).toEqual({ pending: 1073741825n });
    expect(commit(0n, size)).toEqual({ store: 0 });
    expect(inRange(-1n, size)).toBe(false);
    expect(() => toStored(1073741825n, size)).toThrow(RangeError);
  });

  it('stores a seed to 2^64 − 1 exactly: a JSON number to 2^53 − 1, then 0x and hex', () => {
    for (const op of ['generate.random.bytes', 'hash.xxhash.digest']) {
      const seed = rangeOf(param(op, 'seed'));
      expect(seed).toEqual({ min: 0n, max: 2n ** 64n - 1n });
      expect(isSigned(seed)).toBe(false);
      const r = commit(9007199254740991n, seed);
      expect(r).toEqual({ store: 9007199254740991 });
      if ('store' in r) expect(JSON.parse(JSON.stringify(r.store))).toBe(9007199254740991);
      // 2^53 and 2^53 + 1 are one JSON number: past 2^53 − 1 the sheet gets a string, Words' way
      expect(commit(9007199254740992n, seed)).toEqual({ store: '0x20000000000000' });
      expect(commit(9007199254740993n, seed)).toEqual({ store: '0x20000000000001' });
      expect(commit(2n ** 64n - 1n, seed)).toEqual({ store: '0xffffffffffffffff' });
      // Past 64 bits: shown, red, never stored
      expect(commit(2n ** 64n, seed)).toEqual({ pending: 2n ** 64n });
      expect(commit(-1n, seed)).toEqual({ pending: -1n });
    }
  });

  it('stores −2^63 and 2^63 − 1 (Counter’s step) exactly, a negative as its 64 bits', () => {
    const step = rangeOf(param('generate.fill.counter', 'step'));
    expect(step).toEqual({ min: -(2n ** 63n), max: 2n ** 63n - 1n });
    // Words' intToHex: a negative is its two's complement, read back signed for this range
    expect(commit(-(2n ** 63n), step)).toEqual({ store: '0x8000000000000000' });
    expect(commit(-(2n ** 53n), step)).toEqual({ store: '0xffe0000000000000' });
    expect(storedToBigInt('0x8000000000000000', step)).toBe(-(2n ** 63n));
    expect(storedToBigInt('0xffe0000000000000', step)).toBe(-(2n ** 53n));
    expect(storedToBigInt('-9223372036854775808', step)).toBe(-(2n ** 63n));
    expect(storedToBigInt('0x7fffffffffffffff', step)).toBe(2n ** 63n - 1n);
    // An unsigned range reads the same text as the number it is
    const seed = rangeOf(param('generate.random.bytes', 'seed'));
    expect(storedToBigInt('0x8000000000000000', seed)).toBe(2n ** 63n);
    expect(commit(2n ** 63n - 1n, step)).toEqual({ store: '0x7fffffffffffffff' });
    expect(commit(-9007199254740991n, step)).toEqual({ store: -9007199254740991 });
    expect(commit(2n ** 63n, step)).toEqual({ pending: 2n ** 63n });
    expect(commit(-(2n ** 63n) - 1n, step)).toEqual({ pending: -(2n ** 63n) - 1n });
  });

  it('reads a stored value back by Words’ readInt: a number, decimal, 0x, 0b and 0o', () => {
    expect(storedToBigInt(9007199254740991)).toBe(9007199254740991n);
    expect(storedToBigInt('0xffffffffffffffff')).toBe(2n ** 64n - 1n);
    expect(storedToBigInt('0XFFFFFFFFFFFFFFFF')).toBe(2n ** 64n - 1n);
    expect(storedToBigInt('18446744073709551615')).toBe(2n ** 64n - 1n);
    expect(storedToBigInt('-9223372036854775808')).toBe(-(2n ** 63n));
    expect(storedToBigInt('0b101')).toBe(5n);
    expect(storedToBigInt('0o17')).toBe(15n);
    // Not exact as a JSON number, and not integers: refused, never rounded
    expect(storedToBigInt(2 ** 53)).toBeNull();
    expect(storedToBigInt(1.5)).toBeNull();
    expect(storedToBigInt('-0x1')).toBeNull();
    expect(storedToBigInt('abc')).toBeNull();
  });

  it('keeps 2^64 − 1, 2^64’s refusal and −2^63 through a save and a reload', () => {
    const s = useSheetStore.getState();
    s.reset();
    const xxh = s.addNode({ kind: 'op', op: 'hash.xxhash.digest' }, { x: 0, y: 0 });
    const ctr = s.addNode({ kind: 'op', op: 'generate.fill.counter' }, { x: 0, y: 100 });
    const node = (id: string) => {
      const n = useSheetStore.getState().nodes.find(x => x.id === id);
      if (n?.kind !== 'op') throw new Error('no op node');
      return n;
    };
    const seedRange = rangeOf(param('hash.xxhash.digest', 'seed'));
    const stepRange = rangeOf(param('generate.fill.counter', 'step'));
    for (const [id, p, v, range] of [
      [xxh, 'seed', 2n ** 64n - 1n, seedRange],
      [ctr, 'step', -(2n ** 63n), stepRange],
    ] as const) {
      const r = commit(v, range);
      if (!('store' in r)) throw new Error('not stored');
      useSheetStore.getState().setParam(id, p, r.store);
      // Saved and opened through the document's own writer and parser: the same BigInt
      const m = createManifest('doc-150');
      m.sheets[0].nodes = [nodeToDoc(node(id))];
      const parsed = parseManifest(serializeManifest(m));
      if (!parsed.success) throw new Error(JSON.stringify(parsed.error));
      const back = nodeFromDoc(parsed.manifest.sheets[0].nodes[0]);
      if (back.kind !== 'op') throw new Error('no op node');
      expect(storedToBigInt(back.params[p], range)).toBe(v);
    }
    expect(commit(2n ** 64n, seedRange)).toEqual({ pending: 2n ** 64n });
  });

  it('reads a document an older build saved: plain JSON numbers, and 149’s decimal seed', () => {
    const doc = {
      id: 'n1',
      type: 'op',
      x: 0,
      y: 0,
      op: 'generate.random.bytes',
      params: { size: 256, seed: 9007199254740991 },
    };
    const back = nodeFromDoc(JSON.parse(JSON.stringify(doc)));
    expect(back.kind === 'op' && storedToBigInt(back.params.seed)).toBe(9007199254740991n);
    expect(storedToBigInt('18446744073709551615')).toBe(2n ** 64n - 1n);
  });

  it('reads a signed value back from its two’s complement', () => {
    expect(fromCommitted(0xffn, { signed: true, bits: 8 })).toBe(-1n);
    expect(fromCommitted(0x7fn, { signed: true, bits: 8 })).toBe(127n);
    expect(fromCommitted(0xffn, { signed: false, bits: 8 })).toBe(255n);
    expect(fromCommitted(0xffff_ffff_ffff_fff9n, { signed: true, bits: 64 })).toBe(-7n);
    const step = rangeOf(param('generate.fill.counter', 'step'));
    expect(commit(fromCommitted(0xffn, { signed: true, bits: 8 }), step)).toEqual({ store: -1 });
  });

  it('keeps its base in the node’s forms, through a save and a load', () => {
    const s = useSheetStore.getState();
    s.reset();
    const id = s.addNode({ kind: 'op', op: 'bytes.range.slice' }, { x: 0, y: 0 });
    const node = () => {
      const n = useSheetStore.getState().nodes.find(x => x.id === id);
      if (n?.kind !== 'op') throw new Error('no op node');
      return n;
    };
    const form = () => node().forms;
    expect(baseOf(form()?.start)).toBe(10);
    useSheetStore.getState().setNumberBase(id, 'start', 16);
    expect(form()).toEqual({ start: 'hex' });
    // Saved and read back: the manifest keeps it
    const back = nodeFromDoc(JSON.parse(JSON.stringify(nodeToDoc(node()))));
    expect(back.kind === 'op' && back.forms).toEqual({ start: 'hex' });
    useSheetStore.getState().setNumberBase(id, 'start', 10);
    expect(form()).toEqual({});
  });
});
