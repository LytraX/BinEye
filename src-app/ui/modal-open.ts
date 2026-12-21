import { useDialogStore } from '@shared/ui/dialog-system/store';

const MODAL = '.MuiModal-root, [aria-modal="true"], [data-start-error]';

/** Whether a dialog or another modal covers the page, so that nothing under it can be used */
export const modalOpen = (): boolean =>
  useDialogStore.getState().open || document.querySelector(MODAL) !== null;
