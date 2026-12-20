import { MapperNode } from '../../nodes/mapper/mapper-node';
import { KIND_LOOKS } from '../kind-looks';
import { NODE_TITLE_KEYS } from '@shared/tools/words/node-titles';
import type { NodeKindDefinition } from '../types';
import {
  color32MapperModel,
  Color32MapperNode,
} from '@shared/tools/words/node-types/mapper-color32/model';

export const color32MapperDefinition: NodeKindDefinition<
  'mapper.color32',
  Color32MapperNode,
  void
> = {
  ...color32MapperModel,
  view: {
    component: MapperNode,
    titleKey: NODE_TITLE_KEYS['mapper.color32'],
    ...KIND_LOOKS['mapper.color32'],
  },
};
