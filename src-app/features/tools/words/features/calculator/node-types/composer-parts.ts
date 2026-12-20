/**
 * The value rule every composer shares (docs/en/architecture/sheets/calculator/nodes/COMPOSER.md,
 * "Common to all composers"): equal-width parts, the first input the least significant.
 */
import type { BitIntResolution } from '@shared/domain/blocks';
import type {
  ConnectionPointDefinition,
  PortDescription,
} from '@features/node-canvas/geometry/ports';
import type { ComputedValue, PortValues } from '../hooks/use-node-values';
import type { NodeInputs } from './model-types';

/** A composer's output: one transmitter on the right edge at mid-height */
export const COMPOSER_OUTPUT_PORT: ConnectionPointDefinition = {
  id: 'output',
  type: 'transmitter',
  x: 1,
  y: 0.5,
  dataType: 'number',
};

/**
 * The composed value of `ports` (least significant part first), each part `partBits` wide:
 * - an unconnected input is 0;
 * - an input that is connected but has no value gives no value;
 * - an input wider than its part gives no value (`composerInvalidInputs` marks it red);
 * - a narrower input is zero-extended;
 * - with no input connected there is no value.
 *
 * The result is unsigned, `partBits × ports.length` bits (a supported resolution).
 */
export function composeParts(
  inputs: NodeInputs,
  ports: readonly string[],
  partBits: number
): ComputedValue {
  let value = 0n;
  let connected = false;

  for (const [index, port] of ports.entries()) {
    if (!inputs.source(port)) continue;
    connected = true;
    const part = inputs.value(port);
    if (part === null || part.bits > partBits) return null;
    value |= part.value << BigInt(index * partBits);
  }

  return connected
    ? { value, bits: (partBits * ports.length) as BitIntResolution, signed: false }
    : null;
}

/** The inputs among `ports` whose value is wider than their part (red; the composer has no value) */
export function composerInvalidInputs(
  inputs: PortValues | undefined,
  ports: readonly string[],
  partBits: number
): string[] {
  return ports.filter(port => {
    const bits = inputs?.get(port)?.bits;
    return bits !== undefined && bits > partBits;
  });
}

/** Why one of them is invalid: a value wider than its part */
export function composerInvalidReason(
  inputs: PortValues | undefined,
  port: string,
  partBits: number
): PortDescription | undefined {
  const bits = inputs?.get(port)?.bits;
  return bits === undefined
    ? undefined
    : { key: 'tools.words.nodes.invalid.tooWide', values: { needed: partBits, bits } };
}
