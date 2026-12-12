/**
 * Completion in the Query field (UI.md, "The Query node"): the field's crafted
 * menu above the canvas (as the encoding menu and the pin's type menu), anchored under the input.
 * A click on an option puts it in, the focus staying in the field.
 */
import { useEffect, useRef } from 'react';
import cc from 'classcat';
import { Popover } from '@ui/popover/popover';
import styles from '../query-field.module.scss';
import type { CompletionState } from './use-completion';

const MAX_SHOWN = 200;

export function QueryCompletion({
  state,
  anchor,
  onPick,
}: {
  state: CompletionState;
  anchor: HTMLElement | null;
  onPick: (text: string, caret: number) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  // The active option stays in view
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-bm-completion-index="${state.active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [state.active]);
  if (!state.open || !anchor) return null;
  const typedPart = state.partial.replace(/^\?@\.?/, '').toLowerCase();
  return (
    <Popover
      onDismiss={() => state.close()}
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
        data-bm-query-completion
        // The focus stays in the field
        onMouseDown={e => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onWheel={e => e.stopPropagation()}
      >
        {state.options.slice(0, MAX_SHOWN).map((o, i) => {
          const at = typedPart ? o.label.toLowerCase().indexOf(typedPart) : -1;
          return (
            <div
              key={o.insert}
              role="option"
              aria-selected={i === state.active}
              className={cc([styles.option, i === state.active && styles.optionActive])}
              data-bm-completion-index={i}
              data-bm-completion={o.label}
              onPointerMove={() => i !== state.active && state.setActive(i)}
              onClick={() => state.pick(i, onPick)}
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
