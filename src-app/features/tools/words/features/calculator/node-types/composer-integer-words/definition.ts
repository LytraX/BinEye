import { ComposerNode } from '../../nodes/composer/composer-node';
import { KIND_LOOKS } from '../kind-looks';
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
    ...KIND_LOOKS['composer.integer-words'],
  },
};
