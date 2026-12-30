import { extendTheme } from '@mui/joy/styles';
import {
  COLOUR_KEY,
  themeColor,
  themeColours,
  type ThemeColours,
  type ThemeMode,
} from '@shared/theme/theme';
import { layers } from '@ui/layers';
import { valuePopoverListbox } from '@ui/popover/value-popover-select';

declare module '@mui/joy/styles' {
  interface ColorSystem {
    [COLOUR_KEY]: ThemeColours;
  }
}

const scheme = (mode: ThemeMode) => ({
  [COLOUR_KEY]: themeColours(mode),
  palette: {
    // White there, which would show between the start's ground and the tool's
    ...(mode === 'light' && { background: { body: themeColor('app.toolGround', mode) } }),
    // Joy's own light one can't be read on a pressed button's ground
    primary: { outlinedColor: themeColor('app.accent.control', mode) },
    // And its light grounds of what is chosen or under the pointer are the tools' own ground
    neutral: {
      softBg: themeColor('app.soft.ground', mode),
      softHoverBg: themeColor('app.soft.hover', mode),
      softActiveBg: themeColor('app.soft.active', mode),
      plainHoverBg: themeColor('app.soft.ground', mode),
      plainActiveBg: themeColor('app.soft.hover', mode),
      outlinedHoverBg: themeColor('app.soft.ground', mode),
      outlinedActiveBg: themeColor('app.soft.hover', mode),
    },
  },
});

/** The app's Joy theme; its documentation's static pages are drawn with the same one */
export const appTheme = extendTheme({
  // The app's own colours, as `--joy-colour-…` beside Joy's (docs/en/architecture/COLOURS.md)
  colorSchemes: {
    light: scheme('light'),
    dark: scheme('dark'),
  },
  zIndex: { modal: layers.modal, snackbar: layers.snackbar, tooltip: layers.tooltip },
  components: {
    JoySelect: { defaultProps: { slotProps: { listbox: { modifiers: [valuePopoverListbox] } } } },
  },
});
