import { SelectorNode } from '../../nodes/selector/selector-node';
import { NODE_TITLE_KEYS } from '../node-titles';
import type { NodeKindDefinition } from '../types';
import { colorRGBASelectorModel, ColorRGBASelectorNode } from './model';

export const colorRGBASelectorDefinition: NodeKindDefinition<
  'selector.color-rgba',
  ColorRGBASelectorNode,
  void
> = {
  ...colorRGBASelectorModel,
  view: {
    component: SelectorNode,
    titleKey: NODE_TITLE_KEYS['selector.color-rgba'],
    colorToken: 'selector',
    minSize: { width: 200, height: 249 },
  },
  palette: [
    {
      group: 'selector',
      order: 1,
      labelKey: 'tools.words.nodes.selectorColorRGBA',
      options: () => undefined,
    },
  ],
};
