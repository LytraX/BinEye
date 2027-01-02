import { create } from 'zustand';
import { DialogStore } from './types';

export const useDialogStore = create<DialogStore>(set => ({
  open: false,
  title: '',
  content: '',
  icon: undefined,
  isLoading: false,
  showCancel: undefined,
  onConfirm: undefined,
  onCancel: undefined,
  onClose: undefined,
  confirmText: undefined,
  cancelText: undefined,
  confirmButtonProps: undefined,
  cancelButtonProps: undefined,
  actions: undefined,

  openDialog: config =>
    set({
      icon: undefined,
      showCancel: undefined,
      onConfirm: undefined,
      onCancel: undefined,
      onClose: undefined,
      confirmText: undefined,
      cancelText: undefined,
      confirmButtonProps: undefined,
      cancelButtonProps: undefined,
      actions: undefined,
      aside: undefined,
      cancelWhileLoading: undefined,
      window: undefined,
      ...config,
      open: true,
      isLoading: false,
    }),

  closeDialog: () =>
    set({
      open: false,
      title: '',
      content: '',
      icon: undefined,
      showCancel: undefined,
      onConfirm: undefined,
      onCancel: undefined,
      onClose: undefined,
      confirmText: undefined,
      cancelText: undefined,
      confirmButtonProps: undefined,
      cancelButtonProps: undefined,
      actions: undefined,
      aside: undefined,
      cancelWhileLoading: undefined,
      window: undefined,
      isLoading: false,
    }),

  setDialogLoading: loading => set({ isLoading: loading }),
}));

/** The main button's press: its own, or Enter's in a field of the dialog */
export async function confirmDialog(): Promise<void> {
  const { onConfirm, isLoading, confirmButtonProps, setDialogLoading } = useDialogStore.getState();
  if (!onConfirm || isLoading || confirmButtonProps?.disabled) return;

  const result = onConfirm();

  if (result instanceof Promise) {
    setDialogLoading(true);
    try {
      await result;
    } finally {
      setDialogLoading(false);
    }
  }
}
