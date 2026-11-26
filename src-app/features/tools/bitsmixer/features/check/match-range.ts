/**
 * A Query's match's range in its record (task 134: a Check row's path, highlighting the match that
 * decided it): the matches are the children of the query's synthetic root, in the query's order,
 * each the matched item itself, so its offset and length are the source's (ENGINE.md, "Query").
 * Read through three windows: the trailer, the root, the match's item.
 */
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import {
  decodeItem,
  decodeTrailer,
  ITEM_SIZE,
  TRAILER_SIZE,
} from '@shared/tools/bitsmixer/record/record';

export async function readMatchRange(
  client: BmClient,
  query: string,
  index: number
): Promise<{ offset: number; length: number } | null> {
  const req = (offset: number, length: number) =>
    client.request(query, 'out', offset, length, { priority: 3 }).result;
  const head = await req(0, 1);
  if (head.size === null || head.size < TRAILER_SIZE) return null;
  const tr = decodeTrailer((await req(head.size - TRAILER_SIZE, TRAILER_SIZE)).bytes);
  if (!tr) return null;
  const at = (i: number) => tr.itemsOffset + i * ITEM_SIZE;
  const root = decodeItem((await req(at(tr.root), ITEM_SIZE)).bytes, 0, tr.format, tr.flags);
  if (index >= root.count) return null;
  const item = decodeItem(
    (await req(at(root.first + index), ITEM_SIZE)).bytes,
    0,
    tr.format,
    tr.flags
  );
  return { offset: item.offset, length: item.length };
}
