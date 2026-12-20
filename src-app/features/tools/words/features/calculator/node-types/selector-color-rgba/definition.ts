import { SelectorNode } from '../../nodes/selector/selector-node';
import { KIND_LOOKS } from '../kind-looks';
import { NODE_TITLE_KEYS } from '@shared/tools/words/node-titles';
import type { NodeKindDefinition } from '../types';
import {
  colorRGBASelectorModel,
  ColorRGBASelectorNode,
} from '@shared/tools/words/node-types/selector-color-rgba/model';

export const colorRGBASelectorDefinition: NodeKindDefinition<
  'selector.color-rgba',
  ColorRGBASelectorNode,
  void
> = {
  ...colorRGBASelectorModel,
  view: {
    component: SelectorNode,
    titleKey: NODE_TITLE_KEYS['selector.color-rgba'],
    ...KIND_LOOKS['selector.color-rgba'],
  },
};
