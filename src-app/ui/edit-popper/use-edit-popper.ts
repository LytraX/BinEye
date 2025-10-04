import { useEditPopperStore } from './edit-popper-store';

export function useEditPopper() {
  const openEditPopper = useEditPopperStore(state => state.openPopper);
  const closeEditPopper = useEditPopperStore(state => state.closePopper);

  return { openEditPopper, closeEditPopper };
}
