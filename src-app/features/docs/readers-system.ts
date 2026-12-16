/** The reader's own system, where a page lists them all */
import { installAddress, type DocLanguage, type InstallPage } from '@shared/docs/address';
import type { DocPage } from '@shared/docs/page';
import { detectPlatform } from '@utils/system';
import { OsPlatforms } from '@utils/types';

const INSTALL_OF: Partial<Record<string, InstallPage>> = {
  [OsPlatforms.Windows]: 'windows',
  [OsPlatforms.MacOS]: 'macos',
  [OsPlatforms.Linux]: 'linux',
  // A phone or a tablet has the app in its browser
  [OsPlatforms.Android]: 'pwa',
  [OsPlatforms.iOS]: 'pwa',
};

/** The address of the install note for the reader's system, where it's known */
export function ownInstallAddress(language: DocLanguage): string | null {
  const own = INSTALL_OF[detectPlatform().os];
  return own ? installAddress(language, own) : null;
}

/** Whether a page's lists have the reader's own system first */
export const listsSystems = ({ kind, section }: Pick<DocPage, 'kind' | 'section'>) =>
  kind === 'home' || (kind === 'section' && section === 'install');
