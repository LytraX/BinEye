/**
 * A field's completion (the Query field's, a Request's headers): the field's crafted menu above the
 * canvas, as the encoding menu and the pin's type menu, anchored under the field. A click on an
 * option puts it in, the focus staying in the field.
 */
import { useEffect, useRef } from 'react';
import cc from 'classcat';
import type { PopperProps } from '@mui/base/Popper';
import { Popover } from '@ui/popover/popover';
import styles from './completion-menu.module.scss';

const MAX_SHOWN = 200;

export interface CompletionItem {
  /** What the list shows */
  label: string;
  /** What goes in */
  insert: string;
  note?: string;
}

interface CompletionMenuProps {
  options: readonly CompletionItem[];
  /** The marked one, which the keys take; -1: none yet */
  active: number;
  /** The typed part, coloured in each option */
  typed: string;
  anchor: PopperProps['anchorEl'];
  /** Data attributes for the list (tests, scripts) */
  data: Record<`data-${string}`, boolean>;
  setActive: (at: number) => void;
  onPick: (at: number) => void;
  onClose: () => void;
}

export function CompletionMenu({
  options,
  active,
  typed,
  anchor,
  data,
  setActive,
  onPick,
  onClose,
}: CompletionMenuProps) {
  const listRef = useRef<HTMLDivElement>(null);
  // The active option stays in view
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-bm-completion-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  const typedPart = typed.toLowerCase();
  return (
    <Popover
      onDismiss={onClose}
      open
      anchorEl={anchor}
      placement="bottom-start"
      className={styles.popper}
      modifiers={[
        { name: 'offset', options: { offset: [0, 6] } },
        { name: 'flip', options: { fallbackPlacements: ['top-start'] } },
      ]}
    >
      <div
        ref={listRef}
        className={styles.completion}
        role="listbox"
        {...data}
        // The focus stays in the field
        onMouseDown={e => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onWheel={e => e.stopPropagation()}
      >
        {options.slice(0, MAX_SHOWN).map((o, i) => {
          const at = typedPart ? o.label.toLowerCase().indexOf(typedPart) : -1;
          return (
            <div
              key={o.insert}
              role="option"
              aria-selected={i === active}
              className={cc([styles.option, i === active && styles.optionActive])}
              data-bm-completion-index={i}
              data-bm-completion={o.label}
              onPointerMove={() => i !== active && setActive(i)}
              onClick={() => onPick(i)}
            >
              <span>
                {at >= 0 ? (
                  <>
                    {o.label.slice(0, at)}
                    <span className={styles.optionTyped}>
                      {o.label.slice(at, at + typedPart.length)}
                    </span>
                    {o.label.slice(at + typedPart.length)}
                  </>
                ) : (
                  o.label
                )}
              </span>
              {o.note && <span className={styles.optionNote}>{o.note}</span>}
            </div>
          );
        })}
      </div>
    </Popover>
  );
}
