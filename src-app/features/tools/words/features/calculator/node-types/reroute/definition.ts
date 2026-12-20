import { RerouteNode as RerouteNodeComponent } from '../../nodes/reroute/reroute-node';
import { KIND_LOOKS } from '../kind-looks';
import { NODE_TITLE_KEYS } from '@shared/tools/words/node-titles';
import type { NodeKindDefinition } from '../types';
import { rerouteModel, type RerouteNode } from '@shared/tools/words/node-types/reroute/model';

export const rerouteDefinition: NodeKindDefinition<'reroute', RerouteNode, void> = {
  ...rerouteModel,
  view: {
    component: RerouteNodeComponent,
    titleKey: NODE_TITLE_KEYS.reroute,
    ...KIND_LOOKS.reroute,
  },
};
