/**
 * Completion in the Query field (task 121 part 4; UI.md, "The Query node"): the field's crafted
 * menu above the canvas (as the encoding menu and the pin's type menu), anchored under the input.
 *
 * - **What it offers** is completion-model.ts's: after `.` or `['` the member names at that point,
 *   after `[` the selectors.
 * - **Read through the engine:** the prefix being completed is a hidden Query op
 *   (`<query>~complete`, from the same record); its first matches (up to 32) and their members
 *   are read with the Tree view's windows (`useRecord`: item pages, 4 KiB blocks of names), never
 *   the whole record.
 * - **Keys:** Up and Down move, Tab or Enter put the option in, Escape closes; typing goes on in
 *   the field. A click on an option puts it in, the focus staying in the field.
 */
import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { Popper } from '@mui/base/Popper';
import {
  FORMAT,
  isComplexKey,
  isContainer,
  keyRange,
  keyTextOf,
  textOf,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import { useRecord, type RecordEnd } from '@/bitsmixer/features/tree/use-record';
import { completeNodeId, usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import {
  applyOption,
  completionOptions,
  completionQuery,
  contextAt,
  type CompletionContext,
  type CompletionData,
  type CompletionOption,
} from './completion-model';
import {
  applyXPathOption,
  xpathCompletionOptions,
  xpathContextAt,
  type XPathCompletionContext,
} from './xpath-completion';
import styles from './query-field.module.scss';
import {
  applyCssOption,
  cssCompletionOptions,
  cssContextAt,
  type CssCompletionContext,
} from './css-completion';

/** How many of the prefix's matches the names come from, and how many members of each */
const MATCHES_READ = 32;
/** XML's names are the matches' own: more of them are read (task 125) */
const XML_MATCHES_READ = 256;
const MEMBERS_READ = 512;
/** A name's bytes read at most */
const NAME_READ = 256;
/** How long after the last key the prefix is asked */
const ASK_MS = 80;

export interface CompletionState {
  open: boolean;
  options: CompletionOption[];
  active: number;
  partial: string;
  setActive(i: number): void;
  close(): void;
  typed(text: string, caret: number): void;
  /** True when the key was the completion's (the field does nothing more with it) */
  onKeyDown(e: React.KeyboardEvent, apply: (text: string, caret: number) => void): boolean;
  pick(i: number, apply: (text: string, caret: number) => void): void;
}

/**
 * The names at the prefix's first matches, read as their windows come; null until they're here.
 * `values`: the matches' values instead of their names (HTML's classes and ids, task 129; a class
 * attribute's value split at white space)
 */
function useCompletionData(
  end: RecordEnd | null,
  values: 'class' | 'id' | null = null
): CompletionData | null {
  const record = useRecord(end);
  const [data, setData] = useState<CompletionData | null>(null);
  // Another prefix: its own names (the same prefix read again after a sync keeps them meanwhile)
  const endKey = end?.node ?? null;
  useEffect(() => setData(null), [endKey]);
  useEffect(() => {
    const t = record.trailer;
    if (!end || !t || record.stale) return;
    const root = record.item(t.root);
    if (!root) {
      record.want([t.root], []);
      return;
    }
    if (!isContainer(root) || root.count === 0) {
      setData({ kind: 'none', names: new Map(), itemNames: [] });
      return;
    }
    // The first matches
    const markup = t.format === FORMAT.xml || t.format === FORMAT.html;
    const n = Math.min(root.count, markup ? XML_MATCHES_READ : MATCHES_READ);
    const matchIdx = Array.from({ length: n }, (_, k) => root.first + k);
    const matches = matchIdx.map(i => record.item(i));
    if (matches.some(m => !m)) {
      record.want(matchIdx, []);
      return;
    }
    const first = matches[0] as RecordItem;
    // XML (task 125): the matches' own names (elements, attributes); HTML's too, or their values
    if (first.format === FORMAT.xml || first.format === FORMAT.html) {
      const xnames = new Map<string, number>();
      const missing: { offset: number; length: number }[] = [];
      for (const m of matches as RecordItem[]) {
        if (values) {
          const len = Math.min(m.length, NAME_READ);
          const b = record.bytes(m.offset, len);
          if (!b) {
            missing.push({ offset: m.offset, length: len });
            continue;
          }
          const v = textOf(m, b, len === m.length);
          for (const w of values === 'class' ? v.split(/[\t\n\f\r ]+/) : [v]) {
            if (w) xnames.set(w, (xnames.get(w) ?? 0) + 1);
          }
          continue;
        }
        const r = keyRange(m);
        if (!r) continue;
        const len = Math.min(r.length, NAME_READ);
        const b = record.bytes(r.offset, len);
        if (!b) {
          missing.push({ offset: r.offset, length: len });
          continue;
        }
        const name = keyTextOf(m, b, true);
        xnames.set(name, (xnames.get(name) ?? 0) + 1);
      }
      if (missing.length) {
        record.want([], missing);
        return;
      }
      setData({ kind: 'other', names: xnames, itemNames: [] });
      return;
    }
    // The members wanted: the matches' (objects), or an array's first item's
    const holders: RecordItem[] = [];
    let kind: CompletionData['kind'] = 'other';
    if (first.kind === 'object') {
      kind = 'object';
      holders.push(...(matches as RecordItem[]).filter(m => m.kind === 'object'));
    } else if (first.kind === 'array') {
      kind = 'array';
      if (first.count > 0) {
        const item0 = record.item(first.first);
        if (!item0) {
          record.want([first.first], []);
          return;
        }
        if (item0.kind === 'object') holders.push(item0);
      }
    }
    const memberIdx: number[] = [];
    for (const h of holders) {
      for (let k = 0; k < Math.min(h.count, MEMBERS_READ); k++) memberIdx.push(h.first + k);
    }
    const members = memberIdx.map(i => record.item(i));
    if (members.some(m => !m)) {
      record.want(memberIdx, []);
      return;
    }
    const ranges = (members as RecordItem[]).flatMap(m => {
      const k = keyRange(m);
      return k ? [{ offset: k.offset, length: Math.min(k.length, NAME_READ) }] : [];
    });
    const names = new Map<string, number>();
    const itemNames: string[] = [];
    let k = 0;
    const missing: { offset: number; length: number }[] = [];
    const nameOf = (m: RecordItem): string | null => {
      const r = keyRange(m);
      // A YAML name that is a mapping or a sequence: no path names it
      if (!r || isComplexKey(m)) return null;
      const len = Math.min(r.length, NAME_READ);
      const b = record.bytes(r.offset, len);
      if (!b) {
        missing.push({ offset: r.offset, length: len });
        return null;
      }
      return len === r.length ? keyTextOf(m, b, true) : null;
    };
    for (const h of holders) {
      const seen = new Set<string>();
      for (let j = 0; j < Math.min(h.count, MEMBERS_READ); j++) {
        const name = nameOf(members[k++] as RecordItem);
        if (name === null || seen.has(name)) continue;
        seen.add(name);
        if (kind === 'array') itemNames.push(name);
        else names.set(name, (names.get(name) ?? 0) + 1);
      }
    }
    if (missing.length) {
      record.want([], ranges);
      return;
    }
    setData({ kind, names, itemNames });
    // record.version: a read came
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [end, record.trailer, record.version, record.stale, values]);
  return data;
}

/**
 * What a key does to the completion (129 fix 1): with the list shown, Up and Down move, Enter and
 * Tab accept the highlighted option, Escape closes the list (the text as it is); with no list
 * shown, nothing (null): the field's own keys (Enter confirms and leaves, Escape puts the value
 * back)
 */
export function completionKeyAction(
  key: string,
  shown: boolean
): 'down' | 'up' | 'accept' | 'close' | null {
  if (!shown) return null;
  switch (key) {
    case 'ArrowDown':
      return 'down';
    case 'ArrowUp':
      return 'up';
    case 'Enter':
    case 'Tab':
      return 'accept';
    case 'Escape':
      return 'close';
    default:
      return null;
  }
}

/**
 * Whether the list opens again after an option is accepted (129 fix 1): only on a new context
 * that starts at the caret with nothing typed in it (`$.users[?@.` then a member, `child::` then
 * a name), never on the name just put in
 */
export function reopensAfterAccept(ctx: { partial: string } | null): boolean {
  return !!ctx && ctx.partial === '';
}

export function useCompletion({
  nodeId,
  text,
  input,
  enabled,
  xml = false,
  css: cssOf = false,
}: {
  nodeId: string;
  text: string;
  input: React.RefObject<HTMLInputElement | null>;
  enabled: boolean;
  /** The record is XML (task 125): XPath's completion; HTML with an XPath too (task 129) */
  xml?: boolean;
  /**
   * The record is HTML and the text a CSS selector (task 129): CSS's completion. A function decides
   * per text (129 fix 1), so a key that changes the language completes in the new one
   */
  css?: boolean | ((text: string) => boolean);
}): CompletionState {
  const cssFor = (t: string) => (typeof cssOf === 'function' ? cssOf(t) : cssOf);
  const css = cssFor(text);
  const [ctx, setCtx] = useState<CompletionContext | null>(null);
  const [xctx, setXctx] = useState<XPathCompletionContext | null>(null);
  const [cctx, setCctx] = useState<CssCompletionContext | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const query = css
    ? cctx?.query || null
    : xml
      ? (xctx?.query ?? null)
      : ctx
        ? completionQuery(ctx)
        : null;
  const asked = usePinDrafts(s => s.completes[nodeId] ?? null);
  const end = useMemo<RecordEnd | null>(
    () => (open && asked !== null && asked === query ? { node: completeNodeId(nodeId) } : null),
    [open, asked, query, nodeId]
  );
  const values = css && (cctx?.kind === 'class' || cctx?.kind === 'id') ? cctx.kind : null;
  const data = useCompletionData(end, values);
  const options = useMemo(
    () =>
      css
        ? cctx && (end || cctx.kind === 'pseudo')
          ? cssCompletionOptions(cctx, data)
          : []
        : xml
          ? xctx && end
            ? xpathCompletionOptions(xctx, data)
            : []
          : ctx && data && end
            ? completionOptions(ctx, data)
            : [],
    [ctx, xctx, cctx, data, end, xml, css]
  );

  // The prefix asked a moment after the last key; nothing while closed
  useEffect(() => {
    if (!open || !query) {
      usePinDrafts.getState().setComplete(nodeId, null);
      return;
    }
    const timer = setTimeout(() => usePinDrafts.getState().setComplete(nodeId, query), ASK_MS);
    return () => clearTimeout(timer);
  }, [open, query, nodeId]);
  useEffect(() => () => usePinDrafts.getState().setComplete(nodeId, null), [nodeId]);
  useEffect(() => {
    if (!enabled) setOpen(false);
  }, [enabled]);
  useEffect(() => setActive(0), [options.length, ctx?.partial, xctx?.partial, cctx?.partial]);

  const close = useCallback(() => setOpen(false), []);
  /**
   * The context at the caret, set; whether it's one to open the list on. `fresh`: only a new
   * context starting at the caret, nothing typed in it yet (after an accepted option)
   */
  const contextFor = (next: string, caret: number, fresh: boolean): boolean => {
    const textIsCss = cssFor(next);
    const opens = (c: { partial: string } | null) => (fresh ? reopensAfterAccept(c) : !!c);
    if (textIsCss) {
      const c = enabled ? cssContextAt(next, caret) : null;
      setCctx(c);
      return opens(c);
    }
    if (xml) {
      const x = enabled ? xpathContextAt(next, caret) : null;
      setXctx(x);
      return opens(x);
    }
    const c = enabled ? contextAt(next, caret) : null;
    setCtx(c);
    return !!c && !!completionQuery(c) && opens(c);
  };
  const typed = (next: string, caret: number) => setOpen(contextFor(next, caret, false));
  const pick = (i: number, apply: (text: string, caret: number) => void) => {
    const el = input.current;
    const o = options[i];
    if (!o || !el) return;
    const caret = el.selectionStart ?? text.length;
    let r: { text: string; caret: number };
    if (css) {
      if (!cctx) return;
      r = applyCssOption(text, caret, cctx, o);
    } else if (xml) {
      if (!xctx) return;
      r = applyXPathOption(text, caret, xctx, o);
    } else {
      if (!ctx) return;
      r = applyOption(text, caret, ctx, o);
    }
    apply(r.text, r.caret);
    // Accepted: the list closes (129 fix 1: it opened again on the name just put in, so the next
    // Enter or click took that name again and the field looked as if nothing happened). It opens
    // again only when the option ends where a new name starts (`[?@.` then a member)
    setOpen(contextFor(r.text, r.caret, true));
  };
  const onKeyDown = (e: React.KeyboardEvent, apply: (text: string, caret: number) => void) => {
    const action = completionKeyAction(e.key, open && options.length > 0);
    if (action === null) {
      // No list shown: an Escape is the field's (the value back), and nothing waits to open
      if (e.key === 'Escape') setOpen(false);
      return false;
    }
    e.preventDefault();
    if (action === 'down' || action === 'up') {
      const by = action === 'down' ? 1 : -1;
      setActive(i => (i + by + options.length) % options.length);
    } else if (action === 'accept') {
      pick(active, apply);
    } else {
      setOpen(false);
    }
    return true;
  };

  return {
    open: open && options.length > 0,
    options,
    active,
    partial: (css ? cctx?.partial : xml ? xctx?.partial : ctx?.partial) ?? '',
    setActive,
    close,
    typed,
    onKeyDown,
    pick,
  };
}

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
    <Popper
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
    </Popper>
  );
}
