import { FormControl, FormHelperText, FormLabel, Input } from '@mui/joy';
import { useTranslation } from 'react-i18next';
import { useDialogSystem } from '@shared/ui/dialog-system';
import { EMBED_ADDED_BYTES, useBmSettings } from '@/bitsmixer/stores/bm-settings';

const MIB = 1024 * 1024;

export function useEmbedAddedSetting() {
  const { t } = useTranslation();
  const { openDialog, closeDialog } = useDialogSystem();
  const bytes = useBmSettings(s => s.embedAddedMaxBytes);
  const mib = bytes / MIB;
  const label = t('tools.bitsmixer.sheet.embedAddedFiles');
  return {
    value: 'action:embed-added-files' as const,
    label: t('tools.bitsmixer.sheet.embedAddedFilesValue', { label, size: Math.round(mib) }),
    onAction: () => {
      let next = mib;
      openDialog({
        title: label,
        content: (
          <FormControl>
            <FormLabel>{t('tools.bitsmixer.sheet.embedAddedFilesUnit')}</FormLabel>
            <Input
              type="number"
              defaultValue={Math.round(mib)}
              autoFocus
              slotProps={{ input: { min: 0, max: EMBED_ADDED_BYTES.max / MIB } }}
              onChange={event => {
                if (Number.isFinite(event.target.valueAsNumber)) next = event.target.valueAsNumber;
              }}
            />
            <FormHelperText>{t('tools.bitsmixer.sheet.embedAddedFilesHint')}</FormHelperText>
          </FormControl>
        ),
        confirmText: t('ui.save'),
        showCancel: true,
        onConfirm: () => {
          useBmSettings.getState().setEmbedAddedMaxBytes(Math.round(next) * MIB);
          closeDialog();
        },
      });
    },
  };
}
