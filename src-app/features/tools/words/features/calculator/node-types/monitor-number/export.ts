import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { SvgContext2D } from '@utils/graphics/svg-context-2d';
import { drawBits, BitsColors } from '@/words/features/bitnum/bits';
import type { NodeExportContent } from '../types';

/** Number and Bits monitors: the input's full bits grid */
export const bitsGridExportContent: NodeExportContent<CalculatorNode> = {
  bodyHeight(_node, _nodeWidth, value) {
    if (!value) return 60;
    const cellHeight = value.bits >= 100 ? 24 : 16;
    return cellHeight + 20;
  },

  render(_node, dims, { value: intValue, bits }, { colors }) {
    const svgCtx = new SvgContext2D();
    const contentWidth = dims.width;
    const totalWidth = contentWidth - 20;
    const cellHeight = bits >= 100 ? 24 : 16;

    // Build xPositions
    const xPositions: number[] = new Array(bits + 1);
    xPositions[0] = 0;
    const baseWidth = Math.floor(totalWidth / bits);
    let remainder = totalWidth - baseWidth * bits;
    for (let i = 0; i < bits; i++) {
      const extra = remainder > 0 ? 1 : 0;
      if (remainder > 0) remainder--;
      xPositions[i + 1] = xPositions[i] + baseWidth + extra;
    }
    xPositions[bits] = totalWidth;

    const bitsColors: BitsColors = {
      selectedColor: colors.selectedBitColor,
      borderColor: colors.borderColor,
      fontColor: colors.fontColor,
      bitBgColor: colors.bitBgColor,
    };

    drawBits(svgCtx, bits, intValue, xPositions, cellHeight, 0, bitsColors, true);
    const offsetX = 10;
    const bitsHeight = cellHeight;
    const offsetY = (dims.height - bitsHeight) / 2;
    return `<g transform="translate(${offsetX}, ${offsetY})">\n${svgCtx.toSvgContent()}\n</g>`;
  },
};
