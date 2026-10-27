import { ComposerNode } from '../../nodes/composer/composer-node';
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
    titleKey: 'tools.words.nodes.composerColorRGBA',
    colorToken: 'composer',
    minSize: { width: 210, height: 283 },
  },
  palette: [
    {
      group: 'composer',
      order: 1,
      labelKey: 'tools.words.nodes.composerColorRGBA',
      options: () => undefined,
    },
  ],
  exportContent: {
    width() {
      return 210;
    },

    bodyHeight() {
      return 160;
    },

    render() {
      // The frame, title and labelled ports only; the channel rows are not drawn yet (Phase C)
      return '';
    },
  },
};
