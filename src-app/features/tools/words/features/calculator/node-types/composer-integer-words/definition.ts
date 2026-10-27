import { ComposerNode } from '../../nodes/composer/composer-node';
import type { NodeKindDefinition } from '../types';
import { integerWordsComposerModel, IntegerWordsComposerNode } from './model';
import { composerWords, composerWordsBodyMinHeight } from './words';

/** Estimated body height of an unmeasured node with few inputs (the selects and the width) */
const ESTIMATED_BODY_HEIGHT = 110;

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
  exportContent: {
    width() {
      return 300;
    },

    bodyHeight(node) {
      return Math.max(
        ESTIMATED_BODY_HEIGHT,
        composerWordsBodyMinHeight(composerWords(node).wordCount)
      );
    },

    render() {
      // The frame, title and labelled ports only; the words line is not drawn yet (Phase C)
      return '';
    },
  },
};
