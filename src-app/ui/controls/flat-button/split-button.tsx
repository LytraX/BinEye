/**
 * A flat button with a second part that opens a menu of its other ways: the first part does the
 * usual one. Each part is enabled on its own; the arrow is off only when every item is.
 */
import { useCallback, useState, type ReactNode } from 'react';
import cc from 'classcat';
import { LuChevronDown } from 'react-icons/lu';
import { ContextMenu } from '@ui/menu';
import { FlatButton } from './flat-button';
import styles from './flat-button.module.scss';

export interface SplitButtonItem {
  key: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  onClick: () => void;
  /** `data-*` attributes for the menu's item */
  data?: Record<`data-${string}`, string>;
}

export interface SplitButtonProps {
  /** The first part: a `FlatButton`, or one in its tooltip */
  children: ReactNode;
  /** The arrow's accessible name */
  menuLabel: string;
  items: SplitButtonItem[];
}

export function SplitButton({ children, menuLabel, items }: SplitButtonProps) {
  const [pair, setPair] = useState<HTMLElement | null>(null);
  const [arrow, setArrow] = useState<HTMLButtonElement | null>(null);
  const [opened, setOpened] = useState(false);
  const close = useCallback(() => setOpened(false), []);
  const disabled = items.every(item => item.disabled);
  const open = opened && !disabled;

  return (
    <span ref={setPair} className={cc([styles.split, open && styles.open])}>
      {children}
      <FlatButton
        ref={setArrow}
        className={styles.arrow}
        disabled={disabled}
        aria-label={menuLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpened(true)}
      >
        <LuChevronDown aria-hidden />
      </FlatButton>
      {arrow && (
        <ContextMenu open={open} anchorEl={pair} triggerEl={arrow} onClose={close}>
          {items.map(item => (
            <ContextMenu.Item
              key={item.key}
              label={item.label}
              icon={item.icon}
              disabled={item.disabled}
              data={item.data}
              onAction={item.onClick}
            />
          ))}
        </ContextMenu>
      )}
    </span>
  );
}
