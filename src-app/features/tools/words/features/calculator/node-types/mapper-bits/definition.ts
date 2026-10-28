import { MapperNode } from '../../nodes/mapper/mapper-node';
import type { NodeKindDefinition } from '../types';
import { bitsMapperModel, BitsMapperNode } from './model';

export const bitsMapperDefinition: NodeKindDefinition<'mapper.bits', BitsMapperNode, void> = {
  ...bitsMapperModel,
  view: {
    component: MapperNode,
    titleKey: 'tools.words.nodes.mapperBits',
    colorToken: 'mapper',
    minSize: { width: 360, height: 158 },
  },
  palette: [
    {
      group: 'mapper',
      order: 0,
      labelKey: 'tools.words.nodes.mapperBits',
      options: () => undefined,
    },
  ],
};
