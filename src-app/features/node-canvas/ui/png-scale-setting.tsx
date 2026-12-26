/** The PNG export scale's row in a tool's settings, the same value as its Export menu's */
import Button from '@mui/joy/Button';
import ToggleButtonGroup from '@mui/joy/ToggleButtonGroup';
import { useTranslation } from 'react-i18next';
import { SettingRow } from '@ui/settings-page';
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
        // Joy's toggle buttons at the rows' size: the chosen one filled on any surface
        <ToggleButtonGroup
          size="md"
          variant="outlined"
          color="neutral"
          aria-label={t('ui.sheetExport.scaleSetting')}
          value={String(scale)}
          onChange={(_, v) => v !== null && onChange(Number(v))}
          sx={{
            flexShrink: 0,
            '& button': { fontWeight: 'md', minWidth: 48 },
            '& button[aria-pressed="true"], & button[aria-pressed="true"]:hover': {
              bgcolor: 'neutral.solidBg',
              color: 'neutral.solidColor',
              fontWeight: 'lg',
            },
          }}
          data-png-scale=""
        >
          {PNG_SCALES.map(s => (
            <Button key={s} value={String(s)}>
              {t('ui.sheetExport.pngScaleOption', { scale: s })}
            </Button>
          ))}
        </ToggleButtonGroup>
      }
    />
  );
}
