/**
 * What the rows of an outline that is edited are made of (the Tree node's, Fake data's fields): the
 * handle, the kind, a switch, the buttons at the row's end with their menu, the sentence under a
 * row that says what is wrong, and the line where a dragged row would go. Their look is
 * row-parts.module.scss, a row's ground `_outline-row.scss`.
 */
import { useRef, useState, type MouseEvent, type ReactNode, type Ref } from 'react';
import { LuChevronDown, LuCircleAlert, LuEllipsis, LuGripVertical } from 'react-icons/lu';
import { HoverHint, hintProps } from '@ui/controls/hint-tooltip';
import { EdgeChip } from '@ui/controls/edge-frame/edge-frame';
import { ContextMenu } from '@ui/menu';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import { isHTMLElement } from '@ui/owner-window';
import { ChoiceChip, type ChoiceChipProps } from '../check/choice-chip';
import styles from './row-parts.module.scss';

export const rowClasses = { row: styles.row, actions: styles.actions, spacer: styles.spacer };

export function RowButton({
  label,
  reason,
  buttonRef,
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  reason?: string;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <EdgeChip
      ref={buttonRef}
      aria-label={label}
      unavailable={!!reason}
      className={`${styles.button} ${className ?? ''}`}
      {...props}
    >
      {children}
      <HoverHint kind="both" stateHint={() => reason} hint={() => reason ?? label} />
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
      label={
        <>
          {label} <LuChevronDown className={styles.chevron} aria-hidden />
        </>
      }
      tone="kind"
    />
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
  action: () => void;
  disabled?: boolean;
  /** Greyed, still hovered: why it can't be done */
  reason?: string;
}

/** Where a row's menu is open: at its button, or where the row was right-clicked */
type MenuPlace = HTMLElement | { x: number; y: number };

/** A row's menu: `menuButton` at the row's end opens it, and `openAt` a right-click */
export function useRowMenu(items: readonly RowMenuItem[], label: string) {
  const [place, setPlace] = useState<MenuPlace | null>(null);
  const button = useRef<HTMLButtonElement>(null);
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
        buttonRef={button}
        aria-expanded={place !== null}
        onClick={e => setPlace(e.currentTarget)}
        {...props}
      >
        <LuEllipsis />
      </RowButton>
    ),
    menu: place && (
      <RowMenu
        place={place}
        items={items}
        onClose={() => setPlace(null)}
        onEscape={() => button.current?.focus()}
      />
    ),
  };
}

function RowMenu({
  place,
  items,
  onClose,
  onEscape,
}: {
  place: MenuPlace;
  items: readonly RowMenuItem[];
  onClose: () => void;
  onEscape: () => void;
}) {
  return (
    <ContextMenu
      anchorEl={isHTMLElement(place) ? place : virtualAnchor(place)}
      open
      onClose={onClose}
    >
      <ContextMenu.Surface>
        <div
          className={styles.menu}
          // Its keys; the menu takes the rest (Tab moves through the buttons and closes the
          // menu from the last one)
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.preventDefault();
              onClose();
              onEscape();
            } else if (event.key === 'Enter' && isHTMLElement(event.target)) {
              event.preventDefault();
              event.target.click();
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              // The arrows move through the buttons that can be used, wrapping
              const buttons = [
                ...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'),
              ];
              const at = buttons.findIndex(button => button === event.target);
              const step = event.key === 'ArrowDown' ? 1 : -1;
              const to = at < 0 ? (step > 0 ? 0 : buttons.length - 1) : at + step;
              event.preventDefault();
              buttons[(to + buttons.length) % buttons.length]?.focus();
            }
          }}
        >
          {items.map(({ label, action, disabled, reason }, index) => (
            <button
              type="button"
              key={label}
              autoFocus={index === 0}
              disabled={disabled}
              {...hintProps({ state: reason })}
              aria-disabled={!!reason || undefined}
              onClick={() => {
                onClose();
                action();
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </ContextMenu.Surface>
    </ContextMenu>
  );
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
