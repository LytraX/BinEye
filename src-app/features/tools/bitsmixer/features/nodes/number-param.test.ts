/**
 * A `number` parameter (number-param.ts): its range from the spec, a value out of range kept
 * pending and never stored, the largest seed stored exactly, a negative step from the compact
 * number input's two's complement, and the base kept in the node's forms through a save.
 */
import { nodeFromDoc, nodeToDoc } from '@/bitsmixer/features/document/manifest-glue';
import { specOf } from '@/bitsmixer/engine/ops';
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
} from './number-param';

const param = (op: string, id: string) => {
  const p = specOf(op)?.params.find(q => q.id === id);
  if (!p) throw new Error(`${op} has no ${id}`);
  return p;
};

describe('a number parameter', () => {
  it('takes its range from the spec', () => {
    expect(rangeOf(param('generate.random.bytes', 'seed'))).toEqual({ min: 0n, max: MAX_EXACT });
    expect(rangeOf(param('generate.random.bytes', 'size'))).toEqual({
      min: 0n,
      max: 1073741824n,
    });
    expect(rangeOf(param('generate.fill.counter', 'step'))).toEqual({
      min: -MAX_EXACT,
      max: MAX_EXACT,
    });
    // No range in the spec: what a JSON number holds exactly
    expect(rangeOf({})).toEqual({ min: -MAX_EXACT, max: MAX_EXACT });
  });

  it('is signed only when its range has negatives', () => {
    expect(isSigned(rangeOf(param('generate.fill.counter', 'step')))).toBe(true);
    // Slice's Offset counts from the end when negative (task 141 fix 1)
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

  it('stores the largest seed exactly, and never rounds one past it', () => {
    const seed = rangeOf(param('generate.random.bytes', 'seed'));
    const r = commit(9007199254740991n, seed);
    expect(r).toEqual({ store: 9007199254740991 });
    if ('store' in r) {
      expect(BigInt(r.store)).toBe(9007199254740991n);
      expect(JSON.parse(JSON.stringify(r.store))).toBe(9007199254740991);
    }
    // 2^53 and 2^53 + 1 are one JSON number: neither may reach the sheet
    expect(commit(9007199254740992n, seed)).toEqual({ pending: 9007199254740992n });
    expect(commit(9007199254740993n, seed)).toEqual({ pending: 9007199254740993n });
    expect(storedToBigInt(9007199254740991)).toBe(9007199254740991n);
  });

  it('keeps a text number (xxHash’s seed, task 149) as its decimal digits, past 2^53', () => {
    const p = param('hash.xxhash.digest', 'seed');
    const seed = rangeOf(p);
    expect(seed).toEqual({ min: 0n, max: 2n ** 64n - 1n });
    expect(isSigned(seed)).toBe(false);
    expect(commit(2n ** 64n - 1n, seed, true)).toEqual({ store: '18446744073709551615' });
    expect(commit(9007199254740993n, seed, true)).toEqual({ store: '9007199254740993' });
    expect(commit(0n, seed, true)).toEqual({ store: '0' });
    // Past 64 bits: shown, red, never stored
    expect(commit(2n ** 64n, seed, true)).toEqual({ pending: 2n ** 64n });
    expect(storedToBigInt('18446744073709551615')).toBe(2n ** 64n - 1n);
    expect(storedToBigInt(p.default)).toBe(0n);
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
