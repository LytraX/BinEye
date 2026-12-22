/** domain/wire-paths.ts on BitsMixer's nodes: `sourceOf` finds what an Input holds, for its size */
import * as paths from '@shared/domain/wire-paths';
import type { BmEdge, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { bmDrawing } from './node-drawing';
import type { SizeFacts } from './node-sizes';

export type { GivenEnds } from '@shared/domain/wire-paths';

export const wirePaths = (
  { nodes, edges }: { nodes: readonly BmUiNode[]; edges: readonly BmEdge[] },
  sourceOf: SizeFacts['sourceOf']
) => new paths.WirePaths(nodes, bmDrawing(sourceOf, edges));

export const wiresBehind = (
  sheet: { nodes: readonly BmUiNode[]; edges: readonly BmEdge[] },
  sourceOf: SizeFacts['sourceOf'],
  placed: ReadonlySet<string>,
  whole?: (edge: BmEdge) => boolean
) => paths.wiresBehind(sheet, bmDrawing(sourceOf, sheet.edges), placed, whole);
