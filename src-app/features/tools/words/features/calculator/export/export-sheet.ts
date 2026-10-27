import { themeColor } from '@shared/theme/theme';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import {
  CalculatorNode,
  CalculatorNodeTypes,
  CalculatorNodeMapperTypes,
  CalculatorNodeSelectorTypes,
  CalculatorNodeMonitorTypes,
} from '@shared/tools/words/domain/nodes';
import { SvgContext2D } from '@utils/graphics/svg-context-2d';
import { downloadBlob, svgBlobToPng } from '@utils/graphics/export';
import { fileSystem, FileFilter } from '@utils/filesystem';
import { isVSCode } from '@utils/system';
import { useCalculatorStore, BitsSheetReference } from '@/words/stores/calculator-store';
import { useSheetsStore } from '@/words/stores/sheets-store';
import { CalculatorEngine } from '../engine/calculator-engine';
import { computeNodeValues, ComputedValue } from '../hooks/use-node-values';
import { getNumberNodeIntValue } from '../helpers/node-value-helpers';
import {
  getConnectionEdges,
  getCurvedPath,
  getNodeConnectionDefinitions,
} from '../helpers/connection-helpers';
import {
  renderNodeFrame,
  renderDropShadowFilter,
  ExportNodeDimensions,
  ExportNodeGeometry,
} from './export-node-frame';

import { determineOptimalSignAndResolution } from '@/words/ui/compact-number/shared/utils';

// Drawing functions
import {
  drawCompactBits,
  computeCompactBitsLayout,
  getCompactBitsCanvasSize,
} from '@/words/ui/compact-number/shared/compact-bits';
import {
  drawBitsMapper,
  computeBitsMapperLayout,
  getBitsMapperCanvasSize,
} from '@/words/ui/mappers/bits-mapper/bits-mapper';
import { drawBits, BitsColors } from '@/words/features/bitnum/bits';
import {
  drawWordsSection,
  WordSection,
  getWordsSectionCanvasHeight,
} from '@/words/ui/selectors/integer-words-selector/integer-words-selector';
import { drawColorCircle } from '@/words/ui/color-controls/color-circle';

// --- Constants ---

const EXPORT_PADDING = 60;
const SHADOW_FILTER_ID = 'node-shadow';

/** Round a number to 2 decimal places to keep SVG output compact. */
function r(n: number): number {
  return Math.round(n * 100) / 100;
}

// --- Resolve CSS colors ---

interface ExportColors {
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

function resolveExportColors(): ExportColors {
  const rootStyles = getComputedStyle(document.documentElement);
  return {
    background: themeColor('tools.words.sheets.calculator.background'),
    lineColor: themeColor('tools.words.sheets.calculator.lines.normal'),
    lineInvalidColor: themeColor('tools.words.sheets.calculator.lines.invalid'),
    selectedBitColor:
      rootStyles.getPropertyValue('--bitnum-selected-bit-color')?.trim() || '#f9e65c',
    borderColor: rootStyles.getPropertyValue('--control-border-color')?.trim() || '#555',
    fontColor: rootStyles.getPropertyValue('--color')?.trim() || '#ddd',
    bitBgColor: rootStyles.getPropertyValue('--bitnum-bit-bg-color')?.trim() || 'transparent',
    infoChipBg: rootStyles.getPropertyValue('--joy-palette-neutral-800')?.trim() || '#1e293b',
    infoChipColor: rootStyles.getPropertyValue('--joy-palette-neutral-400')?.trim() || '#94a3b8',
    infoChipDivider: rootStyles.getPropertyValue('--joy-palette-neutral-700')?.trim() || '#334155',
  };
}

// --- Export-specific node dimensions ---

const EXPORT_HEADER_HEIGHT = 24;
// Frame padding (30px each side) around the inner content width,
// making the inner content match the live app's getWidthFromBits values.
const EXPORT_FRAME_PADDING = 60;

/**
 * Get display bits and sign for a Number node, matching the live app behavior.
 * - Referenced nodes: use the reference's fixed resolution/sign
 * - Non-referenced nodes: auto-adapt via determineOptimalSignAndResolution
 */
function getNumberNodeDisplayBits(
  node: CalculatorNode,
  refs: Map<string, BitsSheetReference>
): { bits: BitIntResolution; signed: boolean } {
  if (node.type !== CalculatorNodeTypes.Number) {
    return { bits: 8, signed: false };
  }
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

/**
 * Compute the height of a value section (value text + info chip + compact bits).
 * Shared by Number and Operation nodes.
 */
function computeValueSectionEndY(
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

/**
 * Compute content-driven body height for ANY node type.
 * Every node grows to fit its content — no static heights.
 */
function computeNodeBodyHeight(
  node: CalculatorNode,
  nodeWidth: number,
  value: ComputedValue,
  refs: Map<string, BitsSheetReference>
): number {
  const BOTTOM_PAD = 10;

  if (node.type === CalculatorNodeTypes.Number) {
    const { bits: displayBits } = getNumberNodeDisplayBits(node, refs);
    const displayValue = getNumberNodeDisplayValue(node, refs);
    let y = computeValueSectionEndY(displayValue, displayBits, nodeWidth);
    // Mapper label below compact bits
    y += 6;
    y += 14; // label height
    y += BOTTOM_PAD;
    return y;
  }

  if (node.type === CalculatorNodeTypes.Operation) {
    if (!value) return 60;
    let y = computeValueSectionEndY(value.value.toString(), value.bits, nodeWidth);
    y += BOTTOM_PAD;
    return y;
  }

  if (node.type === CalculatorNodeTypes.Mapper) {
    if (!value) return 60;
    if (node.mapType === CalculatorNodeMapperTypes.Bits) {
      const layout = computeBitsMapperLayout(value.bits, nodeWidth);
      const canvasSize = getBitsMapperCanvasSize(layout);
      return canvasSize.height + 20;
    }
    if (node.mapType === CalculatorNodeMapperTypes.Color32) {
      return 100; // circle (80) + padding
    }
    return 60;
  }

  if (node.type === CalculatorNodeTypes.Monitor) {
    if (!value) return 60;
    if (node.monitorType === CalculatorNodeMonitorTypes.Color) {
      return 100;
    }
    // Bits/Number monitor
    const cellHeight = value.bits >= 100 ? 24 : 16;
    return cellHeight + 20;
  }

  if (node.type === CalculatorNodeTypes.Selector) {
    if (!value) return 60;
    if (node.selectorType === CalculatorNodeSelectorTypes.IntegerWords) {
      const resolution = value.bits;
      let y = 10;
      // Full-size section
      y +=
        getWordsSectionCanvasHeight({ wordSize: resolution, count: 1, blocksPerRow: 1, rows: 1 }) +
        4;
      // Sub-word sections
      const minWordSize = resolution === 8 ? 4 : 8;
      let currentSize = resolution / 2;
      let sectionCount = 1;
      while (currentSize >= minWordSize && sectionCount < 12) {
        const count = Math.floor(resolution / currentSize);
        let blocksPerRow = Math.min(count, 16);
        if (blocksPerRow > 1) {
          blocksPerRow = Math.pow(2, Math.floor(Math.log2(blocksPerRow)));
        }
        const rows = Math.ceil(count / blocksPerRow);
        y += getWordsSectionCanvasHeight({ wordSize: currentSize, count, blocksPerRow, rows }) + 4;
        currentSize = currentSize / 2;
        sectionCount++;
      }
      y += BOTTOM_PAD;
      return y;
    }
    return 60;
  }

  return 60;
}

/** Estimated node size, for nodes the engine hasn't measured */
function getExportNodeDimensions(
  node: CalculatorNode,
  refs: Map<string, BitsSheetReference>,
  value: ComputedValue
): ExportNodeDimensions {
  const headerHeight = EXPORT_HEADER_HEIGHT;

  if (node.type === CalculatorNodeTypes.Number) {
    const { bits } = getNumberNodeDisplayBits(node, refs);
    const contentWidth = bits <= 16 ? 160 : 320;
    const width = contentWidth + EXPORT_FRAME_PADDING;
    const height = computeNodeBodyHeight(node, width, value, refs);
    return { width, height, headerHeight };
  }

  const width = 380;
  const height = computeNodeBodyHeight(node, width, value, refs);
  return { width, height, headerHeight };
}

/**
 * Get the mapper anchor relative Y from the content layout.
 * Only applicable to Number nodes.
 */
function getMapperAnchorRelativeY(
  node: CalculatorNode,
  bodyHeight: number,
  nodeWidth: number,
  refs: Map<string, BitsSheetReference>
): number {
  const { bits: displayBits } = getNumberNodeDisplayBits(node, refs);
  const displayValue = getNumberNodeDisplayValue(node, refs);
  let y = computeValueSectionEndY(displayValue, displayBits, nodeWidth);
  y += 6; // gap before label
  const labelCenterY = y + 14 / 2;
  return labelCenterY / bodyHeight;
}

/**
 * Where a node and its dots are. Uses the engine's measurements (exactly what's on screen) when
 * the node has been measured; otherwise estimates from content, with node x/y as the top-left.
 */
function getNodeGeometry(
  engine: CalculatorEngine | null,
  node: CalculatorNode,
  value: ComputedValue,
  refs: Map<string, BitsSheetReference>
): ExportNodeGeometry {
  const rect = engine?.getNodeRect(node.id);
  const layout = engine?.getNodeLayout(node.id);

  if (rect && layout && layout.ports.size > 0) {
    const ports = new Map<string, { x: number; y: number; relX: number }>();
    layout.ports.forEach((port, portId) => {
      ports.set(portId, { x: rect.x + port.x, y: rect.y + port.y, relX: port.relX });
    });
    return {
      x: rect.x,
      y: rect.y,
      dims: {
        width: layout.width,
        headerHeight: layout.bodyY,
        height: layout.height - layout.bodyY,
      },
      ports,
    };
  }

  const dims = getExportNodeDimensions(node, refs, value);
  const ports = new Map<string, { x: number; y: number; relX: number }>();
  for (const def of getNodeConnectionDefinitions(node)) {
    const fx = def.x < 0 ? 1 + def.x : def.x;
    let fy = def.y < 0 ? 1 + def.y : def.y;
    // The Number node's mapper dot is anchored to its "Mapper" label
    if (def.positionMode === 'anchor' && node.type === CalculatorNodeTypes.Number) {
      fy = getMapperAnchorRelativeY(node, dims.height, dims.width, refs);
    }
    ports.set(def.id, {
      x: node.x + fx * dims.width,
      y: node.y + dims.headerHeight + fy * dims.height,
      relX: fx,
    });
  }
  return { x: node.x, y: node.y, dims, ports };
}

// --- Bounding box ---

function computeWorldBounds(geometries: ExportNodeGeometry[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
} {
  if (geometries.length === 0) {
    return { minX: 0, minY: 0, maxX: 100, maxY: 100, width: 100, height: 100 };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const { x, y, dims } of geometries) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + dims.width);
    maxY = Math.max(maxY, y + dims.headerHeight + dims.height);
  }

  minX -= EXPORT_PADDING;
  minY -= EXPORT_PADDING;
  maxX += EXPORT_PADDING;
  maxY += EXPORT_PADDING;

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

// --- Node content rendering ---

/** Escape text for use in SVG attributes/content. */
function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Get the display value string for a number node (sign-adjusted). */
function getNumberNodeDisplayValue(
  node: CalculatorNode,
  refs: Map<string, BitsSheetReference>
): string {
  if (node.type !== CalculatorNodeTypes.Number) return '';
  const refNumber = node.refId ? (refs.get(node.refId) ?? null) : null;
  return getNumberNodeIntValue(node, refNumber).toString();
}

/** Render value text and info chip as SVG elements matching the live app styles. */
function renderValueSection(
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

function renderNodeContent(
  node: CalculatorNode,
  dims: ExportNodeDimensions,
  nodeValues: Map<string, ComputedValue>,
  colors: ExportColors,
  refs: Map<string, BitsSheetReference>
): string {
  const svgCtx = new SvgContext2D();

  const value = nodeValues.get(node.id);
  if (!value) return '';

  const contentWidth = dims.width;
  const bits = value.bits;
  const intValue = value.value;

  if (node.type === CalculatorNodeTypes.Number) {
    const parts: string[] = [];
    const displayValue = getNumberNodeDisplayValue(node, refs);
    // Use auto-adapted bits/sign matching the live app's CompactNumberInput behavior
    const { bits: displayBits, signed } = getNumberNodeDisplayBits(node, refs);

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
  }

  if (node.type === CalculatorNodeTypes.Operation) {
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
  }

  if (node.type === CalculatorNodeTypes.Mapper) {
    if (node.mapType === CalculatorNodeMapperTypes.Bits) {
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
    }
    if (node.mapType === CalculatorNodeMapperTypes.Color32) {
      // Render color circle for color32 mapper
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
      const offsetX = (contentWidth - circleSize) / 2;
      const offsetY = (dims.height - circleSize) / 2;
      return `<g transform="translate(${offsetX}, ${offsetY})">\n${svgCtx.toSvgContent()}\n</g>`;
    }
    return '';
  }

  if (node.type === CalculatorNodeTypes.Monitor) {
    if (node.monitorType === CalculatorNodeMonitorTypes.Color) {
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
      const offsetX = (contentWidth - circleSize) / 2;
      const offsetY = (dims.height - circleSize) / 2;
      return `<g transform="translate(${offsetX}, ${offsetY})">\n${svgCtx.toSvgContent()}\n</g>`;
    }
    // Number/Bits monitor — draw full bits grid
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
  }

  if (node.type === CalculatorNodeTypes.Selector) {
    if (node.selectorType === CalculatorNodeSelectorTypes.IntegerWords) {
      // Render word sections stacked vertically
      const sectionParts: string[] = [];
      let yOffset = 10;

      // Get selected words from the node's connections
      const selectedWords = new Set<string>();
      if (node.connections) {
        for (const key of Object.keys(node.connections)) {
          if (key.startsWith('output-')) {
            const match = key.match(/^output-(\d+)-(\d+)$/);
            if (match && node.connections[key]) {
              selectedWords.add(`${match[1]}-${match[2]}`);
            }
          }
        }
      }

      // Build sections (same logic as component)
      const resolution = bits;
      const sections: WordSection[] = [];
      sections.push({ wordSize: resolution, count: 1, blocksPerRow: 1, rows: 1 });
      const minWordSize = resolution === 8 ? 4 : 8;
      let currentSize = resolution / 2;
      while (currentSize >= minWordSize && sections.length < 12) {
        const count = Math.floor(resolution / currentSize);
        let blocksPerRow = Math.min(count, 16);
        if (blocksPerRow > 1) {
          blocksPerRow = Math.pow(2, Math.floor(Math.log2(blocksPerRow)));
        }
        sections.push({
          wordSize: currentSize,
          count,
          blocksPerRow,
          rows: Math.ceil(count / blocksPerRow),
        });
        currentSize = currentSize / 2;
      }

      for (const section of sections) {
        const sectionCtx = new SvgContext2D();
        drawWordsSection(
          sectionCtx,
          section,
          contentWidth - 10,
          selectedWords,
          { fillColor: '#f3b352', emptyColor: colors.borderColor, fontColor: colors.fontColor },
          null
        );
        const sectionHeight = getWordsSectionCanvasHeight(section);
        sectionParts.push(
          `<g transform="translate(5, ${yOffset})">\n${sectionCtx.toSvgContent()}\n</g>`
        );
        yOffset += sectionHeight + 4;
      }

      return sectionParts.join('\n');
    }
    return '';
  }

  return '';
}

// --- Main export ---

export interface ExportSheetOptions {
  format: 'svg' | 'png';
  scale?: number; // PNG only, default 2
}

/**
 * Export the active calculator sheet. Pass the sheet's engine so node frames, dots and lines use
 * the measured on-screen geometry; without it (or for unmeasured nodes) sizes are estimated.
 */
export async function exportCalculatorSheet(
  engine: CalculatorEngine | null,
  options: ExportSheetOptions
): Promise<Blob> {
  const state = useCalculatorStore.getState();
  const { nodes, bitsSheetReferences } = state;

  if (nodes.length === 0) {
    throw new Error('No nodes to export');
  }

  const colors = resolveExportColors();

  // 1. Node values (needed for estimated sizes and node content)
  const { valueCache: nodeValues } = computeNodeValues(nodes, bitsSheetReferences);

  // 2. Geometry per node: position, size and dot positions
  const geometries = new Map<string, ExportNodeGeometry>();
  for (const node of nodes) {
    const value = nodeValues.get(node.id) ?? null;
    geometries.set(node.id, getNodeGeometry(engine, node, value, bitsSheetReferences));
  }

  // 3. Bounds
  const bounds = computeWorldBounds([...geometries.values()]);

  // Build SVG parts
  const svgParts: string[] = [];

  // 1. Defs (shadow filter)
  svgParts.push('<defs>');
  svgParts.push(renderDropShadowFilter(SHADOW_FILTER_ID));
  svgParts.push('</defs>');

  // 2. Background
  svgParts.push(
    `<rect x="${r(bounds.minX)}" y="${r(bounds.minY)}" width="${r(bounds.width)}" height="${r(bounds.height)}" fill="${colors.background}"/>`
  );

  // 3. Connection lines
  const edges = getConnectionEdges(nodes);
  for (const edge of edges) {
    const fromPoint = geometries.get(edge.fromNodeId)?.ports.get(edge.fromPointId);
    const toPoint = geometries.get(edge.toNodeId)?.ports.get(edge.toPointId);
    if (!fromPoint || !toPoint) continue;

    const d = getCurvedPath(
      { x: r(fromPoint.x), y: r(fromPoint.y), relativeX: fromPoint.relX },
      { x: r(toPoint.x), y: r(toPoint.y), relativeX: toPoint.relX },
      { maxControlDistance: 250, controlProportion: 0.35 }
    );

    svgParts.push(
      `<path d="${d}" stroke="${colors.lineColor}" stroke-width="2" fill="none" stroke-linecap="round"/>`
    );
  }

  // 4. Node frames + content
  for (const node of nodes) {
    const geometry = geometries.get(node.id);
    if (!geometry) continue;
    const { dims } = geometry;

    // Render frame (header, body, dots)
    const refName =
      node.type === CalculatorNodeTypes.Number && node.refId
        ? bitsSheetReferences.get(node.refId)?.displayName
        : undefined;
    svgParts.push(
      renderNodeFrame({ node, geometry, filterId: SHADOW_FILTER_ID, refDisplayName: refName })
    );

    // Render canvas content inside the node body
    const content = renderNodeContent(node, dims, nodeValues, colors, bitsSheetReferences);
    if (content) {
      const bodyTopX = r(geometry.x);
      const bodyTopY = r(geometry.y + dims.headerHeight);
      svgParts.push(`<g transform="translate(${bodyTopX}, ${bodyTopY})">`);
      svgParts.push(content);
      svgParts.push('</g>');
    }
  }

  // Assemble SVG
  const svgContent = svgParts.join('\n');
  const svgWidth = r(bounds.width);
  const svgHeight = r(bounds.height);
  const svgString = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${svgWidth}" height="${svgHeight}" viewBox="${r(bounds.minX)} ${r(bounds.minY)} ${svgWidth} ${svgHeight}">`,
    svgContent,
    '</svg>',
  ].join('\n');

  const svgBlob = new Blob([svgString], { type: 'image/svg+xml' });

  if (options.format === 'svg') {
    return svgBlob;
  }

  // PNG: rasterize the SVG
  const scale = options.scale ?? 2;
  return svgBlobToPng(svgBlob, svgWidth, svgHeight, scale);
}

const SVG_FILE_FILTER: FileFilter = {
  name: 'SVG Image',
  extensions: ['.svg'],
  mimeType: 'image/svg+xml',
  defaultExt: '.svg',
};

/**
 * Export the active calculator sheet and let the user save it, named after the sheet.
 * SVG (text) goes through the platform save dialog (desktop app and browser); PNG is binary,
 * which the desktop file bindings don't support, so it's offered as a download.
 */
export async function saveCalculatorSheetExport(
  engine: CalculatorEngine | null,
  format: 'svg' | 'png'
): Promise<void> {
  const { sheetId } = useCalculatorStore.getState();
  const sheetName = useSheetsStore.getState().sheets.get(sheetId)?.displayName ?? 'calculator';
  const fileName = `${sheetName.replace(/[\\/:*?"<>|]+/g, '_')}.${format}`;

  const blob = await exportCalculatorSheet(engine, { format, scale: 2 });

  if (format === 'svg' && !isVSCode) {
    await fileSystem.saveFile(await blob.text(), undefined, fileName, SVG_FILE_FILTER);
    return;
  }

  downloadBlob(blob, fileName);
}
