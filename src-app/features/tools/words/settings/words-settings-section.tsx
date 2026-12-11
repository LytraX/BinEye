/**
 * Words' settings (the store `words-settings.ts`): the calculator's Drag Lock and PNG export
 * scale, the same values as the calculator's toolbar and Export menu, applied at once
 */
import { useTranslation } from 'react-i18next';
import Button from '@mui/joy/Button';
import ToggleButtonGroup from '@mui/joy/ToggleButtonGroup';
import {
  OptionDivider,
  SectionTitle,
  SettingGroup,
  SettingRow,
  SettingSwitch,
} from '@ui/settings-page';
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
            <SettingSwitch
              checked={dragLock}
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
            // Joy's toggle buttons at the rows' size: the chosen one filled on any surface
            <ToggleButtonGroup
              size="md"
              variant="outlined"
              color="neutral"
              aria-label={t('tools.words.settings.pngScale')}
              value={String(scale)}
              onChange={(_, v) => v !== null && setCalculatorSetting('exportPngScale', Number(v))}
              sx={{
                flexShrink: 0,
                '& button': { fontWeight: 'md', minWidth: 48 },
                '& button[aria-pressed="true"], & button[aria-pressed="true"]:hover': {
                  bgcolor: 'neutral.500',
                  color: 'common.white',
                  fontWeight: 'lg',
                },
              }}
              data-png-scale=""
            >
              {PNG_SCALES.map(s => (
                <Button key={s} value={String(s)}>
                  {t('tools.words.calculator.pngScaleOption', { scale: s })}
                </Button>
              ))}
            </ToggleButtonGroup>
          }
        />
      </SettingGroup>
    </>
  );
}
