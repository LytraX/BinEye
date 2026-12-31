/**
 * General: the app-wide settings (how BinEye is updated; on the desktop, the recent
 * documents, and an AppImage's place in the applications menu), then About: the version, where the
 * settings are kept on the web, the license line, and the links: the documentation, what's new, the
 * privacy policy, the license, the source code, the third-party notices and the install notes. The
 * source code link is on every host, the web app's included: the AGPL asks that people who use BinEye over
 * a network can find it.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuSlidersHorizontal } from 'react-icons/lu';
import Box from '@mui/joy/Box';
import Typography from '@mui/joy/Typography';
import { markdownLinkRenderer } from '@ui/markdown-links';
import { RecentGroup } from '@features/recent/recent-setting';
import { useShowTooltips, useTooltipSettings } from '@utils/store/tooltip-settings';
import { APPEARANCES, setAppearance, useAppearance } from '@utils/store/appearance';
import { SettingChoice, SettingRow, SettingSwitch } from '@ui/settings-page';
import { UpdatesGroup } from '@features/updates';
import { OptionDivider, QuietLine, SectionTitle, SettingGroup } from '@ui/settings-page';
import { isCppBackend, isLinux, isMacOS, isWindows } from '@utils/system';
import { isStoragePersisted } from '@utils/store/persistent-storage';
import pkg from '@root/package.json';
import { docAddress } from '@shared/docs/address';
import { PRIVACY_POLICY_URL, SOURCE_CODE_URL } from './links';
import { MenuEntryRow } from './menu-entry-row';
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
  const showTooltips = useShowTooltips();
  const { setShowTooltips } = useTooltipSettings.getState();
  const label = t('ui.settings.showTooltips');
  const appearance = useAppearance();
  return (
    <>
      <SectionTitle>{t('ui.settings.general')}</SectionTitle>
      <UpdatesGroup />
      <OptionDivider />
      <SettingRow
        id="appearance"
        label={t('ui.settings.appearance')}
        control={
          <SettingChoice
            label={t('ui.settings.appearance')}
            value={appearance}
            options={APPEARANCES.map(value => ({
              value,
              text: t(`ui.settings.appearances.${value}`),
            }))}
            onChange={setAppearance}
          />
        }
      />
      <OptionDivider />
      <SettingRow
        id="showTooltips"
        label={label}
        hint={t('ui.settings.showTooltipsHint')}
        control={<SettingSwitch checked={showTooltips} label={label} onChange={setShowTooltips} />}
      />
      <OptionDivider />
      {isCppBackend && (
        <>
          <RecentGroup />
          <OptionDivider />
          <MenuEntryRow />
        </>
      )}
      <div data-settings-about>
        <SettingGroup title={t('ui.settings.about')}>
          <Typography level="title-sm" sx={{ mb: 0.5 }}>
            {pkg.displayName}{' '}
            <Typography level="body-sm" textColor="text.tertiary" fontWeight="md">
              {t('ui.settings.version', { version: pkg.version })}
            </Typography>
          </Typography>
          <StorageLine />
          <Box sx={{ mt: 1.5 }}>
            <QuietLine>{t('ui.settings.freeSoftware')}</QuietLine>
          </Box>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: '6px 20px', mt: 1, fontSize: 'sm' }}>
            {link(docAddress('en'), t('ui.help.open'))}
            {link('/help/whats-new', t('ui.updates.whatsNew'))}
            {link(PRIVACY_POLICY_URL, t('ui.settings.privacy'))}
            {link('/help/license', t('ui.settings.license'))}
            {link(SOURCE_CODE_URL, t('ui.settings.sourceCode'))}
            {link('/help/third-party', t('ui.settings.thirdParty'))}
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
