/**
 * What each port of the calculator carries, and the shape that says it: the circle a number of any
 * width, the diamond one bit, the filled square a Mapper's link. The shapes mean what BitsMixer's
 * do where both have them (a number, a true or false).
 *
 * It comes from the kind, the operation and the port, never from the value that flows: a port
 * that takes any width is a circle while a 1-bit value is on it. A shape tells, it doesn't
 * forbid: which wires are allowed is `isConnectionValid`'s.
 * Spec: docs/en/architecture/sheets/calculator/NODE_KINDS.md, "Port shapes".
 */
import { BitOperation, BitOperations } from '@shared/domain/blocks';
import { OPERATION_FLAGS } from '@shared/format/words';
import type { ConnectionPointDefinition, PortGlyph } from '@features/node-canvas/geometry/ports';
import type { NodeKind } from './models';

export type PortCarries = 'number' | 'bit' | 'mapper';

export const PORT_GLYPHS: Record<PortCarries, PortGlyph> = {
  number: 'circle',
  bit: 'diamond',
  mapper: 'square',
};

/** The operations whose result is always one bit: a yes or a no */
const ONE_BIT_RESULTS: ReadonlySet<BitOperation> = new Set<BitOperation>([
  BitOperations.Parity,
  BitOperations.BitTest,
  BitOperations.Equals,
  BitOperations.NotEquals,
  BitOperations.LessThan,
  BitOperations.LessOrEqual,
  BitOperations.FloatEquals,
  BitOperations.FloatLessThan,
  BitOperations.FloatLessOrEqual,
  BitOperations.FloatUnordered,
]);

const FLAG_PORT_IDS: ReadonlySet<string> = new Set(OPERATION_FLAGS);

/**
 * What a port of a node of `kind` carries (`operation`: an operation node's). The half and full
 * adders' ports, carries included, are numbers: they add bit by bit at any width.
 */
export function portCarries(
  kind: NodeKind | null,
  operation: BitOperation | undefined,
  port: Pick<ConnectionPointDefinition, 'id' | 'dataType'>
): PortCarries {
  if (port.dataType === 'mapper') return 'mapper';
  if (kind === 'switch') return 'bit';
  if (kind === 'operation' && operation !== undefined) {
    if (FLAG_PORT_IDS.has(port.id)) return 'bit';
    if (operation === BitOperations.Mux && port.id === 'select') return 'bit';
    if (port.id === 'output' && ONE_BIT_RESULTS.has(operation)) return 'bit';
  }
  return 'number';
}

/** The ports with their shapes, as the canvas draws them */
export function shapedPorts(
  kind: NodeKind | null,
  operation: BitOperation | undefined,
  ports: readonly ConnectionPointDefinition[]
): ConnectionPointDefinition[] {
  return ports.map(port => ({ ...port, glyph: PORT_GLYPHS[portCarries(kind, operation, port)] }));
}
