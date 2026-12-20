import { LED_COLORS, LedColor } from '@shared/format/words';
import { CalculatorNode, CalculatorNodeMonitorTypes } from '@shared/tools/words/domain/nodes';
import { compactNumberText } from '@ui/controls/compact-number/shared/compact-number';
import type { ComputedValue } from '../../hooks/use-node-values';
import type { NodeKindModel } from '../model-types';
import { createMonitor, monitorPorts } from '../monitor-number/model';

/**
 * An LED monitor: a light that is lit when its input is non-zero (MONITOR.md, "LED Monitor"). It
 * may carry the Number monitor's formats and sign (documents keep them), unused.
 */
export type LedMonitorNode = Extract<
  CalculatorNode,
  { monitorType: typeof CalculatorNodeMonitorTypes.Led }
> & { converters?: string[]; signed?: boolean };

/** A new LED is green: `create` writes no colour */
export const LED_DEFAULT_COLOR: LedColor = 'green';

/** The light's colours, in the picker's order */
export const LED_COLOR_CHOICES: readonly LedColor[] = LED_COLORS;

/** An LED's colour: its own, or green when it has none (or one this version doesn't know) */
export function ledColorOf(node: { ledColor?: string }): LedColor {
  const color = node.ledColor;
  return color !== undefined && (LED_COLORS as readonly string[]).includes(color)
    ? (color as LedColor)
    : LED_DEFAULT_COLOR;
}

/** Whether the light is lit: a value that is non-zero at its width. No value is unlit */
export function isLedLit(value: ComputedValue): boolean {
  if (!value) return false;
  const mask = (1n << BigInt(value.bits)) - 1n;
  return (value.value & mask) !== 0n;
}

/**
 * The chip under the light: the width and the decimal value, read by the value's own sign
 * (`8 BIT`, `-1`); `null` without a value (the body shows `?`)
 */
export function ledChip(value: ComputedValue): { bits: string; value: string } | null {
  if (!value) return null;
  return {
    // The width label as the compact number views write it (`compactNumberLabels`)
    bits: `${value.bits} BIT`,
    value: compactNumberText({
      type: 'integer',
      base: 10,
      intValue: value.value,
      bits: value.bits,
      signed: value.signed,
    }),
  };
}

/** "Copy all values" of an LED: `Value: <v>`, the chip's value; `null` without a value */
export function ledMonitorCopyText(_node: LedMonitorNode, value: ComputedValue): string | null {
  const chip = ledChip(value);
  return chip ? `Value: ${chip.value}` : null;
}

export const ledMonitorModel: NodeKindModel<'monitor.led', LedMonitorNode, void> = {
  kind: 'monitor.led',

  create(at) {
    return createMonitor(at, CalculatorNodeMonitorTypes.Led);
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
