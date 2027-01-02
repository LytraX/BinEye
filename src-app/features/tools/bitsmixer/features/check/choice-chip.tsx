/**
 * A chip that opens a menu above the canvas (the Check monitor's pickers, a row's kind, a slot's
 * rules): the Tree view's pin type chip's mechanics and look (pins.module.scss), made generic.
 * `inPill`, it is instead an edit box's helper on its edge: the edge's dropdown item (`EdgeChip`,
 * its chevron) in the pill the owner draws. A Popper at the page's root, placed by the chip and
 * flipped when there's no room, so a node's edge never cuts it; the current choice is marked; Up
 * and Down, Home and End, Enter, Escape (the focus back on the chip); a press outside closes it.
 * Extra content (a field, a toggle) can sit under the choices. A choice that can't be picked is
 * greyed, its detail saying why; the pointer and the keys pass over it.
 */
import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import cc from 'classcat';
import { hintProps } from '@ui/controls/hint-tooltip';
import { Popover } from '@ui/popover/popover';
import { LuCheck } from 'react-icons/lu';
import { boundedHint, HoverHint, isCut } from '@ui/controls/hint-tooltip';
import { EdgeChip } from '@ui/controls/edge-frame/edge-frame';
import pinStyles from '@/bitsmixer/features/tree/pins.module.scss';
import styles from './check.module.scss';
import { ownerDocumentOf } from '@ui/owner-window';

export interface Choice<V extends string> {
  value: V;
  label: string;
  /** A quieter second column (an input's type, a test's meaning) */
  detail?: string;
  hint?: string;
  /** A heading before this choice (a group: an input's letter) */
  group?: string;
  /** Greyed and not picked: its detail says why */
  disabled?: boolean;
  /** Ticked besides the current one: a setting among the choices, that a pick turns on or off */
  checked?: boolean;
  /** A line goes before it */
  dividerBefore?: boolean;
}

export interface ChoiceChipProps<V extends string> {
  /** What the chip shows */
  label: ReactNode;
  /** After the label, whole when the label is cut */
  trail?: ReactNode;
  choices: readonly Choice<V>[];
  current: V | null;
  onPick: (value: V) => void;
  /** The chip's hover */
  hint?: string;
  /** Accessible name for a chip drawn with just an icon. */
  ariaLabel?: string;
  /** Under the choices, in the same popover (a path's field, a typed value's editor) */
  children?: ReactNode;
  /** The chip's own look: a test, a value, a quiet one; a row's kind */
  tone?: 'what' | 'test' | 'value' | 'quiet' | 'bad' | 'kind';
  /** An edit box's helper: the edge's dropdown item, in the pill the owner draws on its edge */
  inPill?: boolean;
  /** In a pill, written as it is, not upper-cased as the pill's labels are */
  verbatim?: boolean;
  /** The choices are words, not values: in the app's own letters */
  inWords?: boolean;
  /** A data attribute's value, for the tests */
  data?: string;
  /** Opened from outside (a new row: its *is* opens) */
  openRequest?: number;
  disabled?: boolean;
  /** Keeps the popover open after a pick (an editor under the choices), or after this one */
  stayOpen?: boolean | ((value: V) => boolean);
  /** As the menu opens, before it is drawn (choices that cost something worked out only then) */
  onOpen?: () => void;
}

export function ChoiceChip<V extends string>({
  label,
  trail,
  choices,
  current,
  onPick,
  hint,
  ariaLabel,
  children,
  tone = 'value',
  inPill = false,
  verbatim = false,
  inWords = false,
  data,
  openRequest,
  disabled,
  stayOpen,
  onOpen,
}: ChoiceChipProps<V>) {
  const wholeName = () => {
    const text = textRef.current;
    return text && isCut(text) ? boundedHint(text.textContent ?? '') : null;
  };
  const [open, setOpen] = useState(false);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const openMenu = () => {
    onOpenRef.current?.();
    setOpen(true);
  };
  const [active, setActive] = useState(0);
  const chipRef = useRef<HTMLButtonElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) chipRef.current?.focus();
  };
  const pick = (v: V) => {
    if (choices.find(c => c.value === v)?.disabled) return;
    onPick(v);
    const stay = typeof stayOpen === 'function' ? stayOpen(v) : stayOpen;
    if (!stay) close(true);
  };

  useEffect(() => {
    if (!openRequest) return;
    onOpenRef.current?.();
    setOpen(true);
  }, [openRequest]);

  useEffect(() => {
    if (!open) return;
    // The current choice, or else the first that can be picked
    const at = choices.findIndex(c => c.value === current);
    setActive(
      at >= 0
        ? at
        : Math.max(
            0,
            choices.findIndex(c => !c.disabled)
          )
    );
    // Only on opening
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // A press outside the menu and its chip closes it (a popper of its own, a field's completion or
  // a select's list, counts as inside: it's marked)
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (
        !target ||
        menuRef.current?.contains(target) ||
        chipRef.current?.contains(target) ||
        target.closest?.(
          '[data-bm-popover-keep], [role="listbox"], .MuiOption-root, [data-bm-completion]'
        )
      ) {
        return;
      }
      close(false);
    };
    // The document the chip is in: drawn in another window, the presses are there
    const doc = ownerDocumentOf(chipRef.current);
    doc.addEventListener('pointerdown', onDown, true);
    return () => doc.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  // The next choice from `from` by `by` that can be picked, wrapping; `from` when none can
  const nextEnabled = (from: number, by: 1 | -1) => {
    for (let k = 1; k <= choices.length; k++) {
      const i = (from + by * k + choices.length * k) % choices.length;
      if (!choices[i].disabled) return i;
    }
    return from;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    // A field inside keeps its keys
    if ((e.target as HTMLElement).closest('input, textarea')) {
      if (e.key === 'Escape') close(true);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(i => nextEnabled(i, e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      setActive(e.key === 'Home' ? nextEnabled(choices.length - 1, 1) : nextEnabled(0, -1));
    } else if ((e.key === 'Enter' || e.key === ' ') && choices[active]) {
      e.preventDefault();
      pick(choices[active].value);
    }
  };

  const onChipKeyDown = (e: React.KeyboardEvent) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      e.stopPropagation();
      openMenu();
    }
  };
  // The hover text: the chip's own, after its label read whole when the chip cuts it
  const chipText = (
    <>
      <span ref={textRef} className={styles.chipText}>
        {label}
      </span>
      {trail}
      {!open && (
        <HoverHint
          kind="both"
          stateHint={() => wholeName()}
          hint={() => {
            const whole = wholeName();
            return [whole, hint].filter(Boolean).join('\n') || null;
          }}
        />
      )}
    </>
  );
  const trigger = inPill ? (
    <EdgeChip
      ref={chipRef}
      dropdown
      verbatim={verbatim}
      disabled={disabled}
      className={cc([open && styles.edgeChipOpen])}
      data-bm-check-chip={data}
      aria-label={ariaLabel}
      aria-haspopup="listbox"
      aria-expanded={open}
      onMouseDown={e => e.stopPropagation()}
      onClick={() => (open ? close(false) : openMenu())}
      onKeyDown={onChipKeyDown}
    >
      {chipText}
    </EdgeChip>
  ) : (
    <span className={styles.chipWrap} onMouseDown={e => e.stopPropagation()}>
      <button
        ref={chipRef}
        type="button"
        disabled={disabled}
        className={cc([styles.chip, styles[`chip_${tone}`], open && styles.chipOpen])}
        data-bm-check-chip={data}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? close(false) : openMenu())}
        onKeyDown={onChipKeyDown}
      >
        {chipText}
      </button>
    </span>
  );

  return (
    <>
      {trigger}
      <Popover
        onDismiss={() => close(false)}
        open={open}
        anchorEl={chipRef.current}
        placement="bottom-start"
        className={pinStyles.menuPopper}
        modifiers={[
          { name: 'offset', options: { offset: [0, 4] } },
          {
            name: 'flip',
            options: { fallbackPlacements: ['top-start', 'bottom-end', 'top-end'] },
          },
        ]}
      >
        <div
          ref={el => {
            // The portal mounts after the effects run: the menu takes the focus as it appears
            if (el && menuRef.current !== el && !el.contains(el.ownerDocument.activeElement)) {
              el.focus({ preventScroll: true });
            }
            menuRef.current = el;
          }}
          className={cc([pinStyles.menu, styles.menu])}
          role="listbox"
          tabIndex={-1}
          data-bm-check-menu={data}
          data-bm-popover-keep
          onKeyDown={onKeyDown}
          onMouseDown={e => e.stopPropagation()}
          onWheel={e => e.stopPropagation()}
        >
          {choices.map((c, i) => (
            <React.Fragment key={c.value}>
              {c.dividerBefore && <div className={styles.menuDivider} />}
              {c.group && <div className={styles.menuGroup}>{c.group}</div>}
              <div
                role="option"
                aria-selected={c.value === current}
                aria-disabled={c.disabled || undefined}
                aria-checked={c.checked}
                className={cc([
                  pinStyles.menuItem,
                  styles.menuItem,
                  i === active && pinStyles.menuItemActive,
                  c.value === current && pinStyles.menuItemOn,
                  c.disabled && styles.menuItemDisabled,
                ])}
                data-bm-check-choice={c.value}
                {...hintProps(c.disabled ? { state: c.hint } : { help: c.hint })}
                // A greyed choice can't be picked, so it never becomes the active one
                onPointerMove={() => i !== active && !c.disabled && setActive(i)}
                onClick={() => pick(c.value)}
              >
                <span className={pinStyles.menuCheck} aria-hidden>
                  {c.value === current || c.checked ? <LuCheck /> : null}
                </span>
                <span className={cc([styles.menuLabel, inWords && styles.menuWords])}>
                  {c.label}
                </span>
                {c.detail && <span className={styles.menuDetail}>{c.detail}</span>}
              </div>
            </React.Fragment>
          ))}
          {children && <div className={styles.menuEditor}>{children}</div>}
        </div>
      </Popover>
    </>
  );
}
