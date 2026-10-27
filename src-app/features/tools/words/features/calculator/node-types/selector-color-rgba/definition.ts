import { SelectorNode } from '../../nodes/selector/selector-node';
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
    titleKey: 'tools.words.nodes.selectorColorRGBA',
    colorToken: 'selector',
    minSize: { width: 280, height: 260 },
  },
  palette: [
    {
      group: 'selector',
      order: 1,
      labelKey: 'tools.words.nodes.selectorColorRGBA',
      options: () => undefined,
    },
  ],
  exportContent: {
    bodyHeight() {
      return 60;
    },

    render() {
      // The export draws no content for it yet
      return '';
    },
  },
};
