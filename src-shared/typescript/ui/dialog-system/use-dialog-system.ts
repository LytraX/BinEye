import { useDialogStore } from './store';

export const useDialogSystem = () => {
  const openDialog = useDialogStore(state => state.openDialog);
  const closeDialog = useDialogStore(state => state.closeDialog);
  const isDialogLoading = useDialogStore(state => state.isLoading);
  const setDialogLoading = useDialogStore(state => state.setDialogLoading);

  return {
    openDialog,
    closeDialog,
    isDialogLoading,
    setDialogLoading,
  };
};
