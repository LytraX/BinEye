/**
 * Parse HTML's parse errors ( UI.md, "Parse HTML's parse errors"): HTML is never refused
 * for being malformed, so the errors the parser found and repaired are notes, not a failure. The
 * node's strip says how many ("3 parse errors"); hovering it lists the first ones (their names,
 * the HTML Standard's for the tokenizer's, and where they are); clicking one marks its byte in
 * the hex and text monitors of the parser's input, as a parser's own error is marked .
 * The list is read from the record's parse errors' table (record.ts, decodeHtmlError) when it's
 * first shown, a window of it.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hintProps } from '@ui/controls/hint-tooltip';
import { isRetryable } from '@shared/tools/bitsmixer/client/errors';
import {
  decodeHtmlError,
  HTML_ERROR_SIZE,
  ITEM_SIZE,
  MAX_HTML_ERRORS,
  type HtmlParseError,
} from '@shared/tools/bitsmixer/record/record';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useHighlight, useMarksGoWith } from '@/bitsmixer/stores/highlight';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { RecordFacts } from '@shared/tools/bitsmixer/record/record-facts';
import { HoverNote } from './hover-note';
import styles from './bm-node.module.scss';

/** The errors the list shows (the count says how many in all) */
const SHOWN = 64;
/** The tree construction's errors have no names in the spec: ours start here */
const TREE_FIRST = 'missing-doctype';

export function HtmlErrorsNote({ nodeId, facts }: { nodeId: string; facts: RecordFacts }) {
  const { t } = useTranslation();
  const count = facts.htmlErrors ?? 0;
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<HtmlParseError[] | null>(null);
  const [retry, setRetry] = useState(0);
  useMarksGoWith(nodeId);
  // The value the offsets are in: the parser's input
  const source = useSheetStore(s => {
    const e = s.edges.find(x => x.to.node === nodeId && x.to.port === 'in');
    return e ? (engineEndOf(s, { node: e.from.node, port: e.from.port })?.node ?? null) : null;
  });

  // A new value: its own list, read again when shown
  useEffect(() => setList(null), [facts]);
  useEffect(() => {
    if (!open || list) return;
    let gone = false;
    const kept = Math.min(count, MAX_HTML_ERRORS, SHOWN);
    const at = facts.text + facts.items * ITEM_SIZE;
    void runtime.ensureClient().then(client => {
      if (gone) return;
      const r = client.request(nodeId, undefined, at, kept * HTML_ERROR_SIZE, { priority: 11 });
      r.result.then(
        w => {
          if (gone) return;
          const out: HtmlParseError[] = [];
          for (let k = 0; k + HTML_ERROR_SIZE <= w.bytes.length; k += HTML_ERROR_SIZE)
            out.push(decodeHtmlError(w.bytes, k));
          setList(out);
        },
        (error: unknown) => {
          if (gone || !isRetryable(error)) return;
          setTimeout(() => setRetry(n => n + 1), error.code === 'stale' ? 20 : 100);
        }
      );
    });
    return () => {
      gone = true;
    };
  }, [open, list, count, facts, nodeId, retry]);

  if (count === 0) return null;
  const locate = (e: HtmlParseError) => {
    if (!source) return;
    useHighlight
      .getState()
      .setRange({ values: [source], offset: e.offset, length: 1, tree: nodeId });
  };
  const names = HTML_ERROR_NAMES_TREE_FIRST;
  return (
    <HoverNote
      label={t('tools.bitsmixer.record.parseErrors', { count, n: count.toLocaleString('en-US') })}
      title={t('tools.bitsmixer.record.parseErrorsTitle')}
      isOpen={open}
      onOpen={setOpen}
      marks={{ 'data-bm-html-errors': count }}
      listMarks={{ 'data-bm-html-errors-list': true }}
    >
      {list === null && <div className={styles.noteQuiet}>…</div>}
      {list?.map((e, k) => (
        <button
          key={k}
          type="button"
          className={styles.noteEntry}
          {...hintProps({
            state: t(
              names.indexOf(e.code) >= 0
                ? 'tools.bitsmixer.record.parseErrorOurs'
                : 'tools.bitsmixer.record.parseErrorSpec'
            ),
          })}
          onClick={() => locate(e)}
          data-bm-html-error={e.code}
          data-bm-html-error-offset={e.offset}
        >
          <code>{e.code}</code>
          <span className={styles.noteWhere}>
            {t('tools.bitsmixer.record.parseErrorAt', {
              line: e.line,
              column: e.column,
              offset: e.offset,
            })}
          </span>
        </button>
      ))}
      {list !== null && count > list.length && (
        <div className={styles.noteQuiet}>
          {t('tools.bitsmixer.record.parseErrorsMore', {
            n: (count - list.length).toLocaleString('en-US'),
          })}
        </div>
      )}
    </HoverNote>
  );
}

/** Our names, for the tree construction's errors (the spec names only the tokenizer's) */
const HTML_ERROR_NAMES_TREE_FIRST = [
  TREE_FIRST,
  'non-conforming-doctype',
  'unexpected-doctype',
  'unexpected-start-tag',
  'unexpected-end-tag',
  'unexpected-character',
  'foster-parented',
  'end-tag-with-open-elements',
  'eof-with-open-elements',
  'misnested-formatting-element',
  'unexpected-in-foreign-content',
  'xmlns-mismatch',
];
