/**
 * What the rows of an outline that is edited are made of (the Tree node's, Fake data's fields): the
 * handle, the kind, a switch, the buttons at the row's end with their menu, the sentence under a
 * row that says what is wrong, and the line where a dragged row would go. Their look is
 * row-parts.module.scss, a row's ground `_outline-row.scss`.
 */
import { useState, type MouseEvent, type ReactNode } from 'react';
import { LuChevronDown, LuCircleAlert, LuEllipsis, LuGripVertical } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { EdgeChip } from '@ui/controls/edge-frame/edge-frame';
import { ContextMenu } from '@ui/menu';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import { isHTMLElement } from '@ui/owner-window';
import { ChoiceChip, type ChoiceChipProps } from '../check/choice-chip';
import chipStyles from '../check/check.module.scss';
import styles from './row-parts.module.scss';

export const rowClasses = { row: styles.row, actions: styles.actions, spacer: styles.spacer };

export function RowButton({
  label,
  reason,
  className,
  children,
  isPlain,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  reason?: string;
  /** Its icon needs no words */
  isPlain?: boolean;
}) {
  return (
    <EdgeChip
      aria-label={label}
      unavailable={!!reason}
      className={`${styles.button} ${className ?? ''}`}
      {...props}
    >
      {children}
      {(reason || !isPlain) && (
        <HoverHint kind="both" stateHint={() => reason} hint={() => reason ?? label} />
      )}
    </EdgeChip>
  );
}

export function RowGrip({ label, onGrip }: { label: string; onGrip: (event: MouseEvent) => void }) {
  return (
    <RowButton
      label={label}
      className={styles.grip}
      tabIndex={-1}
      onMouseDown={e => {
        e.preventDefault();
        onGrip(e);
      }}
    >
      <LuGripVertical />
    </RowButton>
  );
}

/** A choice in a row, its chevron after the word */
export function RowChoice<V extends string>({
  label,
  ...props
}: Omit<ChoiceChipProps<V>, 'label' | 'tone'> & { label: string }) {
  return (
    <ChoiceChip
      {...props}
      label={label}
      trail={<LuChevronDown className={styles.chevron} aria-hidden />}
      tone="kind"
    />
  );
}

/** As a choice in a row, for what opens more than a list */
export function RowOpener({
  label,
  hint,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  ref?: React.Ref<HTMLButtonElement>;
  label: string;
  hint: string;
}) {
  return (
    <button
      type="button"
      className={`${chipStyles.chip} ${chipStyles.chip_kind}`}
      aria-haspopup="dialog"
      {...props}
    >
      <span className={chipStyles.chipText}>{label}</span>
      <HoverHint kind="help" hint={() => hint} />
    </button>
  );
}

export function RowSwitch({
  on,
  label,
  word,
  disabled,
  onChange,
}: {
  on: boolean;
  label: string;
  word: string;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <EdgeChip
      role="switch"
      aria-checked={on}
      aria-label={label}
      active={on}
      disabled={disabled}
      className={styles.switch}
      onClick={() => onChange(!on)}
    >
      {word}
    </EdgeChip>
  );
}

export interface RowMenuItem {
  label: string;
  action?: () => void;
  disabled?: boolean;
  /** Greyed, still hovered: why it can't be done */
  reason?: string;
  /** What its submenu has, in place of an action of its own */
  items?: readonly Omit<RowMenuItem, 'items'>[];
}

/** Where a row's menu is open: at its button, or where the row was right-clicked */
type MenuPlace = HTMLElement | { x: number; y: number };

/** A row's menu: `menuButton` at the row's end opens it, and `openAt` a right-click */
export function useRowMenu(items: readonly RowMenuItem[], label: string) {
  const [place, setPlace] = useState<MenuPlace | null>(null);
  return {
    isOpen: place !== null,
    openAt: (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setPlace({ x: event.clientX, y: event.clientY });
    },
    menuButton: (props: Record<`data-${string}`, boolean>) => (
      <RowButton
        label={label}
        isPlain
        aria-expanded={place !== null}
        onClick={e => setPlace(e.currentTarget)}
        {...props}
      >
        <LuEllipsis />
      </RowButton>
    ),
    menu: place && (
      <ContextMenu
        anchorEl={isHTMLElement(place) ? place : virtualAnchor(place)}
        open
        onClose={() => setPlace(null)}
      >
        {items.map(({ label, action, disabled, reason, items: under }) => (
          <ContextMenu.Item
            key={label}
            label={label}
            onAction={action}
            disabled={disabled || !!reason}
            hint={reason}
          >
            {reason
              ? undefined
              : under?.map(item => (
                  <ContextMenu.Item key={item.label} label={item.label} onAction={item.action} />
                ))}
          </ContextMenu.Item>
        ))}
      </ContextMenu>
    ),
  };
}

/** What is wrong with the row above it */
export function RowProblem({ children }: { children: ReactNode }) {
  return (
    <div className={styles.problem}>
      <LuCircleAlert aria-hidden />
      {children}
    </div>
  );
}

/** Where the dragged row would go */
export function RowDropLine({
  top,
  left = 0,
  ...props
}: {
  top: number;
  left?: number;
  [data: `data-${string}`]: boolean;
}) {
  return <div className={styles.dropLine} style={{ top, left }} {...props} />;
}
