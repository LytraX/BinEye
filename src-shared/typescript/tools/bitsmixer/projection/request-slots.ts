/**
 * The `{{name}}` of a request's texts: each is a port of the node, as a Template's slots are, and
 * read by the same rules (text-slots.ts). What isn't one is text: a JSON body is full of braces, and
 * none of them is a mistake.
 */
import { readTextSlots } from './text-slots';

export interface RequestSlot {
  name: string;
  start: number;
  end: number;
}

/** As long as a name can be with its marks: past it a `{{` that isn't closed isn't searched on */
const LONGEST = 128;

export function requestSlots(text: string): RequestSlot[] {
  const slots: RequestSlot[] = [];
  for (let at = text.indexOf('{{'); at >= 0; ) {
    const read = readTextSlots(text.slice(at, at + LONGEST), 'mustache', true, false);
    const token = 'error' in read ? undefined : read.tokens[0];
    if (token?.kind === 'slot') {
      slots.push({ name: token.name, start: at, end: at + token.end });
      at = text.indexOf('{{', at + token.end);
    } else at = text.indexOf('{{', at + 1);
  }
  return slots;
}

/** Each name once, in the order of their first appearance in the texts */
export const requestSlotNames = (texts: readonly string[]): string[] => [
  ...new Set(texts.flatMap(text => requestSlots(text).map(({ name }) => name))),
];
