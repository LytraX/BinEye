import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCopy } from 'react-icons/lu';
import { CopyIndicator } from '@ui/copy-feedback';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { useViewClient, type ViewClient } from '@/bitsmixer/features/secrets/view-shows';
import { formatSize } from '@shared/utils/format-size';
import type { SaveBlocked } from '../save/save-value';
import { COPY_MAX } from '../tree/copy';
import { PreparedCopy, useRowCopy } from '../tree/row-reader';
import { RowValueError } from '../tree/row-value';
import styles from './bm-node.module.scss';

export interface ByteRange {
  start: number;
  end: number;
}

export function copyRange(selection: ByteRange | null, extent: number): ByteRange {
  const start = Math.max(0, selection?.start ?? 0);
  const end = Math.min(extent, selection?.end ?? extent);
  return start < end ? { start, end } : { start: 0, end: extent };
}

interface CopyRange {
  source: string | null;
  port?: string;
  start: number;
  length: number;
  wholeSizeUnknown?: boolean;
  format: (bytes: Uint8Array) => string;
  charsPerByte?: number;
}

type CopyValue = CopyRange | { read: (() => Promise<string>) | null; tooLarge?: boolean };

function rangeReader(
  { source, port, start, length, wholeSizeUnknown, format, charsPerByte = 1 }: CopyRange,
  ensureClient: ViewClient
) {
  const maxBytes = Math.floor(COPY_MAX / charsPerByte);
  const tooLarge = length > maxBytes;
  const read =
    source && length > 0
      ? async () => {
          const client = await ensureClient({ now: true });
          const window = await client.request(
            source,
            port,
            start,
            wholeSizeUnknown ? maxBytes + 1 : length,
            { priority: 10 }
          ).result;
          if (window.bytes.length > maxBytes || (wholeSizeUnknown && (window.size ?? 0) > maxBytes))
            throw new RowValueError('tooLarge');
          if (!wholeSizeUnknown && window.bytes.length !== length)
            throw new Error('Incomplete value');
          return format(window.bytes);
        }
      : null;
  return { read, tooLarge };
}

export function useMonitorCopy(value: CopyValue) {
  const ensureClient = useViewClient();
  const button = useRef<HTMLButtonElement>(null);
  const { copy, prepared, clear, unavailable } = useRowCopy();
  const { read, tooLarge } = 'read' in value ? value : rangeReader(value, ensureClient);
  const press = () => {
    const anchor = button.current;
    if (!read || !anchor || unavailable || tooLarge) return;
    void copy({ anchor, restoreFocus: () => anchor.focus({ preventScroll: true }) }, read, anchor);
  };
  return {
    button,
    press,
    prepared: prepared && <PreparedCopy target={prepared} onClose={clear} />,
    ready: read !== null,
    tooLarge,
    unavailable,
  };
}

interface MonitorCopyButtonProps {
  copy: ReturnType<typeof useMonitorCopy>;
  kind: 'text' | 'tree' | 'hex' | 'diff' | 'report';
  blocked?: SaveBlocked;
  disabled?: boolean;
  selected?: boolean;
}

export function MonitorCopyButton({
  copy,
  kind,
  blocked,
  disabled,
  selected,
}: MonitorCopyButtonProps) {
  const { t } = useTranslation();
  const label = t('tools.bitsmixer.nodes.text.copy');
  const reason = blocked
    ? t(`tools.bitsmixer.nodes.menu.save.${blocked}Hint`)
    : copy.unavailable
      ? t('ui.clipboard.refused')
      : copy.tooLarge
        ? t('tools.bitsmixer.nodes.text.copyTooLarge', { max: formatSize(COPY_MAX) })
        : undefined;
  const textHint = t(
    selected ? 'tools.bitsmixer.nodes.text.copySelection' : 'tools.bitsmixer.nodes.text.copyAll'
  );
  return (
    <button
      ref={copy.button}
      type="button"
      className={styles.monitorIcon}
      data-bm-text-copy={kind === 'text' ? '' : undefined}
      data-bm-monitor-copy={kind}
      disabled={disabled && !reason}
      aria-disabled={!!reason || undefined}
      aria-description={reason}
      aria-label={label}
      onMouseDown={e => e.stopPropagation()}
      onClick={() => {
        if (!disabled && !reason) copy.press();
      }}
    >
      <CopyIndicator>
        <LuCopy />
      </CopyIndicator>
      {(reason || kind === 'text') && (
        <HoverHint
          kind="both"
          stateHint={() => reason ?? (selected ? textHint : null)}
          hint={() => reason ?? textHint}
        />
      )}
    </button>
  );
}
