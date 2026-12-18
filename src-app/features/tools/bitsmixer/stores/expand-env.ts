/**
 * What Expand asks of the page's sheet rules (collapse.ts `ExpandEnv`): the types of ports, the
 * chips wires run, and the nodes it makes. The page's action and the tests share it.
 */
import { inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import type { InlineDataDoc } from '@shared/format/bitsmixer/schema';
import type { BmUiNode, ConverterOp } from '@shared/tools/bitsmixer/projection/sheet';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { isDefaultInputTitle, nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import type { ExpandEnv } from '@shared/tools/bitsmixer/edit/collapse';
import { knownTypeOf, portTypeOf } from '@shared/tools/bitsmixer/edit/collapse-env';
import {
  activeConverter,
  converterDefaults,
  withReadConverter,
} from '@shared/tools/bitsmixer/edit/converters';
import { converterOf } from '@shared/tools/bitsmixer/edit/wires';
import { newSheetNode } from './sheet-store';
import { findFreeNear } from '@shared/domain/placement';
import { estimatedSize, INPUT_DEFAULT_SIZE } from '@shared/tools/bitsmixer/edit/node-sizes';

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
    isDefaultName: isDefaultInputTitle,
    outputTypeOf: knownTypeOf,
    portTypeOf,
    converterOf: (sheet, edge) => {
      const raw = edge.converter?.raw;
      const read = raw && withReadConverter(edge, raw);
      const op = read ? (raw.op as ConverterOp) : null;
      const c = op && read ? activeConverter(read, op) : converterOf(sheet, edge);
      if (!c) return null;
      const opVersion = c.opVersion ?? specOf(c.op)?.version ?? 1;
      return { op: c.op, opVersion, params: c.params, newer: c.newer };
    },
    conversion: (op, params) => ({ op, opVersion: specOf(op)?.version ?? 1, params, newer: false }),
    converterDefaults,
    conversionNode: (id, c, at) =>
      newSheetNode(
        {
          kind: 'op',
          op: c.op,
          params: { ...c.params },
          ...(c.newer ? { opVersion: c.opVersion } : {}),
        },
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
