/**
 * The Query field's examples (task 121; UI.md, "The Query node"): a quiet "?" button opens a small
 * popover above the canvas (a Popper at the page's root, as the pin's type menu), one example a
 * line with a short description; a click puts it in the field. No link to a website: the app makes
 * no internet calls.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCircleHelp } from 'react-icons/lu';
import cc from 'classcat';
import { Popper } from '@mui/base/Popper';
import { HoverHint } from '@ui/controls/hint-tooltip';
import styles from './query-field.module.scss';

export const QUERY_EXAMPLES: readonly { expression: string; key: string }[] = [
  { expression: '$.a.b', key: 'member' },
  { expression: '$.items[*].name', key: 'each' },
  { expression: '$..id', key: 'anywhere' },
  { expression: '$.items[0:3]', key: 'slice' },
  { expression: '$.items[-1]', key: 'last' },
  { expression: '$.items[?@.price < 10]', key: 'filter' },
  { expression: "$.items[?@.tags[0] == 'x']", key: 'filterFirst' },
];

export function QueryExamples({ onPick }: { onPick: (expression: string) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  // A press outside the panel and its button closes it
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target || panelRef.current?.contains(target) || buttonRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  const pick = (i: number) => {
    setOpen(false);
    onPick(QUERY_EXAMPLES[i].expression);
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={cc([styles.help, open && styles.helpOpen])}
        aria-label={t('tools.bitsmixer.nodes.query.examples.button')}
        aria-expanded={open}
        data-bm-query-examples-button
        onMouseDown={e => e.stopPropagation()}
        onClick={() => {
          setActive(0);
          setOpen(o => !o);
        }}
      >
        <LuCircleHelp />
        {!open && <HoverHint hint={() => t('tools.bitsmixer.nodes.query.examples.button')} />}
      </button>
      <Popper
        open={open}
        anchorEl={buttonRef.current}
        placement="bottom-end"
        className={styles.popper}
        modifiers={[
          { name: 'offset', options: { offset: [0, 4] } },
          {
            name: 'flip',
            options: { fallbackPlacements: ['top-end', 'bottom-start', 'top-start'] },
          },
        ]}
      >
        <div
          ref={el => {
            if (el && panelRef.current !== el) el.focus({ preventScroll: true });
            panelRef.current = el;
          }}
          className={styles.examples}
          role="listbox"
          tabIndex={-1}
          aria-label={t('tools.bitsmixer.nodes.query.examples.title')}
          data-bm-query-examples
          onMouseDown={e => e.stopPropagation()}
          onWheel={e => e.stopPropagation()}
          onKeyDown={e => {
            e.stopPropagation();
            if (e.key === 'Escape') {
              e.preventDefault();
              setOpen(false);
              buttonRef.current?.focus();
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const by = e.key === 'ArrowDown' ? 1 : -1;
              setActive(i => (i + by + QUERY_EXAMPLES.length) % QUERY_EXAMPLES.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              pick(active);
            }
          }}
        >
          <div className={styles.examplesTitle}>
            {t('tools.bitsmixer.nodes.query.examples.title')}
          </div>
          {QUERY_EXAMPLES.map((ex, i) => (
            <div
              key={ex.key}
              role="option"
              aria-selected={i === active}
              className={cc([styles.example, i === active && styles.exampleActive])}
              data-bm-query-example={ex.expression}
              onPointerMove={() => i !== active && setActive(i)}
              onClick={() => pick(i)}
            >
              <code className={styles.exampleCode}>{ex.expression}</code>
              <span className={styles.exampleText}>
                {t(`tools.bitsmixer.nodes.query.examples.items.${ex.key}`)}
              </span>
            </div>
          ))}
        </div>
      </Popper>
    </>
  );
}
