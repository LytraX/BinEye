/**
 * BitsMixer's section of the settings screen (features/settings/registry.ts): its title and icon
 * here, in the main bundle; its page loads on demand, never with the main bundle
 */
import BitsMixerIcon from '@assets/bitsmixericon.svg?react';
import { registerSettingsSection } from '@features/settings/registry';

registerSettingsSection({
  id: 'bitsmixer',
  titleKey: 'tools.bitsmixer.settings.title',
  icon: BitsMixerIcon,
  group: 'tools',
  order: 2,
  load: () => import('./bm-settings-section').then(m => m.BmSettingsSection),
});
