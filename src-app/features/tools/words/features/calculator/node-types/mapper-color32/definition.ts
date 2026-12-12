import { MapperNode } from '../../nodes/mapper/mapper-node';
import { NODE_TITLE_KEYS } from '../node-titles';
import type { NodeKindDefinition } from '../types';
import { color32MapperModel, Color32MapperNode } from './model';

export const color32MapperDefinition: NodeKindDefinition<
  'mapper.color32',
  Color32MapperNode,
  void
> = {
  ...color32MapperModel,
  view: {
    component: MapperNode,
    titleKey: NODE_TITLE_KEYS['mapper.color32'],
    colorToken: 'mapper',
    minSize: { width: 384, height: 375 },
  },
  palette: [
    {
      group: 'mapper',
      order: 1,
      labelKey: 'tools.words.nodes.mapperColor32',
      options: () => undefined,
    },
  ],
};
