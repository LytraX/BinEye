/**
 * Copying from a pin on a built record (UI.md, "Copying"): the hidden probe is a Query with the
 * pin's path, and Copy as JSON (Copy value of a container too) writes JSON from the match's items,
 * as a row's copy does; never the input's bytes the container's range covers.
 */
import {
  FORMAT,
  ITEM_SIZE,
  TRAILER_SCATTERED,
  TRAILER_SIZE,
} from '@shared/tools/bitsmixer/record/record';
import { copyNodeId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { pinBuiltCopy } from './copy';

/** What the probe gives, by the node's id */
const VALUES: Record<string, Uint8Array> = {};
jest.mock('@/bitsmixer/engine/runtime', () => {
  type Drafts = typeof import('@/bitsmixer/stores/pin-drafts');
  const drafts = () =>
    jest.requireActual<Drafts>('@/bitsmixer/stores/pin-drafts').usePinDrafts.getState();
  return {
    runtime: {
      ensureClient: () =>
        Promise.resolve({
          request: (node: string, _port: string | undefined, offset: number, n: number) => ({
            result: Promise.resolve({
              bytes: VALUES[node].slice(offset, offset + n),
              offset,
              size: VALUES[node].length,
              state: 'done',
            }),
            cancel: () => undefined,
          }),
        }),
      // The probe as the engine has it once synced: a Query's expression, or a path
      engineParams: (id: string) => {
        const probe = Object.entries(drafts().probes).find(([tree]) => `${tree}~copy` === id)?.[1];
        if (!probe) return null;
        return probe.query ? { expression: probe.path } : { path: probe.path };
      },
    },
  };
});

const enc = new TextEncoder();
const K = { true: 2, number: 3, string: 4, array: 5, object: 6 };

interface Item {
  kind: number;
  offset: number;
  length: number;
  count?: number;
  first?: number;
  key?: { offset: number; length: number };
  flags?: number;
}

/**
 * Query's record of Parse P-list's record of a 48-byte binary P-list, {"name": "Field Notes",
 * "pages": [12, true, {}]}: the P-list record's source and items, shared, then the matches and the
 * Query's root (record/query.h), its trailer the P-list record's (built, scattered)
 */
function queryOfPlist(matches: number[]) {
  const input = enc.encode('bplist00'.padEnd(48, '\0'));
  const block = '"name""Field Notes""pages"[]12true';
  const source = new Uint8Array(input.length + block.length);
  source.set(input);
  source.set(enc.encode(block), input.length);
  const at = (s: string) => input.length + block.indexOf(s);
  const items: Item[] = [
    // 0..2: pages's items; {}'s range is in the input
    { kind: K.number, offset: at('12'), length: 2 },
    { kind: K.true, offset: at('true'), length: 4 },
    { kind: K.object, offset: 9, length: 3 },
    // 3..4: the root's members; pages's range is its two bytes in the block
    {
      kind: K.string,
      offset: at('"Field Notes"'),
      length: 13,
      key: { offset: at('"name"'), length: 6 },
    },
    {
      kind: K.array,
      offset: at('[]'),
      length: 2,
      count: 3,
      first: 0,
      key: { offset: at('"pages"'), length: 7 },
    },
    // 5: the P-list's root, the whole input
    { kind: K.object, offset: 0, length: input.length, count: 2, first: 3 },
  ];
  // The matches, each its item with no name, then the Query's root
  const base = items.length;
  for (const m of matches) items.push({ ...items[m], key: undefined });
  items.push({ kind: K.array, offset: 0, length: 0, count: matches.length, first: base, flags: 4 });
  const out = new Uint8Array(source.length + items.length * ITEM_SIZE + TRAILER_SIZE);
  out.set(source);
  const v = new DataView(out.buffer);
  items.forEach((it, i) => {
    const o = source.length + i * ITEM_SIZE;
    out[o] = it.kind;
    out[o + 1] = it.flags ?? 0;
    v.setUint32(o + 2, it.offset, true);
    v.setUint32(o + 8, it.length, true);
    v.setUint32(o + 16, it.count ?? 0, true);
    v.setUint32(o + 20, it.first ?? 0, true);
    if (it.key) {
      v.setUint32(o + 24, it.offset - it.key.offset, true);
      v.setUint32(o + 28, it.key.length, true);
    }
  });
  const t = source.length + items.length * ITEM_SIZE;
  out.set(enc.encode('BMR1'), t);
  v.setUint16(t + 4, 2, true);
  v.setUint16(t + 6, FORMAT.plist, true);
  v.setBigUint64(t + 8, BigInt(items.length), true);
  v.setBigUint64(t + 16, BigInt(items.length - 1), true);
  v.setBigUint64(t + 24, BigInt(source.length), true);
  v.setUint32(t + 32, 2, true);
  v.setUint32(t + 36, TRAILER_SCATTERED, true);
  return out;
}

const NAME = 3;
const PAGES = 4;

describe('Copying from a pin on a built record', () => {
  afterEach(() => usePinDrafts.getState().setProbe('tr', null));

  it('writes Copy as JSON of a container from its items, through a Query probe', async () => {
    VALUES[copyNodeId('tr')] = queryOfPlist([PAGES]);
    const asked: unknown[] = [];
    const unsubscribe = usePinDrafts.subscribe(s => asked.push(s.probes.tr));
    const got = await pinBuiltCopy('tr', '$.pages', false, 'json');
    unsubscribe();
    expect(got).toEqual({ text: ['[', '  12,', '  true,', '  {}', ']'].join('\n') });
    expect(asked[0]).toMatchObject({ path: '$.pages', query: true });
    // The probe is taken away after
    expect(usePinDrafts.getState().probes.tr).toBeUndefined();
  });

  it('gives Copy value of a container as its JSON, and of a scalar its value', async () => {
    VALUES[copyNodeId('tr')] = queryOfPlist([PAGES]);
    expect(await pinBuiltCopy('tr', '$.pages', false, 'value')).toEqual({
      text: '[\n  12,\n  true,\n  {}\n]',
    });
    VALUES[copyNodeId('tr')] = queryOfPlist([NAME]);
    expect(await pinBuiltCopy('tr', '$.name', false, 'value')).toEqual({ text: 'Field Notes' });
    expect(await pinBuiltCopy('tr', '$.name', false, 'json')).toEqual({ text: '"Field Notes"' });
  });

  it('copies nothing when the path finds nothing, or several without "use the first"', async () => {
    VALUES[copyNodeId('tr')] = queryOfPlist([]);
    expect(await pinBuiltCopy('tr', '$.none', false, 'json')).toEqual({ error: 'notFound' });
    VALUES[copyNodeId('tr')] = queryOfPlist([NAME, PAGES]);
    expect(await pinBuiltCopy('tr', '$.*', false, 'json')).toEqual({ error: 'several' });
    expect(await pinBuiltCopy('tr', '$.*', true, 'value')).toEqual({ text: 'Field Notes' });
  });
});
