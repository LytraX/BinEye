import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuEllipsis } from 'react-icons/lu';
import { ValuePopover } from '@ui/popover/value-popover';
import { useClipboardRefusal, writeTextClipboard, type ClipboardStatus } from '@ui/clipboard';
import popup from '@ui/popover/value-popover.module.scss';
import { NodeActionButton } from './node-action-button';
import styles from './chain-number-disclosure.module.scss';

export function ChainNumberDisclosure({ text }: { text: string }) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [status, setStatus] = useState<ClipboardStatus | null>(null);
  const unavailable = useClipboardRefusal(s => s.text);
  const label = t('tools.bitsmixer.nodes.tree.copy.view');
  const message = (unavailable || status) && t(`ui.clipboard.${unavailable ? 'refused' : status}`);

  return (
    <>
      <button
        type="button"
        className={styles.disclose}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        onMouseDown={e => e.stopPropagation()}
        onClick={e => {
          setStatus(null);
          setAnchor(e.currentTarget);
        }}
      >
        <LuEllipsis />
      </button>
      {anchor && (
        <ValuePopover
          anchor={anchor}
          triggerEl={anchor}
          title={t('tools.bitsmixer.nodes.tree.reader.title')}
          closeLabel={t('tools.bitsmixer.nodes.tree.reader.close')}
          onClose={() => setAnchor(null)}
        >
          <pre className={popup.text} tabIndex={0} data-bm-chain-full-number>
            {text}
          </pre>
          <div className={popup.bar}>
            <NodeActionButton
              disabledReason={unavailable ? message || null : null}
              onClick={async () => setStatus(await writeTextClipboard(text))}
            >
              {t('tools.bitsmixer.nodes.tree.reader.copy')}
            </NodeActionButton>
            {message && <span role="status">{message}</span>}
          </div>
        </ValuePopover>
      )}
    </>
  );
}
