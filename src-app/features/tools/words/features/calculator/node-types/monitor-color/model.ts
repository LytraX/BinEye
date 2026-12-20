import { BitInt } from '@shared/tools/words/bitint';
import { RGBAColor } from '@shared/domain/colors';
import { CalculatorNode, CalculatorNodeMonitorTypes } from '@shared/tools/words/domain/nodes';
import { rgbToHexa } from '@utils/color/convert';
import { compactNumberText } from '@ui/controls/compact-number/shared/compact-number';
import type { ComputedValue } from '../../hooks/use-node-values';
import type { NodeKindModel } from '../model-types';
import { createMonitor, monitorEmptyState, monitorPorts } from '../monitor-number/model';

/** A Color monitor (it may carry the Number monitor's formats and sign, unused) */
export type ColorMonitorNode = Extract<
  CalculatorNode,
  { monitorType: typeof CalculatorNodeMonitorTypes.Color }
> & { converters?: string[]; signed?: boolean };

/** The color a Color monitor shows: the input's first 32-bit color; `null` for its empty state */
export function colorMonitorColor(value: ComputedValue): RGBAColor | null {
  if (monitorEmptyState('monitor.color', value) || !value) return null;
  return new BitInt(value.value, value.bits).getColor32RGBA(0);
}

/** The R, G, B and A values a Color monitor shows (8-bit unsigned decimals), as labelled lines */
function colorChannelLines(color: RGBAColor): string[] {
  const channel = (n: number) =>
    compactNumberText({ type: 'integer', base: 10, intValue: BigInt(n), bits: 8, signed: false });
  return [
    `R: ${channel(color.r)}`,
    `G: ${channel(color.g)}`,
    `B: ${channel(color.b)}`,
    `A: ${channel(color.a)}`,
  ];
}

/** "Copy all values" of a Color monitor: the color as hex, then R, G, B, A; `null` without one */
export function colorMonitorCopyText(_node: ColorMonitorNode, value: ComputedValue): string | null {
  const color = colorMonitorColor(value);
  if (!color) return null;
  return [rgbToHexa(color.r, color.g, color.b, color.a), ...colorChannelLines(color)].join('\n');
}

export const colorMonitorModel: NodeKindModel<'monitor.color', ColorMonitorNode, void> = {
  kind: 'monitor.color',

  create(at) {
    return createMonitor(at, CalculatorNodeMonitorTypes.Color);
  },

  ports: monitorPorts,

  compute() {
    // Monitors only receive
    return [];
  },

  value(_node, ports) {
    return ports?.get('input') ?? null;
  },
};
