/**
 * Settings, General: the *Updates* group. Where this copy checks, the choice, *Check now* and what
 * the last check said; elsewhere one line that says who updates BinEye.
 */
import { useTranslation } from 'react-i18next';
import Box from '@mui/joy/Box';
import Button from '@mui/joy/Button';
import { InstallKinds } from '@shared/host/bindings';
import { markdownLinkRenderer } from '@ui/markdown-links';
import { QuietLine, SettingGroup, SettingRow, SettingSwitch } from '@ui/settings-page';
import { isCppBackend } from '@utils/system';
import type { UpdateChecker } from './update-checker';
import { availableVersion } from './update-state';
import { thisDownloadUrl, WHATS_NEW_URL } from './update-links';
import { updateStatusText } from './update-status';
import { CURRENT_VERSION, updates } from './updates';

function Check({ updates }: { updates: UpdateChecker }) {
  const { t, i18n } = useTranslation();
  const choice = updates.choice(s => s.updates.check);
  const state = updates.state();
  const asked = updates.asked();
  const status = updateStatusText(t, {
    state,
    asked,
    current: CURRENT_VERSION,
    now: Date.now(),
    locale: i18n.language,
  });
  const offers = !asked.running && !asked.failure && availableVersion(state, CURRENT_VERSION);
  const link = markdownLinkRenderer.link;
  return (
    <>
      <SettingRow
        id="updates"
        label={t('ui.updates.setting')}
        hint={t('ui.updates.settingHint')}
        control={
          <SettingSwitch
            checked={choice === 'yes'}
            label={t('ui.updates.setting')}
            onChange={on => updates.choose(on ? 'yes' : 'no')}
          />
        }
      />
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 16px', mt: 2 }}>
        <Button
          size="sm"
          variant="outlined"
          color="neutral"
          disabled={asked.running}
          sx={{ whiteSpace: 'nowrap' }}
          onClick={() => void updates.check()}
          data-update-check
        >
          {t('ui.updates.checkNow')}
        </Button>
        <div role="status" data-update-status>
          <QuietLine>{status}</QuietLine>
        </div>
        {offers && (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: '0 16px', fontSize: 'sm' }}>
            {link(thisDownloadUrl(), t('ui.updates.download'))}
            {link(WHATS_NEW_URL, t('ui.updates.whatsNew'))}
          </Box>
        )}
      </Box>
    </>
  );
}

/** Who updates a copy that doesn't check */
function elsewhere(): string {
  if (!isCppBackend) return 'ui.updates.byBrowser';
  switch (window.bineye?.backend?.installKind) {
    case InstallKinds.MicrosoftStore:
      return 'ui.updates.byMicrosoftStore';
    case InstallKinds.Snap:
      return 'ui.updates.bySnapStore';
    case InstallKinds.Flatpak:
      return 'ui.updates.byFlatpak';
    default:
      return 'ui.updates.byNobody';
  }
}

export function UpdatesGroup() {
  const { t } = useTranslation();
  return (
    <div data-settings-updates>
      <SettingGroup title={t('ui.updates.title')}>
        {updates ? <Check updates={updates} /> : <QuietLine>{t(elsewhere())}</QuietLine>}
      </SettingGroup>
    </div>
  );
}
