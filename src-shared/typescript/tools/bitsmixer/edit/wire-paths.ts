/** domain/wire-paths.ts on BitsMixer's nodes: `sourceOf` finds what an Input holds, for its size */
import * as paths from '@shared/domain/wire-paths';
import type { BmEdge, BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { bmDrawing } from './node-drawing';
import type { SizeFacts } from './node-sizes';

export type { GivenEnds } from '@shared/domain/wire-paths';

export const wirePaths = (
  sheet: Pick<BmSheet, 'nodes' | 'edges'>,
  sourceOf: SizeFacts['sourceOf']
) => new paths.WirePaths(sheet.nodes, bmDrawing(sourceOf, sheet));

export const wiresBehind = (
  sheet: Pick<BmSheet, 'nodes' | 'edges'>,
  sourceOf: SizeFacts['sourceOf'],
  placed: ReadonlySet<string>,
  whole?: (edge: BmEdge) => boolean
) => paths.wiresBehind(sheet, bmDrawing(sourceOf, sheet), placed, whole);
