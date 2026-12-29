/**
 * The Query node's expression ( UI.md, "The Query node"): one line, monospace, in the
 * edge's frame (the path field's look, `edge-field`), typed live.
 *
 * - **Checked as it's typed** by the engine's own JSONPath parser (`<query>~check`, as a pin's path
 *   is): a syntax error is underlined where it is, with the message under the field. A valid text
 *   becomes the parameter a moment after the last key, which makes the engine drop the older run;
 *   while the text is refused the last valid expression keeps running.
 * - **The count** beside the label: "12 matches" from the `count` port, "…" while it runs, "0
 *   matches" plainly. While the text is refused, it's the last valid expression's, and says so.
 * - **The focus** marks the matches in the Tree monitors on the same offsets (`useQueryMatches`).
 * - **Examples:** the "?" button (`QueryExamples`). **Completion** after `.`, `['` and `[`
 *   (`query-completion/`), in the app's crafted menu above the canvas.
 * - **Keys:** Enter confirms and leaves the field, Escape puts the last valid text back. The sheet's
 *   keys never see what's typed.
 * - **Back to the default**: an empty field (white space only, too) is the default, the
 *   root of the record wired in, never refused: it becomes the parameter `''` as a valid text does,
 *   and the field shows the root again once it's left. The node's menu has the same as *Reset
 *   expression* (`resetQuery`).
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import cc from 'classcat';
import { create } from 'zustand';
import { EdgeFrame } from '@ui/controls/edge-frame/edge-frame';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { FORMAT } from '@shared/tools/bitsmixer/record/record';
import type { BmErrorInfo } from '@shared/tools/bitsmixer/client/types';
import { errorText } from '@shared/tools/bitsmixer/ops';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { useRecord, type RecordEnd } from '@/bitsmixer/features/tree/use-record';
import { usePathCheck } from '@/bitsmixer/features/tree/use-path-check';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { QueryExamples } from './query-examples';
import { htmlIsXPath } from './css-completion';
import { QueryCompletion } from './query-completion/query-completion';
import { useCompletion } from './query-completion/use-completion';
import { useQueryCount, type QueryCount } from './use-query-count';
import { useQueryMatches } from './use-query-matches';
import styles from './query-field.module.scss';
import { ownerWindowOf } from '@ui/owner-window';
import { useUncommitted } from '@ui/controls/uncommitted';

/** How long after the last key a valid text becomes the parameter */
export const COMMIT_MS = 120;
const PARAM = 'expression';

/** A request to focus a Query node's field, its text selected (a query made from the tree) */
export const useQueryFieldFocus = create<{
  request: { node: string; seq: number } | null;
  focus(node: string): void;
}>((set, get) => ({
  request: null,
  focus(node) {
    set({ request: { node, seq: (get().request?.seq ?? 0) + 1 } });
  },
}));

export function countText(t: (k: string, o?: Record<string, unknown>) => string, c: QueryCount) {
  switch (c.state) {
    case 'value':
      return t('tools.bitsmixer.nodes.query.matches', {
        count: c.count,
        n: c.count.toLocaleString('en-US'),
      });
    case 'running':
      return '…';
    default:
      return '';
  }
}

/**
 * What the field shows for the parameter: its default ('') is the format's root; while the
 * format isn't known yet (the record's trailer still on its way), no root at all
 */
export function queryShown(param: string, format: number | null): string {
  if (param !== '') return param;
  return format === null ? '' : queryRoot(format);
}

/**
 * Only edited text becomes a parameter. The
 * text the field was given (the root it showed, whatever format it showed it for) is never
 * committed; an empty one is the default
 */
export function committedText(text: string, edited: boolean): string | null {
  if (!edited) return null;
  return isDefaultText(text) ? '' : text;
}

/** Query on HTML: a CSS selector unless the text is XPath */
function cssOnHtml(text: string): boolean {
  return !htmlIsXPath(text);
}

/** A Query's error that a stored `$` on XML or HTML gives: *Reset expression* fixes it */
export function isJsonRootError(key: string | undefined): boolean {
  return !!key && /(^|\.)xpathJsonPathRoot$/.test(key);
}

/** A text that means the default: empty, or white space only */
export function isDefaultText(text: string): boolean {
  return text.trim() === '';
}

/** Puts a Query node back on its default, the root of the record wired in */
export function resetQuery(nodeId: string): void {
  useSheetStore.getState().setParam(nodeId, PARAM, '');
}

/** The root of a record, in its format's query language: XPath's `/` on XML, JSONPath's `$` */
export function queryRoot(format: number | null): string {
  if (format === null) return '';
  return format === FORMAT.xml || format === FORMAT.html ? '/' : '$';
}

/** Whether an error is the Query's own, not one of a node before it */
const isOwnError = ({ node }: BmErrorInfo, nodeId: string): boolean => !node || node === nodeId;

export interface QueryFieldProps {
  nodeId: string;
  /** The parameter's value: '' (the default) is the record's root, `$` or `/` by its format */
  value: string;
  /** Wired: the wire's text, shown and not editable */
  wiredText: string | null;
  /** The wire brings no value: the field says so */
  wiredEmpty?: boolean;
  /** The node has its input: the count is asked */
  active: boolean;
  /** The label's element: the port's anchor, on the label's line */
  labelRef?: React.Ref<HTMLSpanElement>;
  /**
   * An expression that isn't a Query node's parameter (a Check row's path): the record
   * it runs on, and how a text is put where it's kept. `nodeId` is then the row's hidden Query
   */
  bind?: QueryBinding;
  /** Shown, not edited: the expression is set elsewhere; nothing commits, no examples */
  readOnly?: boolean;
}

export interface QueryBinding {
  input: RecordEnd | null;
  commit(text: string): void;
  /** The label, when it isn't the Query's *Expression* */
  label?: string;
}

export function QueryField({
  nodeId,
  value: param,
  wiredText,
  wiredEmpty = false,
  active,
  labelRef,
  bind,
  readOnly = false,
}: QueryFieldProps) {
  const { t } = useTranslation();
  const wired = wiredText !== null;
  // Wired or set elsewhere: the field shows, and nothing it does commits
  const locked = wired || readOnly;
  const [text, setText] = useState(param);
  const [focused, setFocused] = useState(false);
  // A text edit was made (typed, an example, a completion) since the field was last given
  // it: until then the field follows the value, focused or not, and commits nothing
  const [edited, setEdited] = useState(false);
  const escapingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const check = usePathCheck(nodeId, PARAM);
  const count = useQueryCount(nodeId, active);
  useQueryMatches(nodeId, focused && active);
  // The input record's format (its trailer, read as the Tree view reads it): the examples follow it
  const inNode = useSheetStore(s => {
    const e = s.edges.find(x => x.to.node === nodeId && x.to.port === 'in');
    return e ? (engineEndOf(s, { node: e.from.node, port: e.from.port })?.node ?? null) : null;
  });
  const inPort = useSheetStore(s => {
    const e = s.edges.find(x => x.to.node === nodeId && x.to.port === 'in');
    return e ? engineEndOf(s, { node: e.from.node, port: e.from.port })?.port : undefined;
  });
  const boundNode = bind?.input?.node ?? null;
  const boundPort = bind?.input?.port;
  const inputEnd = useMemo<RecordEnd | null>(
    () =>
      bind
        ? boundNode
          ? { node: boundNode, port: boundPort }
          : null
        : inNode
          ? { node: inNode, port: inPort }
          : null,
    // bind: only whether there's one, and its record
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inNode, inPort, !!bind, boundNode, boundPort]
  );
  const setExpression = (next: string) => {
    if (bind) bind.commit(next);
    else if (next === '') resetQuery(nodeId);
    else useSheetStore.getState().setParam(nodeId, PARAM, next);
  };
  // null until the trailer comes: the field then shows no root, not JSON's
  const knownFormat = useRecord(inputEnd).trailer?.format ?? null;
  const format = knownFormat ?? FORMAT.json;
  // The expression shown: the default ('') is the root of the record wired in, so
  // it follows a rewire; one an edit set stays as written
  const value = queryShown(param, knownFormat);

  // The value changed from outside (another sheet, a query made from the tree, the format known):
  // the field follows unless it has an active edit (*Query…* focuses the field before
  // the record's format is known, and the root it shows then follows the format)
  useEffect(() => {
    if (focused && edited) return;
    setText(value);
    const el = inputRef.current;
    // A field focused with its text selected (*Query…*) keeps it selected
    if (el && focused && el.selectionStart === 0 && el.selectionEnd === el.value.length) {
      ownerWindowOf(el).requestAnimationFrame(() => el.select());
    }
  }, [value, focused, edited]);
  // Written: from here on it follows again, also what another writes while the focus stays
  useEffect(() => {
    if (edited && text === value) setEdited(false);
  }, [edited, text, value]);
  const edit = (next: string) => {
    setText(next);
    setEdited(true);
  };

  // The draft: checked by the engine while it differs from the value
  useEffect(() => {
    const d = usePinDrafts.getState();
    // On an XML tree the expression is XPath, checked as one; on HTML a CSS selector,
    // or an XPath when it starts with `/`, `(` or a call
    const language =
      format === FORMAT.xml
        ? 'xpath'
        : format === FORMAT.html
          ? htmlIsXPath(text)
            ? 'xpath'
            : 'css'
          : 'jsonpath';
    // An empty text is the default, never checked; a text without edits isn't
    // checked
    if (edited && text !== value && !locked && !isDefaultText(text)) {
      d.setDraft(nodeId, { pin: PARAM, text, language });
    } else if (d.drafts[nodeId]) d.setDraft(nodeId, null);
  }, [text, value, nodeId, locked, format, edited]);
  useEffect(() => () => usePinDrafts.getState().setDraft(nodeId, null), [nodeId]);

  // An empty field is the default: the parameter '' a moment after the last key
  useEffect(() => {
    if (locked || committedText(text, edited) !== '' || param === '') return;
    const timer = setTimeout(() => setExpression(''), COMMIT_MS);
    return () => clearTimeout(timer);
    // setExpression: the binding's own
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, edited, param, nodeId, locked]);

  // A valid text becomes the parameter a moment after the last key
  const validDraft = check.state === 'valid' && check.text === text && text !== value;
  useEffect(() => {
    if (locked || !edited || !validDraft) return;
    const timer = setTimeout(() => setExpression(text), COMMIT_MS);
    return () => clearTimeout(timer);
    // setExpression: the binding's own
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validDraft, edited, text, nodeId, locked]);

  useUncommitted(focused && edited && !locked && text !== value && !isDefaultText(text));

  /** Enter or a blur: what an edit changed becomes the parameter now (nothing they didn't) */
  const commitNow = () => {
    const c = committedText(text, edited);
    if (locked || c === null) return;
    if (c === '') {
      if (param !== '') setExpression('');
    } else if (validDraft) {
      setExpression(text);
    }
  };

  // Focused from outside, its text selected ()
  const request = useQueryFieldFocus(s => (s.request?.node === nodeId ? s.request.seq : null));
  useEffect(() => {
    if (request === null) return;
    // After the text the request set is drawn, in the field's own window
    const win = ownerWindowOf(inputRef.current);
    const frame = win.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      // The text it was given, the field's again: it follows the value until changed
      setEdited(false);
      el.focus({ preventScroll: true });
      el.select();
      // Taken: a field drawn again later (another sheet shown) doesn't take the focus
      useQueryFieldFocus.setState({ request: null });
    });
    return () => win.cancelAnimationFrame(frame);
  }, [request]);

  const invalid =
    edited &&
    check.state === 'invalid' &&
    check.text === text &&
    text !== value &&
    !isDefaultText(text);
  const at = invalid ? Math.max(0, check.position - 1) : -1;
  const message = invalid ? errorText({ key: check.key, values: check.values }) : null;
  // A stored `$` on XML or HTML: the count's error,
  // with the way back to the root (*Reset expression*)
  const storedJsonRoot =
    !wired &&
    param !== '' &&
    active &&
    count.state === 'error' &&
    isJsonRootError(count.error.key) &&
    !invalid;

  // The mirror under the input scrolls with it, so the underline stays under its character
  const syncScroll = useCallback(() => {
    if (mirrorRef.current && inputRef.current) {
      mirrorRef.current.scrollLeft = inputRef.current.scrollLeft;
    }
  }, []);
  useLayoutEffect(syncScroll, [text, syncScroll]);

  const completion = useCompletion({
    nodeId,
    text,
    input: inputRef,
    enabled: focused && !locked,
    xml: format === FORMAT.xml || format === FORMAT.html,
    // Per text: the language of the text just typed, not of the one before it
    css: format === FORMAT.html ? cssOnHtml : false,
  });

  const setFromOutside = (next: string, caret?: number) => {
    edit(next);
    const el = inputRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    ownerWindowOf(el).requestAnimationFrame(() => {
      const c = caret ?? next.length;
      el.setSelectionRange(c, c);
      syncScroll();
    });
  };

  const chars = [...text];
  const shown = wired ? (wiredEmpty ? '' : (wiredText ?? '')) : text;
  // The root, or while the record's format isn't known yet, words for it
  const root =
    knownFormat === null ? t('tools.bitsmixer.nodes.query.rootPending') : queryRoot(knownFormat);
  const wiredWords = wiredEmpty ? t('tools.bitsmixer.nodes.wired.noValue') : '';

  let countLine: React.ReactNode = null;
  if (storedJsonRoot) {
    // Said under the field, with the button (below)
  } else if (count.state === 'error' && (wiredEmpty || !isOwnError(count.error, nodeId))) {
    // A node before the Query failed, and its error isn't the Query's to show
  } else if (active && count.state === 'error' && !invalid) {
    countLine = (
      <span className={styles.countError} data-bm-query-count="error">
        {errorText(count.error)}
      </span>
    );
  } else if (active && count.state !== 'idle') {
    countLine = (
      <span
        className={cc([styles.count, count.state === 'running' && styles.countRunning])}
        data-bm-query-count={count.state === 'value' ? String(count.count) : 'running'}
      >
        {count.state === 'running' && count.last !== null
          ? t('tools.bitsmixer.nodes.query.matches', {
              count: count.last,
              n: count.last.toLocaleString('en-US'),
            })
          : countText(t as never, count)}
        {count.state === 'running' && count.last !== null && ' …'}
        {invalid && (
          <span className={styles.countStale}> · {t('tools.bitsmixer.nodes.query.lastValid')}</span>
        )}
      </span>
    );
  }

  return (
    <div className={styles.root} data-bm-query-field={nodeId}>
      <div className={styles.head}>
        <span ref={labelRef} className={styles.label} data-bm-param-label>
          {bind?.label ?? t('tools.bitsmixer.nodes.query.label')}
          <HoverHint
            kind="help"
            hint={() => t('tools.bitsmixer.nodes.query.hint')}
            placement="left"
          />
        </span>
        {countLine}
        {!locked && <QueryExamples format={format} onPick={ex => setFromOutside(ex)} />}
      </div>
      <EdgeFrame
        className={styles.frame}
        editing={focused}
        hoverable={!locked}
        error={invalid}
        data-bm-query-frame
      >
        <div className={styles.box}>
          <div ref={mirrorRef} className={styles.mirror} aria-hidden>
            {invalid ? (
              <>
                {chars.slice(0, at).join('')}
                <span className={styles.mark} data-bm-query-mark={at + 1}>
                  {chars[at] ?? ' '}
                </span>
                {chars.slice(at + 1).join('')}
              </>
            ) : (
              shown
            )}
          </div>
          <input
            ref={inputRef}
            className={cc([styles.input, wired && styles.wired])}
            value={shown}
            disabled={locked}
            spellCheck={false}
            autoComplete="off"
            aria-label={t('tools.bitsmixer.nodes.query.label')}
            aria-invalid={invalid}
            aria-autocomplete="list"
            aria-expanded={completion.open}
            placeholder={wired ? wiredWords : root}
            data-bm-query-input={nodeId}
            onMouseDown={e => e.stopPropagation()}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false);
              // What an edit changed is the parameter now (an empty field the default);
              // the field then shows the value again: the root for the default. Not after Escape
              if (!escapingRef.current) commitNow();
              setEdited(false);
              completion.close();
            }}
            onScroll={syncScroll}
            onChange={e => {
              edit(e.target.value);
              completion.typed(e.target.value, e.target.selectionStart ?? e.target.value.length);
            }}
            onKeyDown={e => {
              e.stopPropagation();
              if (completion.onKeyDown(e, (next, caret) => setFromOutside(next, caret))) return;
              if (e.key === 'Escape') {
                e.preventDefault();
                // The value back (the field follows it again); the blur that follows commits
                // nothing (its handler still sees the text Escape dropped)
                escapingRef.current = true;
                setEdited(false);
                setText(value);
                inputRef.current?.blur();
                escapingRef.current = false;
              } else if (e.key === 'Enter') {
                e.preventDefault();
                commitNow();
                inputRef.current?.blur();
              }
            }}
            onKeyUp={syncScroll}
          />
        </div>
        <HoverHint kind="state" hint={() => message} disabled={message === null} />
      </EdgeFrame>
      {invalid && (
        <div className={styles.status} data-bm-query-status>
          {message}
        </div>
      )}
      {storedJsonRoot && count.state === 'error' && (
        <div className={styles.status} data-bm-query-status="json-root">
          {errorText(count.error)}. {t('tools.bitsmixer.nodes.query.jsonRootFix')}{' '}
          <button
            type="button"
            className={styles.statusAction}
            data-bm-query-reset
            onMouseDown={e => e.stopPropagation()}
            onClick={() => setExpression('')}
          >
            {t('tools.bitsmixer.nodes.query.jsonRootReset')}
          </button>
        </div>
      )}
      <QueryCompletion
        state={completion}
        anchor={inputRef.current}
        onPick={(next, caret) => setFromOutside(next, caret)}
      />
    </div>
  );
}
