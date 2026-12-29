import { useEffect } from 'react';
import { desktop } from './host-storage';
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

/** A second desktop window can stay unfocused. Check the file stamp only while there is
 * something visible to update. The desktop gives each window its own loopback origin. */
export function useShowTooltips() {
  const show = useTooltipSettings(s => s.showTooltips);
  useEffect(() => {
    if (!desktop) return;
    useTooltipSettings.refresh();
    const timer = setInterval(useTooltipSettings.refresh, 120);
    return () => clearInterval(timer);
  }, []);
  return show;
}
