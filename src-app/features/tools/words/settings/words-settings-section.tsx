/**
 * Words' settings (the store `words-settings.ts`): what a drag on the calculator's sheet
 * does and its PNG export scale, the same values as the calculator's toolbar and Export menu, applied at once
 */
import { useTranslation } from 'react-i18next';
import {
  OptionDivider,
  SectionTitle,
  SettingGroup,
  SettingRow,
  SettingSwitch,
} from '@ui/settings-page';
import { PngScaleSetting } from '@features/node-canvas/ui/png-scale-setting';
import {
  setCalculatorSetting,
  useExportPngScale,
  useWordsSettingsStore,
} from '@/words/stores/words-settings';

export function WordsSettingsSection() {
  const { t } = useTranslation();
  const dragLock = useWordsSettingsStore(s => s.sheets.calculator.dragLock);
  const scale = useExportPngScale();
  return (
    <>
      <SectionTitle>{t('tools.words.settings.title')}</SectionTitle>
      <SettingGroup title={t('tools.words.settings.calculator')}>
        <SettingRow
          id="words.calculator.dragLock"
          label={t('tools.words.settings.dragLock')}
          hint={t('tools.words.settings.dragLockHint')}
          control={
            <SettingSwitch
              checked={dragLock}
              label={t('tools.words.settings.dragLock')}
              onChange={on => setCalculatorSetting('dragLock', on)}
            />
          }
        />
        <OptionDivider />
        <PngScaleSetting
          id="words.calculator.exportPngScale"
          scale={scale}
          onChange={v => setCalculatorSetting('exportPngScale', v)}
        />
      </SettingGroup>
    </>
  );
}
