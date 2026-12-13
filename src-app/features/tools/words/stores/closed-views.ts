/**
 * How the closed sheets of this document were last seen: a calculator's pan and zoom, a number
 * sheet's focus, scroll and flags. An undo that brings a sheet back shows it as it was. Not stored.
 */
import type { SheetViewV2 } from '@shared/format/session';
import type { CalculatorSheetV2 } from '@shared/format/words';
import type { SheetId } from '@shared/tools/words/domain/sheet';
import { useDocumentStore } from './document-store';
import { useViewStateStore } from './view-state-store';

type Viewport = Pick<CalculatorSheetV2, 'zoom' | 'pan'>;

const viewports = new Map<SheetId, Viewport>();
const sheetViews = new Map<SheetId, SheetViewV2>();

/** Keep how the sheet is seen now, before it goes */
export function keepClosedView(id: SheetId): void {
  const sheet = useDocumentStore.getState().sheets[id];
  if (sheet?.type === 'calculator') viewports.set(id, { zoom: sheet.zoom, pan: sheet.pan });
  const view = useViewStateStore.getState().sheets[id];
  if (view) sheetViews.set(id, view);
}

export function closedViewport(id: SheetId): Viewport | undefined {
  return viewports.get(id);
}

export function closedSheetView(id: SheetId): SheetViewV2 | undefined {
  return sheetViews.get(id);
}

export function forgetClosedViews(): void {
  viewports.clear();
  sheetViews.clear();
}
