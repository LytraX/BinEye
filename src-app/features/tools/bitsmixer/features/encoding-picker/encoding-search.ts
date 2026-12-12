/**
 * The encoding picker's list (bitsmixer-nodes.md 4.2, `encoding`): the common encodings as chips,
 * and every encoding of the table in its group, filtered by a search. Pure, so it's tested alone.
 */
import {
  ENCODING_GROUPS,
  ENCODINGS,
  type EncodingGroup,
  type TextEncoding,
} from '@shared/tools/bitsmixer/encodings/encodings';

/** The chips over the list: the encodings most text is in, Greek's and DOS's among them */
export const COMMON_ENCODINGS: readonly string[] = [
  'utf-8',
  'utf-16le',
  'iso-8859-1',
  'windows-1252',
  'windows-1253',
  'windows-1251',
];

export interface EncodingRow {
  group: EncodingGroup;
  encoding: TextEncoding;
}

const fold = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, '');

/**
 * The rows that match `query` (every word in the name, the chip's name, the id, the group's name
 * or a WHATWG label: `sjis`, `cp949`'s `windows-949`; spaces and dashes ignored), in the table's
 * order, which keeps each group together
 */
export function matchingRows(
  query: string,
  groupName: (g: EncodingGroup) => string
): EncodingRow[] {
  const words = query.split(/\s+/).map(fold).filter(Boolean);
  return ENCODINGS.filter(e => {
    if (!words.length) return true;
    const hay = fold(`${e.name} ${e.short} ${e.id} ${groupName(e.group)} ${e.labels.join(' ')}`);
    return words.every(w => hay.includes(w));
  }).map(encoding => ({ group: encoding.group, encoding }));
}

/** The rows by group, in the groups' order; empty groups left out */
export function grouped(rows: EncodingRow[]): { group: EncodingGroup; rows: EncodingRow[] }[] {
  return ENCODING_GROUPS.map(group => ({
    group,
    rows: rows.filter(r => r.group === group),
  })).filter(g => g.rows.length > 0);
}

/** The next row's index for an arrow key, wrapping at the ends */
export function step(index: number, count: number, by: 1 | -1): number {
  if (count === 0) return -1;
  if (index < 0) return by > 0 ? 0 : count - 1;
  return (index + by + count) % count;
}
