/**
 * The counts of a histogram, wired into an Entropy view as a list of 256 numbers (UI.md, "The Entropy
 * view"): read as they are, at any width, and refused in words when they aren't 256 counts. Any op
 * can give a list of numbers, so there can be other ones: negative, with a fraction, too many.
 */
import i18n from 'i18next';
import type { BmClient } from '../client/client';
import { itemRange, LIST_ENTRY, type ListInfo } from '../list-value';
import { readListInfo } from '../list-read';
import { numberValueText, readNumber } from '../number-value';
import type { Tr } from '../tr';
import { byteName, shareText } from './entropy-model';

/** One count for each value of a byte */
export const COUNTS = 256;

/** Why there is nothing to draw: a text's key and its values */
export interface CountsProblem {
  key: string;
  values: Record<string, string>;
}
export type Counts = { counts: bigint[]; problem: null } | { counts: null; problem: CountsProblem };

const refused = (why: 'size' | 'notCount' | 'none', values = {}): Counts => ({
  counts: null,
  problem: { key: `tools.bitsmixer.nodes.entropy.counts.${why}`, values },
});
const otherSize = ({ count }: ListInfo) =>
  refused('size', { length: count.toLocaleString(i18n.language) });

/** The longest number written in full: one of 1,024 bits has 309 digits */
const SHOWN = 24;

/** The 256 numbers of a whole list value: a float counts too when it is whole */
export function countsOf(info: ListInfo, bytes: Uint8Array): Counts {
  if (info.count !== COUNTS) return otherSize(info);
  const counts: bigint[] = [];
  for (let index = 0; index < COUNTS; index++) {
    const at = info.indexOffset + index * LIST_ENTRY;
    const entry = info.stride ? undefined : bytes.subarray(at, at + LIST_ENTRY);
    const range = itemRange(info, index, entry);
    const item = range
      ? bytes.subarray(range.offset, range.offset + range.length)
      : new Uint8Array();
    const number = readNumber(item);
    const count =
      number?.kind === 'integer'
        ? number.value
        : number?.kind === 'float' && Number.isInteger(number.value)
          ? BigInt(number.value)
          : -1n;
    if (count < 0n) {
      const value = numberValueText(item) ?? '?';
      return refused('notCount', {
        byte: byteName(index).hex,
        value: value.length > SHOWN ? `${value.slice(0, SHOWN)}…` : value,
      });
    }
    counts.push(count);
  }
  return counts.some(count => count > 0n) ? { counts, problem: null } : refused('none');
}

/** A list output's counts; null when it isn't a list */
export async function readCounts(
  client: BmClient,
  node: string,
  port: string | undefined,
  priority?: number,
  signal?: AbortSignal
): Promise<Counts | null> {
  const info = await readListInfo(client, node, port, priority, signal);
  if (!info) return null;
  if (info.count !== COUNTS) return otherSize(info);
  const all = await client.request(node, port, 0, info.size, { priority, signal }).result;
  return countsOf(info, all.bytes);
}

/** `part` of `all` as a number from 0 to 1, whatever their width; what is there never gives 0 */
function shareOf(part: bigint, all: bigint): number {
  if (part === 0n) return 0;
  return Math.max(Number((part << 60n) / all) / 2 ** 60, Number.MIN_VALUE);
}

/** Each count against the largest one: the height of its bar */
export function barsOf(counts: readonly bigint[]): number[] {
  const most = counts.reduce((a, b) => (a > b ? a : b), 0n);
  return counts.map(count => shareOf(count, most));
}

/** A value's count and its share, as a line under the pointer or in a text: `0x41: 1,234 (5.2 %)` */
export function countText(counts: readonly bigint[], index: number, t: Tr): string {
  const all = counts.reduce((a, b) => a + b, 0n);
  return t('tools.bitsmixer.nodes.entropy.byteAt', {
    byte: byteName(index).hex,
    char: '',
    times: counts[index].toLocaleString(i18n.language),
    share: shareText(shareOf(counts[index], all), 1),
  });
}
