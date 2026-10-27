import { SvgContext2D } from '@utils/graphics/svg-context-2d';
import {
  drawBitsMapper,
  computeBitsMapperLayout,
  getBitsMapperCanvasSize,
} from '@/words/ui/mappers/bits-mapper/bits-mapper';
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
  exportContent: {
    bodyHeight(_node, nodeWidth, value) {
      if (!value) return 60;
      const layout = computeBitsMapperLayout(value.bits, nodeWidth);
      const canvasSize = getBitsMapperCanvasSize(layout);
      return canvasSize.height + 20;
    },

    render(_node, dims, { value: intValue, bits }, { colors }) {
      const svgCtx = new SvgContext2D();
      const contentWidth = dims.width;
      const layout = computeBitsMapperLayout(bits, contentWidth);
      drawBitsMapper(
        svgCtx,
        bits,
        intValue,
        layout,
        {
          fillColor: colors.selectedBitColor,
          emptyColor: colors.borderColor,
          fontColor: colors.fontColor,
        },
        null
      );
      const canvasSize = getBitsMapperCanvasSize(layout);
      const offsetX = (contentWidth - canvasSize.width) / 2;
      const offsetY = (dims.height - canvasSize.height) / 2;
      return `<g transform="translate(${offsetX}, ${offsetY})">\n${svgCtx.toSvgContent()}\n</g>`;
    },
  },
};
