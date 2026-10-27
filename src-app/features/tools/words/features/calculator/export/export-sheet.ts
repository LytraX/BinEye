import { i18n } from '@i18n';
import { themeColor } from '@shared/theme/theme';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { downloadBlob, svgBlobToPng } from '@utils/graphics/export';
import { fileSystem, FileFilter } from '@utils/filesystem';
import { isVSCode } from '@utils/system';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { selectReferences, sheetEdges, sheetNodes } from '../hooks/sheet-values';
import { CalculatorEngine } from '../engine/calculator-engine';
import { computeNodeValues, ComputedValue, getNodeValue } from '../hooks/use-node-values';
import { getCurvedPath, getNodeConnectionDefinitions } from '../helpers/connection-helpers';
import { definitionOf, nodeAccentColor, nodeColorToken } from '../node-types/registry';
import type { ExportContext } from '../node-types/types';
import {
  renderNodeFrame,
  renderDropShadowFilter,
  ExportNodeDimensions,
  ExportNodeGeometry,
} from './export-node-frame';
import { ExportColors } from './export-content';

// --- Constants ---

const EXPORT_PADDING = 60;
const SHADOW_FILTER_ID = 'node-shadow';

/** Round a number to 2 decimal places to keep SVG output compact. */
function r(n: number): number {
  return Math.round(n * 100) / 100;
}

// --- Resolve CSS colors ---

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
/** Estimated width of an unmeasured node whose kind doesn't say */
const DEFAULT_EXPORT_WIDTH = 380;

/** Estimated body height of an unmeasured node of an unknown kind */
const UNKNOWN_EXPORT_BODY_HEIGHT = 60;

/** Header text: the kind's export title, or its name; `Node` for an unknown kind */
function getNodeTitle(node: CalculatorNode, ctx: ExportContext): string {
  const definition = definitionOf(node);
  if (!definition) return i18n.t('tools.words.nodes.untitled');
  return definition.exportContent.title?.(node, ctx) ?? i18n.t(definition.view.titleKey);
}

/** Estimated node size, for nodes the engine hasn't measured: from the node's kind */
function getExportNodeDimensions(
  node: CalculatorNode,
  value: ComputedValue,
  ctx: ExportContext
): ExportNodeDimensions {
  const headerHeight = EXPORT_HEADER_HEIGHT;
  const content = definitionOf(node)?.exportContent;
  const width = content?.width?.(node, ctx) ?? DEFAULT_EXPORT_WIDTH;
  const height = content ? content.bodyHeight(node, width, value, ctx) : UNKNOWN_EXPORT_BODY_HEIGHT;
  return { width, height, headerHeight };
}

/**
 * Where a node and its dots are. Uses the engine's measurements (exactly what's on screen) when
 * the node has been measured; otherwise estimates from content, with node x/y as the top-left.
 */
function getNodeGeometry(
  engine: CalculatorEngine | null,
  node: CalculatorNode,
  value: ComputedValue,
  ctx: ExportContext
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

  const dims = getExportNodeDimensions(node, value, ctx);
  const content = definitionOf(node)?.exportContent;
  const ports = new Map<string, { x: number; y: number; relX: number }>();
  for (const def of getNodeConnectionDefinitions(node)) {
    const fx = def.x < 0 ? 1 + def.x : def.x;
    let fy = def.y < 0 ? 1 + def.y : def.y;
    // An anchored dot whose anchor the kind can estimate (the Number's "Mapper" label)
    if (def.positionMode === 'anchor') {
      fy = content?.anchorY?.(node, def.id, dims, ctx) ?? fy;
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

/** The kind's body content; nothing for a node without a value */
function renderNodeContent(
  node: CalculatorNode,
  dims: ExportNodeDimensions,
  value: ComputedValue,
  ctx: ExportContext
): string {
  if (!value) return '';
  const content = definitionOf(node)?.exportContent;
  return content?.render(node, dims, value, ctx) ?? '';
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
  const document = useDocumentStore.getState();
  const sheet = selectCalculatorSheet(document, useCalculatorStore.getState().sheetId);
  const nodes = sheetNodes(sheet);
  const edges = sheetEdges(sheet);
  const references = selectReferences(document, nodes);

  if (nodes.length === 0) {
    throw new Error('No nodes to export');
  }

  const colors = resolveExportColors();

  // 1. Node values (needed for estimated sizes and node content)
  const { ports } = computeNodeValues(nodes, edges, references);
  const nodeValues = new Map(nodes.map(node => [node.id, getNodeValue(node, ports.get(node.id))]));

  const ctx: ExportContext = { colors, references };

  // 2. Geometry per node: position, size and dot positions
  const geometries = new Map<string, ExportNodeGeometry>();
  for (const node of nodes) {
    const value = nodeValues.get(node.id) ?? null;
    geometries.set(node.id, getNodeGeometry(engine, node, value, ctx));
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
  for (const { from, to } of edges) {
    const fromPoint = geometries.get(from.node)?.ports.get(from.port);
    const toPoint = geometries.get(to.node)?.ports.get(to.port);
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
    svgParts.push(
      renderNodeFrame({
        node,
        geometry,
        filterId: SHADOW_FILTER_ID,
        title: getNodeTitle(node, ctx),
        accentColor: nodeAccentColor(nodeColorToken(node)),
      })
    );

    // Render canvas content inside the node body
    const content = renderNodeContent(node, dims, nodeValues.get(node.id) ?? null, ctx);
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
  get name() {
    return i18n.t('tools.words.calculator.svgFileType');
  },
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
  const sheetName = useDocumentStore.getState().sheets[sheetId]?.displayName ?? 'calculator';
  const fileName = `${sheetName.replace(/[\\/:*?"<>|]+/g, '_')}.${format}`;

  const blob = await exportCalculatorSheet(engine, { format, scale: 2 });

  if (format === 'svg' && !isVSCode) {
    await fileSystem.saveFile(await blob.text(), undefined, fileName, SVG_FILE_FILTER);
    return;
  }

  downloadBlob(blob, fileName);
}
