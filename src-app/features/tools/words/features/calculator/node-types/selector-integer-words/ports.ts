/**
 * Integer Words selector ports. Each selected word is an output port `output-<bits>-<index>`
 * (`index` is 0-based from the least significant end). The ids are built and parsed only here.
 */
import type { Selection } from '@shared/format/document';
import type { PortDescription } from '@features/node-canvas/geometry/ports';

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

/**
 * The port tooltip of a selected word: `Hi (bits 32–63)` / `Lo (bits 0–31)` for the two halves of
 * an input of `inputBits`, otherwise `Byte <n>` for 8-bit words and `Word <n>` for the others
 * (`Byte 8 (bits 56–63)`, `Word 3 (bits 32–47)`), `n` counted from 1 at the least significant end,
 * as the word blocks on screen are numbered. Without an input there are no halves.
 */
export function integerWordsPortDescription(
  selection: Selection,
  inputBits?: number
): PortDescription {
  const range = integerWordsPortLabel(selection);
  if (inputBits !== undefined && selection.bits * 2 === inputBits && selection.index <= 1) {
    return {
      key:
        selection.index === 1
          ? 'tools.words.nodes.integerWords.hi'
          : 'tools.words.nodes.integerWords.lo',
      values: { range },
    };
  }
  return {
    key:
      selection.bits === 8
        ? 'tools.words.nodes.integerWords.byte'
        : 'tools.words.nodes.integerWords.word',
    values: { index: selection.index + 1, range },
  };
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
