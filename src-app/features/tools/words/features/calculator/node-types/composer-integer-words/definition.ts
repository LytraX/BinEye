import { ComposerNode } from '../../nodes/composer/composer-node';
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
    titleKey: 'tools.words.nodes.composerIntegerWords',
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
