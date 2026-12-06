import { enqueueSnackbar } from 'notistack';
import { useTranslation } from 'react-i18next';
import { TbClipboard as ClipboardIcon } from 'react-icons/tb';
import { useClipboardRefusal, writeTextClipboard } from '@ui/clipboard';
import { EdgeCorner } from '../../edge-frame/edge-frame';
import { HoverHint } from '../../hint-tooltip';

export function CompactNumberCopy({ text, className }: { text: string; className?: string }) {
  const { t } = useTranslation();
  const refused = useClipboardRefusal(s => s.text);
  const reason = refused ? t('ui.clipboard.refused') : undefined;
  return (
    <EdgeCorner
      as="button"
      tabIndex={-1}
      className={className}
      data-export="skip"
      data-compact-number-copy
      aria-label={t('ui.copyToClipboard')}
      aria-disabled={refused || undefined}
      aria-description={reason}
      onClick={
        refused
          ? undefined
          : () => {
              void writeTextClipboard(text).then(status => {
                if (status === 'retry' || status === 'refused')
                  enqueueSnackbar(t(`ui.clipboard.${status}`));
              });
            }
      }
    >
      <ClipboardIcon />
      {reason && <HoverHint hint={() => reason} />}
    </EdgeCorner>
  );
}
