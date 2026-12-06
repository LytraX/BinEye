import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuEllipsis } from 'react-icons/lu';
import { ValuePopover } from '@ui/popover/value-popover';
import { useClipboardNote, useClipboardRefusal, writeTextClipboard } from '@ui/clipboard';
import popup from '@ui/popover/value-popover.module.scss';
import { NodeActionButton } from './node-action-button';
import styles from './chain-number-disclosure.module.scss';

export function ChainNumberDisclosure({ text }: { text: string }) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const { feedback, note, clear } = useClipboardNote();
  const unavailable = useClipboardRefusal(s => s.text);
  const label = t('tools.bitsmixer.nodes.tree.copy.view');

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
          clear();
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
              disabledReason={unavailable ? t('ui.clipboard.refused') : null}
              onClick={async () => {
                const status = await writeTextClipboard(text);
                note(t(`ui.clipboard.${status}`), status === 'copied');
              }}
            >
              {t('tools.bitsmixer.nodes.tree.reader.copy')}
            </NodeActionButton>
            {feedback && <span role="status">{feedback.message}</span>}
          </div>
        </ValuePopover>
      )}
    </>
  );
}
