/**
 * The Integer Words Composer's words: its limits, inputs and ports.
 * Spec: docs/en/architecture/sheets/calculator/nodes/COMPOSER.md, Integer Words Composer.
 */
import {
  COMPOSER_DEFAULT_WORD_BITS,
  COMPOSER_DEFAULT_WORD_COUNT,
  COMPOSER_MAX_BITS,
  COMPOSER_WORD_BITS,
  COMPOSER_WORD_COUNTS,
} from '@shared/format/document';
import type {
  CalculatorNode,
  CalculatorNodeComposerTypes,
  CalculatorNodeTypes,
  ComposerWordBits,
  ComposerWordCount,
} from '@shared/tools/words/domain/nodes';
import type { BitIntResolution } from '@shared/tools/words/domain/blocks';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import { COMPOSER_OUTPUT_PORT } from '../composer-parts';
import {
  integerWordsPortDescription,
  integerWordsPortLabel,
} from '../selector-integer-words/ports';

export type IntegerWordsComposerNode = Extract<
  CalculatorNode,
  { type: typeof CalculatorNodeTypes.Composer }
> & { composerType: typeof CalculatorNodeComposerTypes.IntegerWords };

/** A word size and count: what the node's two settings give */
export interface ComposerWords {
  wordBits: ComposerWordBits;
  wordCount: ComposerWordCount;
}

/** The node's word size and count; an absent field reads as its default (2 × 32 bits) */
export function composerWords(node: IntegerWordsComposerNode): ComposerWords {
  return {
    wordBits: node.wordBits ?? COMPOSER_DEFAULT_WORD_BITS,
    wordCount: node.wordCount ?? COMPOSER_DEFAULT_WORD_COUNT,
  };
}

/** Whether a word size and count can be set: the output is at most 1024 bits */
export function isComposerWordsValid({ wordBits, wordCount }: ComposerWords): boolean {
  return (
    COMPOSER_WORD_BITS.includes(wordBits) &&
    COMPOSER_WORD_COUNTS.includes(wordCount) &&
    wordBits * wordCount <= COMPOSER_MAX_BITS
  );
}

/** The output's width */
export function composerOutputBits({ wordBits, wordCount }: ComposerWords): BitIntResolution {
  return (wordBits * wordCount) as BitIntResolution;
}

/** Space per input dot down the body's left edge (px) */
const INPUT_SPACING = 20;

/** The body's least height: the inputs, spread evenly, are `INPUT_SPACING` apart */
export function composerWordsBodyMinHeight(wordCount: number): number {
  return INPUT_SPACING * (wordCount + 1);
}

/** The input port ids, least significant word first: `input-0` … `input-<wordCount − 1>` */
export function composerWordsInputs(wordCount: number): string[] {
  return Array.from({ length: wordCount }, (_, index) => `input-${index}`);
}

/**
 * The ports: one input per word on the left, spread evenly (like CSS space-evenly) with `input-0`
 * at the top, labelled with the word's bits in the output and named as on the Integer Words
 * selector (Lo/Hi for two words, otherwise Byte/Word n); the output on the right
 */
export function composerWordsPorts(node: IntegerWordsComposerNode): ConnectionPointDefinition[] {
  const words = composerWords(node);
  const outputBits = composerOutputBits(words);
  const gap = 1 / (words.wordCount + 1);

  const definitions: ConnectionPointDefinition[] = composerWordsInputs(words.wordCount).map(
    (id, index) => {
      const word = { bits: words.wordBits, index };
      return {
        id,
        type: 'receiver',
        x: 0,
        y: gap * (index + 1),
        dataType: 'number',
        label: integerWordsPortLabel(word),
        description: integerWordsPortDescription(word, outputBits),
      };
    }
  );
  definitions.push({ ...COMPOSER_OUTPUT_PORT, bitResolution: outputBits });
  return definitions;
}
