import { ComposerNode } from '../../nodes/composer/composer-node';
import { KIND_LOOKS } from '../kind-looks';
import { NODE_TITLE_KEYS } from '../node-titles';
import type { NodeKindDefinition } from '../types';
import { colorRGBAComposerModel, ColorRGBAComposerNode } from './model';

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
