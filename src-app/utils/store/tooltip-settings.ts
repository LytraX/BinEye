import { useLayoutEffect } from 'react';
import { createSettingsStore, settingsHost } from './settings';

export const useTooltipSettings = createSettingsStore(
  {
    key: 'tooltip-settings',
    version: 1,
    defaults: () => ({ showTooltips: true }),
    vscode: { showTooltips: { path: ['showTooltips'] } },
  },
  settingsHost,
  update => ({
    setShowTooltips: (showTooltips: boolean) => {
      update(() => ({ showTooltips }));
      useTooltipSettings.flush();
    },
  })
);

/** *Show tooltips* as it is now */
export const tooltipsShown = () => useTooltipSettings.getState().showTooltips;

/**
 * *Show tooltips*, for what shows one. A desktop window takes in another's settings when it gets the
 * focus, and a window without the focus shows hints too: so also as a hint opens, before it's drawn.
 */
export function useShowTooltips() {
  const show = useTooltipSettings(s => s.showTooltips);
  useLayoutEffect(() => useTooltipSettings.refresh(), []);
  return show;
}
