/**
 * A list value read from the engine through ordinary windows, never whole (UI.md, "Lists"): its
 * facts from its last 64 bytes (the trailer, `list-value.ts`), and an item from its index entry (16
 * bytes, or none for a stride) and a window of its range.
 */
import type { BmClient } from './client/client';
import { IMAGE_TRAILER } from './image-value';
import {
  entryOffset,
  itemRange,
  LIST_ENTRY,
  LIST_TRAILER,
  readListTrailer,
  type ListInfo,
} from './list-value';

/** How many bytes of an item a preview reads (the strip's line, a Tree row): a number item whole,
 * up to 1024 bits */
export const ITEM_PREVIEW = 132;

export interface ListItem {
  index: number;
  /** Its range in the list value (in its source's, too, when the list's `source` is set) */
  offset: number;
  length: number;
  /** Its first bytes (up to the length asked); an image's trailer, which says what it is */
  head: Uint8Array;
}

function req(
  client: BmClient,
  node: string,
  port: string | undefined,
  offset: number,
  length: number,
  priority: number,
  signal?: AbortSignal
) {
  return client.request(node, port, offset, length, { priority, signal }).result;
}

/** A list's facts: its size first (a byte's window says it once it's complete), then the trailer */
export async function readListInfo(
  client: BmClient,
  node: string,
  port: string | undefined,
  priority = 2,
  signal?: AbortSignal
): Promise<ListInfo | null> {
  const head = await req(client, node, port, 0, 1, priority, signal);
  if (head.size === null || head.size < LIST_TRAILER) return null;
  const t = await req(client, node, port, head.size - LIST_TRAILER, LIST_TRAILER, priority, signal);
  return readListTrailer(t.bytes, head.size);
}

/** Item i: its range from its index entry (or the stride), and its first `length` bytes */
export async function readListItem(
  client: BmClient,
  node: string,
  port: string | undefined,
  info: ListInfo,
  i: number,
  length = ITEM_PREVIEW,
  priority = 2,
  signal?: AbortSignal
): Promise<ListItem | null> {
  let range = itemRange(info, i);
  const at = entryOffset(info, i);
  if (!range && at !== null) {
    const e = await req(client, node, port, at, LIST_ENTRY, priority, signal);
    range = itemRange(info, i, e.bytes);
  }
  if (!range) return null;
  const isImage = info.item === 'image';
  const n = Math.min(length, range.length, isImage ? IMAGE_TRAILER : range.length);
  const from = range.offset + (isImage ? range.length - n : 0);
  const head =
    n > 0 ? (await req(client, node, port, from, n, priority, signal)).bytes : new Uint8Array(0);
  return { index: i, offset: range.offset, length: range.length, head };
}
