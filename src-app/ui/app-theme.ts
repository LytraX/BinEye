import { extendTheme } from '@mui/joy/styles';
import { COLOUR_KEY, themeColours, type ThemeColours } from '@shared/theme/theme';
import { layers } from '@ui/layers';
import { valuePopoverListbox } from '@ui/popover/value-popover-select';

declare module '@mui/joy/styles' {
  interface ColorSystem {
    [COLOUR_KEY]: ThemeColours;
  }
}

/** The app's Joy theme; its documentation's static pages are drawn with the same one */
export const appTheme = extendTheme({
  // The app's own colours, as `--joy-colour-…` beside Joy's (docs/en/architecture/COLOURS.md)
  colorSchemes: {
    light: { [COLOUR_KEY]: themeColours('light') },
    dark: { [COLOUR_KEY]: themeColours('dark') },
  },
  zIndex: { modal: layers.modal, snackbar: layers.snackbar, tooltip: layers.tooltip },
  components: {
    JoySelect: { defaultProps: { slotProps: { listbox: { modifiers: [valuePopoverListbox] } } } },
  },
});
