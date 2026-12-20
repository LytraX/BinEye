import { MapperNode } from '../../nodes/mapper/mapper-node';
import { KIND_LOOKS } from '../kind-looks';
import { NODE_TITLE_KEYS } from '@shared/tools/words/node-titles';
import type { NodeKindDefinition } from '../types';
import { bitsMapperModel, BitsMapperNode } from '@shared/tools/words/node-types/mapper-bits/model';

export const bitsMapperDefinition: NodeKindDefinition<'mapper.bits', BitsMapperNode, void> = {
  ...bitsMapperModel,
  view: {
    component: MapperNode,
    titleKey: NODE_TITLE_KEYS['mapper.bits'],
    ...KIND_LOOKS['mapper.bits'],
  },
};
