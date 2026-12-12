import { useState } from 'react';
import cc from 'classcat';
import { LuChevronDown } from 'react-icons/lu';
import { ContextMenu } from '@ui/menu';
import styles from './menu-select.module.scss';

export interface MenuSelectOption<V> {
  value: V;
  label: string;
  /** A longer text, shown when the pointer rests on the item */
  hint?: string;
}

export interface MenuSelectProps<V> {
  options: readonly MenuSelectOption<V>[];
  value: V;
  /** The control's name, for its accessible label (the row's label, then the chosen value) */
  label: string;
  /**
   * The text for a value that isn't one of the options (one stored by an older version, or set by
   * hand): it shows as an extra item, checked, after the options
   */
  otherLabel?: (value: V) => string;
  disabled?: boolean;
  onChange: (value: V) => void;
  /** Data attributes (the e2e checks' way in) */
  data?: Record<`data-${string}`, string>;
}

/**
 * A dropdown on the app's menu (`@ui/menu`): a quiet button with the chosen option's label and a
 * chevron, in the segmented control's outline; it opens the menu below it, the chosen option
 * checked.
 */
export function MenuSelect<V>({
  options,
  value,
  label,
  otherLabel,
  disabled = false,
  onChange,
  data,
}: MenuSelectProps<V>) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const chosen = options.find(o => Object.is(o.value, value));
  const items: MenuSelectOption<V>[] =
    chosen || !otherLabel ? [...options] : [...options, { value, label: otherLabel(value) }];
  const shown = chosen?.label ?? otherLabel?.(value) ?? String(value);
  return (
    <>
      <button
        type="button"
        className={cc([styles.root, anchor && styles.open])}
        aria-label={`${label}: ${shown}`}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        disabled={disabled}
        onClick={event => setAnchor(anchor ? null : event.currentTarget)}
        {...data}
      >
        <span className={styles.text}>{shown}</span>
        <LuChevronDown className={styles.chevron} aria-hidden />
      </button>
      {anchor && (
        <ContextMenu
          anchorEl={anchor}
          triggerEl={anchor}
          open
          placement="bottom-end"
          onClose={() => setAnchor(null)}
        >
          {items.map(o => (
            <ContextMenu.Item
              key={o.label}
              label={o.label}
              hint={o.hint}
              checked={Object.is(o.value, value)}
              onAction={() => {
                setAnchor(null);
                if (!Object.is(o.value, value)) onChange(o.value);
              }}
            />
          ))}
        </ContextMenu>
      )}
    </>
  );
}
