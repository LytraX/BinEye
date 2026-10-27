import { i18n } from '@i18n';
import { SvgContext2D } from '@utils/graphics/svg-context-2d';
import {
  drawCompactBits,
  computeCompactBitsLayout,
  getCompactBitsCanvasSize,
} from '@/words/ui/compact-number/shared/compact-bits';
import {
  computeValueSectionEndY,
  EXPORT_FRAME_PADDING,
  renderValueSection,
} from '../../export/export-content';
import type { NodeExportContent } from '../types';
import { OperationNode, operationLabelKey } from './model';

export const operationExportContent: NodeExportContent<OperationNode> = {
  title(node) {
    return i18n.t(operationLabelKey(node.operation));
  },

  bodyHeight(_node, nodeWidth, value) {
    const BOTTOM_PAD = 10;
    if (!value) return 60;
    let y = computeValueSectionEndY(value.value.toString(), value.bits, nodeWidth);
    y += BOTTOM_PAD;
    return y;
  },

  render(_node, dims, { value: intValue, bits }, { colors }) {
    const svgCtx = new SvgContext2D();
    const contentWidth = dims.width;
    const parts: string[] = [];

    // Render value text + info chip
    const { svg: valueSvg, yEnd } = renderValueSection(
      intValue.toString(),
      bits,
      false,
      contentWidth,
      10,
      colors
    );
    parts.push(valueSvg);

    // Render compact bits below, using inner content width
    const innerWidth = contentWidth - EXPORT_FRAME_PADDING;
    const layout = computeCompactBitsLayout(bits, innerWidth);
    drawCompactBits(
      svgCtx,
      bits,
      intValue,
      layout,
      { fillColor: colors.selectedBitColor, emptyColor: colors.borderColor },
      null
    );
    const canvasSize = getCompactBitsCanvasSize(layout);
    const bitsX = (contentWidth - canvasSize.width) / 2;
    parts.push(`<g transform="translate(${bitsX}, ${yEnd})">\n${svgCtx.toSvgContent()}\n</g>`);

    return parts.join('\n');
  },
};
