/**
 * Each kind's colour and the size of a new node of it, apart from its component: the sidebar's
 * entries (palette.ts) and the documentation read them without React.
 */
import { JUNCTION_SIZE } from '@shared/format/common/junction';
import type { NodeKind } from '@shared/tools/words/node-types/models';
import type { NodeColorToken } from '@shared/tools/words/node-types/node-colors';

export interface KindLook {
  /** The kind's colour: node, sidebar and minimap */
  colorToken: NodeColorToken;
  /** Approximate rendered size (header included) of a new node: its placement */
  minSize: { width: number; height: number };
}

export const KIND_LOOKS = {
  number: { colorToken: 'number', minSize: { width: 200, height: 149 } },
  operation: { colorToken: 'math', minSize: { width: 360, height: 146 } },
  'mapper.bits': { colorToken: 'mapper', minSize: { width: 360, height: 158 } },
  'mapper.color32': { colorToken: 'mapper', minSize: { width: 384, height: 375 } },
  'selector.integer-words': { colorToken: 'selector', minSize: { width: 280, height: 84 } },
  'selector.color-rgba': { colorToken: 'selector', minSize: { width: 200, height: 249 } },
  'selector.bit-range': { colorToken: 'selector', minSize: { width: 280, height: 176 } },
  'composer.integer-words': { colorToken: 'composer', minSize: { width: 300, height: 141 } },
  'composer.color-rgba': { colorToken: 'composer', minSize: { width: 210, height: 283 } },
  'converter.endianness': { colorToken: 'converter', minSize: { width: 240, height: 84 } },
  'monitor.number': { colorToken: 'monitor', minSize: { width: 202, height: 108 } },
  'monitor.color': { colorToken: 'monitor', minSize: { width: 202, height: 108 } },
  'monitor.bits': { colorToken: 'monitor', minSize: { width: 202, height: 108 } },
  'monitor.led': { colorToken: 'monitor', minSize: { width: 202, height: 156 } },
  switch: { colorToken: 'number', minSize: { width: 200, height: 86 } },
  reroute: { colorToken: 'reroute', minSize: { width: JUNCTION_SIZE, height: JUNCTION_SIZE } },
} as const satisfies Record<NodeKind, KindLook>;
