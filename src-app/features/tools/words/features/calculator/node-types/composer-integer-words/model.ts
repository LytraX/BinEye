import { nanoid } from 'nanoid';
import { CalculatorNodeComposerTypes, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import type { NodeKindModel } from '../model-types';
import { composeParts, composerInvalidInputs, composerInvalidReason } from '../composer-parts';
import {
  composerWords,
  composerWordsInputs,
  composerWordsPorts,
  IntegerWordsComposerNode,
} from './words';

export type { IntegerWordsComposerNode };

export const integerWordsComposerModel: NodeKindModel<
  'composer.integer-words',
  IntegerWordsComposerNode,
  void
> = {
  kind: 'composer.integer-words',

  create({ x, y }) {
    // A new node is written with both fields: two 32-bit words
    return {
      id: nanoid(),
      type: CalculatorNodeTypes.Composer,
      x,
      y,
      composerType: CalculatorNodeComposerTypes.IntegerWords,
      wordBits: 32,
      wordCount: 2,
    };
  },

  ports(node) {
    return composerWordsPorts(node);
  },

  compute(node, inputs) {
    const { wordBits, wordCount } = composerWords(node);
    return [['output', composeParts(inputs, composerWordsInputs(wordCount), wordBits)]];
  },

  value(_node, ports) {
    return ports?.get('output') ?? null;
  },

  invalidPorts(node, { portValues }) {
    const { wordBits, wordCount } = composerWords(node);
    return composerInvalidInputs(portValues.get(node.id), composerWordsInputs(wordCount), wordBits);
  },

  invalidReason(node, port, { portValues }) {
    return composerInvalidReason(portValues.get(node.id), port, composerWords(node).wordBits);
  },
};
