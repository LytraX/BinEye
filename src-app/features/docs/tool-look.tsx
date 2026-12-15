/**
 * How each tool's nodes look in a drawing: the sheet's and the nodes' colours, the header's icons
 * and the ports' shapes, all from the tool's own modules. A drawing says whose nodes it has
 * (`Drawing.tool`).
 */
import type { ReactNode } from 'react';
import { LuComponent, LuHash, LuLink, LuListTree, LuToggleLeft } from 'react-icons/lu';
import type { Tool } from '@shared/domain/tools';
import type { DrawnNode, DrawnPort } from '@shared/docs/drawing';
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import { themeColor } from '@shared/theme/theme';
import type { ExampleKind } from '@features/examples';
import type { PortGlyph, PortSubtype } from '@features/node-canvas/geometry/ports';
import { INPUT_ICONS } from '@/bitsmixer/features/nodes/input-icons';
import { isMonitorKind, MonitorIcon } from '@/bitsmixer/features/nodes/monitor-icon';
import { portGlyph } from '@/bitsmixer/features/nodes/port-glyph';
import { nodeHeaderTextColor } from '@/words/features/calculator/node-types/node-colors';
import { PORT_GLYPHS, type PortCarries } from '@/words/features/calculator/node-types/port-shapes';
import { MONITOR_ICONS } from '@/words/features/calculator/nodes/monitor/monitor-icon';
import { GateIcon, type GateIconKind } from '@/words/features/calculator/nodes/operator/gate-icon';
import { wordsColorToken } from './category-style';

export interface ToolLook {
  sheet: string;
  ground: string;
  wire: string;
  headerText: (node: DrawnNode) => string;
  icon: (node: DrawnNode, className: string) => ReactNode;
  /** The symbol in the body's corner */
  mark: (mark: string) => ReactNode;
  port: (port: DrawnPort) => { glyph?: PortGlyph; stacked?: boolean; subType?: PortSubtype };
  /** The start screen's kind that its examples open as */
  example: ExampleKind;
  openLabel: 'docs.openExample.bitsmixer' | 'docs.openExample.words';
}

const BITSMIXER_ICONS: Readonly<Record<string, typeof LuHash>> = {
  ...INPUT_ICONS,
  chainInput: LuComponent,
  chainOutput: LuComponent,
  tree: LuListTree,
};

const WORDS_ICONS: Readonly<Record<string, typeof LuHash>> = {
  ...MONITOR_ICONS,
  number: LuHash,
  link: LuLink,
  switch: LuToggleLeft,
};

export const TOOL_LOOKS: Record<Tool, ToolLook> = {
  bitsmixer: {
    sheet: themeColor('tools.bitsmixer.sheet.background'),
    ground: themeColor('tools.bitsmixer.nodes.background'),
    wire: themeColor('tools.bitsmixer.nodes.line'),
    headerText: ({ category }) =>
      themeColor(`tools.bitsmixer.nodes.${category === 'monitor' ? 'monitorText' : 'text'}`),
    icon: ({ kind, icon, value, outputs }, className) => {
      if (icon === '') return null;
      if (icon && isMonitorKind(icon)) return <MonitorIcon kind={icon} className={className} />;
      const Own = icon === undefined ? undefined : BITSMIXER_ICONS[icon];
      if (Own) return <Own className={className} aria-hidden />;
      if (kind === 'op') return null;
      if (kind === 'result')
        return (
          <MonitorIcon
            kind={value?.form === 'hex' ? 'monitor.hex' : 'monitor.text'}
            className={className}
          />
        );
      const { type } = outputs[0];
      const Icon =
        INPUT_ICONS[type === 'number' ? 'input.number' : itemOf(type) ? 'input.list' : 'input'];
      return <Icon className={className} aria-hidden />;
    },
    mark: () => null,
    port: ({ type, whole, items }) => portGlyph(type, !!whole, items),
    example: 'bitsmixer',
    openLabel: 'docs.openExample.bitsmixer',
  },
  words: {
    sheet: themeColor('tools.words.sheets.calculator.background'),
    ground: themeColor('tools.words.sheets.calculator.nodes.background'),
    wire: themeColor('tools.words.sheets.calculator.lines.normal'),
    headerText: ({ category }) => nodeHeaderTextColor(wordsColorToken(category) ?? 'number'),
    icon: ({ icon }, className) => {
      const Icon = icon === undefined ? undefined : WORDS_ICONS[icon];
      return Icon ? <Icon className={className} aria-hidden /> : null;
    },
    mark: mark => <GateIcon kind={mark as GateIconKind} size="corner" />,
    port: ({ type }) => ({
      glyph: PORT_GLYPHS[type as PortCarries],
      ...(type === 'mapper' ? { subType: 'mapper' as const } : {}),
    }),
    example: 'calculator',
    openLabel: 'docs.openExample.words',
  },
};
