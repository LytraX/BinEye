/** A Fields record's enum and flags tables, read through any reader of its bytes */
import type { RecordTrailer } from './record';
import { decodeFieldTables, fieldTablesNeed, type FieldTable } from './fields-text';

/** The items a view reads at once, a page */
export const PAGE_ITEMS = 256;
/** A Fields record's tables, and its names, are read up to this size: past it, no names are shown */
export const MAX_TABLE_BYTES = 1 << 20;

/**
 * A Fields record's enum and flags tables with the names they point at, read through `get`: null
 * when they're larger than a view reads (MAX_TABLE_BYTES); a read that comes back short throws, as
 * one that failed does
 */
export async function readFieldTables(
  t: RecordTrailer,
  get: (offset: number, n: number) => Promise<Uint8Array>
): Promise<FieldTable[] | null> {
  if (!t.tables) return [];
  const room = Math.min(t.itemsOffset - t.tablesAt, MAX_TABLE_BYTES);
  let bytes: Uint8Array = new Uint8Array(0);
  // The directory, then the heads, then the entries: each read says what the next needs
  for (let need = fieldTablesNeed(bytes, t.tables); need > bytes.length; ) {
    if (need > room) return null;
    bytes = await get(t.tablesAt, need);
    if (bytes.length < need) throw new Error('The record is incomplete.');
    need = fieldTablesNeed(bytes, t.tables);
  }
  const namesSize = t.tablesAt - t.namesAt;
  const names = namesSize <= MAX_TABLE_BYTES ? await get(t.namesAt, namesSize) : new Uint8Array(0);
  return decodeFieldTables(bytes, t.tables, names);
}
