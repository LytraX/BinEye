/**
 * The mode that's shown, light or dark, for what can't leave it to a CSS variable: a canvas's
 * drawing and a colour worked out from two others. They take their colours through `drawnColor`
 * and draw again when `useThemeMode` or `onThemeMode` says the mode changed
 * (docs/en/architecture/COLOURS.md, "Drawing on a canvas").
 */
import { useMemo } from 'react';
import { useSnapshot } from '@utils/store/shown-value';
import { themeValue, type ThemeMode } from '@shared/theme/theme';

/** Where Joy writes the mode, on the page's root element */
export const MODE_ATTRIBUTE = 'data-joy-color-scheme';

/** The mode that's shown; dark where there's no page (the documentation's static pages) */
export function themeMode(): ThemeMode {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.getAttribute(MODE_ATTRIBUTE) === 'light' ? 'light' : 'dark';
}

/** A colour's value in the mode that's shown: of a role's CSS colour, or a plain colour as it is */
export function drawnColor(cssColor: string): string {
  return themeValue(cssColor, themeMode());
}

/** A table of colours' values in the mode that's shown: asked for at each drawing, never kept */
export function drawnColors<K extends string>(
  colors: Readonly<Record<K, string>>,
  mode = themeMode()
): Record<K, string> {
  const drawn = {} as Record<K, string>;
  for (const name in colors) drawn[name] = themeValue(colors[name], mode);
  return drawn;
}

const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;

/** Calls `listener` when the mode changes, until the returned function is called */
export function onThemeMode(listener: () => void): () => void {
  listeners.add(listener);
  if (!observer) {
    let shown = themeMode();
    observer = new MutationObserver(() => {
      if (themeMode() === shown) return;
      shown = themeMode();
      for (const changed of [...listeners]) changed();
    });
    observer.observe(document.documentElement, { attributeFilter: [MODE_ATTRIBUTE] });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    observer?.disconnect();
    observer = null;
  };
}

/** The mode that's shown, in a component: it renders again when the mode changes */
export function useThemeMode(): ThemeMode {
  return useSnapshot(onThemeMode, themeMode, () => 'dark');
}

/** `drawnColors` of a table that never changes, in a component: new ones when the mode changes */
export function useDrawnColors<K extends string>(colors: Readonly<Record<K, string>>) {
  const mode = useThemeMode();
  return useMemo(() => drawnColors(colors, mode), [colors, mode]);
}
