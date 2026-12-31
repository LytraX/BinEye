/** Settings, Secrets, where the host keeps them (secrets-section.tsx, loaded when it first shows) */
import { LuKeyRound } from 'react-icons/lu';
import { registerSettingsSection } from './registry';

if ('bmDeviceSecrets' in window)
  registerSettingsSection({
    id: 'secrets',
    titleKey: 'ui.secrets.title',
    icon: LuKeyRound,
    group: 'app',
    order: 2,
    load: () => import('./secrets-section').then(m => m.SecretsSection),
  });
