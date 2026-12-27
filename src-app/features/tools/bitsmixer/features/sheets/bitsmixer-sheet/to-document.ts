/** What a drop, a paste, the list of operations or *Quick add* adds goes to the user's document */
import i18n from 'i18next';
import type { Point } from '@shared/domain/geometry';
import { showSnack } from '@shared/ui/snack';
import { documents } from '@/bitsmixer/features/document/document';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { flushShownSheet, useSheetStore } from '@/bitsmixer/stores/sheet-store';

const same = (at: Point) => at;

/**
 * Calls `add` at once, or as soon as the start's document is in place: the empty sheet that shows
 * before goes away with all that is on it. `placed` gives where a place of that sheet is on the
 * document's own, the same in the window. While a document couldn't be reopened, nothing is added:
 * the sheet behind that notice goes away too
 */
export function toDocument(
  add: (placed: (at: Point) => Point) => void | Promise<void>
): void | Promise<void> {
  const waits = documents.untilPlaced();
  if (!waits) return isAnswered() ? add(same) : undefined;
  const view = () => (flushShownSheet(), useSheetStore.getState().viewport);
  const from = view();
  return waits.then(() => {
    if (!isAnswered()) return;
    const to = view();
    return add(({ x, y }) => ({
      x: Math.round((x * from.zoom + from.x - to.x) / to.zoom),
      y: Math.round((y * from.zoom + from.y - to.y) / to.zoom),
    }));
  });
}

/** Whether no document waits for the user's answer to why it didn't reopen: else it's said */
function isAnswered(): boolean {
  if (!useDocStore.getState().reopen) return true;
  showSnack(i18n.t('tools.bitsmixer.sheet.notReopened'), { variant: 'warning' });
  return false;
}
