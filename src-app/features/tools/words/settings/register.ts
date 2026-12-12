/**
 * Words' section of the settings screen (features/settings/registry.ts): its title, its icon, and
 * its page, which loads with Words (the main bundle)
 */
import WordsIcon from '@assets/wordsicon.svg?react';
import { registerSettingsSection } from '@features/settings/registry';

registerSettingsSection({
  id: 'words',
  titleKey: 'tools.words.settings.title',
  icon: WordsIcon,
  group: 'tools',
  order: 1,
  load: () => import('./words-settings-section').then(m => m.WordsSettingsSection),
});
