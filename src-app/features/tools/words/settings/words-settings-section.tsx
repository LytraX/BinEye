/**
 * Words' settings (the store `words-settings.ts`): the calculator's Drag Lock and PNG export
 * scale, the same values as the calculator's toolbar and Export menu, applied at once
 */
import { useTranslation } from 'react-i18next';
import { Segmented } from '@ui/controls/segmented/segmented';
import { Toggle } from '@ui/controls/toggle/toggle';
import { OptionDivider, SectionTitle, SettingGroup, SettingRow } from '@ui/settings-page';
import {
  PNG_SCALES,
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
            <Toggle
              on={dragLock}
              label={t('tools.words.settings.dragLock')}
              onChange={on => setCalculatorSetting('dragLock', on)}
            />
          }
        />
        <OptionDivider />
        <SettingRow
          id="words.calculator.exportPngScale"
          label={t('tools.words.settings.pngScale')}
          hint={t('tools.words.settings.pngScaleHint')}
          control={
            <Segmented
              label={t('tools.words.settings.pngScale')}
              value={String(scale)}
              options={PNG_SCALES.map(s => ({
                value: String(s),
                label: t('tools.words.calculator.pngScaleOption', { scale: s }),
              }))}
              onChange={v => setCalculatorSetting('exportPngScale', Number(v))}
            />
          }
        />
      </SettingGroup>
    </>
  );
}
