import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCopy } from 'react-icons/lu';
import { CopyIndicator } from '@ui/copy-feedback';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { runtime } from '@/bitsmixer/engine/runtime';
import { formatSize } from '@/bitsmixer/utils/format';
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

interface CopyValue {
  source: string | null;
  port?: string;
  start: number;
  length: number;
  wholeSizeUnknown?: boolean;
  format: (bytes: Uint8Array) => string;
  charsPerByte?: number;
}

export function useMonitorCopy({
  source,
  port,
  start,
  length,
  wholeSizeUnknown,
  format,
  charsPerByte = 1,
}: CopyValue) {
  const button = useRef<HTMLButtonElement>(null);
  const { copy, prepared, clear, unavailable } = useRowCopy();
  const maxBytes = Math.floor(COPY_MAX / charsPerByte);
  const tooLarge = length > maxBytes;
  const press = () => {
    const anchor = button.current;
    if (!source || !anchor || unavailable || tooLarge || length === 0) return;
    void copy(
      { anchor, restoreFocus: () => anchor.focus({ preventScroll: true }) },
      async () => {
        const client = await runtime.ensureClient();
        const window = await client.request(
          source,
          port,
          start,
          wholeSizeUnknown ? maxBytes + 1 : length,
          {
            priority: 10,
          }
        ).result;
        if (window.bytes.length > maxBytes) throw new RowValueError('tooLarge');
        if (!wholeSizeUnknown && window.bytes.length !== length)
          throw new Error('Incomplete value');
        return format(window.bytes);
      },
      anchor
    );
  };
  return {
    button,
    press,
    prepared: prepared && <PreparedCopy target={prepared} onClose={clear} />,
    tooLarge,
    unavailable,
  };
}

interface MonitorCopyButtonProps {
  copy: ReturnType<typeof useMonitorCopy>;
  kind: 'text' | 'tree' | 'hex';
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
      {(reason || kind === 'text') && <HoverHint hint={() => reason ?? textHint} />}
    </button>
  );
}
