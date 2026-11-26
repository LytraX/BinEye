/**
 * The key a pin inside an array can find its item by (UI.md, "Pins: arrays"): the item's member
 * with an id-like or name-like name (pin-model.ts, KEY_NAMES) and a string or number value. "By
 * key" is preselected when that value is unique among the item's neighbours (up to 16 on each
 * side): an array of a million items isn't read whole for it; a pin by key that finds several
 * says so (*several matches*), with "use the first".
 */
import {
  decodeItem,
  isContainer,
  ITEM_SIZE,
  keyTextOf,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import { literalOf } from '@/bitsmixer/features/query/row-queries';
import { isScalarKey, keyRank } from './pin-model';
import type { RecordView } from './use-record';

const NEIGHBOURS = 16;
/** An object larger than this isn't read for a key */
const MAX_OBJECT = 64 * 1024;
const MAX_MEMBERS = 256;

export interface KeyChoice {
  name: string;
  /** The value as written (a JSONPath literal: JSON's number and string syntax are its own) */
  raw: string;
  unique: boolean;
}

async function itemsAt(record: RecordView, first: number, count: number): Promise<RecordItem[]> {
  const t = record.trailer;
  if (!t || count <= 0) return [];
  const b = await record.read(t.itemsOffset + first * ITEM_SIZE, count * ITEM_SIZE);
  const out: RecordItem[] = [];
  for (let i = 0; i + ITEM_SIZE <= b.byteLength; i += ITEM_SIZE)
    out.push(decodeItem(b, i, t.format, t.flags, t.dialect));
  return out;
}

/** An object's members: name and raw value, from its own bytes */
async function membersOf(
  record: RecordView,
  obj: RecordItem
): Promise<Map<string, RecordItem & { raw: string }>> {
  const out = new Map<string, RecordItem & { raw: string }>();
  if (obj.kind !== 'object' || obj.length > MAX_OBJECT || obj.count > MAX_MEMBERS) return out;
  const [items, bytes] = await Promise.all([
    itemsAt(record, obj.first, obj.count),
    record.read(obj.offset, obj.length),
  ]);
  const inside = (at: number, n: number) => at >= 0 && at + n <= bytes.byteLength;
  for (const it of items) {
    if (it.keyLength === 0) continue;
    const k = it.keyOffset - obj.offset;
    const v = it.offset - obj.offset;
    if (!inside(k, it.keyLength) || !inside(v, it.length)) continue;
    const name = keyTextOf(it, bytes.subarray(k, k + it.keyLength));
    // The value as a JSONPath literal (JSON's as written; YAML's and TOML's as JSON writes them)
    const raw = isContainer(it) ? '' : literalOf(it, bytes.subarray(v, v + it.length));
    if (raw === null) continue;
    // The last of a name counts, as a name selector finds it
    out.set(name, { ...it, raw });
  }
  return out;
}

/**
 * The key for the item at position `k` of an array (`array`: its item): null when the item isn't
 * an object with a key member
 */
export async function keyChoice(
  record: RecordView,
  array: RecordItem,
  k: number
): Promise<KeyChoice | null> {
  const [obj] = await itemsAt(record, array.first + k, 1);
  if (!obj) return null;
  const members = await membersOf(record, obj);
  let best: { name: string; raw: string; rank: number } | null = null;
  for (const [name, it] of members) {
    const rank = keyRank(name);
    if (rank < 0 || !isScalarKey(it)) continue;
    if (!best || rank < best.rank) best = { name, raw: it.raw, rank };
  }
  if (!best) return null;
  // Unique among the neighbours
  const from = Math.max(0, k - NEIGHBOURS);
  const to = Math.min(array.count, k + NEIGHBOURS + 1);
  const around = await itemsAt(record, array.first + from, to - from);
  let unique = true;
  await Promise.all(
    around.map(async (sib, i) => {
      if (from + i === k || sib.kind !== 'object') return;
      const m = await membersOf(record, sib);
      const v = m.get(best.name);
      if (v && v.raw === best.raw) unique = false;
    })
  );
  return { name: best.name, raw: best.raw, unique };
}
