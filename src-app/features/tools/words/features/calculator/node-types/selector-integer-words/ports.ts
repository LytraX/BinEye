/**
 * Integer Words selector ports. Each selected word is an output port `output-<bits>-<index>`
 * (`index` is 0-based from the least significant end). The ids are built and parsed only here.
 */
import type { Selection } from '@shared/format/document';

export type { Selection };

const PORT_ID = /^output-(\d+)-(\d+)$/;

/** The output port id of a selected word */
export function integerWordsPortId({ bits, index }: Selection): string {
  return `output-${bits}-${index}`;
}

/** The word an output port id stands for; `null` for any other port id */
export function parseIntegerWordsPortId(portId: string): Selection | null {
  const match = PORT_ID.exec(portId);
  return match ? { bits: Number(match[1]), index: Number(match[2]) } : null;
}

/** The port label of a selected word: its bit range, low–high (`0–31`, `32–63`) */
export function integerWordsPortLabel({ bits, index }: Selection): string {
  const low = bits * index;
  return `${low}–${low + bits - 1}`;
}

/** The selected words in output order: largest words first, then from the least significant */
export function sortedSelections(selections: readonly Selection[]): Selection[] {
  return [...selections].sort((a, b) => b.bits - a.bits || a.index - b.index);
}

/** A selected word as the words canvas (`drawWordsSection`) keys it: `<bits>-<index>` */
export function wordKey({ bits, index }: Selection): string {
  return `${bits}-${index}`;
}

/** The selected words as the words canvas (`drawWordsSection`) keys them: `<bits>-<index>` */
export function selectedWordKeys(selections: readonly Selection[]): Set<string> {
  return new Set(selections.map(wordKey));
}

export function sameSelection(a: Selection, b: Selection): boolean {
  return a.bits === b.bits && a.index === b.index;
}

/** Whether the word exists for an input of `inputBits` */
export function isSelectionValid({ bits, index }: Selection, inputBits: number): boolean {
  return bits > 0 && index >= 0 && bits <= inputBits && index < inputBits / bits;
}

/** Whether an Integer Words output port exists for an input of `inputBits` */
export function isIntegerWordsOutputValid(portId: string, inputBits: number): boolean {
  const selection = parseIntegerWordsPortId(portId);
  return selection !== null && isSelectionValid(selection, inputBits);
}
