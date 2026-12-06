import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { LuEllipsis } from 'react-icons/lu';
import { CopyIndicator } from '@ui/copy-feedback';
import styles from './tree-view.module.scss';

export function RowActions({
  onClick,
  ...props
}: Pick<ComponentProps<'button'>, 'onClick' | 'tabIndex'>) {
  const { t } = useTranslation();
  const label = t('tools.bitsmixer.nodes.tree.reader.actions');
  return (
    <button
      {...props}
      type="button"
      className={styles.actions}
      aria-label={label}
      aria-haspopup="menu"
      data-bm-row-actions
      onMouseDown={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
      onClick={e => {
        e.stopPropagation();
        onClick?.(e);
      }}
    >
      <CopyIndicator>
        <LuEllipsis />
      </CopyIndicator>
    </button>
  );
}
