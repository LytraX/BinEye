/**
 * The Query field's examples (UI.md, "The Query node"): a quiet "?" button opens a small
 * popover above the canvas (a Popper at the page's root, as the pin's type menu), one example a
 * line with a short description; a click puts it in the field. No link to a website: the examples
 * work with no network.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCircleHelp } from 'react-icons/lu';
import cc from 'classcat';
import { Popover } from '@ui/popover/popover';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { FORMAT } from '@shared/tools/bitsmixer/record/record';
import styles from './query-field.module.scss';
import { ownerDocumentOf } from '@ui/owner-window';

export const QUERY_EXAMPLES: readonly { expression: string; key: string }[] = [
  { expression: '$.a.b', key: 'member' },
  { expression: '$.items[*].name', key: 'each' },
  { expression: '$..id', key: 'anywhere' },
  { expression: '$.items[0:3]', key: 'slice' },
  { expression: '$.items[-1]', key: 'last' },
  { expression: '$.items[?@.price < 10]', key: 'filter' },
  { expression: "$.items[?@.tags[0] == 'x']", key: 'filterFirst' },
];

/** The examples follow the record's format: a compose file's shape, a pyproject's */
export const YAML_EXAMPLES: readonly { expression: string; key: string }[] = [
  { expression: '$.services.web.image', key: 'yamlMember' },
  { expression: '$.services.*.image', key: 'yamlEach' },
  { expression: '$..image', key: 'yamlAnywhere' },
  { expression: '$.services.web.ports[0]', key: 'yamlFirst' },
  { expression: "$.services[?@.restart == 'always']", key: 'yamlFilter' },
  { expression: '$[0]', key: 'yamlDocument' },
];
export const TOML_EXAMPLES: readonly { expression: string; key: string }[] = [
  { expression: '$.project.name', key: 'tomlMember' },
  { expression: '$.project.dependencies[*]', key: 'tomlEach' },
  { expression: '$..version', key: 'tomlAnywhere' },
  { expression: '$.tool.targets[-1]', key: 'tomlLast' },
  { expression: '$.tool.targets[?@.size > 1000].name', key: 'tomlFilter' },
];

/** XML's are XPath 1.0: a catalog's shape */
export const XML_EXAMPLES: readonly { expression: string; key: string }[] = [
  { expression: '/catalog/book/title', key: 'xmlPath' },
  { expression: '//book[price>30]/title', key: 'xmlFilter' },
  { expression: "//book[@id='42']", key: 'xmlAttribute' },
  { expression: 'count(//book)', key: 'xmlCount' },
  { expression: '/*/@version', key: 'xmlRootAttribute' },
  { expression: '//book[last()]', key: 'xmlLast' },
  { expression: "//*[local-name()='path']", key: 'xmlLocalName' },
];

/** CSV's: a list of rows, every value text (a filter compares it with a quoted text) */
export const CSV_EXAMPLES: readonly { expression: string; key: string }[] = [
  { expression: '$[0]', key: 'csvFirst' },
  { expression: '$[*].name', key: 'csvColumn' },
  { expression: "$[?@.city == 'Athens']", key: 'csvFilter' },
  { expression: '$[1:4]', key: 'csvSlice' },
  { expression: '$[-1]', key: 'csvLast' },
];

/** HTML's are CSS selectors, and one XPath: a shop page's shape */
export const HTML_EXAMPLES: readonly { expression: string; key: string }[] = [
  { expression: 'a[href^="https:"]', key: 'htmlLinks' },
  { expression: 'table > tbody > tr:nth-child(2n)', key: 'htmlRows' },
  { expression: 'article:has(img)', key: 'htmlHas' },
  { expression: 'li.item:not(.first)', key: 'htmlNot' },
  { expression: 'count(//a)', key: 'htmlXPath' },
];

/** The examples for a record's format (FORMAT): JSON's, YAML's, TOML's, XML's, HTML's or CSV's */
export function examplesFor(format: number): readonly { expression: string; key: string }[] {
  return format === FORMAT.yaml
    ? YAML_EXAMPLES
    : format === FORMAT.toml
      ? TOML_EXAMPLES
      : format === FORMAT.xml
        ? XML_EXAMPLES
        : format === FORMAT.html
          ? HTML_EXAMPLES
          : format === FORMAT.csv
            ? CSV_EXAMPLES
            : QUERY_EXAMPLES;
}

export function QueryExamples({
  onPick,
  format = FORMAT.json,
}: {
  onPick: (expression: string) => void;
  /** The input record's format: the examples follow it */
  format?: number;
}) {
  const examples = examplesFor(format);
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
    // The document the button is in: drawn in another window, the presses are there
    const doc = ownerDocumentOf(buttonRef.current);
    doc.addEventListener('pointerdown', onDown, true);
    return () => doc.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  const pick = (i: number) => {
    setOpen(false);
    onPick(examples[i].expression);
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
        {!open && (
          <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.query.examples.button')} />
        )}
      </button>
      <Popover
        onDismiss={() => setOpen(false)}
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
              setActive(i => (i + by + examples.length) % examples.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              pick(active);
            }
          }}
        >
          <div className={styles.examplesTitle}>
            {t('tools.bitsmixer.nodes.query.examples.title')}
          </div>
          {examples.map((ex, i) => (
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
      </Popover>
    </>
  );
}
