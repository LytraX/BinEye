/**
 * The settings screen's sections (docs/en/architecture/SETTINGS.md, "How a tool adds a section"):
 * General is the screen's own; a tool registers its section from its own folder (its
 * `settings/register.ts`, picked up by `features/tools/settings-sections.ts`), with its title, its
 * icon and a loader for its page, so the screen has no list of tools. A tool in a chunk of its own
 * loads its page with its own code, when the section first shows.
 */
import { type ComponentType } from 'react';
import { useSnapshot } from '@utils/store/shown-value';
import { useLocation, useNavigate } from 'react-router';

export interface SettingsSection {
  /** Its URL: `/settings/<id>` */
  id: string;
  /** The i18n key of its title */
  titleKey: string;
  /** Its icon in the list */
  icon: ComponentType;
  /** App (General) or Tools */
  group: 'app' | 'tools';
  /** Its place in its group */
  order: number;
  /** Its page */
  load: () => Promise<ComponentType>;
}

export const SETTINGS_ROUTE = '/settings';
export const GENERAL_SECTION = 'general';

let sections: readonly SettingsSection[] = [];
const listeners = new Set<() => void>();

/** Add a section (the same id again replaces it) */
export function registerSettingsSection(section: SettingsSection): void {
  sections = [...sections.filter(s => s.id !== section.id), section].sort(
    (a, b) =>
      Number(a.group === 'tools') - Number(b.group === 'tools') ||
      a.order - b.order ||
      a.id.localeCompare(b.id)
  );
  listeners.forEach(fn => fn());
}

export function settingsSections(): readonly SettingsSection[] {
  return sections;
}

export function useSettingsSections(): readonly SettingsSection[] {
  return useSnapshot(
    fn => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => sections
  );
}

/** The URL of a section (General's is `/settings`) */
export function settingsPath(section: string = GENERAL_SECTION): string {
  return section === GENERAL_SECTION ? SETTINGS_ROUTE : `${SETTINGS_ROUTE}/${section}`;
}

/** What the settings screen was opened from, in the route's state: Close goes back there */
export interface SettingsLocationState {
  from?: string;
}

/** Opens the settings on a section, from anywhere in the app; Close comes back here */
export function useOpenSettings(): (section?: string) => void {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  return section =>
    void navigate(settingsPath(section), {
      state: { from: pathname } satisfies SettingsLocationState,
    });
}
