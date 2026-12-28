import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { itemRange, LIST_ENTRY, type ListItemType } from '@shared/tools/bitsmixer/list-value';
import { COPY_MAX } from '@/bitsmixer/features/tree/copy';
import { numberText } from '@/bitsmixer/features/tree/pin-model';
import { RowValueError } from '@/bitsmixer/features/tree/row-value';
import { hexPairs } from '@shared/utils/hex';
import { readListInfo } from '@shared/tools/bitsmixer/list-read';

const WINDOW = 64 * 1024;
const INDEX_BATCH = WINDOW / LIST_ENTRY;
const utf8 = new TextDecoder();
const encoder = new TextEncoder();

function listItemText(type: ListItemType, bytes: Uint8Array): string {
  switch (type) {
    case 'text':
      return utf8.decode(bytes);
    case 'number':
      return numberText(bytes) ?? '?';
    case 'bool':
      return bytes[0] === 1 ? 'true' : 'false';
    case 'bytes':
    case 'image':
      return hexPairs(bytes);
  }
}

/** Read the list as it is now, keeping only one window of its index and nearby item bytes. */
export async function readListCopy(
  client: BmClient,
  node: string,
  port: string | undefined,
  max = COPY_MAX
): Promise<string> {
  const generation = client.generation;
  const checkCurrent = () => {
    if (client.generation !== generation) throw new RowValueError('changed');
  };
  const info = await readListInfo(client, node, port, 10);
  checkCurrent();
  if (!info) throw new Error('Invalid list trailer');
  if (info.count - 1 > max) throw new RowValueError('tooLarge');
  const read = async (offset: number, length: number) => {
    if (length === 0) return new Uint8Array(0);
    const { bytes } = await client.request(node, port, offset, length, { priority: 10 }).result;
    checkCurrent();
    if (bytes.length !== length) throw new Error('Incomplete list');
    return bytes;
  };
  let windowStart = 0;
  let window: Uint8Array = new Uint8Array(0);
  const itemBytes = async (offset: number, length: number) => {
    if (length === 0 || length > WINDOW) return read(offset, length);
    if (offset < windowStart || offset + length > windowStart + window.length) {
      windowStart = offset;
      window = await read(offset, Math.min(WINDOW, info.indexOffset - offset));
    }
    return window.subarray(offset - windowStart, offset - windowStart + length);
  };

  const items: string[] = [];
  let size = 0;
  let json = false;
  for (let first = 0; first < info.count; first += INDEX_BATCH) {
    const count = Math.min(INDEX_BATCH, info.count - first);
    const index = info.stride
      ? undefined
      : await read(info.indexOffset + first * LIST_ENTRY, count * LIST_ENTRY);
    for (let i = 0; i < count; i++) {
      const range = itemRange(
        info,
        first + i,
        index?.subarray(i * LIST_ENTRY, (i + 1) * LIST_ENTRY)
      );
      if (!range || range.offset + range.length > info.indexOffset)
        throw new Error('Invalid list item range');
      // UTF-8 decoding may remove a three-byte BOM from a text item.
      const minimum =
        info.item === 'bytes' ? 3 * range.length - 1 : info.item === 'text' ? range.length - 3 : 0;
      if (minimum > max - size) throw new RowValueError('tooLarge');
      const text = listItemText(info.item, await itemBytes(range.offset, range.length));
      if (!json && info.item === 'text' && /[\r\n\u0085\u2028\u2029]/.test(text)) {
        json = true;
        size = 2 + Math.max(0, items.length - 1);
        for (let j = 0; j < items.length; j++) {
          items[j] = JSON.stringify(items[j]);
          size += encoder.encode(items[j]).length;
          if (size > max) throw new RowValueError('tooLarge');
        }
      }
      const line = json ? JSON.stringify(text) : text;
      size += encoder.encode(line).length + (items.length ? 1 : 0);
      if (size > max) throw new RowValueError('tooLarge');
      items.push(line);
    }
  }
  return json ? `[${items.join(',')}]` : items.join('\n');
}
