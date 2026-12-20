/**
 * BitsMixer's nodes as a layout asks for them (domain/arrange.ts, domain/wire-paths.ts): the sizes
 * and the ports' heights of node-sizes.ts and port-places.ts
 */
import type { NodeDrawing } from '@shared/domain/wire-paths';
import { unnamedNodeTitle } from '@shared/tools/bitsmixer/node-titles';
import { givenName } from '@shared/tools/bitsmixer/projection/node-names';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { estimatedSize, type SizeFacts } from './node-sizes';
import { portHeight, VIEWS } from './port-places';
import { hasTwinSockets, portsOf } from './wires';

export const bmDrawing = (sourceOf: SizeFacts['sourceOf']): NodeDrawing<BmUiNode> => ({
  size: node => estimatedSize(node, { sourceOf }),
  ports: portsOf,
  portHeight,
  title: node =>
    givenName(node) ??
    unnamedNodeTitle(node, 'source' in node && node.source ? sourceOf?.(node.source) : undefined),
  isView: node => VIEWS.has(node.kind),
  hasTwins: node => hasTwinSockets(node.kind),
  angles: node => (node.kind === 'reroute' ? node : null),
});
