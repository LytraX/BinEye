/** Takes the window to a page for an agent's server, whose questions come outside of React */
import { useEffect } from 'react';
import { useLocation, useNavigate, type NavigateFunction } from 'react-router';
import { settingsPath, type SettingsLocationState } from '@features/settings/registry';

let navigate: NavigateFunction | null = null;
let shown = '';

/** Null where the app shows no pages, as in the tests of the stores alone */
export const pageNavigation = (): NavigateFunction | null => navigate;

/** Takes the window to a page, where it isn't there already */
export function goToPage(path: string): void {
  if (shown !== path) void navigate?.(path);
}

/** Settings on a section, from what is drawn without the pages; Close comes back here */
export function goToSettings(section: string): void {
  const state: SettingsLocationState = { from: shown };
  void navigate?.(settingsPath(section), { state });
}

export function AgentNavigation() {
  const own = useNavigate();
  const { pathname } = useLocation();
  useEffect(() => {
    navigate = own;
    shown = pathname;
  });
  return null;
}
