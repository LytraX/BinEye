import { useTranslation } from 'react-i18next';
import { TbClipboard as ClipboardIcon } from 'react-icons/tb';
import { useClipboardRefusal } from '@ui/clipboard';
import { CopyIndicator, useCopyText } from '@ui/copy-feedback';
import { EdgeCorner } from '../../edge-frame/edge-frame';
import { HoverHint } from '../../hint-tooltip';

export function CompactNumberCopy({ text, className }: { text: string; className?: string }) {
  const { t } = useTranslation();
  const refused = useClipboardRefusal(s => s.text);
  const copy = useCopyText();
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
      onClick={refused ? undefined : event => copy(event.currentTarget, text)}
    >
      <CopyIndicator>
        <ClipboardIcon />
      </CopyIndicator>
      {reason && <HoverHint kind="state" hint={() => reason} />}
    </EdgeCorner>
  );
}
