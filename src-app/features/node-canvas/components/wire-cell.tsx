import { hintProps } from '@ui/controls/hint-tooltip';
import type { ReactNode } from 'react';
import { LuX } from 'react-icons/lu';
import styles from './wire-cell.module.scss';

export const WIRE_DROP_CELL = 'data-wire-drop-cell';
/** On the cell a dragged wire is over */
export const WIRE_OVER = 'data-wire-over';

export function WireDropCell({
  target,
  hint,
  children,
  className,
}: {
  target?: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={className ? styles.cell + ' ' + className : styles.cell}
      data-wire-drop-cell={target}
      data-wire-drop-hint={hint}
    >
      {children}
    </div>
  );
}

export function WireSource({
  label,
  portLabel,
  unwireLabel,
  onUnwire,
}: {
  label: string;
  portLabel?: string;
  unwireLabel: string;
  onUnwire?: () => void;
}) {
  return (
    <span
      className={styles.source}
      {...hintProps({ state: portLabel ? label + ' · ' + portLabel : label })}
    >
      <span className={styles.label}>
        {'\u25c2'} {label}
      </span>
      {portLabel && (
        <span className={styles.portLabel}>
          {' · '}
          {portLabel}
        </span>
      )}
      {onUnwire && (
        <button
          type="button"
          aria-label={unwireLabel}
          {...hintProps({ help: unwireLabel })}
          onClick={onUnwire}
        >
          <LuX aria-hidden />
        </button>
      )}
    </span>
  );
}
