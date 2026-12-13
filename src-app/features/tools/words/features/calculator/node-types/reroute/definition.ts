import { JUNCTION_SIZE } from '@features/node-canvas/nodes/junction';
import { RerouteNode as RerouteNodeComponent } from '../../nodes/reroute/reroute-node';
import { NODE_TITLE_KEYS } from '../node-titles';
import type { NodeKindDefinition } from '../types';
import { rerouteModel, type RerouteNode } from './model';

export const rerouteDefinition: NodeKindDefinition<'reroute', RerouteNode, void> = {
  ...rerouteModel,
  view: {
    component: RerouteNodeComponent,
    titleKey: NODE_TITLE_KEYS.reroute,
    colorToken: 'reroute',
    minSize: { width: JUNCTION_SIZE, height: JUNCTION_SIZE },
  },
  palette: [
    {
      group: 'wiring',
      order: 0,
      labelKey: 'tools.words.nodes.reroute',
      aliasesKey: 'tools.words.nodes.aliases.reroute',
      // The sheet's line is too quiet for a row's bar
      colorToken: 'number',
      options: () => undefined,
    },
  ],
};
