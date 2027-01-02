/**
 * BitsMixer's nodes as a layout asks for them (domain/arrange.ts, domain/wire-paths.ts): the sizes
 * and the ports' heights of node-sizes.ts and port-places.ts
 */
import type { NodeDrawing } from '@shared/domain/wire-paths';
import { unnamedNodeTitle } from '@shared/tools/bitsmixer/node-titles';
import { isAfterRequest } from '@shared/tools/bitsmixer/projection/request-press';
import { givenName } from '@shared/tools/bitsmixer/projection/node-names';
import { wiredAt } from '@shared/tools/bitsmixer/param-rows';
import type { BmSheet, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { estimatedSize, type SizeFacts } from './node-sizes';
import { portHeight, VIEWS } from './port-places';
import { hasTwinSockets, portsOf } from './wires';

/** `edges`: of the whole sheet, as a wired option's row is drawn though the others are folded */
export const bmDrawing = (
  sourceOf: SizeFacts['sourceOf'],
  { nodes, edges }: Pick<BmSheet, 'nodes' | 'edges'>
): NodeDrawing<BmUiNode> => ({
  size: node =>
    estimatedSize(node, {
      sourceOf,
      wired: wiredAt(edges, node.id),
      isAfter: isAfterRequest({ nodes, edges }, node),
    }),
  ports: portsOf,
  portHeight: (node, height) => portHeight(node, height, wiredAt(edges, node.id)),
  title: node =>
    givenName(node) ??
    unnamedNodeTitle(node, 'source' in node && node.source ? sourceOf?.(node.source) : undefined),
  isView: node => VIEWS.has(node.kind),
  hasTwins: node => hasTwinSockets(node.kind),
  angles: node => (node.kind === 'reroute' ? node : null),
});
