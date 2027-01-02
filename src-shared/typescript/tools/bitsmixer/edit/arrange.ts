/** domain/arrange.ts on BitsMixer's nodes: `sourceOf` finds what an Input holds, for its size */
import type { SheetFrame } from '@shared/format/common/frames';
import type { GivenEnds } from '@shared/domain/wire-paths';
import * as layout from '@shared/domain/arrange';
import type { BmEdge, BmSheet, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { bmDrawing } from './node-drawing';
import type { SizeFacts } from './node-sizes';

export { ARRANGE_GAP } from '@shared/domain/arrange';

type SourceOf = SizeFacts['sourceOf'];
type Sheet = Pick<BmSheet, 'nodes' | 'edges'> & { frames?: readonly SheetFrame[] };

export const arrangedPlaces = (sheet: Sheet, sourceOf: SourceOf) =>
  layout.arrangedPlaces(sheet, bmDrawing(sourceOf, sheet));

export const arrangedAmong = (sheet: Sheet, ids: readonly string[], sourceOf: SourceOf) =>
  layout.arrangedAmong(sheet, ids, bmDrawing(sourceOf, sheet));

export const placeNear = (
  node: BmUiNode,
  others: readonly BmUiNode[],
  edges: BmSheet['edges'],
  sourceOf: SourceOf,
  given?: (edge: BmEdge) => GivenEnds | null
) => {
  const drawing = bmDrawing(sourceOf, { nodes: [...others, node], edges });
  return layout.placeNear(node, others, edges, drawing, given);
};
