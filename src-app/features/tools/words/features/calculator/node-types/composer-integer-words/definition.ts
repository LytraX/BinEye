import { ComposerNode } from '../../nodes/composer/composer-node';
import { NODE_TITLE_KEYS } from '../node-titles';
import type { NodeKindDefinition } from '../types';
import { integerWordsComposerModel, IntegerWordsComposerNode } from './model';

export const integerWordsComposerDefinition: NodeKindDefinition<
  'composer.integer-words',
  IntegerWordsComposerNode,
  void
> = {
  ...integerWordsComposerModel,
  view: {
    component: ComposerNode,
    titleKey: NODE_TITLE_KEYS['composer.integer-words'],
    colorToken: 'composer',
    minSize: { width: 300, height: 141 },
  },
  palette: [
    {
      group: 'composer',
      order: 0,
      labelKey: 'tools.words.nodes.composerIntegerWords',
      options: () => undefined,
    },
  ],
};
