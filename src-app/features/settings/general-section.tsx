/**
 * General: the app-wide settings (how BinEye is updated), then About: the version,
 * where the settings are kept on the web, and the license, the privacy policy and the install
 * notes that already exist (docs/en/app, the Help pages).
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuSlidersHorizontal } from 'react-icons/lu';
import Box from '@mui/joy/Box';
import Typography from '@mui/joy/Typography';
import { markdownLinkRenderer } from '@ui/markdown-links';
import { UpdatesGroup } from '@features/updates';
import { OptionDivider, QuietLine, SectionTitle, SettingGroup } from '@ui/settings-page';
import { isCppBackend, isLinux, isMacOS, isWindows } from '@utils/system';
import { isStoragePersisted } from '@utils/store/persistent-storage';
import pkg from '@root/package.json';
import { PRIVACY_POLICY_URL } from './links';
import { GENERAL_SECTION, registerSettingsSection } from './registry';

/** The install notes of the host the app runs on */
function installNotes(): string {
  if (!isCppBackend) return '/help/pwa-install';
  if (isWindows) return '/help/windows-install';
  if (isMacOS) return '/help/macos-install';
  if (isLinux) return '/help/linux-install';
  return '/help/pwa-install';
}

function StorageLine() {
  const { t } = useTranslation();
  const [persisted, setPersisted] = useState<boolean | null>(null);
  useEffect(() => {
    if (isCppBackend) return;
    let live = true;
    void isStoragePersisted().then(v => live && setPersisted(v));
    return () => {
      live = false;
    };
  }, []);
  if (persisted === null) return null;
  return (
    <QuietLine>{t(persisted ? 'ui.settings.storedHere' : 'ui.settings.mayBeCleared')}</QuietLine>
  );
}

export function GeneralSection() {
  const { t } = useTranslation();
  const link = markdownLinkRenderer.link;
  return (
    <>
      <SectionTitle>{t('ui.settings.general')}</SectionTitle>
      <UpdatesGroup />
      <OptionDivider />
      <div data-settings-about>
        <SettingGroup title={t('ui.settings.about')}>
          <Typography level="title-sm" sx={{ mb: 0.5 }}>
            {pkg.displayName}{' '}
            <Typography level="body-sm" textColor="text.tertiary" fontWeight="md">
              {t('ui.settings.version', { version: pkg.version })}
            </Typography>
          </Typography>
          <StorageLine />
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: '6px 20px', mt: 1.5, fontSize: 'sm' }}>
            {link('/help/whats-new', t('ui.updates.whatsNew'))}
            {link(PRIVACY_POLICY_URL, t('ui.settings.privacy'))}
            {link('/help/license', t('ui.settings.license'))}
            {link(installNotes(), t('ui.settings.installNotes'))}
          </Box>
        </SettingGroup>
      </div>
    </>
  );
}

registerSettingsSection({
  id: GENERAL_SECTION,
  titleKey: 'ui.settings.general',
  icon: LuSlidersHorizontal,
  group: 'app',
  order: 0,
  load: () => Promise.resolve(GeneralSection),
});
