/**
 * BitsMixer's settings (the store `bm-settings.ts`): what a drag on the sheet does, Converters and PNG
 * export scale (the same values as the sheet's view bar), and *Embed added files up to*, applied at once
 */
import { useTranslation } from 'react-i18next';
import { EMBED_PRESETS_MIB } from '@shared/settings/vscode-settings';
import { MenuSelect } from '@ui/controls/menu-select/menu-select';
import {
  OptionDivider,
  SectionTitle,
  SettingGroup,
  SettingRow,
  SettingSwitch,
} from '@ui/settings-page';
import { PngScaleSetting } from '@features/node-canvas/ui/png-scale-setting';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { formatSize } from '@shared/utils/format-size';

const MIB = 1024 * 1024;

export function BmSettingsSection() {
  const { t } = useTranslation();
  const dragLock = useBmSettings(s => s.sheet.dragLock);
  const converters = useBmSettings(s => s.sheet.insertConverters);
  const pngScale = useBmSettings(s => s.sheet.exportPngScale);
  const embed = useBmSettings(s => s.embedAddedMaxBytes);
  const set = useBmSettings.getState;
  const embedOptions = EMBED_PRESETS_MIB.map(mib => ({
    value: mib * MIB,
    label:
      mib === 0
        ? t('tools.bitsmixer.settings.embedAlwaysLink')
        : t('tools.bitsmixer.settings.embedMib', { mib }),
  }));
  return (
    <>
      <SectionTitle>{t('tools.bitsmixer.settings.title')}</SectionTitle>
      <SettingGroup title={t('tools.bitsmixer.settings.sheet')}>
        <SettingRow
          id="bitsmixer.sheet.dragLock"
          label={t('tools.bitsmixer.settings.dragLock')}
          hint={t('tools.bitsmixer.settings.dragLockHint')}
          control={
            <SettingSwitch
              checked={dragLock}
              label={t('tools.bitsmixer.settings.dragLock')}
              onChange={on => set().setSheetSetting('dragLock', on)}
            />
          }
        />
        <OptionDivider />
        <SettingRow
          id="bitsmixer.sheet.converters"
          label={t('tools.bitsmixer.settings.converters')}
          hint={t('tools.bitsmixer.settings.convertersHint')}
          control={
            <SettingSwitch
              checked={converters}
              label={t('tools.bitsmixer.settings.converters')}
              onChange={on => set().setSheetSetting('insertConverters', on)}
            />
          }
        />
        <OptionDivider />
        <PngScaleSetting
          id="bitsmixer.sheet.exportPngScale"
          scale={pngScale}
          onChange={v => set().setSheetSetting('exportPngScale', v)}
        />
      </SettingGroup>
      <SettingGroup title={t('tools.bitsmixer.settings.files')}>
        <SettingRow
          id="bitsmixer.embedAddedFilesUpTo"
          label={t('tools.bitsmixer.settings.embedUpTo')}
          hint={t('tools.bitsmixer.settings.embedUpToHint')}
          note={t('tools.bitsmixer.settings.inputLoads')}
          control={
            <MenuSelect
              label={t('tools.bitsmixer.settings.embedUpTo')}
              value={embed}
              options={embedOptions}
              otherLabel={bytes =>
                t('tools.bitsmixer.settings.embedOther', { size: formatSize(bytes) })
              }
              onChange={bytes => set().setEmbedAddedMaxBytes(bytes)}
              data={{ 'data-embed-select': '' }}
            />
          }
        />
      </SettingGroup>
    </>
  );
}
