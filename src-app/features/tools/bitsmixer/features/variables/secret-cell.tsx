/** In the place of a variable's text: the secret that it is, by its name, and its value behind a press */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuKeyRound } from 'react-icons/lu';
import { ValuePopover } from '@ui/popover/value-popover';
import { CutHint } from '@ui/controls/hint-tooltip';
import rowStyles from '@/bitsmixer/features/rows/rows.module.scss';
import { useSecretValue } from '@/bitsmixer/features/secrets/secret-value';
import { useRowMenu } from '@/bitsmixer/features/tree/row-parts';
import { useSecrets } from '@/bitsmixer/stores/secrets';
import styles from './variables.module.scss';

const K = 'tools.bitsmixer.nodes.variables';

export function SecretCell({ name, startsOpen }: { name: string; startsOpen: boolean }) {
  const { t } = useTranslation();
  const isSet = useSecrets(s => !!s.values[name]);
  const [button, setButton] = useState<HTMLElement | null>(null);
  const [isOpen, setOpen] = useState(startsOpen);
  const [isNew, setNew] = useState(startsOpen);
  const empty = t(`${K}.noValue`);
  return (
    <div className={rowStyles.cell} data-row-cell="value">
      <button
        ref={setButton}
        type="button"
        className={styles.secret}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={isSet ? t('tools.bitsmixer.nodes.secret.set', { name }) : `${name}, ${empty}`}
        data-bm-variable-secret={isSet ? 'set' : 'empty'}
        onClick={() => setOpen(!isOpen)}
      >
        <LuKeyRound aria-hidden />
        <span className={styles.secretName}>
          {name}
          <CutHint text={() => name} />
        </span>
        {!isSet && <span className={styles.noValue}>{empty}</span>}
      </button>
      {isOpen && button && (
        <Value
          name={name}
          isNew={isNew}
          button={button}
          onClose={() => {
            setOpen(false);
            setNew(false);
          }}
        />
      )}
    </div>
  );
}

/** As on its Secret node, with that node's menu */
function Value({
  name,
  isNew,
  button,
  onClose,
}: {
  name: string;
  isNew: boolean;
  button: HTMLElement;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { body, items } = useSecretValue(name, 'text', isNew);
  const menu = useRowMenu(
    items.map(({ label, onAction }) => ({ label, action: onAction })),
    t(`${K}.menu`)
  );
  return (
    <ValuePopover
      anchor={button}
      triggerEl={button}
      title={name}
      closeLabel={t(`${K}.closeSecret`)}
      className={styles.secretValue}
      actions={items.length > 0 && menu.menuButton({ 'data-bm-secret-menu': true })}
      onClose={onClose}
    >
      {body}
      {menu.menu}
    </ValuePopover>
  );
}
