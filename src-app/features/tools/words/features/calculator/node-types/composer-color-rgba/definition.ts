import { ComposerNode } from '../../nodes/composer/composer-node';
import { KIND_LOOKS } from '../kind-looks';
import { NODE_TITLE_KEYS } from '@shared/tools/words/node-titles';
import type { NodeKindDefinition } from '../types';
import {
  colorRGBAComposerModel,
  ColorRGBAComposerNode,
} from '@shared/tools/words/node-types/composer-color-rgba/model';

export const colorRGBAComposerDefinition: NodeKindDefinition<
  'composer.color-rgba',
  ColorRGBAComposerNode,
  void
> = {
  ...colorRGBAComposerModel,
  view: {
    component: ComposerNode,
    titleKey: NODE_TITLE_KEYS['composer.color-rgba'],
    ...KIND_LOOKS['composer.color-rgba'],
  },
};
