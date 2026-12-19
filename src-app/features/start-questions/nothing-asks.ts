/**
 * When a question of the app's own may show: the start is drawn and nothing else asks or tells
 * something, no dialog, no other modal, no file that couldn't be opened
 */
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { startDone, useStartStore } from '@ui/start-loader/start-status';

/** How often a waiting question looks whether the way is free */
const LOOK_EVERY = 400;

const IN_THE_WAY = '.MuiModal-root, [aria-modal="true"], [data-start-error]';

function nothingAsks(): boolean {
  const { marks, tool, failure } = useStartStore.getState();
  return (
    startDone(marks, tool) &&
    !failure &&
    !useDialogStore.getState().open &&
    !document.querySelector(IN_THE_WAY)
  );
}

/** Free twice in a row: a dialog the start is about to open comes first. `over` ends the wait */
export async function untilNothingAsks(over: () => boolean): Promise<void> {
  for (let free = 0; free < 2 && !over(); ) {
    await new Promise(resolve => setTimeout(resolve, LOOK_EVERY));
    free = nothingAsks() ? free + 1 : 0;
  }
}
