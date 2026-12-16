import { extendTheme } from '@mui/joy/styles';
import { layers } from '@ui/layers';
import { valuePopoverListbox } from '@ui/popover/value-popover-select';

/** The app's Joy theme; its documentation's static pages are drawn with the same one */
export const appTheme = extendTheme({
  zIndex: { modal: layers.modal, snackbar: layers.snackbar, tooltip: layers.tooltip },
  components: {
    JoySelect: { defaultProps: { slotProps: { listbox: { modifiers: [valuePopoverListbox] } } } },
  },
});
