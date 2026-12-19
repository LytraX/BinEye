/** domain/arrange.ts on BitsMixer's nodes: `sourceOf` finds what an Input holds, for its size */
import type { GivenEnds } from '@shared/domain/wire-paths';
import * as layout from '@shared/domain/arrange';
import type { BmEdge, BmSheet, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { bmDrawing } from './node-drawing';
import type { SizeFacts } from './node-sizes';

export { ARRANGE_GAP } from '@shared/domain/arrange';

type SourceOf = SizeFacts['sourceOf'];
type Sheet = Pick<BmSheet, 'nodes' | 'edges'>;

export const rectOf = (node: BmUiNode, sourceOf: SourceOf) =>
  layout.rectOf(node, bmDrawing(sourceOf));

export const arrangedPlaces = (sheet: Sheet, sourceOf: SourceOf) =>
  layout.arrangedPlaces(sheet, bmDrawing(sourceOf));

export const arrangedAmong = (sheet: Sheet, ids: readonly string[], sourceOf: SourceOf) =>
  layout.arrangedAmong(sheet, ids, bmDrawing(sourceOf));

export const placeNear = (
  node: BmUiNode,
  others: readonly BmUiNode[],
  edges: BmSheet['edges'],
  sourceOf: SourceOf,
  given?: (edge: BmEdge) => GivenEnds | null
) => layout.placeNear(node, others, edges, bmDrawing(sourceOf), given);
