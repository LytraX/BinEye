import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { SvgContext2D } from '@utils/graphics/svg-context-2d';
import type { BitsSheetReference } from '@/words/stores/calculator-store';
import { determineOptimalSignAndResolution } from '@/words/ui/compact-number/shared/utils';
import {
  drawCompactBits,
  computeCompactBitsLayout,
  getCompactBitsCanvasSize,
} from '@/words/ui/compact-number/shared/compact-bits';
import { getNumberNodeIntValue } from '../../helpers/node-value-helpers';
import {
  computeValueSectionEndY,
  EXPORT_FRAME_PADDING,
  renderValueSection,
} from '../../export/export-content';
import type { NodeExportContent } from '../types';
import type { NumberNode } from './model';

/**
 * Get display bits and sign for a Number node, matching the live app behavior.
 * - Referenced nodes: use the reference's fixed resolution/sign
 * - Non-referenced nodes: auto-adapt via determineOptimalSignAndResolution
 */
function getNumberNodeDisplayBits(
  node: NumberNode,
  refs: Map<string, BitsSheetReference>
): { bits: BitIntResolution; signed: boolean } {
  if (node.refId) {
    const ref = refs.get(node.refId);
    if (ref) {
      const bits = ref.int.getResolution();
      const signed = ref.signMap.getTop(bits) ?? false;
      return { bits, signed };
    }
  }
  // Non-referenced: auto-adapt (same as live app when bits/signed props are undefined)
  const intValue = node.data?.int?.getValue() ?? 0n;
  const optimal = determineOptimalSignAndResolution(intValue);
  return { bits: optimal.resolution, signed: optimal.signed };
}

/** Get the display value string for a number node (sign-adjusted). */
function getNumberNodeDisplayValue(
  node: NumberNode,
  refs: Map<string, BitsSheetReference>
): string {
  const refNumber = node.refId ? (refs.get(node.refId) ?? null) : null;
  return getNumberNodeIntValue(node, refNumber).toString();
}

export const numberExportContent: NodeExportContent<NumberNode> = {
  title(node, { references }) {
    const refDisplayName = node.refId ? references.get(node.refId)?.displayName : undefined;
    if (node.refId && refDisplayName) return `"${refDisplayName}"`;
    return node.refId ? 'Reference' : 'Number';
  },

  width(node, { references }) {
    const { bits } = getNumberNodeDisplayBits(node, references);
    const contentWidth = bits <= 16 ? 160 : 320;
    return contentWidth + EXPORT_FRAME_PADDING;
  },

  bodyHeight(node, nodeWidth, _value, { references }) {
    const BOTTOM_PAD = 10;
    const { bits: displayBits } = getNumberNodeDisplayBits(node, references);
    const displayValue = getNumberNodeDisplayValue(node, references);
    let y = computeValueSectionEndY(displayValue, displayBits, nodeWidth);
    // Mapper label below compact bits
    y += 6;
    y += 14; // label height
    y += BOTTOM_PAD;
    return y;
  },

  /** The mapper dot is anchored to the "Mapper" label: its relative Y from the content layout */
  anchorY(node, _portId, dims, { references }) {
    const { bits: displayBits } = getNumberNodeDisplayBits(node, references);
    const displayValue = getNumberNodeDisplayValue(node, references);
    let y = computeValueSectionEndY(displayValue, displayBits, dims.width);
    y += 6; // gap before label
    const labelCenterY = y + 14 / 2;
    return labelCenterY / dims.height;
  },

  render(node, dims, { value: intValue }, { colors, references }) {
    const svgCtx = new SvgContext2D();
    const contentWidth = dims.width;
    const parts: string[] = [];
    const displayValue = getNumberNodeDisplayValue(node, references);
    // Use auto-adapted bits/sign matching the live app's CompactNumberInput behavior
    const { bits: displayBits, signed } = getNumberNodeDisplayBits(node, references);

    // Render value text + info chip
    const { svg: valueSvg, yEnd } = renderValueSection(
      displayValue,
      displayBits,
      signed,
      contentWidth,
      10,
      colors
    );
    parts.push(valueSvg);

    // Render compact bits below, using inner content width
    const innerWidth = contentWidth - EXPORT_FRAME_PADDING;
    const layout = computeCompactBitsLayout(displayBits, innerWidth);
    drawCompactBits(
      svgCtx,
      displayBits,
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
