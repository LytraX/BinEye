/** The Mac app's menu item *Settings…*: what the sidebar's gear does */
import { useLocation } from 'react-router';
import { useMenuCommand } from '@ui/app-menu';
import { SETTINGS_ROUTE, useOpenSettings } from './registry';

export function SettingsMenu() {
  const openSettings = useOpenSettings();
  const { pathname } = useLocation();
  useMenuCommand('settings', () => {
    // Else Close would go back to the settings
    if (`${pathname}/`.startsWith(`${SETTINGS_ROUTE}/`)) return;
    openSettings();
  });
  return null;
}
