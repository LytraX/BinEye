/**
 * Helpers the node kinds' export content shares (moved unchanged from export-sheet.ts). Each
 * kind's content is in its folder under node-types/.
 */
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { SvgContext2D } from '@utils/graphics/svg-context-2d';
import {
  computeCompactBitsLayout,
  getCompactBitsCanvasSize,
} from '@/words/ui/compact-number/shared/compact-bits';
import { drawColorCircle } from '@/words/ui/color-controls/color-circle';
import type { ExportNodeDimensions } from './export-node-frame';

export interface ExportColors {
  background: string;
  lineColor: string;
  lineInvalidColor: string;
  selectedBitColor: string;
  borderColor: string;
  fontColor: string;
  bitBgColor: string;
  infoChipBg: string;
  infoChipColor: string;
  infoChipDivider: string;
}

// Frame padding (30px each side) around the inner content width,
// making the inner content match the live app's getWidthFromBits values.
export const EXPORT_FRAME_PADDING = 60;

/** Escape text for use in SVG attributes/content. */
export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Compute the height of a value section (value text + info chip + compact bits).
 * Shared by Number and Operation nodes.
 */
export function computeValueSectionEndY(
  valueText: string,
  bits: BitIntResolution,
  nodeWidth: number
): number {
  const innerWidth = nodeWidth - EXPORT_FRAME_PADDING;
  const padding = 16;
  const charWidthRatio = 0.6;
  const rootFontSize = 16;
  const availableWidth = innerWidth - padding;
  const optimalRem =
    valueText.length > 0
      ? availableWidth / (valueText.length * rootFontSize * charWidthRatio)
      : 1.5;
  const fontSize = Math.round(Math.max(0.9, Math.min(1.5, optimalRem)) * rootFontSize);

  let y = 10; // top padding
  y += fontSize + 8; // value text
  y += 4;

  // Info chip
  const chipHeight = 11 + 3 * 2;
  y += chipHeight + 6;

  // Compact bits
  const layout = computeCompactBitsLayout(bits, innerWidth);
  const canvasSize = getCompactBitsCanvasSize(layout);
  y += canvasSize.height;

  return y;
}

/** Render value text and info chip as SVG elements matching the live app styles. */
export function renderValueSection(
  valueText: string,
  bits: number,
  signed: boolean,
  nodeWidth: number,
  yStart: number,
  colors: ExportColors
): { svg: string; yEnd: number } {
  const parts: string[] = [];
  const cx = nodeWidth / 2;
  // Inner content width matches the live app's getWidthFromBits
  const innerWidth = nodeWidth - EXPORT_FRAME_PADDING;
  let y = yStart;

  // Value text — monospace, bold, centered
  // Match live app's getFontSize: clamp to 0.9–1.5 rem (14–24px)
  const padding = 16;
  const charWidthRatio = 0.6;
  const rootFontSize = 16;
  const availableWidth = innerWidth - padding;
  const optimalRem =
    valueText.length > 0
      ? availableWidth / (valueText.length * rootFontSize * charWidthRatio)
      : 1.5;
  const fontSizeRem = Math.max(0.9, Math.min(1.5, optimalRem));
  const fontSize = Math.round(fontSizeRem * rootFontSize);

  y += fontSize + 8;
  parts.push(
    `<text x="${cx}" y="${y}" text-anchor="middle" dominant-baseline="auto" ` +
      `fill="${colors.fontColor}" font-size="${fontSize}px" font-weight="bold" ` +
      `font-family="monospace">${escapeXml(valueText)}</text>`
  );
  y += 4;

  // Info chip — rounded background pill with "64 BIT | SIGNED"
  const chipFontSize = 11; // ~0.7rem
  const bitsLabel = `${bits} BIT`;
  const signLabel = signed ? 'SIGNED' : 'UNSIGNED';
  const chipText = `${bitsLabel}  ${signLabel}`;
  const chipCharWidth = chipFontSize * 0.55;
  const chipTextWidth = chipText.length * chipCharWidth;
  const chipPaddingX = 8;
  const chipPaddingY = 3;
  const chipWidth = chipTextWidth + chipPaddingX * 2;
  const chipHeight = chipFontSize + chipPaddingY * 2;
  const chipX = cx - chipWidth / 2;

  // Chip background
  parts.push(
    `<rect x="${chipX}" y="${y}" width="${chipWidth}" height="${chipHeight}" rx="6" fill="${colors.infoChipBg}"/>`
  );

  // Divider line between the two labels (like the live app's border-right on spans)
  const dividerX = cx - chipCharWidth * 0.5;
  parts.push(
    `<line x1="${dividerX}" y1="${y + 2}" x2="${dividerX}" y2="${y + chipHeight - 2}" ` +
      `stroke="${colors.infoChipDivider}" stroke-width="1"/>`
  );

  // Two text segments centered in each half
  const halfLeft = chipX + chipPaddingX + (dividerX - chipX - chipPaddingX) / 2;
  const halfRight = dividerX + (chipX + chipWidth - chipPaddingX - dividerX) / 2;
  const textY = y + chipHeight / 2;
  parts.push(
    `<text x="${halfLeft}" y="${textY}" text-anchor="middle" dominant-baseline="central" ` +
      `fill="${colors.infoChipColor}" font-size="${chipFontSize}px" font-weight="600" ` +
      `font-family="system-ui, sans-serif">${escapeXml(bitsLabel)}</text>`
  );
  parts.push(
    `<text x="${halfRight}" y="${textY}" text-anchor="middle" dominant-baseline="central" ` +
      `fill="${colors.infoChipColor}" font-size="${chipFontSize}px" font-weight="600" ` +
      `font-family="system-ui, sans-serif">${escapeXml(signLabel)}</text>`
  );
  y += chipHeight + 6;

  return { svg: parts.join('\n'), yEnd: y };
}

/** A 32-bit color as a color circle, centered in the body (Color32 mapper, Color monitor) */
export function renderColorCircleContent(intValue: bigint, dims: ExportNodeDimensions): string {
  const svgCtx = new SvgContext2D();
  const circleSize = Math.min(dims.height - 20, 80);
  drawColorCircle(
    svgCtx,
    circleSize,
    circleSize,
    Number((intValue >> 24n) & 0xffn),
    Number((intValue >> 16n) & 0xffn),
    Number((intValue >> 8n) & 0xffn),
    Number(intValue & 0xffn)
  );
  const offsetX = (dims.width - circleSize) / 2;
  const offsetY = (dims.height - circleSize) / 2;
  return `<g transform="translate(${offsetX}, ${offsetY})">\n${svgCtx.toSvgContent()}\n</g>`;
}
