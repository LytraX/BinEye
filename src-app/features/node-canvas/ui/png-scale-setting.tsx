/** The PNG export scale's row in a tool's settings, the same value as its Export menu's */
import { useTranslation } from 'react-i18next';
import { SettingChoice, SettingRow } from '@ui/settings-page';
import { PNG_SCALES } from '../export/png-scales';

interface PngScaleSettingProps {
  id: string;
  scale: number;
  onChange: (scale: number) => void;
}

export function PngScaleSetting({ id, scale, onChange }: PngScaleSettingProps) {
  const { t } = useTranslation();
  return (
    <SettingRow
      id={id}
      label={t('ui.sheetExport.scaleSetting')}
      hint={t('ui.sheetExport.scaleSettingHint')}
      control={
        <SettingChoice
          label={t('ui.sheetExport.scaleSetting')}
          value={String(scale)}
          options={PNG_SCALES.map(s => ({
            value: String(s),
            text: t('ui.sheetExport.pngScaleOption', { scale: s }),
          }))}
          onChange={chosen => onChange(Number(chosen))}
          data-png-scale=""
        />
      }
    />
  );
}
