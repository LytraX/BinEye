import { useEffect, useLayoutEffect, type ReactNode } from 'react';
import { CssVarsProvider, useColorScheme } from '@mui/joy/styles';
import {
  APPEARANCE_KEY,
  appearance,
  startAppearance,
  useAppearance,
} from '@utils/store/appearance';
import { isVSCode } from '@utils/system';
import { appTheme } from './app-theme';
import { MODE_ATTRIBUTE, useThemeMode } from './theme-mode';

/** Before the first render. VS Code's page has no `first-paint.js`: the mode is written here */
export function startColours() {
  startAppearance();
  if (isVSCode) document.documentElement.setAttribute(MODE_ATTRIBUTE, appearance());
}

/** Tells the theme what is chosen, and what is shown to those the theme doesn't reach */
function Mode() {
  const { setMode } = useColorScheme();
  const chosen = useAppearance();
  const shown = useThemeMode();
  useLayoutEffect(() => setMode(chosen), [setMode, chosen]);
  useEffect(() => {
    // The installed app's title bar: without it, the manifest's dark one
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('media', shown === 'light' ? 'all' : 'not all');
    // The desktop's window, and the sidebars' windows until their pages paint
    window.showAppearance?.(chosen, shown).catch(() => undefined);
  }, [chosen, shown]);
  return null;
}

/** The app's theme in the mode that's chosen: *Appearance*, or VS Code's own theme */
export function AppColours({ children }: { children: ReactNode }) {
  return (
    <CssVarsProvider
      theme={appTheme}
      modeStorageKey={APPEARANCE_KEY}
      // Another tab's change comes through `useAppearance`
      storageWindow={null}
      disableTransitionOnChange
    >
      <Mode />
      {children}
    </CssVarsProvider>
  );
}
