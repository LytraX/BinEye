/** Settings, General: whether the desktop app keeps a list of recent documents */
import { useTranslation } from 'react-i18next';
import { SettingGroup, SettingRow, SettingSwitch } from '@ui/settings-page';
import { switchRecent } from './ask-to-empty';
import { useRecentList } from './recent-documents';

export function RecentGroup() {
  const { t } = useTranslation();
  const { keep } = useRecentList();
  return (
    <div data-settings-recent="">
      <SettingGroup title={t('ui.recent.setting.title')}>
        <SettingRow
          id="recent"
          label={t('ui.recent.setting.keep')}
          hint={t('ui.recent.setting.keepHint')}
          control={
            <SettingSwitch
              checked={keep}
              label={t('ui.recent.setting.keep')}
              onChange={keep => void switchRecent(keep)}
            />
          }
        />
      </SettingGroup>
    </div>
  );
}
