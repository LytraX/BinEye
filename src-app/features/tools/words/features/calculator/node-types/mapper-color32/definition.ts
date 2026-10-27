import { renderColorCircleContent } from '../../export/export-content';
import { MapperNode } from '../../nodes/mapper/mapper-node';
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
    titleKey: 'tools.words.nodes.mapperColor32',
    colorToken: 'mapper',
    minSize: { width: 360, height: 160 },
  },
  palette: [
    {
      group: 'mapper',
      order: 1,
      labelKey: 'tools.words.nodes.mapperColor32',
      options: () => undefined,
    },
  ],
  exportContent: {
    bodyHeight(_node, _nodeWidth, value) {
      if (!value) return 60;
      return 100; // circle (80) + padding
    },

    render(_node, dims, { value }) {
      return renderColorCircleContent(value, dims);
    },
  },
};
