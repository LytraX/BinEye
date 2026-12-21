import { goTo } from '@/bitsmixer/stores/open-chain';
import { sheetFit } from '@/bitsmixer/stores/sheet-fit';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';

/** Shows a sheet of the document, any open chain left, with these of its nodes selected and in view */
export function showOnSheet(sheet: string, nodes: readonly string[]): void {
  goTo(0);
  useSheetsStore.getState().select(sheet);
  nodes.forEach((id, i) => {
    useSheetStore.getState().bringToFront(id);
    useSheetStore.getState().select(id, i > 0);
  });
  if (nodes.length) sheetFit.showNodes(nodes);
}
