/**
 * What Expand asks of the page's sheet rules (collapse.ts `ExpandEnv`): the types of ports, the
 * chips wires run, and the nodes it makes. The page's action and the tests share it.
 */
import { inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import type { InlineDataDoc } from '@shared/format/bitsmixer/schema';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import type { ExpandEnv } from './collapse';
import { converterDefaults } from './converters';
import { converterOf, outputTypeOf, portsOf } from './ports';
import { newNodeOf } from './sheet-store';
import { findFreeNear } from '@features/node-canvas/placement/placement';
import { estimatedSize } from '@/bitsmixer/features/sheets/bitsmixer-sheet/placement';
import { INPUT_DEFAULT_SIZE } from './node-sizes';

/** A node's size for placing: an Input or List input as wide as it's drawn (its own or the default) */
function sizeOf(node: BmUiNode): { width: number; height: number } {
  const size = estimatedSize(node);
  if (node.kind !== 'input' && node.kind !== 'input.list') return size;
  return { ...size, width: node.width ?? INPUT_DEFAULT_SIZE.width };
}

export function expandEnvOf(
  newId: ExpandEnv['newId'],
  newSource: ExpandEnv['newSource']
): ExpandEnv {
  return {
    newId,
    newSource,
    nodeTitle,
    outputTypeOf,
    portTypeOf: (node, port) =>
      portsOf(node).find(p => p.id === port && p.direction === 'in')?.type,
    converterOf: (sheet, edge) => {
      const c = converterOf(sheet, edge);
      return c ? { op: c.op, params: c.params } : null;
    },
    converterDefaults,
    conversionNode: (id, c, at) =>
      newNodeOf(
        { kind: 'op', op: c.op, params: { ...c.params } },
        { id, at, nodes: [] }
      ) as BmUiNode,
    placer: among => {
      // The rectangles once; each placed node joins them
      const rects = among.map(n => ({ x: n.x, y: n.y, ...sizeOf(n) }));
      return {
        place: node => {
          const size = sizeOf(node);
          const at = findFreeNear(size, rects, { x: node.x, y: node.y });
          rects.push({ ...at, ...size });
          return at;
        },
      };
    },
    encodes: (text, encoding) =>
      inlineBytes({
        id: 'x',
        kind: 'data',
        kindVersion: 1,
        mode: 'inline',
        form: 'text',
        value: text,
        encoding,
      } as InlineDataDoc) !== null,
  };
}
