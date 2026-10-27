import { i18n } from '@i18n';
import { themeColor } from '@shared/theme/theme';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { getNodeConnectionDefinitions } from '../helpers/connection-helpers';
import { escapeXml } from './export-content';

/** Node size for export: body height excludes the header */
export interface ExportNodeDimensions {
  width: number;
  height: number;
  headerHeight: number;
}

/** Where a node and its connection dots are, in world coordinates */
export interface ExportNodeGeometry {
  /** Top-left corner of the node (header included) */
  x: number;
  y: number;
  dims: ExportNodeDimensions;
  /** Dot centers by port id */
  ports: Map<string, { x: number; y: number; relX: number }>;
}

// --- Style constants matching the app ---

const BORDER_RADIUS = 8;
const HEADER_FONT_SIZE = 13;
const HEADER_FONT_WEIGHT = 600;
const HEADER_PADDING_Y = 2;
const NODE_BG = '#1e293b';
const DOT_RADIUS = 6;
const DOT_BORDER_COLOR = '#1e293b';
const DOT_BORDER_WIDTH = 2;
const LABEL_FONT_SIZE = 12;
const LABEL_COLOR = '#94a3b8';

// --- SVG rendering ---

export interface RenderNodeFrameOptions {
  node: CalculatorNode;
  geometry: ExportNodeGeometry;
  filterId: string;
  /** Header text and colour (from the node's kind) */
  title: string;
  accentColor: string;
}

export function renderNodeFrame({
  node,
  geometry,
  filterId,
  title,
  accentColor,
}: RenderNodeFrameOptions): string {
  const textColor = '#000000C5';
  const { dims } = geometry;
  const headerHeight = dims.headerHeight;
  const bodyHeight = dims.height;
  const totalHeight = headerHeight + bodyHeight;
  const w = dims.width;

  // Node position: top-left corner
  const left = Math.round(geometry.x * 100) / 100;
  const top = Math.round(geometry.y * 100) / 100;

  const parts: string[] = [];

  parts.push(`<g transform="translate(${left}, ${top})">`);

  // Drop shadow filter reference
  // Body rect with bottom-rounded corners + shadow
  const bodyPath = [
    `M 0 ${headerHeight}`,
    `L ${w} ${headerHeight}`,
    `L ${w} ${totalHeight - BORDER_RADIUS}`,
    `Q ${w} ${totalHeight} ${w - BORDER_RADIUS} ${totalHeight}`,
    `L ${BORDER_RADIUS} ${totalHeight}`,
    `Q 0 ${totalHeight} 0 ${totalHeight - BORDER_RADIUS}`,
    `Z`,
  ].join(' ');

  parts.push(
    `<path d="${bodyPath}" fill="${NODE_BG}" stroke="${accentColor}" stroke-width="1" filter="url(#${filterId})"/>`
  );

  // Header rect with top-rounded corners
  const headerPath = [
    `M ${BORDER_RADIUS} 0`,
    `L ${w - BORDER_RADIUS} 0`,
    `Q ${w} 0 ${w} ${BORDER_RADIUS}`,
    `L ${w} ${headerHeight}`,
    `L 0 ${headerHeight}`,
    `L 0 ${BORDER_RADIUS}`,
    `Q 0 0 ${BORDER_RADIUS} 0`,
    `Z`,
  ].join(' ');

  parts.push(
    `<path d="${headerPath}" fill="${accentColor}" stroke="${accentColor}" stroke-width="1"/>`
  );

  // Title text
  const titleY = headerHeight / 2 + HEADER_PADDING_Y;
  parts.push(
    `<text x="${w / 2}" y="${titleY}" text-anchor="middle" dominant-baseline="central" ` +
      `fill="${textColor}" font-size="${HEADER_FONT_SIZE}px" font-weight="${HEADER_FONT_WEIGHT}" ` +
      `font-family="system-ui, sans-serif">${escapeXml(title)}</text>`
  );

  // Connection dots
  const definitions = getNodeConnectionDefinitions(node);
  const transmitterColor = themeColor('tools.words.sheets.calculator.connections.transmitter');
  const receiverColor = themeColor('tools.words.sheets.calculator.connections.receiver');

  for (const def of definitions) {
    const port = geometry.ports.get(def.id);
    if (!port) continue;

    // Local coordinates (relative to this group)
    const dotX = Math.round((port.x - left) * 100) / 100;
    const dotY = Math.round((port.y - top) * 100) / 100;
    const dotColor = def.type === 'transmitter' ? transmitterColor : receiverColor;

    if (def.subType === 'mapper') {
      // Diamond dot
      const size = DOT_RADIUS * 0.9;
      parts.push(
        `<rect x="${dotX - size}" y="${dotY - size}" width="${size * 2}" height="${size * 2}" ` +
          `fill="${dotColor}" stroke="${DOT_BORDER_COLOR}" stroke-width="${DOT_BORDER_WIDTH}" ` +
          `transform="rotate(45, ${dotX}, ${dotY})"/>`
      );
    } else {
      // Circle dot
      parts.push(
        `<circle cx="${dotX}" cy="${dotY}" r="${DOT_RADIUS}" ` +
          `fill="${dotColor}" stroke="${DOT_BORDER_COLOR}" stroke-width="${DOT_BORDER_WIDTH}"/>`
      );
    }

    // Dot label — use def.label, or fall back to "Mapper" for mapper dots (the live app
    // renders this via a separate <Label> component in the node JSX, not the definition)
    const label =
      def.label ??
      (def.subType === 'mapper' && def.type === 'transmitter'
        ? i18n.t('tools.words.nodes.mapperPort')
        : undefined);
    if (label) {
      const labelOffset = port.relX < 0.5 ? DOT_RADIUS + 4 : -(DOT_RADIUS + 4);
      const textAnchor = port.relX < 0.5 ? 'start' : 'end';
      parts.push(
        `<text x="${dotX + labelOffset}" y="${dotY}" text-anchor="${textAnchor}" ` +
          `dominant-baseline="central" fill="${LABEL_COLOR}" font-size="${LABEL_FONT_SIZE}px" ` +
          `font-weight="600" font-family="system-ui, sans-serif" opacity="0.9">${escapeXml(label.toUpperCase())}</text>`
      );
    }
  }

  parts.push('</g>');

  return parts.join('\n');
}

export function renderDropShadowFilter(id: string): string {
  return [
    `<filter id="${id}" x="-10%" y="-10%" width="120%" height="130%">`,
    `  <feDropShadow dx="0" dy="4" stdDeviation="3" flood-color="rgba(0,0,0,0.5)" flood-opacity="0.5"/>`,
    `</filter>`,
  ].join('\n');
}
