/** Where a node that belongs to a Request goes, clear of what is on the sheet */
import type { Point } from '@shared/domain/geometry';
import { findFreeNear } from '@shared/domain/placement';
import { sheetNodeSize } from '@/bitsmixer/stores/node-size';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

export function freePlaceAt(size: { width: number; height: number }, at: Point): Point {
  const taken = useSheetStore.getState().nodes.map(n => ({ x: n.x, y: n.y, ...sheetNodeSize(n) }));
  return findFreeNear(size, taken, at, { direction: 'down' });
}
